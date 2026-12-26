/**
 * Canonical route definitions and safe role-scoped redirect helpers for Hadarni.
 *
 * Security invariants:
 * - Never permits external URLs, protocol-relative URLs (`//`), or backslash tricks.
 * - Never permits redirect loops back to `/login` or `/signup`.
 * - Redirects must always target paths explicitly allowed for the caller's server-verified role.
 */

export const ROUTES = {
  home: "/",
  login: "/login",
  signup: "/signup",
  platformAdmin: "/platform-admin",
  instructor: "/instructor",
  instructorCourses: "/instructor/courses",
  instructorCourseDetail: (courseId: string) => `/instructor/courses/${courseId}`,
  instructorStudents: "/instructor/students",
  instructorAttendance: "/instructor/attendance",
  instructorSecurity: "/instructor/security",
  instructorAnalytics: "/instructor/analytics",
  student: "/student",
  attendSession: (sessionId: string) => `/attend/${sessionId}`,
} as const;

export const API_ROUTES = {
  instructorAttendanceExtend: "/api/instructor/attendance/extend",
  instructorAttendanceLive: "/api/instructor/attendance/live",
  instructorAttendanceManual: "/api/instructor/attendance/manual",
} as const;

const FORBIDDEN_LOOP_PREFIXES = ["/login", "/signup"] as const;

function splitPathAndQuery(rawPath: string): { pathname: string; search: string } {
  const qIndex = rawPath.indexOf("?");
  if (qIndex === -1) {
    return { pathname: rawPath, search: "" };
  }
  return {
    pathname: rawPath.slice(0, qIndex),
    search: rawPath.slice(qIndex),
  };
}

/**
 * Strictly canonicalizes an in-app relative path (failing closed with `null` on
 * external URLs, protocol-relative paths, backslashes, control chars, repeated `%25`
 * encoding, malformed `%` sequences, encoded slashes `%2f`/`%5c`, or literal/encoded
 * dot traversal segments `.` / `..`).
 *
 * Returns `{ pathname, search, canonical }` only when `canonical` satisfies both
 * segment-by-segment decoding and `new URL(..., "https://hadarni.local")` invariants.
 */
function canonicalizeInternalPath(
  rawPath: string | null | undefined
): { pathname: string; search: string; canonical: string } | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return null;

  const { pathname: rawPathname, search } = splitPathAndQuery(trimmed);
  if (!rawPathname || rawPathname.includes("://") || rawPathname.includes("@")) {
    return null;
  }
  // Reject double-slashes and ambiguous/repeated/separator percent encodings
  if (
    rawPathname.includes("//") ||
    /%25/i.test(rawPathname) ||
    /%2f/i.test(rawPathname) ||
    /%5c/i.test(rawPathname) ||
    /%00/i.test(rawPathname)
  ) {
    return null;
  }

  let canonicalPathname = "/";
  if (rawPathname !== "/") {
    const rawSegments = rawPathname.slice(1).split("/");
    const decodedSegments: string[] = [];

    for (let i = 0; i < rawSegments.length; i += 1) {
      const seg = rawSegments[i];
      // Allow a single trailing slash only? Disallow interior empty segments (`//` already caught)
      if (seg === "" && i < rawSegments.length - 1) {
        return null;
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(seg);
      } catch {
        // Malformed percent encoding
        return null;
      }

      // Reject dot-segments (literal `.` / `..` as well as decoded `%2e`, `%2e%2e`, mixed-case)
      if (decoded === "." || decoded === "..") {
        return null;
      }

      // Reject decoded separators, scheme colons, credentials `@`, or control chars
      if (
        decoded.includes("/") ||
        decoded.includes("\\") ||
        decoded.includes("@") ||
        decoded.includes(":") ||
        /[\x00-\x1f\x7f]/.test(decoded)
      ) {
        return null;
      }

      // Reject residual percent signs after a single decode (e.g., crafted `%` characters)
      if (decoded.includes("%")) {
        return null;
      }

      decodedSegments.push(seg === "" ? "" : encodeURIComponent(decoded));
    }

    canonicalPathname = `/${decodedSegments.join("/")}`;
  }

  const canonical = `${canonicalPathname}${search}`;

  // Final parser cross-check against URL resolution invariants
  try {
    const parsed = new URL(canonical, "https://hadarni.local");
    if (parsed.origin !== "https://hadarni.local") return null;
    if (parsed.pathname !== canonicalPathname) return null;
  } catch {
    return null;
  }

  return { pathname: canonicalPathname, search, canonical };
}

/**
 * Checks that a string is strictly a canonicalizable relative in-app path.
 */
export function isSafeInternalPath(rawPath: string | null | undefined): rawPath is string {
  return canonicalizeInternalPath(rawPath) !== null;
}

