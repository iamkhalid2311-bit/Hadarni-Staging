import crypto from "node:crypto";
import net from "node:net";
import { cookies, headers } from "next/headers";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const DEVICE_COOKIE_NAME = "hadarni_did";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function normalizeStudentCode(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

export function isValidStudentCode(value: string): boolean {
  return value.length >= 2 && value.length <= 50 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function isValidOtp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}$/.test(value.trim());
}

export function isValidQrTokenFormat(value: unknown): value is string {
  return typeof value === "string" && /^\d+\.[0-9a-f]{16}$/i.test(value.trim());
}

function getServerHmacSecret(): string {
  if (typeof window !== "undefined") {
    throw new Error("getServerHmacSecret must only execute on the server.");
  }
  const secret =
    process.env.ATTENDANCE_HMAC_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    throw new Error(
      "Missing ATTENDANCE_HMAC_SECRET or SUPABASE_SERVICE_ROLE_KEY for server HMAC."
    );
  }
  return secret;
}

export function hmacHash(input: string): string {
  return crypto
    .createHmac("sha256", getServerHmacSecret())
    .update(input)
    .digest("hex");
}

function signToken(rawId: string): string {
  const sig = crypto
    .createHmac("sha256", getServerHmacSecret())
    .update(`cookie:${rawId}`)
    .digest("hex");
  return `${rawId}.${sig}`;
}

function verifySignedToken(cookieValue: string): string | null {
  const dotIdx = cookieValue.indexOf(".");
  if (dotIdx <= 0) return null;

  const rawId = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!isValidUuid(rawId) || !/^[0-9a-f]{64}$/i.test(sig)) {
    return null;
  }

  const expectedSig = crypto
    .createHmac("sha256", getServerHmacSecret())
    .update(`cookie:${rawId}`)
    .digest("hex");

  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  return rawId;
}

export type TrustedProxyProvider =
  | "vercel"
  | "cloudflare"
  | "nginx"
  | "hops"
  | "proxy-ips";

export type TrustedClientIpResult =
  | { trusted: true; ip: string; provider: TrustedProxyProvider; family: 4 | 6 }
  | { trusted: false; ip: null; reason: string };

const TRUSTED_HEADER_PROVIDERS: Record<string, TrustedProxyProvider> = {
  "cf-connecting-ip": "cloudflare",
  "x-vercel-forwarded-for": "vercel",
  "x-real-ip": "nginx",
  "fly-client-ip": "nginx",
};

const IPV4_STRICT_DECIMAL_REGEX =
  /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/;

function unwrapAndCanonicalizeIp(
  trimmed: string,
  detectedFamily: 4 | 6
): { ip: string; family: 4 | 6 } | null {
  if (detectedFamily === 4) {
    if (!IPV4_STRICT_DECIMAL_REGEX.test(trimmed) || trimmed === "0.0.0.0") {
      return null;
    }
    return { ip: trimmed, family: 4 };
  }

  let canonical6: string;
  try {
    canonical6 = new URL(`http://[${trimmed}]/`).hostname
      .slice(1, -1)
      .toLowerCase();
  } catch {
    canonical6 = trimmed.toLowerCase();
  }

  if (canonical6 === "::") {
    return null;
  }

  // Unwrap IPv4-mapped IPv6 (::ffff:a.b.c.d or WHATWG ::ffff:xxxx:yyyy) to canonical IPv4
  // so dual-stack proxies and rate-limit buckets share one canonical IP identity.
  const mappedHexMatch = canonical6.match(
    /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/
  );
  if (mappedHexMatch) {
    const hi = Number.parseInt(mappedHexMatch[1], 16);
    const lo = Number.parseInt(mappedHexMatch[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    if (ipv4 === "0.0.0.0" || net.isIP(ipv4) !== 4) {
      return null;
    }
    return { ip: ipv4, family: 4 };
  }

  const mappedDottedMatch = canonical6.match(
    /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/
  );
  if (mappedDottedMatch) {
    const ipv4 = mappedDottedMatch[1];
    if (
      !IPV4_STRICT_DECIMAL_REGEX.test(ipv4) ||
      ipv4 === "0.0.0.0" ||
      net.isIP(ipv4) !== 4
    ) {
      return null;
    }
    return { ip: ipv4, family: 4 };
  }

  return { ip: canonical6, family: 6 };
}

function parseValidIpWithFamily(
  candidate: string | null | undefined
): { ip: string; family: 4 | 6 } | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes("%") || trimmed.includes("[") || trimmed.includes("]")) {
    return null;
  }
  const family = net.isIP(trimmed);
  if (family !== 4 && family !== 6) return null;
  return unwrapAndCanonicalizeIp(trimmed, family);
}

function canonicalizeIpForComparison(ip: string, family: 4 | 6): string {
  return unwrapAndCanonicalizeIp(ip, family)?.ip ?? ip.trim().toLowerCase();
}

