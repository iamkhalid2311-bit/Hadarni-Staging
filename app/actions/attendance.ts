"use server";

import { headers } from "next/headers";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  BEHAVIORAL_THRESHOLDS,
  recordSecurityEventWithIntelligence,
  sanitizeRecoveryCategory,
} from "@/lib/security-engine";
import {
  computeWebAuthnUserHandle,
  generateWebAuthnChallenge,
  resolveWebAuthnRpAndOrigin,
  verifyWebAuthnAuthentication,
  verifyWebAuthnRegistration,
  WEBAUTHN_ALGORITHMS,
  type WebAuthnAuthenticationResponsePayload,
  type WebAuthnRegistrationResponsePayload,
} from "@/lib/webauthn";
import {
  clearContinuationCookie,
  CONTINUATION_TTL_SECONDS,
  enforceRateLimit,
  generateContinuationToken,
  getClientIpHash,
  getOrCreateDeviceFingerprintHash,
  hmacHash,
  isStrictTrustedProxyEnabled,
  isValidOtp,
  isValidQrTokenFormat,
  isValidStudentCode,
  isValidUuid,
  normalizeStudentCode,
  readContinuationTokenHash,
  setContinuationCookie,
} from "@/lib/security";
import {
  CHALLENGE_POST_BOUNDARY_GRACE_MS,
  computeChallengeExpiryMs,
  generateDeterministicOptions,
  getServerTimingMetadata,
  parseQrTokenStep,
  type ServerTimingMetadata,
  validateTOTPForChallenge,
  verifyQrToken,
  verifyQrTokenSignature,
} from "@/lib/totp";
import type { EnrollmentRequestStatus } from "@/lib/database.types";

const MAX_SESSION_AGE_HOURS = 12;
const MAX_SESSION_AGE_MS = MAX_SESSION_AGE_HOURS * 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 10 * 1000;
const COOLDOWN_SECONDS = 30;
const EXTENDED_COOLDOWN_AFTER = 5;
const EXTENDED_COOLDOWN_SECONDS = 120;
const ATTEMPT_DECAY_SECONDS = 600;
const WEBAUTHN_CHALLENGE_TTL_MS = 120 * 1000;
const WEBAUTHN_REGISTRATION_CHALLENGE_TTL_MS = 180 * 1000;
const ALREADY_RECORDED_MESSAGE = "تم تسجيل حضورك مسبقًا لهذه الجلسة.";

async function hasExistingAttendanceRecord(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  sessionId: string,
  studentId: string
): Promise<boolean> {
  const { data } = await admin
    .from("attendance")
    .select("id")
    .eq("session_id", sessionId)
    .eq("student_id", studentId)
    .maybeSingle();
  return Boolean(data?.id);
}

export interface AttendanceTimingMetadata extends ServerTimingMetadata {
  challengeTimeStep?: number;
  challengeExpiresAtMs?: number;
  graceSeconds: number;
}

async function recordFailureWithCooldown(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  sessionId: string,
  actorKey: string,
  studentId: string
): Promise<{ cooldownUntilMs: number; waitSeconds: number }> {
  const [{ data: failureRows }, { data: capRows }] = await Promise.all([
    admin.rpc("record_attendance_attempt_failure", {
      p_session_id: sessionId,
      p_actor_key: actorKey,
      p_cooldown_seconds: COOLDOWN_SECONDS,
      p_extended_after: EXTENDED_COOLDOWN_AFTER,
      p_extended_seconds: EXTENDED_COOLDOWN_SECONDS,
      p_decay_seconds: ATTEMPT_DECAY_SECONDS,
    }),
    admin.rpc("record_attendance_attempt_failure", {
      p_session_id: sessionId,
      p_actor_key: `student_cap:${studentId}`,
      p_cooldown_seconds: 1,
      p_extended_after: EXTENDED_COOLDOWN_AFTER,
      p_extended_seconds: 60,
      p_decay_seconds: ATTEMPT_DECAY_SECONDS,
    }),
  ]);

  const failure = Array.isArray(failureRows) ? failureRows[0] : failureRows;
  const cap = Array.isArray(capRows) ? capRows[0] : capRows;
  const nowAfterFailMs = Date.now();
  const resolvedCooldownMs =
    resolveActiveCooldownMs(failure?.locked_until, cap?.locked_until, nowAfterFailMs) ||
    nowAfterFailMs + COOLDOWN_SECONDS * 1000;
  const waitSeconds = Math.max(1, Math.ceil((resolvedCooldownMs - nowAfterFailMs) / 1000));
  return { cooldownUntilMs: resolvedCooldownMs, waitSeconds };
}

type SessionValidityResult =
  | { ok: true }
  | {
      ok: false;
      reason: "NOT_FOUND" | "INSTRUCTOR_SUSPENDED" | "MANUALLY_ENDED" | "EXPIRED";
      error: string;
    };

function evaluateSessionValidity(
  session: {
    is_active: boolean;
    opened_at: string;
    closed_at: string | null;
  } | null,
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
    return {
      ok: false,
      reason: "MANUALLY_ENDED",
      error: "تم إغلاق هذه الجلسة من قِبل المحاضر وهي غير متاحة للتسجيل.",
    };
  }
  const openedMs = new Date(session.opened_at).getTime();
  if (
    Number.isNaN(openedMs) ||
    openedMs > nowMs + CLOCK_SKEW_TOLERANCE_MS ||
    nowMs - openedMs > MAX_SESSION_AGE_MS
  ) {
    return {
      ok: false,
      reason: "EXPIRED",
      error: "انتهت صلاحية هذه الجلسة لتجاوز المدة القصوى المسموح بها.",
    };
  }
  return { ok: true };
}

function extractCourseTitle(coursesData: unknown): string {
  const courses = coursesData as
    | { title?: string }
    | Array<{ title?: string }>
    | null;
  if (Array.isArray(courses)) {
    return courses[0]?.title ?? "";
  }
  return courses?.title ?? "";
}

async function fetchSessionWithInstructorStatus(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  sessionId: string
) {
  const { data: session, error: sessionError } = await admin
    .from("sessions")
    .select("id, course_id, instructor_id, is_active, opened_at, closed_at, courses(title)")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError || !session) {
    return { session: null, instructorStatus: null as string | null, sessionError };
  }

  const { data: instructorRow, error: instructorError } = await admin
    .from("instructors")
    .select("account_status")
    .eq("id", session.instructor_id)
    .maybeSingle();

  return {
    session,
    instructorStatus: instructorError ? null : (instructorRow?.account_status ?? null),
    sessionError: instructorError,
  };
}

function resolveActiveCooldownMs(
  actorLockedUntil: string | null | undefined,
  capLockedUntil: string | null | undefined,
  nowMs: number = Date.now()
): number {
  const a = actorLockedUntil ? new Date(actorLockedUntil).getTime() : 0;
  const b = capLockedUntil ? new Date(capLockedUntil).getTime() : 0;
  const maxLock = Math.max(Number.isNaN(a) ? 0 : a, Number.isNaN(b) ? 0 : b);
  return maxLock > nowMs ? maxLock : 0;
}

type AdmissionResolution =
  | {
      ok: true;
      mode: "qr" | "continuation";
      qrStep: number;
      qrTokenHash: string;
      continuationExpiresAtMs: number;
    }
  | {
      ok: false;
      alreadyAttended?: true;
      requiresQrRescan?: true;
      error: string;
    };

/**
 * Separates rotating QR room-entry admission (30-60s) from in-page continuation:
 * - A live authentic QR token grants initial admission and issues a server-backed
 *   continuation record stored in an HttpOnly cookie scoped to (sessionId, studentId).
 * - If rawQrToken is omitted OR authentically signed but aged past 60s, the server
 *   authorizes continuation ONLY when a valid, unrevoked, unexpired continuation record
 *   exists for that exact (sessionId, studentId, instructorId) tuple.
 * - Forged/invalid QR signatures are ALWAYS rejected immediately without fallback.
 */
