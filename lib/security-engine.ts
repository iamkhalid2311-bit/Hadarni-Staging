import type {
  RecoveryCategory,
  SecurityEventType,
  SecurityRiskLevel,
} from "@/lib/database.types";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hmacHash } from "@/lib/security";

/**
 * Explicit, documented thresholds for server-side behavioral correlation and
 * progressive protection. Never produces permanent automatic student bans.
 */
export const BEHAVIORAL_THRESHOLDS = {
  AUTH_FAIL_ESCALATE_MEDIUM_COUNT: 3,
  AUTH_FAIL_WINDOW_MINUTES: 15,
  MULTI_IDENTITY_DISTINCT_STUDENTS_HIGH: 2,
  MULTI_IDENTITY_WINDOW_MINUTES: 30,
  SESSION_LOCK_VIOLATION_ESCALATE_HIGH_COUNT: 1,
  RATE_LIMIT_BURST_HIGH_COUNT: 3,
  RATE_LIMIT_WINDOW_MINUTES: 15,
  RECOVERY_REPEAT_MEDIUM_COUNT: 2,
  RECOVERY_WINDOW_HOURS: 24,
  PER_CREDENTIAL_RATE_MAX: 10,
  PER_CREDENTIAL_RATE_WINDOW_SECONDS: 60,
} as const;

export interface RiskClassificationInput {
  eventType: SecurityEventType;
  recentFailureCount?: number;
  distinctStudentsForCredential?: number;
  recentRecoveryCount?: number;
  recentRateLimitCount?: number;
  confirmedCrossStudentMismatch?: boolean;
  signCountAnomaly?: boolean;
}

export interface RiskClassificationDecision {
  riskLevel: SecurityRiskLevel;
  reasonCode: string;
  recommendedAction: string;
}

/**
 * Builds an opaque non-secret reference identifier for a WebAuthn credential ID
 * so audit logs and instructor views correlate events without exposing raw credentials.
 */
export function buildCredentialReference(credentialId: string): string {
  return `cred_${hmacHash(`cred_ref:${credentialId}`).slice(0, 14)}`;
}

/**
 * Deterministic, explainable server-side risk classification rules.
 * Single benign mistakes remain LOW/MEDIUM; confirmed ownership conflicts,
 * multi-identity credential reuse, challenge replays, and session lock violations
 * classify as HIGH.
 */
