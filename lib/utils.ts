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

/**
 * Resolves the public origin encoded in student attendance QR URLs.
 * Uses NEXT_PUBLIC_APP_URL when configured (e.g. the public Staging Preview
 * branch alias) so phone scans never hit SSO-gated deployment hash URLs.
 */
export function buildAttendanceQrUrl(
  sessionId: string,
  qrToken?: string | null,
  runtimeOrigin?: string
): string {
  const configuredOrigin = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  const baseOrigin = /^https?:\/\/[^/\s?#]+$/i.test(configuredOrigin)
    ? configuredOrigin
    : (runtimeOrigin ?? (typeof window !== "undefined" ? window.location.origin : ""));
  const tokenQuery = qrToken ? `?qt=${encodeURIComponent(qrToken)}` : "";
  return `${baseOrigin}/attend/${sessionId}${tokenQuery}`;
}