async function resolveStudentAdmissionOrContinuation(params: {
  admin: ReturnType<typeof createAdminSupabaseClient>;
  sessionId: string;
  courseId: string;
  instructorId: string;
  secretKey: string;
  studentId: string;
  studentCode: string;
  rawQrToken?: string | null;
}): Promise<AdmissionResolution> {
  const {
    admin,
    sessionId,
    courseId,
    instructorId,
    secretKey,
    studentId,
    studentCode,
    rawQrToken,
  } = params;

  const trimmedQr = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  const hasQrInput = trimmedQr.length > 0;

  if (hasQrInput) {
    if (parseQrTokenStep(trimmedQr) === null || !isValidQrTokenFormat(trimmedQr)) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId,
        eventType: "QR_ADMISSION_DENIED",
        studentId,
        sessionId,
        courseId,
        dedupeKey: `QR_ADMISSION_DENIED:FORMAT:${sessionId}:${studentId}`,
        summary: `رفض رمز QR بصيغة غير صالحة للطالب (${studentCode}).`,
        context: { reason: "INVALID_QR_FORMAT" },
      });
      return {
        ok: false,
        requiresQrRescan: true,
        error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
      };
    }

    if (!verifyQrTokenSignature(secretKey, sessionId, trimmedQr)) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId,
        eventType: "QR_ADMISSION_DENIED",
        studentId,
        sessionId,
        courseId,
        dedupeKey: `QR_ADMISSION_DENIED:HMAC:${sessionId}:${studentId}`,
        summary: `رفض توقيع HMAC غير صالح لرمز QR للطالب (${studentCode}).`,
        context: { reason: "INVALID_QR_SIGNATURE" },
      });
      return {
        ok: false,
        requiresQrRescan: true,
        error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
      };
    }

    if (verifyQrToken(secretKey, sessionId, trimmedQr)) {
      const qrStep = parseQrTokenStep(trimmedQr)!;
      const qrTokenHash = hmacHash(`qr:${sessionId}:${trimmedQr}`);

      const existingCookieHash = await readContinuationTokenHash(sessionId, studentId);
      if (existingCookieHash) {
        const { data: verifyRows } = await admin.rpc(
          "verify_student_session_authorization_atomic",
          {
            p_session_id: sessionId,
            p_student_id: studentId,
            p_instructor_id: instructorId,
            p_token_hash: existingCookieHash,
          }
        );
        const verified = Array.isArray(verifyRows) ? verifyRows[0] : verifyRows;
        if (
          verified?.status === "VALID" &&
          String(verified.initial_qr_token_hash) === qrTokenHash
        ) {
          return {
            ok: true,
            mode: "qr",
            qrStep,
            qrTokenHash,
            continuationExpiresAtMs: new Date(verified.expires_at).getTime(),
          };
        }
      }

      const { rawToken, tokenHash } = generateContinuationToken();
      const expiresAtMs = Date.now() + CONTINUATION_TTL_SECONDS * 1000;
      const { data: authId, error: issueErr } = await admin.rpc(
        "issue_student_session_authorization_atomic",
        {
          p_session_id: sessionId,
          p_student_id: studentId,
          p_instructor_id: instructorId,
          p_token_hash: tokenHash,
          p_qr_step: qrStep,
          p_qr_token_hash: qrTokenHash,
          p_expires_at: new Date(expiresAtMs).toISOString(),
        }
      );

      if (issueErr || !authId) {
        const msg = issueErr?.message ?? "";
        if (msg.includes("ALREADY_ATTENDED")) {
          return {
            ok: false,
            alreadyAttended: true,
            error: "لقد قمت بتسجيل الحضور مسبقاً لهذه الجلسة.",
          };
        }
        if (msg.includes("QR_TOKEN_REPLAYED")) {
          return {
            ok: false,
            requiresQrRescan: true,
            error: "تم استخدام رمز QR هذا مسبقاً. يرجى مسح الرمز المتجدد على الشاشة.",
          };
        }
        if (msg.includes("NOT_ENROLLED")) {
          return { ok: false, error: "الطالب غير مقيد في هذه المادة." };
        }
        return { ok: false, error: "تعذر توثيق الدخول للجلسة حالياً." };
      }

      await setContinuationCookie(sessionId, studentId, rawToken, CONTINUATION_TTL_SECONDS);

      await Promise.all([
        recordSecurityEventWithIntelligence({
          admin,
          instructorId,
          eventType: "QR_ADMISSION_GRANTED",
          studentId,
          sessionId,
          courseId,
          dedupeKey: `QR_ADMISSION_GRANTED:${sessionId}:${studentId}`,
          skipBehavioralCorrelation: true,
          summary: `تم قبول دخول الطالب (${studentCode}) عبر رمز QR نشط.`,
          context: { qrStep },
        }),
        recordSecurityEventWithIntelligence({
          admin,
          instructorId,
          eventType: "CONTINUATION_ISSUED",
          studentId,
          sessionId,
          courseId,
          dedupeKey: `CONTINUATION_ISSUED:${sessionId}:${studentId}:${String(authId)}`,
          skipBehavioralCorrelation: true,
          summary: `تم إصدار تفويض متابعة مؤقت داخل الجلسة للطالب (${studentCode}).`,
          context: { authIdPrefix: String(authId).slice(0, 8), ttlSeconds: CONTINUATION_TTL_SECONDS },
        }),
      ]);

      return {
        ok: true,
        mode: "qr",
        qrStep,
        qrTokenHash,
        continuationExpiresAtMs: expiresAtMs,
      };
    }
  }

  // Fallback ONLY for valid continuation authorization (never for forged QR HMACs)
  const cookieTokenHash = await readContinuationTokenHash(sessionId, studentId);
  if (cookieTokenHash) {
    const { data: verifyRows, error: verifyErr } = await admin.rpc(
      "verify_student_session_authorization_atomic",
      {
        p_session_id: sessionId,
        p_student_id: studentId,
        p_instructor_id: instructorId,
        p_token_hash: cookieTokenHash,
      }
    );
    const verified = Array.isArray(verifyRows) ? verifyRows[0] : verifyRows;
    if (!verifyErr && verified?.status === "VALID") {
      return {
        ok: true,
        mode: "continuation",
        qrStep: Number(verified.initial_qr_step),
        qrTokenHash: String(verified.initial_qr_token_hash),
        continuationExpiresAtMs: new Date(verified.expires_at).getTime(),
      };
    }

    if (
      verified?.status &&
      verified.status !== "NOT_FOUND"
    ) {
      await clearContinuationCookie(sessionId, studentId);
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId,
        eventType: "CONTINUATION_DENIED",
        studentId,
        sessionId,
        courseId,
        dedupeKey: `CONTINUATION_DENIED:${verified.status}:${sessionId}:${studentId}`,
        summary: `تم رفض تفويض المتابعة للطالب (${studentCode}): ${String(verified.status)}.`,
        context: { status: verified.status },
      });

      if (verified.status === "EXPIRED") {
        return {
          ok: false,
          requiresQrRescan: true,
          error: "انتهت مهلة متابعة الجلسة. يرجى إعادة مسح رمز QR الظاهر على شاشة المحاضر.",
        };
      }
      if (verified.status === "REVOKED" || verified.status === "IDENTITY_MISMATCH" || verified.status === "SESSION_MISMATCH") {
        return {
          ok: false,
          requiresQrRescan: true,
          error: "تم إلغاء تفويض الدخول أو انتهت صلاحيته. يرجى إعادة مسح رمز QR.",
        };
      }
    }
  }

  await recordSecurityEventWithIntelligence({
    admin,
    instructorId,
    eventType: "QR_ADMISSION_DENIED",
    studentId,
    sessionId,
    courseId,
    dedupeKey: `QR_ADMISSION_DENIED:${hasQrInput ? "EXPIRED" : "MISSING"}:${sessionId}:${studentId}`,
    summary: `رفض دخول الطالب (${studentCode}) لانتهاء صلاحية رمز QR أو غيابه دون تفويض متابعة.`,
    context: { reason: hasQrInput ? "QR_EXPIRED_WITHOUT_CONTINUATION" : "MISSING_QR_AND_CONTINUATION" },
  });

  return {
    ok: false,
    requiresQrRescan: true,
    error: hasQrInput
      ? "انتهت صلاحية رمز QR. يرجى إعادة مسح الرمز الظاهر على الشاشة."
      : "يرجى مسح رمز QR الظاهر على شاشة المحاضر.",
  };
}

export async function getSessionMetadata(sessionId: string) {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  if (ipHash !== null) {
    const allowed = await enforceRateLimit(`meta:${ipHash}:${sessionId}`, 300, 60);
    if (!allowed) {
      return { error: "تم تجاوز حد الطلبات المسموح. يرجى الانتظار قليلاً." };
    }
  } else {
    const deviceHash = await getOrCreateDeviceFingerprintHash();
    const devAllowed = await enforceRateLimit(`meta_dev:${deviceHash}:${sessionId}`, 60, 60);
    if (!devAllowed) {
      return { error: "تم تجاوز حد الطلبات المسموح. يرجى الانتظار قليلاً." };
    }
  }

  const admin = createAdminSupabaseClient();
  const { session, instructorStatus, sessionError } =
    await fetchSessionWithInstructorStatus(admin, sessionId);

  if (sessionError) {
    console.error("[getSessionMetadata] Session lookup failed:", sessionError.message);
    return { error: "تعذر التحقق من حالة الجلسة حالياً.", sessionUnavailable: true };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok) {
    return { error: validity.error, reason: validity.reason, sessionUnavailable: true };
  }

  return { courseTitle: extractCourseTitle(session?.courses) };
}

