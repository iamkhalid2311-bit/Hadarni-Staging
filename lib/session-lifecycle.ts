export const DEFAULT_SESSION_DURATION_MINUTES = 120;
export const DEFAULT_SESSION_DURATION_MS =
  DEFAULT_SESSION_DURATION_MINUTES * 60 * 1000;

export const ALLOWED_SESSION_EXTENSION_MINUTES = [15, 30] as const;
export type SessionExtensionMinutes =
  (typeof ALLOWED_SESSION_EXTENSION_MINUTES)[number];

export const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export type SessionLifecycleStatus = "active" | "ended" | "expired";
export type SessionCloseReason =
  | "manual"
  | "expired"
  | "instructor_suspended";

export interface SessionLifecycleFields {
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
  expires_at?: string | null;
  close_reason?: string | null;
}

export type SessionValidityResult =
  | { ok: true }
  | {
      ok: false;
      reason: "NOT_FOUND" | "MANUALLY_ENDED" | "EXPIRED" | "INSTRUCTOR_SUSPENDED";
      error: string;
    };

export function isAllowedExtensionMinutes(
  value: unknown
): value is SessionExtensionMinutes {
  return value === 15 || value === 30;
}

/**
 * Resolves the authoritative deadline timestamp in epoch milliseconds.
 * Uses the server-stored `expires_at` when present, and falls back to
 * `opened_at + 120 minutes` only for legacy test fixtures omitting `expires_at`.
 */
export function resolveSessionExpiresAtMs(session: {
  opened_at: string;
  expires_at?: string | null;
}): number {
  if (typeof session.expires_at === "string" && session.expires_at.trim() !== "") {
    return new Date(session.expires_at).getTime();
  }
  const openedMs = new Date(session.opened_at).getTime();
  if (Number.isNaN(openedMs)) {
    return Number.NaN;
  }
  return openedMs + DEFAULT_SESSION_DURATION_MS;
}

export function computeSessionLifecycleStatus(
  session: SessionLifecycleFields,
  nowMs: number = Date.now()
): SessionLifecycleStatus {
  if (!session.is_active || session.closed_at !== null) {
    return session.close_reason === "expired" ? "expired" : "ended";
  }
  const openedMs = new Date(session.opened_at).getTime();
  const expiresMs = resolveSessionExpiresAtMs(session);
  if (
    Number.isNaN(openedMs) ||
    Number.isNaN(expiresMs) ||
    nowMs >= expiresMs
  ) {
    return "expired";
  }
  return "active";
}

export function evaluateSessionValidity(
  session: SessionLifecycleFields | null | undefined,
  instructorAccountStatus: string | null | undefined,
  nowMs: number = Date.now()
): SessionValidityResult {
  if (!session) {
    return {
      ok: false,
      reason: "NOT_FOUND",
      error: "رابط الجلسة غير صالح أو الجلسة غير موجودة.",
    };
  }
  if (instructorAccountStatus !== "active") {
    return {
      ok: false,
      reason: "INSTRUCTOR_SUSPENDED",
      error: "الجلسة غير متاحة حالياً بسبب تعليق حساب المحاضر.",
    };
  }
  if (!session.is_active || session.closed_at !== null) {
    if (session.close_reason === "expired") {
      return {
        ok: false,
        reason: "EXPIRED",
        error: "انتهت صلاحية هذه الجلسة لانتهاء المدة المحددة.",
      };
    }
    return {
      ok: false,
      reason: "MANUALLY_ENDED",
      error: "تم إغلاق هذه الجلسة من قِبل المحاضر وهي غير متاحة للتسجيل.",
    };
  }

  const openedMs = new Date(session.opened_at).getTime();
  const expiresMs = resolveSessionExpiresAtMs(session);
  if (
    Number.isNaN(openedMs) ||
    openedMs > nowMs + CLOCK_SKEW_TOLERANCE_MS ||
    Number.isNaN(expiresMs) ||
    nowMs >= expiresMs
  ) {
    return {
      ok: false,
      reason: "EXPIRED",
      error: "انتهت صلاحية هذه الجلسة لانتهاء المدة المحددة.",
    };
  }

  return { ok: true };
}

export function formatRemainingDuration(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}
