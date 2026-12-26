import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) on exported cell strings.
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function parseSafeAppOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) return null;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || !/^[a-z0-9.-]+$/.test(hostname)) return null;

  if (parsed.protocol === "https:") {
    return parsed.origin.toLowerCase();
  }
  if (parsed.protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1")) {
    return parsed.origin.toLowerCase();
  }
  return null;
}

/**
 * Resolves the public origin encoded in student attendance QR URLs.
 * Prefers configured NEXT_PUBLIC_APP_URL (e.g. the canonical Staging Preview URL)
 * so phone scans never hit untrusted aliases or SSO-gated deployment hash URLs.
 * Refuses insecure non-HTTPS origins on non-local hostnames.
 */
export function buildAttendanceQrUrl(
  sessionId: string,
  qrToken?: string | null,
  runtimeOrigin?: string
): string {
  const rawConfigured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim();
  const configuredOrigin = rawConfigured ? parseSafeAppOrigin(rawConfigured) : null;
  if (rawConfigured && !configuredOrigin) {
    throw new Error("INVALID_NEXT_PUBLIC_APP_URL");
  }

  const rawFallback =
    runtimeOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const fallbackOrigin = rawFallback ? parseSafeAppOrigin(rawFallback) : "";
  if (rawFallback && fallbackOrigin === null) {
    throw new Error("INVALID_QR_RUNTIME_ORIGIN");
  }

  const baseOrigin = configuredOrigin ?? fallbackOrigin;
  const tokenQuery = qrToken ? `?qt=${encodeURIComponent(qrToken)}` : "";
  return `${baseOrigin}/attend/${sessionId}${tokenQuery}`;
}