export async function getSessionOptions(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken?: string | null,
  clientOpts?: { webAuthnSupported?: boolean; forceRefresh?: boolean }
) {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return {
      requiresQrRescan: true,
      error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { error: "يرجى إدخال كود جامعي صحيح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  const deviceHash = await getOrCreateDeviceFingerprintHash();
  const actorKey =
    ipHash !== null
      ? hmacHash(`actor:${ipHash}:${deviceHash}`)
      : hmacHash(`actor:dev:${deviceHash}`);

  const rateAllowed =
    ipHash !== null
      ? await enforceRateLimit(`opts_ip:${ipHash}:${sessionId}`, 300, 60)
      : await enforceRateLimit(`opts_dev:${deviceHash}:${sessionId}`, 30, 60);
  if (!rateAllowed) {
    return { error: "طلبات كثيرة جداً. يرجى الانتظار دقيقة قبل المحاولة." };
  }

  const admin = createAdminSupabaseClient();

  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    console.error("[getSessionOptions] Session lookup failed:", sessionError.message);
    return { error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return { error: validity.ok ? "الجلسة غير متاحة." : validity.error };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { error: "تعذر تهيئة رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active, device_fingerprint")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }

  if (!student.is_active) {
    return { error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  const stuAllowed = await enforceRateLimit(
    `opts_stu:${sessionId}:${student.id}`,
    30,
    60
  );
  if (!stuAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `تم تجاوز حد محاولات طلب خيارات الحضور للطالب (${studentCode}).`,
      context: { scope: "getSessionOptions_student", ipHashPrefix: ipHash?.slice(0, 10) ?? null },
    });
    return { error: "طلبات كثيرة جداً. يرجى الانتظار دقيقة قبل المحاولة." };
  }

  const [
    { data: actorAttempt },
    { data: studentCapAttempt },
    { data: enrollment },
    { data: existingAttendance },
    { data: activeCredential },
    { data: priorCredential },
    { data: recoveryRows },
    { data: enrollmentRequestRows },
  ] = await Promise.all([
    admin
      .from("attendance_attempts")
      .select("fail_count, locked_until")
      .eq("session_id", sessionId)
      .eq("actor_key", actorKey)
      .maybeSingle(),
    admin
      .from("attendance_attempts")
      .select("fail_count, locked_until")
      .eq("session_id", sessionId)
      .eq("actor_key", `student_cap:${student.id}`)
      .maybeSingle(),
    admin
      .from("course_enrollments")
      .select("student_id")
      .eq("course_id", session.course_id)
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .is("removed_at", null)
      .maybeSingle(),
    admin
      .from("attendance")
      .select("id")
      .eq("session_id", sessionId)
      .eq("student_id", student.id)
      .maybeSingle(),
    admin
      .from("student_webauthn_credentials")
      .select("id, credential_id, transports")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .is("revoked_at", null)
      .maybeSingle(),
    admin
      .from("student_webauthn_credentials")
      .select("id")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(1)
      .maybeSingle(),
    admin
      .from("passkey_recovery_requests")
      .select("id, status, recovery_category, created_at, reviewed_at")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(10),
    admin
      .from("webauthn_enrollment_requests")
      .select("id, status, expires_at, consumed_at, created_at, reviewed_at, review_note")
      .eq("session_id", sessionId)
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(10),
  ]);

  const activeCooldownMs = resolveActiveCooldownMs(
    actorAttempt?.locked_until,
    studentCapAttempt?.locked_until
  );
  if (activeCooldownMs > 0) {
    return {
      cooldownUntilMs: activeCooldownMs,
      error: "الواجهة مجمدة مؤقتاً. يرجى الانتظار.",
    };
  }

  if (!enrollment) {
    return { error: "الطالب غير مقيد في هذه المادة." };
  }

  if (existingAttendance) {
    return {
      status: "ALREADY_RECORDED" as const,
      alreadyAttended: true,
      message: ALREADY_RECORDED_MESSAGE,
    };
  }

  // Verify initial live QR admission OR valid server-backed continuation authorization
  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        status: "ALREADY_RECORDED" as const,
        alreadyAttended: true,
        message: ALREADY_RECORDED_MESSAGE,
      };
    }
    return {
      requiresQrRescan: admission.requiresQrRescan,
      error: admission.error,
    };
  }

  const latestRecovery =
    Array.isArray(recoveryRows) && recoveryRows.length > 0
      ? [...recoveryRows].sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        )[0]
      : null;
  const approvedRecovery =
    Array.isArray(recoveryRows)
      ? recoveryRows.find((r) => r.status === "approved") ?? null
      : null;

  const latestEnrollReq =
    Array.isArray(enrollmentRequestRows) && enrollmentRequestRows.length > 0
      ? [...enrollmentRequestRows].sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        )[0]
      : null;

  if (!activeCredential && student.device_fingerprint && student.device_fingerprint !== deviceHash) {
    return { error: "تم التسجيل مسبقاً من جهاز مختلف. يرجى مراجعة المحاضر." };
  }

  // Registered WebAuthn credential MUST NOT downgrade to an unsupported browser
  if (activeCredential && clientOpts?.webAuthnSupported === false) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "SUSPICIOUS_ATTENDANCE_ACTIVITY",
      studentId: student.id,
      credentialRowId: activeCredential.id ? String(activeCredential.id) : null,
      credentialId: String(activeCredential.credential_id),
      sessionId,
      courseId: session.course_id,
      summary: `محاولة متابعة الحضور من متصفح لا يدعم WebAuthn رغم ربط مفتاح جهاز مسبقاً للطالب (${studentCode}).`,
      context: { reason: "WEBAUTHN_DOWNGRADE_BLOCKED" },
    });
    return {
      hasActiveWebAuthnCredential: true,
      recoveryStatus: (latestRecovery?.status as string | undefined) ?? null,
      continuationExpiresAtMs: admission.continuationExpiresAtMs,
      error:
        "تم ربط هذا الحساب بمفتاح جهاز (WebAuthn)، ومتصفحك الحالي لا يدعمه. يرجى فتح الرابط في Chrome أو Safari من جهازك المسجل أو إرسال طلب استعادة للمحاضر.",
    };
  }

  // If student previously had a credential that was revoked/reset and has no approved recovery yet:
  // block first-time enrollment and require the distinct recovery workflow.
  if (!activeCredential && priorCredential && !approvedRecovery) {
    return {
      requiresRecoveryAuthorization: true,
      hasActiveWebAuthnCredential: false,
      recoveryStatus: (latestRecovery?.status as string | undefined) ?? null,
      courseTitle: extractCourseTitle(session.courses),
      continuationExpiresAtMs: admission.continuationExpiresAtMs,
      error:
        latestRecovery?.status === "pending"
          ? "طلب استعادة مفتاح الجهاز قيد المراجعة لدى المحاضر حالياً."
          : "تم إلغاء أو إعادة ضبط مفتاح الجهاز السابق. يجب تقديم طلب استعادة والحصول على موافقة المحاضر قبل ربط جهاز جديد.",
    };
  }

  // First-time WebAuthn enrollment gate (when browser supports WebAuthn and student has no credential yet)
  if (!activeCredential && clientOpts?.webAuthnSupported === true) {
    const nowMs = Date.now();
    const isApprovedEnrollment =
      !approvedRecovery &&
      latestEnrollReq &&
      latestEnrollReq.status === "approved" &&
      !latestEnrollReq.consumed_at &&
      (!latestEnrollReq.expires_at || new Date(latestEnrollReq.expires_at).getTime() > nowMs);

    if (!approvedRecovery && !isApprovedEnrollment) {
      let enrollmentStatus: EnrollmentRequestStatus | "none" = "none";
      if (latestEnrollReq) {
        const expMs = latestEnrollReq.expires_at
          ? new Date(latestEnrollReq.expires_at).getTime()
          : null;
        if (
          (latestEnrollReq.status === "pending" || latestEnrollReq.status === "approved") &&
          expMs !== null &&
          expMs <= nowMs
        ) {
          enrollmentStatus = "expired";
        } else {
          enrollmentStatus = latestEnrollReq.status as EnrollmentRequestStatus;
        }
      }

      return {
        requiresFirstEnrollmentApproval: true,
        enrollmentStatus,
        enrollmentRequestId: latestEnrollReq?.id ? String(latestEnrollReq.id) : null,
        enrollmentExpiresAtMs: latestEnrollReq?.expires_at
          ? new Date(latestEnrollReq.expires_at).getTime()
          : null,
        courseTitle: extractCourseTitle(session.courses),
        continuationExpiresAtMs: admission.continuationExpiresAtMs,
      };
    }

    const rpInfo = resolveWebAuthnRpAndOrigin(await headers());
    if (!rpInfo) {
      return { error: "تعذر تحديد نطاق الخادم لتسجيل الجهاز." };
    }

    const candidateChallenge = generateWebAuthnChallenge();
    const regExpiresAt = new Date(
      Date.now() + WEBAUTHN_REGISTRATION_CHALLENGE_TTL_MS
    ).toISOString();
    const { data: regRows, error: regChallengeErr } = await admin.rpc(
      "get_or_create_webauthn_challenge_atomic",
      {
        p_session_id: sessionId,
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
        p_flow: "registration",
        p_challenge: candidateChallenge,
        p_expires_at: regExpiresAt,
        p_force_new: Boolean(clientOpts?.forceRefresh),
      }
    );

    const regRow = Array.isArray(regRows) ? regRows[0] : regRows;
    if (regChallengeErr || !regRow?.challenge_id) {
      const msg = regChallengeErr?.message ?? "";
      if (msg.includes("CREDENTIAL_ALREADY_BOUND")) {
        return { error: "تم ربط جهاز مسبقاً لهذا الطالب. يرجى تحديث الصفحة." };
      }
      if (msg.includes("RECOVERY_REQUIRED")) {
        return {
          requiresRecoveryAuthorization: true,
          recoveryStatus: (latestRecovery?.status as string | undefined) ?? null,
          courseTitle: extractCourseTitle(session.courses),
          continuationExpiresAtMs: admission.continuationExpiresAtMs,
          error: "يجب استخدام مسار استعادة مفتاح الجهاز المعتمد من المحاضر.",
        };
      }
      if (msg.includes("ENROLLMENT_APPROVAL_EXPIRED") || msg.includes("ENROLLMENT_APPROVAL_ALREADY_USED")) {
        return {
          requiresFirstEnrollmentApproval: true,
          enrollmentStatus: "expired" as const,
          courseTitle: extractCourseTitle(session.courses),
          continuationExpiresAtMs: admission.continuationExpiresAtMs,
          error: "انتهت صلاحية موافقة التسجيل أو استُخدمت مسبقاً. يرجى إرسال طلب جديد للمحاضر.",
        };
      }
      if (msg.includes("ENROLLMENT_APPROVAL_REQUIRED")) {
        return {
          requiresFirstEnrollmentApproval: true,
          enrollmentStatus: "none" as const,
          courseTitle: extractCourseTitle(session.courses),
          continuationExpiresAtMs: admission.continuationExpiresAtMs,
        };
      }
      return { error: "تعذر تجهيز خطوة ربط الجهاز. حاول مرة أخرى." };
    }

    return {
      requiresWebAuthnRegistration: true,
      recoveryApproved: Boolean(approvedRecovery),
      enrollmentRequestId: regRow.enrollment_request_id
        ? String(regRow.enrollment_request_id)
        : null,
      enrollmentExpiresAtMs: latestEnrollReq?.expires_at
        ? new Date(latestEnrollReq.expires_at).getTime()
        : null,
      courseTitle: extractCourseTitle(session.courses),
      continuationExpiresAtMs: admission.continuationExpiresAtMs,
      webauthnRegistrationOptions: {
        challengeId: String(regRow.challenge_id),
        rp: { id: rpInfo.rpId, name: "Hadarni | حضّرني" },
        user: {
          id: computeWebAuthnUserHandle(student.id),
          name: studentCode,
          displayName: studentCode,
        },
        challenge: String(regRow.challenge),
        pubKeyCredParams: WEBAUTHN_ALGORITHMS.map((alg) => ({
          type: "public-key" as const,
          alg,
        })),
        timeoutMs: 90000,
      },
    };
  }

  let webauthnAuthOptions:
    | {
        challengeId: string;
        rpId: string;
        challenge: string;
        allowCredentials: Array<{
          id: string;
          type: "public-key";
          transports?: string[];
        }>;
        timeoutMs: number;
      }
    | undefined;

  if (activeCredential) {
    const rpInfo = resolveWebAuthnRpAndOrigin(await headers());
    if (!rpInfo) {
      return { error: "تعذر تحديد نطاق الخادم للتحقق من الجهاز." };
    }

    const candidateAuthChallenge = generateWebAuthnChallenge();
    const authExpiresAt = new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString();
    const { data: authRows, error: authChallengeErr } = await admin.rpc(
      "get_or_create_webauthn_challenge_atomic",
      {
        p_session_id: sessionId,
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
        p_flow: "authentication",
        p_challenge: candidateAuthChallenge,
        p_expires_at: authExpiresAt,
        p_force_new: Boolean(clientOpts?.forceRefresh),
      }
    );

    const authRow = Array.isArray(authRows) ? authRows[0] : authRows;
    if (authChallengeErr || !authRow?.challenge_id) {
      return { error: "تعذر تجهيز توثيق الجهاز. حاول مرة أخرى." };
    }

    webauthnAuthOptions = {
      challengeId: String(authRow.challenge_id),
      rpId: rpInfo.rpId,
      challenge: String(authRow.challenge),
      allowCredentials: [
        {
          id: String(activeCredential.credential_id),
          type: "public-key",
          transports: Array.isArray(activeCredential.transports)
            ? (activeCredential.transports as string[])
            : undefined,
        },
      ],
      timeoutMs: 60000,
    };
  }

  const nowMs = Date.now();
  const timing = getServerTimingMetadata(nowMs);
  const candidateExpiresAtIso = new Date(computeChallengeExpiryMs(nowMs)).toISOString();

  const { data: chRows, error: challengeError } = await admin.rpc(
    "get_or_create_attendance_challenge_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
      p_time_step: timing.step,
      p_qr_step: admission.qrStep,
      p_qr_token_hash: admission.qrTokenHash,
      p_expires_at: candidateExpiresAtIso,
      p_force_new: Boolean(clientOpts?.forceRefresh),
    }
  );

  const chRow = Array.isArray(chRows) ? chRows[0] : chRows;
  if (challengeError || !chRow?.challenge_id) {
    if (challengeError) {
      console.error("[getSessionOptions] Attendance challenge RPC error:", challengeError.message);
    }
    const errMsg = challengeError?.message ?? "";
    if (errMsg.includes("ALREADY_ATTENDED")) {
      return {
        status: "ALREADY_RECORDED" as const,
        alreadyAttended: true,
        message: ALREADY_RECORDED_MESSAGE,
      };
    }
    if (errMsg.includes("INSTRUCTOR_SUSPENDED") || errMsg.includes("SESSION_CLOSED")) {
      return { error: "الجلسة غير متاحة أو تم إغلاقها." };
    }
    if (errMsg.includes("QR_TOKEN_REPLAYED")) {
      return {
        requiresQrRescan: true,
        error: "تم استخدام رمز QR هذا مسبقاً. يرجى مسح الرمز المتجدد على الشاشة.",
      };
    }
    return { error: "حدث خطأ أثناء تجهيز التحقق. حاول مرة أخرى." };
  }

  if (chRow.conflict) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CHALLENGE_CONFLICT",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `CHALLENGE_CONFLICT:${String(chRow.challenge_id)}`,
      summary: `تم حماية التحدي قيد الإرسال للطالب (${studentCode}) من الاستبدال أثناء التحقق المتزامن.`,
      context: { challengeIdPrefix: String(chRow.challenge_id).slice(0, 8) },
    });
  } else if (!chRow.reused) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CHALLENGE_CREATED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `CHALLENGE_CREATED:${String(chRow.challenge_id)}`,
      skipBehavioralCorrelation: true,
      summary: `تم إصدار تحدي حضور جديد للطالب (${studentCode}).`,
      context: {
        timeStep: Number(chRow.time_step),
        admissionMode: admission.mode,
      },
    });
  }

  const effectiveTimeStep = Number(chRow.time_step);
  const options = generateDeterministicOptions(
    secretRow.secret_key,
    effectiveTimeStep,
    student.id,
    3
  );

  const challengeExpiresAtMs = new Date(chRow.expires_at).getTime();

  return {
    options,
    challengeId: String(chRow.challenge_id),
    courseTitle: extractCourseTitle(session.courses),
    remainingSeconds: timing.remainingSeconds,
    timing: {
      ...timing,
      challengeTimeStep: effectiveTimeStep,
      challengeExpiresAtMs,
      graceSeconds: CHALLENGE_POST_BOUNDARY_GRACE_MS / 1000,
    } satisfies AttendanceTimingMetadata,
    continuationExpiresAtMs: admission.continuationExpiresAtMs,
    webauthnAuthOptions,
    hasActiveWebAuthnCredential: Boolean(activeCredential),
    recoveryStatus: (latestRecovery?.status as string | undefined) ?? null,
    webauthnUnsupportedFallback:
      !activeCredential && clientOpts?.webAuthnSupported === false,
  };
}