/**
 * Extracts client IP strictly from an explicitly configured trusted reverse proxy (Fail Closed):
 * 1. TRUSTED_PROXY_HEADER set -> trusts only allowlisted single-IP edge headers
 *    (cf-connecting-ip, x-vercel-forwarded-for, x-real-ip, fly-client-ip); invalid header
 *    name or invalid/multi-value IP fails closed ({ trusted: false, ip: null }).
 * 2. VERCEL === "1" -> trusts only Vercel-overwritten x-vercel-forwarded-for.
 * 3. TRUSTED_PROXY_IPS set -> comma-separated allowlist of trusted upstream proxy IPs;
 *    walks x-forwarded-for right-to-left, requires at least one rightmost hop to match
 *    the allowlist, strips consecutive trusted proxies, and returns the first untrusted
 *    valid client IP (fails closed on missing XFF, untrusted last hop, or malformed hops).
 * 4. TRUSTED_PROXY_HOPS configured (integer 1..10) -> extracts exact rightmost trusted hop
 *    from x-forwarded-for and validates all rightmost hops; invalid hop count or malformed
 *    tail fails closed.
 * 5. Otherwise (no reverse proxy configured) -> ALWAYS fails closed ({ trusted: false, ip: null }),
 *    never trusting spoofable X-Forwarded-For or X-Real-IP headers.
 */
export function resolveTrustedClientIp(
  getHeader: (name: string) => string | null | undefined
): TrustedClientIpResult {
  if (process.env.TRUSTED_PROXY_HEADER !== undefined) {
    const configuredHeader = process.env.TRUSTED_PROXY_HEADER.trim().toLowerCase();
    const provider = configuredHeader
      ? TRUSTED_HEADER_PROVIDERS[configuredHeader]
      : undefined;
    if (!provider) {
      return {
        trusted: false,
        ip: null,
        reason: "UNSUPPORTED_OR_EMPTY_TRUSTED_PROXY_HEADER",
      };
    }
    const parsed = parseValidIpWithFamily(getHeader(configuredHeader));
    if (!parsed) {
      return { trusted: false, ip: null, reason: "MISSING_OR_INVALID_PROXY_HEADER_IP" };
    }
    return {
      trusted: true,
      ip: parsed.ip,
      provider,
      family: parsed.family,
    };
  }

  if (process.env.VERCEL === "1") {
    const parsed = parseValidIpWithFamily(getHeader("x-vercel-forwarded-for"));
    if (!parsed) {
      return { trusted: false, ip: null, reason: "MISSING_OR_INVALID_VERCEL_IP" };
    }
    return {
      trusted: true,
      ip: parsed.ip,
      provider: "vercel",
      family: parsed.family,
    };
  }

  if (process.env.TRUSTED_PROXY_IPS !== undefined) {
    const rawAllowlist = process.env.TRUSTED_PROXY_IPS.split(",").map((entry) =>
      entry.trim()
    );
    if (rawAllowlist.length === 0 || rawAllowlist.some((entry) => entry === "")) {
      return { trusted: false, ip: null, reason: "INVALID_TRUSTED_PROXY_IPS" };
    }

    const trustedProxySet = new Set<string>();
    for (const candidate of rawAllowlist) {
      const parsedProxy = parseValidIpWithFamily(candidate);
      if (!parsedProxy) {
        return { trusted: false, ip: null, reason: "INVALID_TRUSTED_PROXY_IPS" };
      }
      trustedProxySet.add(
        canonicalizeIpForComparison(parsedProxy.ip, parsedProxy.family)
      );
    }

    const forwarded = getHeader("x-forwarded-for");
    if (!forwarded) {
      return { trusted: false, ip: null, reason: "MISSING_X_FORWARDED_FOR" };
    }

    const rawParts = forwarded.split(",");
    let strippedTrustedProxies = 0;

    for (let idx = rawParts.length - 1; idx >= 0; idx -= 1) {
      const parsedHop = parseValidIpWithFamily(rawParts[idx]);
      if (!parsedHop) {
        return {
          trusted: false,
          ip: null,
          reason: "MALFORMED_X_FORWARDED_FOR_CHAIN",
        };
      }

      const canonicalHop = canonicalizeIpForComparison(
        parsedHop.ip,
        parsedHop.family
      );
      if (trustedProxySet.has(canonicalHop)) {
        strippedTrustedProxies += 1;
        continue;
      }

      if (strippedTrustedProxies < 1) {
        return {
          trusted: false,
          ip: null,
          reason: "UNTRUSTED_LAST_PROXY_HOP",
        };
      }

      return {
        trusted: true,
        ip: parsedHop.ip,
        provider: "proxy-ips",
        family: parsedHop.family,
      };
    }

    return {
      trusted: false,
      ip: null,
      reason: "NO_CLIENT_IP_BEFORE_PROXIES",
    };
  }

  if (process.env.TRUSTED_PROXY_HOPS !== undefined) {
    const rawHopsStr = process.env.TRUSTED_PROXY_HOPS.trim();
    if (!/^\d+$/.test(rawHopsStr)) {
      return { trusted: false, ip: null, reason: "INVALID_TRUSTED_PROXY_HOPS" };
    }
    const trustedHops = Number.parseInt(rawHopsStr, 10);
    if (!Number.isSafeInteger(trustedHops) || trustedHops < 1 || trustedHops > 10) {
      return { trusted: false, ip: null, reason: "OUT_OF_RANGE_TRUSTED_PROXY_HOPS" };
    }

    const forwarded = getHeader("x-forwarded-for");
    if (!forwarded) {
      return { trusted: false, ip: null, reason: "MISSING_X_FORWARDED_FOR" };
    }

    const rawParts = forwarded.split(",");
    if (rawParts.length < trustedHops) {
      return { trusted: false, ip: null, reason: "INSUFFICIENT_X_FORWARDED_FOR_HOPS" };
    }

    const trustedTail = rawParts.slice(rawParts.length - trustedHops);
    const parsedTail = trustedTail.map((part) => parseValidIpWithFamily(part));
    if (parsedTail.some((entry) => entry === null)) {
      return { trusted: false, ip: null, reason: "MALFORMED_X_FORWARDED_FOR_TAIL" };
    }

    const target = parsedTail[0];
    if (!target) {
      return { trusted: false, ip: null, reason: "EMPTY_X_FORWARDED_FOR_TARGET" };
    }
    return {
      trusted: true,
      ip: target.ip,
      provider: "hops",
      family: target.family,
    };
  }

  return { trusted: false, ip: null, reason: "NO_TRUSTED_PROXY_CONFIGURED" };
}