export function classifySecurityEventRisk(
  input: RiskClassificationInput
): RiskClassificationDecision {
  const {
    eventType,
    recentFailureCount = 0,
    distinctStudentsForCredential = 0,
    recentRecoveryCount = 0,
    recentRateLimitCount = 0,
    confirmedCrossStudentMismatch = false,
    signCountAnomaly = false,
  } = input;

  switch (eventType) {
    case "CREDENTIAL_IDENTITY_MISMATCH":
      return {
        riskLevel: "HIGH",
        reasonCode: confirmedCrossStudentMismatch
          ? "CONFIRMED_CROSS_STUDENT_CREDENTIAL"
          : "CREDENTIAL_OWNER_MISMATCH",
        recommendedAction:
          "مراجعة حضور الطالبين في هذه الجلسة والتأكد من هوية الطالب صاحب الجهاز المسجل.",
      };

    case "MULTI_IDENTITY_ATTEMPT":
      return {
        riskLevel: "HIGH",
        reasonCode:
          distinctStudentsForCredential >= BEHAVIORAL_THRESHOLDS.MULTI_IDENTITY_DISTINCT_STUDENTS_HIGH
            ? "ONE_CREDENTIAL_MULTIPLE_IDENTITIES"
            : "CREDENTIAL_SUBSTITUTION_DETECTED",
        recommendedAction:
          "التحقق من محاولة استخدام نفس مفتاح الجهاز لعدة أكواد جامعية وإبلاغ الطلاب المعنيين.",
      };

    case "CHALLENGE_REPLAY_ATTEMPT":
      return {
        riskLevel: "HIGH",
        reasonCode: "REUSED_OR_TAMPERED_CHALLENGE",
        recommendedAction:
          "مراقبة الجلسة والتأكد من عدم مشاركة رموز أو طلبات قديمة خارج الجهاز المخول.",
      };

    case "SESSION_LOCK_VIOLATION":
      return {
        riskLevel: "HIGH",
        reasonCode: "CREDENTIAL_SESSION_LOCK_BYPASS_ATTEMPT",
        recommendedAction:
          "فحص سجل الحضور لهذه الجلسة؛ حاول المفتاح التسجيل لهوية ثانية ضمن نفس المحاضرة.",
      };

    case "CREDENTIAL_AUTHENTICATION_FAILED":
      if (signCountAnomaly) {
        return {
          riskLevel: "HIGH",
          reasonCode: "SIGN_COUNT_REGRESSION_DETECTED",
          recommendedAction:
            "رُصد تراجع غير معتاد في عداد الأمان للمفتاح؛ يُنصح بمراجعة الطالب وإعادة ربط جهازه بعد التحقق.",
        };
      }
      if (recentFailureCount >= BEHAVIORAL_THRESHOLDS.AUTH_FAIL_ESCALATE_MEDIUM_COUNT) {
        return {
          riskLevel: "MEDIUM",
          reasonCode: "REPEATED_AUTH_FAILURES_15M",
          recommendedAction:
            "التحقق من مساعدة الطالب في استخدام جهازه المسجل أو مراجعة طلبات الاستعادة.",
        };
      }
      return {
        riskLevel: "LOW",
        reasonCode: "SINGLE_OR_LOW_FREQUENCY_AUTH_FAILURE",
        recommendedAction:
          "متابعة اعتيادية فقط ما لم تتكرر المحاولات الفاشلة.",
      };

    case "RECOVERY_REQUESTED":
      if (recentRecoveryCount >= BEHAVIORAL_THRESHOLDS.RECOVERY_REPEAT_MEDIUM_COUNT) {
        return {
          riskLevel: "MEDIUM",
          reasonCode: "REPEATED_RECOVERY_REQUESTS_24H",
          recommendedAction:
            "التحقق حضورياً من هوية الطالب قبل الموافقة نظراً لتكرار طلبات الاستعادة.",
        };
      }
      return {
        riskLevel: "LOW",
        reasonCode: "STANDARD_RECOVERY_REQUEST",
        recommendedAction:
          "التحقق من هوية الطالب يدوياً ثم الموافقة أو الرفض من لوحة الأمان.",
      };

    case "RECOVERY_REJECTED":
    case "ATTESTATION_VALIDATION_FAILED":
      return {
        riskLevel: "MEDIUM",
        reasonCode:
          eventType === "RECOVERY_REJECTED"
            ? "INSTRUCTOR_REJECTED_RECOVERY"
            : "INVALID_ATTESTATION_SIGNATURE",
        recommendedAction:
          "مراجعة تفاصيل الحدث والتحقق من دعم الجهاز قبل أي إعادة ربط.",
      };

    case "RATE_LIMIT_TRIGGERED":
      if (recentRateLimitCount >= BEHAVIORAL_THRESHOLDS.RATE_LIMIT_BURST_HIGH_COUNT) {
        return {
          riskLevel: "HIGH",
          reasonCode: "REPEATED_RATE_LIMIT_BURST_15M",
          recommendedAction:
            "رصد ضغط غير طبيعي أو محاولات آلية متكررة؛ مراجعة نشاط الجلسة.",
        };
      }
      return {
        riskLevel: "MEDIUM",
        reasonCode: "RATE_LIMIT_THRESHOLD_REACHED",
        recommendedAction: "المراقبة العادية لتكرار الطلبات خلال الجلسة.",
      };

    case "SUSPICIOUS_ATTENDANCE_ACTIVITY":
    case "QR_ADMISSION_DENIED":
    case "CONTINUATION_DENIED":
    case "CHALLENGE_CONFLICT":
    case "ENROLLMENT_REJECTED":
    case "ENROLLMENT_DENIED":
      return {
        riskLevel: "MEDIUM",
        reasonCode:
          eventType === "SUSPICIOUS_ATTENDANCE_ACTIVITY"
            ? "ABNORMAL_ATTENDANCE_FLOW_ATTEMPT"
            : eventType,
        recommendedAction:
          "التحقق من سبب رفض الدخول أو التفويض أو تعارض التحدي أثناء الجلسة.",
      };

    case "CREDENTIAL_REGISTERED":
    case "CREDENTIAL_AUTHENTICATED":
    case "CREDENTIAL_REVOKED":
    case "RECOVERY_APPROVED":
    case "CREDENTIAL_REBOUND":
    case "ATTESTATION_UNAVAILABLE":
    case "QR_ADMISSION_GRANTED":
    case "CONTINUATION_ISSUED":
    case "CONTINUATION_REVOKED":
    case "CHALLENGE_CREATED":
    case "CHALLENGE_CONSUMED":
    case "CHALLENGE_EXPIRED":
    case "ENROLLMENT_REQUESTED":
    case "ENROLLMENT_APPROVED":
    case "ENROLLMENT_EXPIRED":
    default:
      return {
        riskLevel: "LOW",
        reasonCode: "ROUTINE_SECURITY_LIFECYCLE_EVENT",
        recommendedAction: "حدث توثيق اعتيادي مسجل في سجل التدقيق.",
      };
  }
}