/**
 * Lightweight status check while student waits for instructor approval on first WebAuthn
 * enrollment. Avoids exhausting `getSessionOptions` rate limits and detects approval cleanly.
 */
export async function checkFirstEnrollmentStatusAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken?: string | null
): Promise<
  | {
      ok: true;
      status: EnrollmentRequestStatus | "none";
      requestId: string | null;
      expiresAtMs: number | null;
      hasActiveCredential: boolean;
      recoveryApproved: boolean;
      requiresRecoveryAuthorization: boolean;
      continuationExpiresAtMs: number;
    }
  | {
      ok: false;
      error: string;
      alreadyAttended?: boolean;
      status?: "ALREADY_RECORDED";
      requiresQrRescan?: boolean;
      cooldownUntilMs?: number;
    }
> {
  if (!isValidUuid(sessionId)) {
    return { ok: false, error: "رابط الجلسة غير صالح." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return {
      ok: false,
      requiresQrRescan: true,
      error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { ok: false, error: "يرجى إدخال كود جامعي صحيح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { ok: false, error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  const admin = createAdminSupabaseClient();
  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    return { ok: false, error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return { ok: false, error: validity.ok ? "الجلسة غير متاحة." : validity.error };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { ok: false, error: "تعذر تهيئة رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { ok: false, error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }
  if (!student.is_active) {
    return { ok: false, error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  const pollAllowed = await enforceRateLimit(
    `enr_poll_stu:${sessionId}:${student.id}`,
    60,
    60
  );
  if (!pollAllowed) {
    return { ok: false, error: "طلبات فحص كثيرة جداً. يرجى الانتظار بضع ثوانٍ ثم المتابعة." };
  }

  if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
    return {
      ok: false,
      alreadyAttended: true,
      status: "ALREADY_RECORDED",
      error: ALREADY_RECORDED_MESSAGE,
    };
  }

  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        ok: false,
        alreadyAttended: true,
        status: "ALREADY_RECORDED",
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    return {
      ok: false,
      requiresQrRescan: admission.requiresQrRescan,
      error: admission.error,
    };
  }

  const [
    { data: activeCredential },
    { data: priorCredential },
    { data: recoveryRows },
    { data: enrollmentRequestRows },
  ] = await Promise.all([
    admin
      .from("student_webauthn_credentials")
      .select("id")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .is("revoked_at", null)
      .maybeSingle(),
    admin
      .from("student_webauthn_credentials")
      .select("id")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(1)
      .maybeSingle(),
    admin
      .from("passkey_recovery_requests")
      .select("id, status")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(10),
    admin
      .from("webauthn_enrollment_requests")
      .select("id, status, expires_at, consumed_at, created_at")
      .eq("session_id", sessionId)
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(10),
  ]);

  const approvedRecovery =
    Array.isArray(recoveryRows) &&
    recoveryRows.some((r) => r.status === "approved");
  const latestEnrollReq =
    Array.isArray(enrollmentRequestRows) && enrollmentRequestRows.length > 0
      ? [...enrollmentRequestRows].sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        )[0]
      : null;

  const nowMs = Date.now();
  let status: EnrollmentRequestStatus | "none" = "none";
  if (latestEnrollReq) {
    const expMs = latestEnrollReq.expires_at
      ? new Date(latestEnrollReq.expires_at).getTime()
      : null;
    if (
      (latestEnrollReq.status === "pending" || latestEnrollReq.status === "approved") &&
      expMs !== null &&
      expMs <= nowMs
    ) {
      status = "expired";
    } else {
      status = latestEnrollReq.status as EnrollmentRequestStatus;
    }
  }

  return {
    ok: true,
    status,
    requestId: latestEnrollReq?.id ? String(latestEnrollReq.id) : null,
    expiresAtMs: latestEnrollReq?.expires_at
      ? new Date(latestEnrollReq.expires_at).getTime()
      : null,
    hasActiveCredential: Boolean(activeCredential),
    recoveryApproved: approvedRecovery,
    requiresRecoveryAuthorization: Boolean(!activeCredential && priorCredential && !approvedRecovery),
    continuationExpiresAtMs: admission.continuationExpiresAtMs,
  };
}

/**
 * Creates a pending first-time WebAuthn enrollment approval request bound strictly
 * to (instructorId, sessionId, studentId). Requires valid QR admission or continuation.
 */
export async function requestFirstEnrollmentApprovalAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken?: string | null
): Promise<
  | {
      success: true;
      requestId: string;
      status: "pending" | "approved";
      expiresAtMs: number | null;
      message: string;
    }
  | {
      error: string;
      alreadyAttended?: boolean;
      status?: "ALREADY_RECORDED";
      requiresQrRescan?: boolean;
      requiresRecoveryAuthorization?: boolean;
    }
> {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return { requiresQrRescan: true, error: "رمز QR غير صالح." };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { error: "يرجى إدخال كود جامعي صحيح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  const deviceHash = await getOrCreateDeviceFingerprintHash();
  const rateAllowed =
    ipHash !== null
      ? await enforceRateLimit(`enr_ip:${ipHash}:${sessionId}`, 80, 300)
      : await enforceRateLimit(`enr_dev:${deviceHash}:${sessionId}`, 15, 300);
  if (!rateAllowed) {
    return { error: "محاولات كثيرة. يرجى الانتظار دقيقة." };
  }

  const admin = createAdminSupabaseClient();
  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    return { error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return { error: validity.ok ? "الجلسة غير متاحة." : validity.error };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { error: "تعذر التحقق من رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }
  if (!student.is_active) {
    return { error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  const stuRateAllowed = await enforceRateLimit(`enr_stu:${sessionId}:${student.id}`, 8, 300);
  if (!stuRateAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `تجاوز حد طلبات موافقة الربط الأول للطالب (${studentCode}).`,
      context: { scope: "requestFirstEnrollmentApprovalAction" },
    });
    return { error: "تم إرسال عدة طلبات متتالية. يرجى انتظار موافقة المحاضر." };
  }

  if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
    return {
      alreadyAttended: true,
      status: "ALREADY_RECORDED",
      error: ALREADY_RECORDED_MESSAGE,
    };
  }

  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        alreadyAttended: true,
        status: "ALREADY_RECORDED",
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    return { requiresQrRescan: admission.requiresQrRescan, error: admission.error };
  }

  const { data: reqRows, error: reqErr } = await admin.rpc(
    "request_first_enrollment_approval_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
    }
  );

  const reqRow = Array.isArray(reqRows) ? reqRows[0] : reqRows;
  if (reqErr || !reqRow?.request_id) {
    const msg = reqErr?.message ?? "";
    if (msg.includes("CREDENTIAL_ALREADY_BOUND")) {
      return { error: "هذا الطالب يمتلك مفتاح جهاز نشط بالفعل." };
    }
    if (msg.includes("RECOVERY_REQUIRED")) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "ENROLLMENT_DENIED",
        studentId: student.id,
        sessionId,
        courseId: session.course_id,
        dedupeKey: `ENROLLMENT_DENIED:RECOVERY_REQ:${sessionId}:${student.id}`,
        summary: `رفض طلب التسجيل الأول للطالب (${studentCode}) لوجود مفتاح سابق يتطلب مسار الاستعادة.`,
        context: { reason: "RECOVERY_REQUIRED" },
      });
      return {
        requiresRecoveryAuthorization: true,
        error: "يمتلك هذا الحساب مفتاحاً سابقاً ملغى؛ يرجى تقديم طلب استعادة بدلاً من التسجيل الأول.",
      };
    }
    if (msg.includes("RECOVERY_ALREADY_APPROVED")) {
      return {
        success: true,
        requestId: "",
        status: "approved",
        expiresAtMs: null,
        message: "طلب الاستعادة معتمد بالفعل؛ جاري المتابعة.",
      };
    }
    if (msg.includes("NOT_ENROLLED")) {
      return { error: "الطالب غير مقيد في هذه المادة." };
    }
    return { error: "تعذر إرسال طلب موافقة ربط الجهاز حالياً." };
  }

  if (reqRow.outcome === "CREATED") {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "ENROLLMENT_REQUESTED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `ENROLLMENT_REQUESTED:${String(reqRow.request_id)}`,
      summary: `طلب الطالب (${studentCode}) موافقة المحاضر لتسجيل مفتاح جهازه لأول مرة.`,
      context: { enrollmentRequestId: String(reqRow.request_id) },
    });
  }

  const isAlreadyApproved = reqRow.outcome === "ALREADY_APPROVED";
  return {
    success: true,
    requestId: String(reqRow.request_id),
    status: isAlreadyApproved ? "approved" : "pending",
    expiresAtMs: reqRow.expires_at ? new Date(reqRow.expires_at).getTime() : null,
    message: isAlreadyApproved
      ? "تمت موافقة المحاضر بالفعل. يمكنك إتمام ربط الجهاز الآن."
      : "تم إرسال طلب ربط الجهاز للمحاضر. يرجى الانتظار لحين اعتماد الطلب.",
  };
}