/**
 * Maps legacy `/admin` and `/platform` paths to their canonical target routes
 * while preserving query parameters. Rejects unsafe/traversal paths to `/`.
 */
export function mapLegacyRouteToCanonical(rawPath: string): string {
  const parsed = canonicalizeInternalPath(rawPath);
  if (!parsed) {
    return ROUTES.home;
  }

  const { pathname, search } = parsed;

  if (pathname === "/platform" || pathname.startsWith("/platform/")) {
    const suffix = pathname.slice("/platform".length);
    return `${ROUTES.platformAdmin}${suffix}${search}`;
  }

  if (pathname === "/admin/platform" || pathname.startsWith("/admin/platform/")) {
    const suffix = pathname.slice("/admin/platform".length);
    return `${ROUTES.platformAdmin}${suffix}${search}`;
  }

  if (pathname === "/admin") {
    return `${ROUTES.instructor}${search}`;
  }

  if (pathname.startsWith("/admin/")) {
    const suffix = pathname.slice("/admin".length);
    return `${ROUTES.instructor}${suffix}${search}`;
  }

  return `${pathname}${search}`;
}

export function matchesAllowedPrefix(pathname: string, allowedPrefixes: readonly string[]): boolean {
  return allowedPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Resolves a safe internal destination restricted to `allowedPrefixes`,
 * rejecting open redirects, traversal/ambiguous encodings, cross-role routes,
 * and auth loop targets.
 */
export function normalizeSafeRedirectPath(
  rawPath: string | null | undefined,
  allowedPrefixes: readonly string[],
  fallback: string
): string {
  const parsed = canonicalizeInternalPath(rawPath);
  if (!parsed) {
    return fallback;
  }

  const canonical = mapLegacyRouteToCanonical(parsed.canonical);
  const canonicalAgain = canonicalizeInternalPath(canonical);
  if (!canonicalAgain) {
    return fallback;
  }

  if (matchesAllowedPrefix(canonicalAgain.pathname, FORBIDDEN_LOOP_PREFIXES)) {
    return fallback;
  }

  if (!matchesAllowedPrefix(canonicalAgain.pathname, allowedPrefixes)) {
    return fallback;
  }

  return canonicalAgain.canonical;
}

/**
 * Builds `/login?next=<encoded safe target>` while mapping legacy destinations
 * and refusing auth-route redirect loops.
 */
export function buildLoginRedirectUrl(
  intendedPath: string | null | undefined,
  searchParams?: URLSearchParams | string | null
): string {
  let candidate = (intendedPath ?? "").trim();
  if (candidate && searchParams) {
    const qs =
      typeof searchParams === "string"
        ? searchParams.replace(/^\?/, "")
        : searchParams.toString();
    if (qs && !candidate.includes("?")) {
      candidate = `${candidate}?${qs}`;
    }
  }

  if (!isSafeInternalPath(candidate)) {
    return ROUTES.login;
  }

  const canonical = mapLegacyRouteToCanonical(candidate);
  const { pathname } = splitPathAndQuery(canonical);

  if (
    matchesAllowedPrefix(pathname, FORBIDDEN_LOOP_PREFIXES) ||
    pathname === ROUTES.home
  ) {
    return ROUTES.login;
  }

  return `${ROUTES.login}?next=${encodeURIComponent(canonical)}`;
}

/**
 * Serializes Next.js `searchParams` object into a query string (without leading `?`).
 */
export function serializeSearchParams(
  searchParams: Record<string, string | string[] | undefined> | null | undefined
): string {
  if (!searchParams) return "";
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(searchParams)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string") sp.append(key, item);
      }
    } else if (typeof val === "string") {
      sp.set(key, val);
    }
  }
  return sp.toString();
}

/**
 * Validates whether a student entry string is a valid `/attend/[session_id]` path,
 * full URL targeting `/attend/[session_id]`, or raw session UUID, returning a safe
 * in-app `/attend/[session_id]` destination (with preserved query string) or null.
 */
export function parseStudentSessionTarget(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const uuidOnly = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (uuidOnly.test(trimmed)) {
    return ROUTES.attendSession(trimmed.toLowerCase());
  }

  try {
    const parsed = trimmed.startsWith("/")
      ? new URL(trimmed, "https://hadarni.local")
      : new URL(trimmed);
    const match = /^\/attend\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/?$/i.exec(
      parsed.pathname
    );
    if (!match) return null;
    const qt = parsed.searchParams.get("qt")?.trim();
    const base = ROUTES.attendSession(match[1].toLowerCase());
    return qt ? `${base}?qt=${encodeURIComponent(qt)}` : base;
  } catch {
    return null;
  }
}