/**
 * Returns true when STRICT_TRUSTED_PROXY is explicitly enabled.
 * Note: without a trusted reverse proxy IP, device-cookie fallback (`hadarni_did`)
 * binds rate-limit buckets to a signed cookie and is NOT equivalent to a network
 * identity because an attacker can omit cookies between requests.
 */
export function isStrictTrustedProxyEnabled(): boolean {
  return process.env.STRICT_TRUSTED_PROXY?.trim().toLowerCase() === "true";
}

/**
 * Returns server-HMAC-hashed trusted client IP, or `null` when client IP cannot
 * be cryptographically/architecturally trusted (Fail Closed).
 * Callers must NEVER substitute untrusted headers or fake static IP strings into IP limits.
 */
export async function getClientIpHash(): Promise<string | null> {
  const headerStore = await headers();
  const resolved = resolveTrustedClientIp((name) => headerStore.get(name));
  if (!resolved.trusted) {
    return null;
  }
  return hmacHash(`ip:${resolved.ip}`);
}

export async function getOrCreateDeviceFingerprintHash(): Promise<string> {
  const cookieStore = await cookies();
  const existing = cookieStore.get(DEVICE_COOKIE_NAME)?.value;

  let rawId = existing ? verifySignedToken(existing) : null;

  if (!rawId) {
    rawId = crypto.randomUUID();
    cookieStore.set(DEVICE_COOKIE_NAME, signToken(rawId), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  return hmacHash(`device:${rawId}`);
}

export const CONTINUATION_TTL_SECONDS = 15 * 60;

/**
 * Derives an identity-and-session-scoped HttpOnly cookie name so multiple student
 * identities in the same browser never silently overwrite each other's continuation tokens.
 */
export function buildContinuationCookieName(sessionId: string, studentId: string): string {
  return `hadarni_cont_${hmacHash(`cont_name:${sessionId}:${studentId}`).slice(0, 14)}`;
}

export function generateContinuationToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return {
    rawToken,
    tokenHash: hmacHash(`cont_tok:${rawToken}`),
  };
}

export function hashContinuationToken(rawToken: unknown): string | null {
  if (typeof rawToken !== "string") return null;
  const trimmed = rawToken.trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(trimmed)) {
    return null;
  }
  return hmacHash(`cont_tok:${trimmed}`);
}

export async function setContinuationCookie(
  sessionId: string,
  studentId: string,
  rawToken: string,
  maxAgeSeconds: number = CONTINUATION_TTL_SECONDS
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(buildContinuationCookieName(sessionId, studentId), rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: `/attend/${sessionId}`,
    maxAge: maxAgeSeconds,
  });
}

export async function readContinuationTokenHash(
  sessionId: string,
  studentId: string
): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(buildContinuationCookieName(sessionId, studentId))?.value;
  return hashContinuationToken(raw);
}

export async function clearContinuationCookie(
  sessionId: string,
  studentId: string
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(buildContinuationCookieName(sessionId, studentId), "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: `/attend/${sessionId}`,
    maxAge: 0,
  });
}

/**
 * Multi-instance distributed PostgreSQL rate-limit check.
 * Fails closed if RPC fails.
 */
export async function enforceRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<boolean> {
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.rpc("check_and_increment_rate_limit", {
      p_bucket_key: bucketKey,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (error) {
      console.error("[enforceRateLimit] RPC error:", error.message);
      return false;
    }

    return Boolean(data);
  } catch (err) {
    console.error("[enforceRateLimit] Failed:", err);
    return false;
  }
}