export async function registerStudentWebAuthnAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken: string | null | undefined,
  webauthnChallengeId: string,
  registrationResponse: WebAuthnRegistrationResponsePayload
): Promise<
  | { success: true }
  | {
      error: string;
      cooldownUntilMs?: number;
      requiresQrRescan?: boolean;
      alreadyAttended?: boolean;
      status?: "ALREADY_RECORDED";
    }
> {
  if (!isValidUuid(sessionId) || !isValidUuid(webauthnChallengeId)) {
    return { error: "بيانات تسجيل الجهاز غير صالحة." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return {
      requiresQrRescan: true,
      error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { error: "يرجى إدخال كود جامعي صحيح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  const deviceHash = await getOrCreateDeviceFingerprintHash();
  const actorKey =
    ipHash !== null
      ? hmacHash(`actor:${ipHash}:${deviceHash}`)
      : hmacHash(`actor:dev:${deviceHash}`);

  const rateAllowed =
    ipHash !== null
      ? await enforceRateLimit(`reg_ip:${ipHash}:${sessionId}`, 150, 60)
      : await enforceRateLimit(`reg_dev:${deviceHash}:${sessionId}`, 15, 60);
  if (!rateAllowed) {
    return { error: "محاولات كثيرة جداً. يرجى الانتظار دقيقة." };
  }

  const rpInfo = resolveWebAuthnRpAndOrigin(await headers());
  if (!rpInfo) {
    return { error: "تعذر التحقق من نطاق الخادم لتسجيل الجهاز." };
  }

  const admin = createAdminSupabaseClient();
  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    return { error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return { error: validity.ok ? "الجلسة غير متاحة." : validity.error };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { error: "تعذر تهيئة رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active, device_fingerprint")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }
  if (!student.is_active) {
    return { error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  const stuRateAllowed = await enforceRateLimit(`reg_stu:${sessionId}:${student.id}`, 10, 60);
  if (!stuRateAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `تم تجاوز حد محاولات تسجيل مفتاح WebAuthn للطالب (${studentCode}).`,
      context: { scope: "registerStudentWebAuthnAction" },
    });
    return { error: "محاولات كثيرة جداً. يرجى الانتظار دقيقة." };
  }

  if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
    return {
      alreadyAttended: true,
      status: "ALREADY_RECORDED",
      error: ALREADY_RECORDED_MESSAGE,
    };
  }

  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        alreadyAttended: true,
        status: "ALREADY_RECORDED",
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    return { requiresQrRescan: admission.requiresQrRescan, error: admission.error };
  }

  const [{ data: actorAttempt }, { data: studentCapAttempt }, { data: approvedRecovery }] =
    await Promise.all([
      admin
        .from("attendance_attempts")
        .select("fail_count, locked_until")
        .eq("session_id", sessionId)
        .eq("actor_key", actorKey)
        .maybeSingle(),
      admin
        .from("attendance_attempts")
        .select("fail_count, locked_until")
        .eq("session_id", sessionId)
        .eq("actor_key", `student_cap:${student.id}`)
        .maybeSingle(),
      admin
        .from("passkey_recovery_requests")
        .select("id")
        .eq("student_id", student.id)
        .eq("instructor_id", session.instructor_id)
        .eq("status", "approved")
        .limit(1)
        .maybeSingle(),
    ]);

  const activeCooldownMs = resolveActiveCooldownMs(
    actorAttempt?.locked_until,
    studentCapAttempt?.locked_until
  );
  if (activeCooldownMs > 0) {
    return { cooldownUntilMs: activeCooldownMs, error: "الواجهة مجمدة مؤقتاً. يرجى الانتظار." };
  }

  if (student.device_fingerprint && student.device_fingerprint !== deviceHash) {
    return { error: "تم التسجيل مسبقاً من جهاز مختلف. يرجى مراجعة المحاضر." };
  }

  const { data: consumedRows, error: consumeErr } = await admin.rpc(
    "consume_webauthn_challenge",
    {
      p_challenge_id: webauthnChallengeId,
      p_session_id: sessionId,
      p_student_id: student.id,
      p_flow: "registration",
    }
  );
  const consumed = Array.isArray(consumedRows) ? consumedRows[0] : consumedRows;
  if (consumeErr || !consumed?.challenge) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CHALLENGE_REPLAY_ATTEMPT",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `رفض تحدي تسجيل WebAuthn غير مصرح به أو منتهي أو مُعاد استخدامه للطالب (${studentCode}).`,
      context: { flow: "registration", challengeIdPrefix: webauthnChallengeId.slice(0, 8) },
    });
    return {
      error:
        "انتهت صلاحية طلب ربط الجهاز أو عدم وجود موافقة صالحة من المحاضر. يرجى تحديث الصفحة.",
    };
  }

  const verified = verifyWebAuthnRegistration({
    payload: registrationResponse,
    expectedChallenge: String(consumed.challenge),
    expectedOrigin: rpInfo.expectedOrigin,
    expectedRpId: rpInfo.rpId,
  });

  if (!verified.ok) {
    const cd = await recordFailureWithCooldown(admin, sessionId, actorKey, student.id);
    const eventType =
      verified.reason === "ATTESTATION_VALIDATION_FAILED"
        ? "ATTESTATION_VALIDATION_FAILED"
        : verified.reason === "RP_ID_MISMATCH" || verified.reason === "INVALID_CLIENT_DATA"
          ? "CHALLENGE_REPLAY_ATTEMPT"
          : "CREDENTIAL_AUTHENTICATION_FAILED";
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType,
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `فشل التحقق من تسجيل مفتاح WebAuthn للطالب (${studentCode}): ${verified.reason}.`,
      context: { flow: "registration", reason: verified.reason },
    });
    return {
      cooldownUntilMs: cd.cooldownUntilMs,
      error: "تعذر التحقق من بيانات مفتاح الجهاز. يرجى المحاولة مرة أخرى.",
    };
  }

  const credRateAllowed = await enforceRateLimit(
    `cred_reg:${hmacHash(verified.credentialId)}`,
    BEHAVIORAL_THRESHOLDS.PER_CREDENTIAL_RATE_MAX,
    BEHAVIORAL_THRESHOLDS.PER_CREDENTIAL_RATE_WINDOW_SECONDS
  );
  if (!credRateAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      credentialId: verified.credentialId,
      sessionId,
      courseId: session.course_id,
      summary: "تجاوز حد محاولات التسجيل لنفس مرجع مفتاح WebAuthn.",
      context: { scope: "per_credential_registration" },
    });
    return { error: "محاولات كثيرة جداً على هذا المفتاح. يرجى الانتظار دقيقة." };
  }

  const enrollmentRequestId = consumed.enrollment_request_id
    ? String(consumed.enrollment_request_id)
    : null;

  const { data: credRowId, error: registerErr } = await admin.rpc(
    "register_student_webauthn_credential_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
      p_credential_id: verified.credentialId,
      p_public_key_spki: verified.publicKeySpki,
      p_algorithm: verified.algorithm,
      p_sign_count: verified.signCount,
      p_transports: verified.transports.length > 0 ? verified.transports : null,
      p_aaguid: verified.aaguid,
      p_authenticator_attachment: verified.authenticatorAttachment,
      p_attestation_format: verified.attestationFormat,
      p_attestation_status: verified.attestationStatus,
      p_attestation_metadata: verified.attestationMetadata,
      p_backup_eligible: verified.backupEligible,
      p_backup_state: verified.backupState,
      p_user_verified: verified.userVerified,
      p_webauthn_challenge_id: webauthnChallengeId,
      p_enrollment_request_id: enrollmentRequestId,
    }
  );

  if (registerErr) {
    const msg = registerErr.message ?? "";
    if (msg.includes("CREDENTIAL_ALREADY_BOUND")) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "SUSPICIOUS_ATTENDANCE_ACTIVITY",
        studentId: student.id,
        credentialId: verified.credentialId,
        sessionId,
        courseId: session.course_id,
        summary: `محاولة تسجيل مفتاح إضافي لطالب (${studentCode}) لديه مفتاح نشط بالفعل.`,
        context: { reason: "CREDENTIAL_ALREADY_BOUND" },
      });
      return { error: "هذا الطالب لديه جهاز مربوط بالفعل. يرجى مراجعة المحاضر لإعادة الضبط." };
    }
    if (msg.includes("RECOVERY_REQUIRED")) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "ENROLLMENT_DENIED",
        studentId: student.id,
        credentialId: verified.credentialId,
        sessionId,
        courseId: session.course_id,
        summary: `منع استبدال مفتاح سابق لطالب (${studentCode}) عبر مسار التسجيل الأول.`,
        context: { reason: "RECOVERY_REQUIRED" },
      });
      return { error: "يتطلب استبدال المفتاح السابق طلب استعادة وموافقة المحاضر." };
    }
    if (
      msg.includes("ENROLLMENT_APPROVAL_EXPIRED") ||
      msg.includes("ENROLLMENT_APPROVAL_ALREADY_USED") ||
      msg.includes("ENROLLMENT_APPROVAL_MISMATCH") ||
      msg.includes("ENROLLMENT_APPROVAL_REQUIRED")
    ) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: msg.includes("EXPIRED") ? "ENROLLMENT_EXPIRED" : "ENROLLMENT_DENIED",
        studentId: student.id,
        credentialId: verified.credentialId,
        sessionId,
        courseId: session.course_id,
        summary: `رفض تسجيل مفتاح WebAuthn للطالب (${studentCode}): ${msg}.`,
        context: { reason: msg },
      });
      return {
        error: msg.includes("EXPIRED")
          ? "انتهت مهلة موافقة المحاضر. يرجى إرسال طلب موافقة جديد."
          : "يلزم الحصول على موافقة المحاضر النشطة لتسجيل هذا الجهاز في الجلسة.",
      };
    }
    if (msg.includes("CREDENTIAL_SESSION_CONFLICT") || msg.includes("CREDENTIAL_ID_CONFLICT")) {
      const { data: conflictingOwner } = await admin
        .from("student_webauthn_credentials")
        .select("id, student_id")
        .eq("instructor_id", session.instructor_id)
        .eq("credential_id", verified.credentialId)
        .is("revoked_at", null)
        .maybeSingle();

      const cd = await recordFailureWithCooldown(admin, sessionId, actorKey, student.id);
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: msg.includes("CREDENTIAL_SESSION_CONFLICT")
          ? "SESSION_LOCK_VIOLATION"
          : "MULTI_IDENTITY_ATTEMPT",
        studentId: student.id,
        credentialRowId: conflictingOwner?.id ? String(conflictingOwner.id) : null,
        credentialId: verified.credentialId,
        sessionId,
        courseId: session.course_id,
        confirmedCrossStudentMismatch: true,
        summary: `تم منع ربط مفتاح جهاز مسجل مسبقاً بهوية الطالب (${studentCode}) في نفس المساحة التعليمية.`,
        context: {
          conflictReason: msg.includes("CREDENTIAL_SESSION_CONFLICT")
            ? "CREDENTIAL_SESSION_CONFLICT"
            : "CREDENTIAL_ID_CONFLICT",
          ownerStudentIdInWorkspace: conflictingOwner?.student_id ?? null,
        },
      });
      return {
        cooldownUntilMs: cd.cooldownUntilMs,
        error: "هذا المفتاح مسجل بالفعل لطالب آخر ولا يمكن مشاركته.",
      };
    }
    if (msg.includes("NOT_ENROLLED")) {
      return { error: "الطالب غير مقيد في هذه المادة." };
    }
    return { error: "تعذر حفظ مفتاح الجهاز. حاول مرة أخرى." };
  }

  const resolvedCredRowId = credRowId ? String(credRowId) : null;
  await recordSecurityEventWithIntelligence({
    admin,
    instructorId: session.instructor_id,
    eventType: approvedRecovery?.id ? "CREDENTIAL_REBOUND" : "CREDENTIAL_REGISTERED",
    studentId: student.id,
    credentialRowId: resolvedCredRowId,
    credentialId: verified.credentialId,
    sessionId,
    courseId: session.course_id,
    recoveryRequestId: approvedRecovery?.id ? String(approvedRecovery.id) : null,
    summary: approvedRecovery?.id
      ? `تمت إعادة ربط مفتاح WebAuthn جديد للطالب (${studentCode}) بعد موافقة الاستعادة.`
      : `تم تسجيل مفتاح WebAuthn الأول للطالب (${studentCode}) بعد موافقة المحاضر.`,
    context: {
      attestationStatus: verified.attestationStatus,
      attestationFormat: verified.attestationFormat,
      backupEligible: verified.backupEligible,
      backupState: verified.backupState,
      userVerified: verified.userVerified,
      authenticatorAttachment: verified.authenticatorAttachment,
      enrollmentRequestId,
    },
  });

  if (
    verified.attestationStatus === "unavailable" ||
    verified.attestationStatus === "unsupported_format" ||
    verified.attestationStatus === "unverified" ||
    verified.attestationStatus === "self_attested_x5c"
  ) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "ATTESTATION_UNAVAILABLE",
      studentId: student.id,
      credentialRowId: resolvedCredRowId,
      credentialId: verified.credentialId,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `ATTESTATION_UNAVAILABLE:${sessionId}:${verified.attestationStatus}`,
      summary: `تصنيف شهادة العتاد (${verified.attestationStatus}) للطالب (${studentCode}).`,
      context: {
        attestationFormat: verified.attestationFormat,
        attestationStatus: verified.attestationStatus,
        backupEligible: verified.backupEligible,
        validationNote: verified.attestationMetadata.validationNote,
      },
    });
  }

  return { success: true };
}

