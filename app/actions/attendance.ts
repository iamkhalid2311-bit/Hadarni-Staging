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
  enforceRateLimit,
  getClientIpHash,
  getOrCreateDeviceFingerprintHash,
  hmacHash,
  isStrictTrustedProxyEnabled,
  isValidOtp,
  isValidQrTokenFormat,
  isValidStudentCode,
  isValidUuid,
  normalizeStudentCode,
} from "@/lib/security";
import {
  generateDeterministicOptions,
  getCurrentTimeStep,
  getRemainingSecondsInStep,
  parseQrTokenStep,
  validateTOTPForChallenge,
  verifyQrToken,
} from "@/lib/totp";

const MAX_SESSION_AGE_HOURS = 12;
const MAX_SESSION_AGE_MS = MAX_SESSION_AGE_HOURS * 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 10 * 1000;
const CHALLENGE_TTL_MS = 40 * 1000;
const COOLDOWN_SECONDS = 30;
const EXTENDED_COOLDOWN_AFTER = 5;
const EXTENDED_COOLDOWN_SECONDS = 120;
const ATTEMPT_DECAY_SECONDS = 600;
const WEBAUTHN_CHALLENGE_TTL_MS = 120 * 1000;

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

export async function getSessionMetadata(sessionId: string) {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  const ipHash = await getClientIpHash();
  if (ipHash === null && isStrictTrustedProxyEnabled()) {
    return { error: "تعذر التحقق من اتصال الشبكة الآمن." };
  }

  if (ipHash !== null) {
    // Generous per-IP limit so 300+ students sharing university NAT are not blocked
    const allowed = await enforceRateLimit(`meta:${ipHash}:${sessionId}`, 300, 60);
    if (!allowed) {
      return { error: "تم تجاوز حد الطلبات المسموح. يرجى الانتظار قليلاً." };
    }
  } else {
    // Cookie-scoped fallback (`actor:dev:${deviceHash}`) prevents spoofed IP headers when
  // ipHash is null, but is NOT equivalent to a trusted network identity; set STRICT_TRUSTED_PROXY=true in production.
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
  clientOpts?: { webAuthnSupported?: boolean }
) {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  if (typeof rawQrToken !== "string" || !rawQrToken.trim()) {
    return { error: "يرجى مسح رمز QR الظاهر على شاشة المحاضر." };
  }
  const trimmedQrToken = rawQrToken.trim();
  const qrStep = parseQrTokenStep(trimmedQrToken);
  if (qrStep === null || !isValidQrTokenFormat(trimmedQrToken)) {
    return {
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

  // Cookie-scoped fallback (`actor:dev:${deviceHash}`) prevents spoofed IP headers when
  // ipHash is null, but is NOT equivalent to a trusted network identity; set STRICT_TRUSTED_PROXY=true in production.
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

  // 1. Load session (with instructor status) and isolated secret in parallel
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

  // Mandatory verification of rotating 30s QR token (1-window grace)
  if (!verifyQrToken(secretRow.secret_key, sessionId, trimmedQrToken)) {
    return {
      error: "انتهت صلاحية رمز QR. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  const qrTokenHash = hmacHash(`qr:${sessionId}:${trimmedQrToken}`);

  // 2. Resolve student strictly within this session's instructor workspace (Model A)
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

  // 3. Per-student rate limit + enrollment + block/cooldown + existing attendance checks
  const stuAllowed = await enforceRateLimit(
    `opts_stu:${sessionId}:${student.id}`,
    15,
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
    { data: finalizedWithSameQr },
    { data: activeCredential },
    { data: recoveryRows },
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
      .from("attendance_challenges")
      .select("id")
      .eq("session_id", sessionId)
      .eq("student_id", student.id)
      .eq("qr_token_hash", qrTokenHash)
      .not("finalized_at", "is", null)
      .limit(1)
      .maybeSingle(),
    admin
      .from("student_webauthn_credentials")
      .select("id, credential_id, transports")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .is("revoked_at", null)
      .maybeSingle(),
    admin
      .from("passkey_recovery_requests")
      .select("id, status, recovery_category, created_at, reviewed_at")
      .eq("student_id", student.id)
      .eq("instructor_id", session.instructor_id)
      .limit(10),
  ]);

  const latestRecovery =
    Array.isArray(recoveryRows) && recoveryRows.length > 0
      ? [...recoveryRows].sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        )[0]
      : null;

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

  if (student.device_fingerprint && student.device_fingerprint !== deviceHash) {
    return { error: "تم التسجيل مسبقاً من جهاز مختلف. يرجى مراجعة المحاضر." };
  }

  if (existingAttendance) {
    return { alreadyAttended: true };
  }

  if (finalizedWithSameQr) {
    return {
      error: "تم استخدام رمز QR هذا مسبقاً. يرجى مسح الرمز المتجدد على الشاشة.",
    };
  }

  // WebAuthn registration gate when browser supports WebAuthn and student has no bound credential yet
  if (!activeCredential && clientOpts?.webAuthnSupported === true) {
    const rpInfo = resolveWebAuthnRpAndOrigin(await headers());
    if (!rpInfo) {
      return { error: "تعذر تحديد نطاق الخادم لتسجيل الجهاز." };
    }

    const regChallenge = generateWebAuthnChallenge();
    const regExpiresAt = new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString();
    const { data: regChallengeId, error: regChallengeErr } = await admin.rpc(
      "create_webauthn_challenge_atomic",
      {
        p_session_id: sessionId,
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
        p_flow: "registration",
        p_challenge: regChallenge,
        p_expires_at: regExpiresAt,
      }
    );

    if (regChallengeErr || !regChallengeId) {
      const msg = regChallengeErr?.message ?? "";
      if (msg.includes("CREDENTIAL_ALREADY_BOUND")) {
        return { error: "تم ربط جهاز مسبقاً لهذا الطالب. يرجى تحديث الصفحة." };
      }
      return { error: "تعذر تجهيز خطوة ربط الجهاز. حاول مرة أخرى." };
    }

    return {
      requiresWebAuthnRegistration: true,
      courseTitle: extractCourseTitle(session.courses),
      webauthnRegistrationOptions: {
        challengeId: String(regChallengeId),
        rp: { id: rpInfo.rpId, name: "Hadarni | حضّرني" },
        user: {
          id: computeWebAuthnUserHandle(student.id),
          name: studentCode,
          displayName: studentCode,
        },
        challenge: regChallenge,
        pubKeyCredParams: WEBAUTHN_ALGORITHMS.map((alg) => ({
          type: "public-key" as const,
          alg,
        })),
        timeoutMs: 90000,
      },
    };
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
      error:
        "تم ربط هذا الحساب بمفتاح جهاز (WebAuthn)، ومتصفحك الحالي لا يدعمه. يرجى فتح الرابط في Chrome أو Safari من جهازك المسجل أو إرسال طلب استعادة للمحاضر.",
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

    const authChallenge = generateWebAuthnChallenge();
    const authExpiresAt = new Date(Date.now() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString();
    const { data: authChallengeId, error: authChallengeErr } = await admin.rpc(
      "create_webauthn_challenge_atomic",
      {
        p_session_id: sessionId,
        p_student_id: student.id,
        p_instructor_id: session.instructor_id,
        p_flow: "authentication",
        p_challenge: authChallenge,
        p_expires_at: authExpiresAt,
      }
    );

    if (authChallengeErr || !authChallengeId) {
      return { error: "تعذر تجهيز توثيق الجهاز. حاول مرة أخرى." };
    }

    webauthnAuthOptions = {
      challengeId: String(authChallengeId),
      rpId: rpInfo.rpId,
      challenge: authChallenge,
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
  const timeStep = getCurrentTimeStep(nowMs);
  const options = generateDeterministicOptions(
    secretRow.secret_key,
    timeStep,
    student.id,
    3
  );
  const remainingSeconds = getRemainingSecondsInStep(nowMs);

  const expiresAtIso = new Date(nowMs + CHALLENGE_TTL_MS).toISOString();
  const { data: challengeId, error: challengeError } = await admin.rpc(
    "create_attendance_challenge_atomic",
    {
      p_session_id: sessionId,
      p_student_id: student.id,
      p_instructor_id: session.instructor_id,
      p_time_step: timeStep,
      p_qr_step: qrStep,
      p_qr_token_hash: qrTokenHash,
      p_expires_at: expiresAtIso,
    }
  );

  if (challengeError || !challengeId) {
    const errMsg = challengeError?.message ?? "";
    if (errMsg.includes("INSTRUCTOR_SUSPENDED") || errMsg.includes("SESSION_CLOSED")) {
      return { error: "الجلسة غير متاحة أو تم إغلاقها." };
    }
    if (errMsg.includes("QR_TOKEN_REPLAYED")) {
      return {
        error: "تم استخدام رمز QR هذا مسبقاً. يرجى مسح الرمز المتجدد على الشاشة.",
      };
    }
    return { error: "حدث خطأ أثناء تجهيز التحقق. حاول مرة أخرى." };
  }

  return {
    options,
    challengeId: String(challengeId),
    courseTitle: extractCourseTitle(session.courses),
    remainingSeconds,
    webauthnAuthOptions,
    hasActiveWebAuthnCredential: Boolean(activeCredential),
    recoveryStatus: (latestRecovery?.status as string | undefined) ?? null,
    webauthnUnsupportedFallback:
      !activeCredential && clientOpts?.webAuthnSupported === false,
  };
}

export async function registerStudentWebAuthnAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken: string,
  webauthnChallengeId: string,
  registrationResponse: WebAuthnRegistrationResponsePayload
): Promise<{ success: true } | { error: string; cooldownUntilMs?: number }> {
  if (!isValidUuid(sessionId) || !isValidUuid(webauthnChallengeId)) {
    return { error: "بيانات تسجيل الجهاز غير صالحة." };
  }

  if (typeof rawQrToken !== "string" || !rawQrToken.trim()) {
    return { error: "يرجى مسح رمز QR الظاهر على شاشة المحاضر." };
  }
  const trimmedQrToken = rawQrToken.trim();
  if (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken)) {
    return { error: "رمز QR غير صالح. يرجى إعادة مسح الرمز الظاهر على الشاشة." };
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

  if (!verifyQrToken(secretRow.secret_key, sessionId, trimmedQrToken)) {
    return { error: "انتهت صلاحية رمز QR. يرجى إعادة مسح الرمز الظاهر على الشاشة." };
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
      summary: `رفض تحدي تسجيل WebAuthn منتهي الصلاحية أو مُعاد استخدامه للطالب (${studentCode}).`,
      context: { flow: "registration", challengeIdPrefix: webauthnChallengeId.slice(0, 8) },
    });
    return { error: "انتهت صلاحية طلب ربط الجهاز. يرجى إعادة المحاولة." };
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
    if (msg.includes("CREDENTIAL_SESSION_CONFLICT") || msg.includes("CREDENTIAL_ID_CONFLICT")) {
      // Strictly within this session's instructor workspace (never correlate across instructors)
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
      : `تم تسجيل مفتاح WebAuthn جديد للطالب (${studentCode}).`,
    context: {
      attestationStatus: verified.attestationStatus,
      attestationFormat: verified.attestationFormat,
      backupEligible: verified.backupEligible,
      backupState: verified.backupState,
      userVerified: verified.userVerified,
      authenticatorAttachment: verified.authenticatorAttachment,
    },
  });

  if (
    verified.attestationStatus === "unavailable" ||
    verified.attestationStatus === "unsupported_format"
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
      summary: `تسجيل بدون شهادة عتاد موثقة (${verified.attestationStatus}) للطالب (${studentCode}).`,
      context: {
        attestationFormat: verified.attestationFormat,
        attestationStatus: verified.attestationStatus,
        backupEligible: verified.backupEligible,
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

  if (typeof rawQrToken !== "string" || !rawQrToken.trim()) {
    return { success: false, error: "يرجى مسح رمز QR الظاهر على شاشة المحاضر." };
  }
  const trimmedQrToken = rawQrToken.trim();
  const qrStep = parseQrTokenStep(trimmedQrToken);
  if (qrStep === null || !isValidQrTokenFormat(trimmedQrToken)) {
    return {
      success: false,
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

  // Cookie-scoped fallback (`actor:dev:${deviceHash}`) prevents spoofed IP headers when
  // ipHash is null, but is NOT equivalent to a trusted network identity; set STRICT_TRUSTED_PROXY=true in production.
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

  // 1. Load session (with instructor status) and isolated secret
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

  if (!verifyQrToken(secretRow.secret_key, sessionId, trimmedQrToken)) {
    return {
      success: false,
      error: "انتهت صلاحية رمز QR. يرجى إعادة مسح الرمز الظاهر على الشاشة.",
    };
  }

  // 2. Resolve student strictly within session's instructor workspace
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
    8,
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

  // 3. Check temporary auto-expiring server-side cooldown & bound WebAuthn credential
  const [{ data: actorAttempt }, { data: studentCapAttempt }, { data: activeCredential }] =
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
        .from("student_webauthn_credentials")
        .select("id, credential_id, public_key_spki")
        .eq("student_id", student.id)
        .eq("instructor_id", session.instructor_id)
        .is("revoked_at", null)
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

  let verifiedCredRowId: string | null = null;
  let verifiedCredId: string | null = null;

  // 3b. Enforce WebAuthn device assertion whenever student has a bound credential in DB
  if (activeCredential) {
    verifiedCredRowId = activeCredential.id ? String(activeCredential.id) : null;
    verifiedCredId = String(activeCredential.credential_id);

    if (!webauthnAssertion || !isValidUuid(webauthnAssertion.challengeId)) {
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
      await recordSecurityEventWithIntelligence({
        admin,
        instructorId: session.instructor_id,
        eventType: "CHALLENGE_REPLAY_ATTEMPT",
        studentId: student.id,
        credentialRowId: verifiedCredRowId,
        credentialId: webauthnAssertion.response?.id ?? verifiedCredId,
        sessionId,
        courseId: session.course_id,
        summary: `محاولة إعادة استخدام أو عدم تطابق تحدي توثيق الجهاز للطالب (${studentCode}).`,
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
        // Strictly inspect ownership ONLY inside this session's instructor workspace (Model A)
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

  // 4. Atomically consume single-use challenge (40s TTL, bound to session + student + active instructor)
  const { data: consumedRows, error: consumeError } = await admin.rpc(
    "consume_attendance_challenge",
    {
      p_challenge_id: challengeId,
      p_session_id: sessionId,
      p_student_id: student.id,
    }
  );

  const consumed = Array.isArray(consumedRows) ? consumedRows[0] : consumedRows;
  if (consumeError || !consumed || Number(consumed.qr_step) !== qrStep) {
    await recordSecurityEventWithIntelligence({
      admin,
      instructorId: session.instructor_id,
      eventType: "CHALLENGE_REPLAY_ATTEMPT",
      studentId: student.id,
      credentialRowId: verifiedCredRowId,
      credentialId: verifiedCredId,
      sessionId,
      courseId: session.course_id,
      summary: `تحدي OTP غير صالح أو مُعاد استخدامه أو تغيير هوية بعد إنشاء التحدي للطالب (${studentCode}).`,
      context: {
        qrMismatch: Boolean(consumed && Number(consumed.qr_step) !== qrStep),
        otpChallengePrefix: challengeId.slice(0, 8),
      },
    });
    return {
      success: false,
      needsRefresh: true,
      error: "انتهت صلاحية الرمز أو تم استخدامه مسبقاً. جاري تحديث الخيارات.",
    };
  }

  // 5. Server-side TOTP verification
  const isValid = validateTOTPForChallenge(
    secretRow.secret_key,
    selectedOtp,
    Number(consumed.time_step)
  );

  if (!isValid) {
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

  // 6. Single atomic DB call: re-verify active instructor, open session, consumed challenge,
  //    active student, course enrollment, bind device fingerprint, and insert attendance idempotently.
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
      return { success: true };
    case "ALREADY_ATTENDED":
      return {
        success: false,
        alreadyAttended: true,
        error: "لقد قمت بتسجيل الحضور مسبقاً لهذه الجلسة.",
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

/**
 * Allows a student (gated by valid live QR token + active session + active enrollment)
 * to submit a controlled passkey recovery request. Never auto-approves or clears
 * credentials on its own; requires explicit instructor verification & decision.
 */
export async function requestStudentRecoveryAction(
  sessionId: string,
  rawStudentCode: string,
  rawQrToken: string,
  rawCategory: string,
  rawReason: string
): Promise<{ success: true; requestId: string; message: string } | { error: string }> {
  if (!isValidUuid(sessionId)) {
    return { error: "رابط الجلسة غير صالح." };
  }

  if (typeof rawQrToken !== "string" || !rawQrToken.trim()) {
    return { error: "يرجى مسح رمز QR الظاهر على شاشة المحاضر أولاً." };
  }
  const trimmedQrToken = rawQrToken.trim();
  if (parseQrTokenStep(trimmedQrToken) === null || !isValidQrTokenFormat(trimmedQrToken)) {
    return { error: "رمز QR غير صالح لتقديم طلب الاستعادة." };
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

  if (!verifyQrToken(secretRow.secret_key, sessionId, trimmedQrToken)) {
    return { error: "انتهت صلاحية رمز QR. يرجى إعادة مسح الرمز الظاهر على شاشة المحاضر." };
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