export function sanitizeRecoveryCategory(raw: unknown): RecoveryCategory | null {
  if (
    raw === "browser_data_cleared" ||
    raw === "passkey_deleted" ||
    raw === "phone_changed" ||
    raw === "synced_account_lost" ||
    raw === "other"
  ) {
    return raw;
  }
  return null;
}

export interface RecordSecurityEventParams {
  admin?: ReturnType<typeof createAdminSupabaseClient>;
  instructorId: string;
  eventType: SecurityEventType;
  summary: string;
  studentId?: string | null;
  credentialRowId?: string | null;
  credentialId?: string | null;
  credentialRef?: string | null;
  sessionId?: string | null;
  courseId?: string | null;
  recoveryRequestId?: string | null;
  dedupeKey?: string | null;
  context?: Record<string, unknown>;
  confirmedCrossStudentMismatch?: boolean;
  signCountAnomaly?: boolean;
  skipBehavioralCorrelation?: boolean;
}

/**
 * Records a security event via `log_security_event_internal` (service_role RPC)
 * and runs instructor-scoped behavioral correlation across sliding windows.
 * Fails safely without crashing primary flows if correlation counters fail.
 */
export async function recordSecurityEventWithIntelligence(
  params: RecordSecurityEventParams
): Promise<{ eventId: string | null; riskLevel: SecurityRiskLevel; escalatedMultiIdentity: boolean }> {
  const admin = params.admin ?? createAdminSupabaseClient();
  const resolvedCredRef =
    params.credentialRef ??
    (params.credentialId ? buildCredentialReference(params.credentialId) : null);

  let recentFailureCount = 0;
  let recentRateLimitCount = 0;
  let recentRecoveryCount = 0;
  let distinctStudentsForCredential = 0;

  try {
    const window15mIso = new Date(
      Date.now() - BEHAVIORAL_THRESHOLDS.AUTH_FAIL_WINDOW_MINUTES * 60 * 1000
    ).toISOString();
    const window30mIso = new Date(
      Date.now() - BEHAVIORAL_THRESHOLDS.MULTI_IDENTITY_WINDOW_MINUTES * 60 * 1000
    ).toISOString();
    const window24hIso = new Date(
      Date.now() - BEHAVIORAL_THRESHOLDS.RECOVERY_WINDOW_HOURS * 60 * 60 * 1000
    ).toISOString();

    if (
      params.eventType === "CREDENTIAL_AUTHENTICATION_FAILED" &&
      params.studentId
    ) {
      const { count } = await admin
        .from("security_events")
        .select("id", { count: "exact", head: true })
        .eq("instructor_id", params.instructorId)
        .eq("student_id", params.studentId)
        .eq("event_type", "CREDENTIAL_AUTHENTICATION_FAILED")
        .gte("created_at", window15mIso);
      recentFailureCount = (count ?? 0) + 1;
    }

    if (params.eventType === "RATE_LIMIT_TRIGGERED" && params.sessionId) {
      const query = admin
        .from("security_events")
        .select("id", { count: "exact", head: true })
        .eq("instructor_id", params.instructorId)
        .eq("session_id", params.sessionId)
        .eq("event_type", "RATE_LIMIT_TRIGGERED")
        .gte("created_at", window15mIso);
      const { count } = params.studentId
        ? await query.eq("student_id", params.studentId)
        : await query;
      recentRateLimitCount = (count ?? 0) + 1;
    }

    if (params.eventType === "RECOVERY_REQUESTED" && params.studentId) {
      const { count } = await admin
        .from("passkey_recovery_requests")
        .select("id", { count: "exact", head: true })
        .eq("instructor_id", params.instructorId)
        .eq("student_id", params.studentId)
        .gte("created_at", window24hIso);
      recentRecoveryCount = count ?? 1;
    }

    if (!params.skipBehavioralCorrelation && resolvedCredRef) {
      const { data: relatedCredEvents } = await admin
        .from("security_events")
        .select("student_id")
        .eq("instructor_id", params.instructorId)
        .eq("credential_ref", resolvedCredRef)
        .gte("created_at", window30mIso)
        .limit(50);

      const distinctIds = new Set<string>();
      if (params.studentId) distinctIds.add(params.studentId);
      for (const row of relatedCredEvents ?? []) {
        if (typeof row.student_id === "string" && row.student_id) {
          distinctIds.add(row.student_id);
        }
      }
      distinctStudentsForCredential = distinctIds.size;
    }
  } catch (err) {
    console.error("[security-engine] Behavioral window lookup warning:", err);
  }

  const classification = classifySecurityEventRisk({
    eventType: params.eventType,
    recentFailureCount,
    distinctStudentsForCredential,
    recentRecoveryCount,
    recentRateLimitCount,
    confirmedCrossStudentMismatch: params.confirmedCrossStudentMismatch,
    signCountAnomaly: params.signCountAnomaly,
  });

  const safeContext: Record<string, unknown> = {
    ...(params.context ?? {}),
    riskReasonCode: classification.reasonCode,
    recentFailureCount: recentFailureCount || undefined,
    distinctStudentsForCredential: distinctStudentsForCredential || undefined,
  };

  let eventId: string | null = null;
  try {
    const { data, error } = await admin.rpc("log_security_event_internal", {
      p_instructor_id: params.instructorId,
      p_event_type: params.eventType,
      p_risk_level: classification.riskLevel,
      p_summary: params.summary,
      p_student_id: params.studentId ?? null,
      p_credential_row_id: params.credentialRowId ?? null,
      p_credential_ref: resolvedCredRef,
      p_session_id: params.sessionId ?? null,
      p_course_id: params.courseId ?? null,
      p_recovery_request_id: params.recoveryRequestId ?? null,
      p_dedupe_key:
        params.dedupeKey ??
        `${params.eventType}:${params.sessionId ?? "global"}:${params.studentId ?? resolvedCredRef ?? "anon"}`,
      p_recommended_action: classification.recommendedAction,
      p_context: safeContext,
    });
    if (!error && data) {
      eventId = String(data);
    } else if (error) {
      console.error("[security-engine] log_security_event_internal error:", error.message);
    }
  } catch (err) {
    console.error("[security-engine] RPC exception:", err);
  }

  // Trigger elevated MULTI_IDENTITY_ATTEMPT alert when the same credential targets >= 2 distinct students
  // within the same instructor workspace window (never across instructors).
  let escalatedMultiIdentity = false;
  if (
    !params.skipBehavioralCorrelation &&
    params.eventType !== "MULTI_IDENTITY_ATTEMPT" &&
    resolvedCredRef &&
    distinctStudentsForCredential >= BEHAVIORAL_THRESHOLDS.MULTI_IDENTITY_DISTINCT_STUDENTS_HIGH
  ) {
    escalatedMultiIdentity = true;
    try {
      await admin.rpc("log_security_event_internal", {
        p_instructor_id: params.instructorId,
        p_event_type: "MULTI_IDENTITY_ATTEMPT",
        p_risk_level: "HIGH",
        p_summary: `ارتباط سلوكي: استخدام نفس مرجع المفتاح (${resolvedCredRef}) مع ${distinctStudentsForCredential} طلاب مختلفين خلال ${BEHAVIORAL_THRESHOLDS.MULTI_IDENTITY_WINDOW_MINUTES} دقيقة.`,
        p_student_id: params.studentId ?? null,
        p_credential_row_id: params.credentialRowId ?? null,
        p_credential_ref: resolvedCredRef,
        p_session_id: params.sessionId ?? null,
        p_course_id: params.courseId ?? null,
        p_recovery_request_id: null,
        p_dedupe_key: `MULTI_IDENTITY_ATTEMPT:${params.sessionId ?? "global"}:${resolvedCredRef}`,
        p_recommended_action:
          "مراجعة قائمة الحضور للطلاب المرتبطين بهذا المفتاح والتحقق من عدم وجود حضور بالإنابة.",
        p_context: {
          distinctStudentsCount: distinctStudentsForCredential,
          windowMinutes: BEHAVIORAL_THRESHOLDS.MULTI_IDENTITY_WINDOW_MINUTES,
          triggerEventType: params.eventType,
        },
      });
    } catch (err) {
      console.error("[security-engine] Escalation logging failed:", err);
    }
  }

  return {
    eventId,
    riskLevel: classification.riskLevel,
    escalatedMultiIdentity,
  };
}