export async function submitAttendance(
  sessionId: string,
  rawStudentCode: string,
  rawOtp: string,
  challengeId: string,
  rawQrToken?: string | null,
  webauthnAssertion?: {
    challengeId: string;
    response: WebAuthnAuthenticationResponsePayload;
  } | null
) {
  if (!isValidUuid(sessionId) || !isValidUuid(challengeId)) {
    return { success: false, error: "بيانات الجلسة أو التحقق غير صالحة." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return {
      success: false,
      requiresQrRescan: true,
      error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { success: false, error: "الكود الجامعي غير صالح." };
  }

  if (!isValidOtp(rawOtp)) {
    return { success: false, error: "صيغة رمز التحقق غير صالحة." };
  }
  const selectedOtp = rawOtp.trim();

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return {
      success: false,
      error: "تعذر التحقق من اتصال الشبكة الآمن.",
    };
  }

  const deviceHash = await getOrCreateDeviceFingerprintHash();
  const actorKey =
    ipHash !== null
      ? hmacHash(`actor:${ipHash}:${deviceHash}`)
      : hmacHash(`actor:dev:${deviceHash}`);

  const rateAllowed =
    ipHash !== null
      ? await enforceRateLimit(`sub_ip:${ipHash}:${sessionId}`, 300, 60)
      : await enforceRateLimit(`sub_dev:${deviceHash}:${sessionId}`, 20, 60);
  if (!rateAllowed) {
    return {
      success: false,
      error: "محاولات كثيرة متتالية. يرجى الانتظار دقيقة.",
    };
  }

  const admin = createAdminSupabaseClient();

  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    console.error("[submitAttendance] Session lookup failed:", sessionError.message);
    return { success: false, error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return {
      success: false,
      error: validity.ok ? "الجلسة غير متاحة." : validity.error,
    };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { success: false, error: "تعذر التحقق من رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { success: false, error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }

  if (!student.is_active) {
    return { success: false, error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  const studentAllowed = await enforceRateLimit(
    `sub_stu:${sessionId}:${student.id}`,
    10,
    60
  );
  if (!studentAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      credentialId: webauthnAssertion?.response?.id ?? null,
      sessionId,
      courseId: session.course_id,
      summary: `تجاوز حد محاولات إرسال الحضور للطالب (${studentCode}).`,
      context: { scope: "submitAttendance_student" },
    });
    return {
      success: false,
      error: "محاولات كثيرة متتالية. يرجى الانتظار دقيقة.",
    };
  }

  if (webauthnAssertion?.response?.id) {
    const credSubAllowed = await enforceRateLimit(
      `cred_sub:${hmacHash(webauthnAssertion.response.id)}`,
      BEHAVIORAL_THRESHOLDS.PER_CREDENTIAL_RATE_MAX,
      BEHAVIORAL_THRESHOLDS.PER_CREDENTIAL_RATE_WINDOW_SECONDS
    );
    if (!credSubAllowed) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "RATE_LIMIT_TRIGGERED",
        studentId: student.id,
        credentialId: webauthnAssertion.response.id,
        sessionId,
        courseId: session.course_id,
        summary: "تجاوز حد محاولات التحقق المسموح به لنفس مرجع مفتاح WebAuthn.",
        context: { scope: "submitAttendance_credential" },
      });
      return {
        success: false,
        error: "محاولات كثيرة متتالية على هذا المفتاح. يرجى الانتظار دقيقة.",
      };
    }
  }

  const [
    { data: actorAttempt },
    { data: studentCapAttempt },
    { data: activeCredential },
    { data: existingAttendance },
  ] = await Promise.all([
    admin
      .from("attendance_attempts")
      .select("fail_count, locked_until")
      .eq("session_id", sessionId)
      .eq("actor_key", actorKey)
      .maybeSingle(),
    admin
      .from("attendance_attempts")
      .select("fail_count, locked_until")
      .eq("session_id", sessionId)
      .eq("actor_key", `student_cap:${student.id}`)
      .maybeSingle(),
    admin
      .from("student_webauthn_credentials")
      .select("id, credential_id, public_key_spki")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .is("revoked_at", null)
      .maybeSingle(),
    admin
      .from("attendance")
      .select("id")
      .eq("session_id", sessionId)
      .eq("student_id", student.id)
      .maybeSingle(),
  ]);

  const activeCooldownMs = resolveActiveCooldownMs(
    actorAttempt?.locked_until,
    studentCapAttempt?.locked_until
  );
  if (activeCooldownMs > 0) {
    return {
      success: false,
      cooldownUntilMs: activeCooldownMs,
      error: "الواجهة مجمدة مؤقتاً. يرجى الانتظار.",
    };
  }

  // Idempotent protection against concurrent double-submit / retry after attendance already saved
  if (existingAttendance) {
    return {
      success: false,
      status: "ALREADY_RECORDED" as const,
      alreadyAttended: true,
      error: ALREADY_RECORDED_MESSAGE,
    };
  }

  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        success: false,
        status: "ALREADY_RECORDED" as const,
        alreadyAttended: true,
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    return {
      success: false,
      requiresQrRescan: admission.requiresQrRescan,
      error: admission.error,
    };
  }

  // Protect the attendance challenge from concurrent polling invalidation while verifying WebAuthn
  await admin.rpc("mark_attendance_challenge_in_flight", {
    p_challenge_id: challengeId,
    p_session_id: sessionId,
    p_student_id: student.id,
    p_in_flight: true,
  });

  const clearInFlight = async () => {
    await admin.rpc("mark_attendance_challenge_in_flight", {
      p_challenge_id: challengeId,
      p_session_id: sessionId,
      p_student_id: student.id,
      p_in_flight: false,
    });
  };

  let verifiedCredRowId: string | null = null;
  let verifiedCredId: string | null = null;

  if (activeCredential) {
    verifiedCredRowId = activeCredential.id ? String(activeCredential.id) : null;
    verifiedCredId = String(activeCredential.credential_id);

    if (!webauthnAssertion || !isValidUuid(webauthnAssertion.challengeId)) {
      await clearInFlight();
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "SUSPICIOUS_ATTENDANCE_ACTIVITY",
        studentId: student.id,
        credentialRowId: verifiedCredRowId,
        credentialId: verifiedCredId,
        sessionId,
        courseId: session.course_id,
        summary: `محاولة إرسال حضور بدون توقيع WebAuthn المطلوب للطالب (${studentCode}).`,
        context: { reason: "MISSING_WEBAUTHN_ASSERTION" },
      });
      return {
        success: false,
        needsRefresh: true,
        error: "يتطلب تسجيل الحضور توثيق الجهاز المسجل (WebAuthn).",
      };
    }

    const rpInfo = resolveWebAuthnRpAndOrigin(await headers());
    if (!rpInfo) {
      await clearInFlight();
      return { success: false, error: "تعذر التحقق من نطاق الخادم لتوثيق الجهاز." };
    }

    const { data: consumedAuthRows, error: consumeAuthErr } = await admin.rpc(
      "consume_webauthn_challenge",
      {
        p_challenge_id: webauthnAssertion.challengeId,
        p_session_id: sessionId,
        p_student_id: student.id,
        p_flow: "authentication",
      }
    );
    const consumedAuth = Array.isArray(consumedAuthRows) ? consumedAuthRows[0] : consumedAuthRows;
    if (consumeAuthErr || !consumedAuth?.challenge) {
      await clearInFlight();
      if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
        await Promise.all([
          admin.rpc("revoke_student_session_authorization_atomic", {
            p_session_id: sessionId,
            p_student_id: student.id,
            p_reason: "already_attended",
          }),
          clearContinuationCookie(sessionId, student.id),
        ]);
        return {
          success: false,
          status: "ALREADY_RECORDED" as const,
          alreadyAttended: true,
          error: ALREADY_RECORDED_MESSAGE,
        };
      }
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "CHALLENGE_REPLAY_ATTEMPT",
        studentId: student.id,
        credentialRowId: verifiedCredRowId,
        credentialId: webauthnAssertion.response?.id ?? verifiedCredId,
        sessionId,
        courseId: session.course_id,
        summary: `محاولة إعادة استخدام أو انتهاء تحدي توثيق الجهاز للطالب (${studentCode}).`,
        context: { flow: "authentication", challengeIdPrefix: webauthnAssertion.challengeId.slice(0, 8) },
      });
      return {
        success: false,
        needsRefresh: true,
        error: "انتهت صلاحية تحدي توثيق الجهاز. جاري تحديث التحدي.",
      };
    }

    const authVerify = verifyWebAuthnAuthentication({
      payload: webauthnAssertion.response,
      expectedChallenge: String(consumedAuth.challenge),
      expectedOrigin: rpInfo.expectedOrigin,
      expectedRpId: rpInfo.rpId,
      expectedCredentialId: verifiedCredId,
      publicKeySpki: String(activeCredential.public_key_spki),
    });

    if (!authVerify.ok) {
      await clearInFlight();
      const cd = await recordFailureWithCooldown(admin, sessionId, actorKey, student.id);
      await admin.rpc("mark_webauthn_credential_auth_failed", {
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
      });

      const presentedCredId =
        typeof webauthnAssertion.response?.id === "string"
          ? webauthnAssertion.response.id
          : null;

      if (authVerify.reason === "CREDENTIAL_MISMATCH" && presentedCredId) {
        const { data: presentedOwner } = await admin
          .from("student_webauthn_credentials")
          .select("id, student_id, public_key_spki")
          .eq("instructor_id", session.instructor_id)
          .eq("credential_id", presentedCredId)
          .is("revoked_at", null)
          .maybeSingle();

        let confirmedSignatureFromOtherStudent = false;
        if (presentedOwner?.public_key_spki) {
          const crossCheck = verifyWebAuthnAuthentication({
            payload: webauthnAssertion.response,
            expectedChallenge: String(consumedAuth.challenge),
            expectedOrigin: rpInfo.expectedOrigin,
            expectedRpId: rpInfo.rpId,
            expectedCredentialId: presentedCredId,
            publicKeySpki: String(presentedOwner.public_key_spki),
          });
          confirmedSignatureFromOtherStudent = crossCheck.ok;
        }

        await recordSecurityEventWithIntelligence({
          admin,
          instructorId: session.instructor_id,
          eventType: "CREDENTIAL_IDENTITY_MISMATCH",
          studentId: student.id,
          credentialRowId: presentedOwner?.id ? String(presentedOwner.id) : verifiedCredRowId,
          credentialId: presentedCredId,
          sessionId,
          courseId: session.course_id,
          confirmedCrossStudentMismatch: Boolean(presentedOwner),
          summary: `رفض توقيع بمفتاح جهاز لا يعود للطالب (${studentCode})${
            presentedOwner ? " — المفتاح مملوك لطالب آخر في نفس المساحة" : ""
          }.`,
          context: {
            reason: authVerify.reason,
            presentedOwnerStudentId: presentedOwner?.student_id ?? null,
            confirmedSignatureFromOtherStudent,
          },
        });
      } else if (
        authVerify.reason === "RP_ID_MISMATCH" ||
        authVerify.reason === "INVALID_CLIENT_DATA"
      ) {
        await recordSecurityEventWithIntelligence({
          admin,
          instructorId: session.instructor_id,
          eventType: "CHALLENGE_REPLAY_ATTEMPT",
          studentId: student.id,
          credentialRowId: verifiedCredRowId,
          credentialId: verifiedCredId,
          sessionId,
          courseId: session.course_id,
          summary: `تم رصد عدم تطابق النطاق أو تحدي العميل أثناء التوثيق للطالب (${studentCode}).`,
          context: { reason: authVerify.reason },
        });
      } else {
        await recordSecurityEventWithIntelligence({
          admin,
          instructorId: session.instructor_id,
          eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
          studentId: student.id,
          credentialRowId: verifiedCredRowId,
          credentialId: verifiedCredId,
          sessionId,
          courseId: session.course_id,
          summary: `فشل التحقق التشفيري من مفتاح الجهاز للطالب (${studentCode}): ${authVerify.reason}.`,
          context: { reason: authVerify.reason },
        });
      }

      return {
        success: false,
        cooldownUntilMs: cd.cooldownUntilMs,
        error: `تعذر التحقق من مفتاح الجهاز (${cd.waitSeconds} ثانية). يرجى استخدام الجهاز المسجل.`,
      };
    }

    const { data: lockStatus, error: lockErr } = await admin.rpc(
      "verify_webauthn_sign_count_and_session_lock",
      {
        p_session_id: sessionId,
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
        p_credential_id: authVerify.credentialId,
        p_new_sign_count: authVerify.signCount,
      }
    );

    if (lockErr || lockStatus !== "VERIFIED") {
      await clearInFlight();
      const cd = await recordFailureWithCooldown(admin, sessionId, actorKey, student.id);
      await admin.rpc("mark_webauthn_credential_auth_failed", {
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
      });

      const eventType =
        lockStatus === "CREDENTIAL_SESSION_MISMATCH"
          ? "SESSION_LOCK_VIOLATION"
          : lockStatus === "CLONED_CREDENTIAL_SUSPECTED"
            ? "CREDENTIAL_AUTHENTICATION_FAILED"
            : "CREDENTIAL_IDENTITY_MISMATCH";

      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType,
        studentId: student.id,
        credentialRowId: verifiedCredRowId,
        credentialId: authVerify.credentialId,
        sessionId,
        courseId: session.course_id,
        signCountAnomaly: lockStatus === "CLONED_CREDENTIAL_SUSPECTED",
        confirmedCrossStudentMismatch: lockStatus === "CREDENTIAL_SESSION_MISMATCH",
        summary: `فشل قفل الجلسة أو عداد الأمان للمفتاح للطالب (${studentCode}): ${String(lockStatus ?? lockErr?.message ?? "UNKNOWN")}.`,
        context: { lockStatus: lockStatus ?? "RPC_ERROR", signCount: authVerify.signCount },
      });

      const msg =
        lockStatus === "CREDENTIAL_SESSION_MISMATCH"
          ? "لا يمكن استخدام نفس مفتاح الجهاز لأكثر من طالب في نفس الجلسة."
          : lockStatus === "CLONED_CREDENTIAL_SUSPECTED"
            ? "تم رصد عدم تطابق عداد الأمان للمفتاح. يرجى مراجعة المحاضر."
            : "بيانات مفتاح الجهاز غير متطابقة مع الطالب.";
      return {
        success: false,
        cooldownUntilMs: cd.cooldownUntilMs,
        error: msg,
      };
    }

    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CREDENTIAL_AUTHENTICATED",
      studentId: student.id,
      credentialRowId: verifiedCredRowId,
      credentialId: authVerify.credentialId,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `CREDENTIAL_AUTHENTICATED:${sessionId}`,
      skipBehavioralCorrelation: true,
      summary: `توثيق جهاز WebAuthn بنجاح للطالب (${studentCode}).`,
      context: {
        signCount: authVerify.signCount,
        userVerified: authVerify.userVerified,
        backupEligible: authVerify.backupEligible,
        backupState: authVerify.backupState,
      },
    });
  } else if (webauthnAssertion) {
    await clearInFlight();
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "SUSPICIOUS_ATTENDANCE_ACTIVITY",
      studentId: student.id,
      credentialId: webauthnAssertion.response?.id ?? null,
      sessionId,
      courseId: session.course_id,
      summary: `إرسال توقيع WebAuthn لطالب (${studentCode}) لا يمتلك مفتاحاً مسجلاً.`,
      context: { reason: "UNBOUND_STUDENT_SENT_ASSERTION" },
    });
    return {
      success: false,
      needsRefresh: true,
      error: "لا يوجد مفتاح جهاز مربوط لهذا الحساب بعد. يرجى تحديث الصفحة.",
    };
  }

  // 4. Atomically consume single-use challenge (45s max TTL, <=15s grace, bound to session + student)
  const { data: consumedRows, error: consumeError } = await admin.rpc(
    "consume_attendance_challenge",
    {
      p_challenge_id: challengeId,
      p_session_id: sessionId,
      p_student_id: student.id,
    }
  );

  const consumed = Array.isArray(consumedRows) ? consumedRows[0] : consumedRows;
  const qrMismatch =
    Boolean(consumed) &&
    (admission.mode === "continuation"
      ? Number(consumed.qr_step) !== admission.qrStep
      : Number(consumed.qr_step) > admission.qrStep ||
        admission.qrStep - Number(consumed.qr_step) > 1);

  if (consumeError || !consumed || qrMismatch) {
    if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
      await Promise.all([
        admin.rpc("revoke_student_session_authorization_atomic", {
          p_session_id: sessionId,
          p_student_id: student.id,
          p_reason: "already_attended",
        }),
        clearContinuationCookie(sessionId, student.id),
      ]);
      return {
        success: false,
        status: "ALREADY_RECORDED" as const,
        alreadyAttended: true,
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CHALLENGE_REPLAY_ATTEMPT",
      studentId: student.id,
      credentialRowId: verifiedCredRowId,
      credentialId: verifiedCredId,
      sessionId,
      courseId: session.course_id,
      summary: `تحدي OTP غير صالح أو مُعاد استخدامه أو انتهت صلاحيته للطالب (${studentCode}).`,
      context: {
        qrMismatch,
        otpChallengePrefix: challengeId.slice(0, 8),
      },
    });
    return {
      success: false,
      needsRefresh: true,
      error: "انتهت صلاحية الرمز أو تم استخدامه مسبقاً. جاري تحديث الخيارات.",
    };
  }

  // 5. Server-side TOTP verification strictly bound to exact issued time_step & bounded grace
  const nowMs = Date.now();
  const challengeExpiresAtMs = consumed.expires_at
    ? new Date(consumed.expires_at).getTime()
    : undefined;
  const isValid = validateTOTPForChallenge(
    secretRow.secret_key,
    selectedOtp,
    Number(consumed.time_step),
    nowMs,
    challengeExpiresAtMs
  );

  if (!isValid) {
    const expiredAtVerify =
      typeof challengeExpiresAtMs === "number" && nowMs > challengeExpiresAtMs;
    if (expiredAtVerify) {
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "CHALLENGE_EXPIRED",
        studentId: student.id,
        credentialRowId: verifiedCredRowId,
        credentialId: verifiedCredId,
        sessionId,
        courseId: session.course_id,
        dedupeKey: `CHALLENGE_EXPIRED:${challengeId}`,
        summary: `انتهت صلاحية التحدي أثناء التوثيق للطالب (${studentCode}) وتم طلب التحديث.`,
        context: { challengeIdPrefix: challengeId.slice(0, 8) },
      });
      return {
        success: false,
        needsRefresh: true,
        error: "انتهت صلاحية التحدي أثناء التحقق. جاري تحديث الخيارات تلقائياً.",
      };
    }

    const cd = await recordFailureWithCooldown(admin, sessionId, actorKey, student.id);
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CREDENTIAL_AUTHENTICATION_FAILED",
      studentId: student.id,
      credentialRowId: verifiedCredRowId,
      credentialId: verifiedCredId,
      sessionId,
      courseId: session.course_id,
      dedupeKey: `WRONG_OTP:${sessionId}:${student.id}`,
      summary: `اختيار رمز تحقق (OTP) غير صحيح للطالب (${studentCode}).`,
      context: { reason: "WRONG_OTP" },
    });

    return {
      success: false,
      isWrongOTP: true,
      cooldownUntilMs: cd.cooldownUntilMs,
      error: `الرمز غير صحيح. تم تجميد المحاولة لمدة ${cd.waitSeconds} ثانية.`,
    };
  }

  // 6. Finalize attendance atomically
  const { data: outcome, error: finalizeError } = await admin.rpc(
    "finalize_student_attendance_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
      p_challenge_id: challengeId,
      p_device_hash: deviceHash,
      p_max_session_age_hours: MAX_SESSION_AGE_HOURS,
    }
  );

  if (finalizeError) {
    console.error("[submitAttendance] Finalize RPC error:", finalizeError.message);
    return { success: false, error: "حدث خطأ أثناء تسجيل الحضور." };
  }

  switch (outcome) {
    case "RECORDED":
      await Promise.all([
        admin.rpc("revoke_student_session_authorization_atomic", {
          p_session_id: sessionId,
          p_student_id: student.id,
          p_reason: "attendance_recorded",
        }),
        clearContinuationCookie(sessionId, student.id),
        recordSecurityEventWithIntelligence({
          admin,
          instructorId: session.instructor_id,
          eventType: "CHALLENGE_CONSUMED",
          studentId: student.id,
          credentialRowId: verifiedCredRowId,
          credentialId: verifiedCredId,
          sessionId,
          courseId: session.course_id,
          dedupeKey: `CHALLENGE_CONSUMED:${challengeId}`,
          skipBehavioralCorrelation: true,
          summary: `تم استهلاك تحدي الحضور وتسجيل حضور الطالب (${studentCode}).`,
          context: { admissionMode: admission.mode },
        }),
      ]);
      return { success: true, status: "RECORDED" as const };
    case "ALREADY_ATTENDED":
      await Promise.all([
        admin.rpc("revoke_student_session_authorization_atomic", {
          p_session_id: sessionId,
          p_student_id: student.id,
          p_reason: "already_attended",
        }),
        clearContinuationCookie(sessionId, student.id),
      ]);
      return {
        success: false,
        status: "ALREADY_RECORDED" as const,
        alreadyAttended: true,
        error: ALREADY_RECORDED_MESSAGE,
      };
    case "DEVICE_MISMATCH":
      return {
        success: false,
        error: "تم التسجيل مسبقاً من جهاز مختلف. يرجى المراجعة.",
      };
    case "STUDENT_INACTIVE":
      return {
        success: false,
        error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر.",
      };
    case "NOT_ENROLLED":
      return {
        success: false,
        error: "الطالب غير مقيد في هذه المادة.",
      };
    case "INSTRUCTOR_SUSPENDED":
    case "SESSION_CLOSED":
      return { success: false, error: "الجلسة مغلقة أو تم إيقافها." };
    case "CHALLENGE_INVALID":
      return {
        success: false,
        needsRefresh: true,
        error: "انتهت صلاحية التحدي. جاري تحديث الخيارات.",
      };
    default:
      return { success: false, error: "حدث خطأ أثناء تسجيل الحضور." };
  }
}

export async function requestStudentRecoveryAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken: string | null | undefined,
  rawCategory: string,
  rawReason: string
): Promise<
  | { success: true; requestId: string; message: string }
  | {
      error: string;
      requiresQrRescan?: boolean;
      alreadyAttended?: boolean;
      status?: "ALREADY_RECORDED";
    }
> {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  const trimmedQrToken = typeof rawQrToken === "string" ? rawQrToken.trim() : "";
  if (
    trimmedQrToken &&
    (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken))
  ) {
    return { requiresQrRescan: true, error: "رمز QR غير صالح لتقديم طلب الاستعادة." };
  }

  const studentCode = normalizeStudentCode(rawStudentCode);
  if (!isValidStudentCode(studentCode)) {
    return { error: "يرجى إدخال كود جامعي صحيح." };
  }

  const category = sanitizeRecoveryCategory(rawCategory);
  if (!category) {
    return { error: "يرجى اختيار سبب الاستعادة بشكل صحيح." };
  }

  const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (cleanReason.length < 5 || cleanReason.length > 500) {
    return { error: "يرجى كتابة توضيح واضح للسبب (من 5 إلى 500 حرف)." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  const deviceHash = await getOrCreateDeviceFingerprintHash();
  const rateAllowed =
    ipHash !== null
      ? await enforceRateLimit(`rec_ip:${ipHash}:${sessionId}`, 40, 300)
      : await enforceRateLimit(`rec_dev:${deviceHash}:${sessionId}`, 10, 300);
  if (!rateAllowed) {
    return { error: "محاولات كثيرة لتقديم طلب الاستعادة. يرجى الانتظار." };
  }

  const admin = createAdminSupabaseClient();
  const [{ session, instructorStatus, sessionError }, { data: secretRow }] =
    await Promise.all([
      fetchSessionWithInstructorStatus(admin, sessionId),
      admin
        .from("session_secrets")
        .select("secret_key, instructor_id")
        .eq("session_id", sessionId)
        .maybeSingle(),
    ]);

  if (sessionError) {
    return { error: "تعذر التحقق من حالة الجلسة حالياً." };
  }

  const validity = evaluateSessionValidity(session, instructorStatus);
  if (!validity.ok || !session) {
    return { error: validity.ok ? "الجلسة غير متاحة." : validity.error };
  }

  if (!secretRow?.secret_key || secretRow.instructor_id !== session.instructor_id) {
    return { error: "تعذر التحقق من رمز الجلسة." };
  }

  const { data: student } = await admin
    .from("students")
    .select("id, is_active")
    .eq("instructor_id", session.instructor_id)
    .eq("student_code", studentCode)
    .maybeSingle();

  if (!student) {
    return { error: "الكود الجامعي غير مسجل لدى محاضر هذه المادة." };
  }
  if (!student.is_active) {
    return { error: "حساب الطالب غير نشط. يرجى مراجعة المحاضر." };
  }

  if (await hasExistingAttendanceRecord(admin, sessionId, student.id)) {
    return {
      alreadyAttended: true,
      status: "ALREADY_RECORDED",
      error: ALREADY_RECORDED_MESSAGE,
    };
  }

  const admission = await resolveStudentAdmissionOrContinuation({
    admin,
    sessionId,
    courseId: session.course_id,
    instructorId: session.instructor_id,
    secretKey: secretRow.secret_key,
    studentId: student.id,
    studentCode,
    rawQrToken,
  });

  if (!admission.ok) {
    if (admission.alreadyAttended) {
      return {
        alreadyAttended: true,
        status: "ALREADY_RECORDED",
        error: ALREADY_RECORDED_MESSAGE,
      };
    }
    return { requiresQrRescan: admission.requiresQrRescan, error: admission.error };
  }

  const stuRateAllowed = await enforceRateLimit(`rec_stu:${student.id}`, 3, 86400);
  if (!stuRateAllowed) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "RATE_LIMIT_TRIGGERED",
      studentId: student.id,
      sessionId,
      courseId: session.course_id,
      summary: `تجاوز الحد اليومي لطلبات استعادة مفتاح الجهاز للطالب (${studentCode}).`,
      context: { scope: "passkey_recovery_student_24h" },
    });
    return { error: "تم تجاوز الحد الأقصى لطلبات الاستعادة اليومية. يرجى مراجعة المحاضر مباشرة." };
  }

  const { data: reqId, error: recErr } = await admin.rpc(
    "create_passkey_recovery_request_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
      p_category: category,
      p_reason: cleanReason,
    }
  );

  if (recErr || !reqId) {
    const msg = recErr?.message ?? "";
    if (msg.includes("RECOVERY_REQUEST_ALREADY_PENDING")) {
      return {
        error: "يوجد طلب استعادة قيد المراجعة بالفعل. يرجى إبلاغ المحاضر للتحقق من هويتك والموافقة عليه.",
      };
    }
    if (msg.includes("NOT_ENROLLED")) {
      return { error: "الطالب غير مقيد في هذه المادة." };
    }
    return { error: "تعذر إرسال طلب الاستعادة حالياً." };
  }

  const recoveryRequestId = String(reqId);
  await recordSecurityEventWithIntelligence({
    admin,
    instructorId: session.instructor_id,
    eventType: "RECOVERY_REQUESTED",
    studentId: student.id,
    sessionId,
    courseId: session.course_id,
    recoveryRequestId,
    summary: `طلب الطالب (${studentCode}) استعادة/إعادة ربط مفتاح الجهاز (${category}).`,
    context: {
      category,
      noteLength: cleanReason.length,
    },
  });

  return {
    success: true,
    requestId: recoveryRequestId,
    message:
      "تم إرسال طلب استعادة مفتاح الجهاز للمحاضر بنجاح. لن يتم مسح المفتاح القديم إلا بعد تحقق المحاضر من هويتك والموافقة على الطلب.",
  };
}
