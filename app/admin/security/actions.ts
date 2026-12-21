"use server";

import { revalidatePath } from "next/cache";
import { assertInstructorOwnsStudent, requireActiveInstructor } from "@/lib/auth";
import type {
  EnrollmentRequestStatus,
  RecoveryCategory,
  RecoveryStatus,
  SecurityEventType,
  SecurityRiskLevel,
} from "@/lib/database.types";
import { isValidUuid } from "@/lib/security";
import { buildCredentialReference } from "@/lib/security-engine";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { AttestationAssuranceStatus } from "@/lib/webauthn";

export interface InstructorSecurityEventItem {
  id: string;
  event_type: SecurityEventType;
  risk_level: SecurityRiskLevel;
  dedupe_key: string | null;
  summary: string;
  recommended_action: string | null;
  student_id: string | null;
  student_name: string | null;
  student_code: string | null;
  session_id: string | null;
  course_id: string | null;
  course_title: string | null;
  credential_row_id: string | null;
  credential_ref: string | null;
  recovery_request_id: string | null;
  context: Record<string, unknown>;
  created_at: string;
  reviewed: boolean;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface GroupedSecurityAlertItem {
  groupKey: string;
  representativeEventId: string;
  event_type: SecurityEventType;
  risk_level: SecurityRiskLevel;
  summary: string;
  recommended_action: string | null;
  occurrenceCount: number;
  unreviewedCount: number;
  allReviewed: boolean;
  firstCreatedAt: string;
  latestCreatedAt: string;
  student_id: string | null;
  student_name: string | null;
  student_code: string | null;
  session_id: string | null;
  course_title: string | null;
  credential_ref: string | null;
  review_note: string | null;
}

export interface InstructorRecoveryRequestItem {
  id: string;
  student_id: string;
  student_name: string;
  student_code: string;
  session_id: string | null;
  course_id: string | null;
  course_title: string | null;
  recovery_category: RecoveryCategory;
  student_reason: string;
  status: RecoveryStatus;
  verification_note: string | null;
  reviewed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface InstructorEnrollmentRequestItem {
  id: string;
  student_id: string;
  student_name: string;
  student_code: string;
  session_id: string;
  course_id: string;
  course_title: string | null;
  status: EnrollmentRequestStatus;
  review_note: string | null;
  expires_at: string | null;
  reviewed_at: string | null;
  consumed_at: string | null;
  created_at: string;
}

export interface StudentTrustCredentialSummary {
  id: string;
  credential_ref: string;
  algorithm: number;
  sign_count: number;
  transports: string[];
  authenticator_attachment: "platform" | "cross-platform" | null;
  attestation_format: string;
  attestation_status: AttestationAssuranceStatus;
  attestation_metadata: Record<string, unknown>;
  backup_eligible: boolean | null;
  backup_state: boolean | null;
  user_verified: boolean;
  created_at: string;
  last_used_at: string | null;
  last_failed_at: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
  replaces_credential_row_id: string | null;
  recovery_request_id: string | null;
}

export interface StudentTrustSessionUseItem {
  session_id: string;
  course_title: string | null;
  opened_at: string | null;
  credential_ref: string;
  used_at: string;
}

export interface StudentTrustOverviewItem {
  student_id: string;
  student_code: string;
  name: string;
  is_active: boolean;
  has_device_bound: boolean;
  has_webauthn_credential: boolean;
  active_credential: StudentTrustCredentialSummary | null;
  credentials_count: number;
  revoked_count: number;
  pending_recovery_count: number;
  recent_high_risk_count: number;
}

export interface StudentTrustHistoryDetail {
  student: {
    id: string;
    student_code: string;
    name: string;
    academic_year: string | null;
    is_active: boolean;
    has_device_bound: boolean;
    has_webauthn_credential: boolean;
  };
  credentials: StudentTrustCredentialSummary[];
  sessionUses: StudentTrustSessionUseItem[];
  recoveryRequests: InstructorRecoveryRequestItem[];
  securityEvents: InstructorSecurityEventItem[];
}

export interface SessionSecurityReportData {
  session: {
    id: string;
    course_id: string;
    course_title: string;
    course_code: string | null;
    is_active: boolean;
    opened_at: string;
    closed_at: string | null;
  };
  totalSuccessfulAttendance: number;
  electronicAttendanceCount: number;
  manualAttendanceCount: number;
  authenticationFailures: number;
  identityMismatchAttempts: number;
  suspiciousCredentialActivity: number;
  challengeReplayAttempts: number;
  rateLimitEvents: number;
  recoveryActivityCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  unreviewedCount: number;
  confirmedViolations: InstructorSecurityEventItem[];
  suspiciousForReview: InstructorSecurityEventItem[];
}

export interface SecurityDashboardFilters {
  riskLevel?: "ALL" | SecurityRiskLevel;
  eventType?: "ALL" | SecurityEventType;
  studentQuery?: string;
  sessionId?: string;
  dateRange?: "24h" | "7d" | "30d" | "all";
  reviewStatus?: "all" | "unreviewed" | "reviewed";
}

export async function getInstructorSecurityDashboardAction(
  filters: SecurityDashboardFilters = {}
): Promise<{
  error?: string;
  metrics: {
    totalEvents: number;
    unreviewedAlerts: number;
    highRiskEvents: number;
    mediumRiskEvents: number;
    lowRiskEvents: number;
    pendingRecoveries: number;
    pendingEnrollments: number;
    revokedOrReboundCount: number;
    boundStudentsCount: number;
  };
  events: InstructorSecurityEventItem[];
  groupedAlerts: GroupedSecurityAlertItem[];
  recoveryRequests: InstructorRecoveryRequestItem[];
  enrollmentRequests: InstructorEnrollmentRequestItem[];
  studentTrustList: StudentTrustOverviewItem[];
  sessions: Array<{
    id: string;
    course_id: string;
    course_title: string;
    opened_at: string;
    is_active: boolean;
  }>;
}> {
  const emptyMetrics = {
    totalEvents: 0,
    unreviewedAlerts: 0,
    highRiskEvents: 0,
    mediumRiskEvents: 0,
    lowRiskEvents: 0,
    pendingRecoveries: 0,
    pendingEnrollments: 0,
    revokedOrReboundCount: 0,
    boundStudentsCount: 0,
  };

  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return {
      error: auth.error,
      metrics: emptyMetrics,
      events: [],
      groupedAlerts: [],
      recoveryRequests: [],
      enrollmentRequests: [],
      studentTrustList: [],
      sessions: [],
    };
  }

  const { supabase, userId } = auth.context;
  const admin = createAdminSupabaseClient();

  let sinceIso: string | null = null;
  if (filters.dateRange === "24h") {
    sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  } else if (filters.dateRange === "7d") {
    sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  } else if (filters.dateRange === "30d") {
    sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  }

  let eventsQuery = supabase
    .from("security_events")
    .select("*")
    .eq("instructor_id", userId)
    .order("created_at", { ascending: false })
    .limit(400);

  if (sinceIso) {
    eventsQuery = eventsQuery.gte("created_at", sinceIso);
  }
  if (filters.riskLevel && filters.riskLevel !== "ALL") {
    eventsQuery = eventsQuery.eq("risk_level", filters.riskLevel);
  }
  if (filters.eventType && filters.eventType !== "ALL") {
    eventsQuery = eventsQuery.eq("event_type", filters.eventType);
  }
  if (filters.sessionId && isValidUuid(filters.sessionId)) {
    eventsQuery = eventsQuery.eq("session_id", filters.sessionId);
  }

  const [
    { data: eventRows, error: eventErr },
    { data: reviewRows },
    { data: recoveryRows },
    { data: enrollmentReqRows },
    { data: studentRows },
    { data: courseRows },
    { data: sessionRows },
    { data: credRows },
  ] = await Promise.all([
    eventsQuery,
    supabase
      .from("security_event_reviews")
      .select("event_id, review_note, created_at")
      .eq("instructor_id", userId),
    supabase
      .from("passkey_recovery_requests")
      .select("*")
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("webauthn_enrollment_requests")
      .select("*")
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("students")
      .select("id, student_code, name, is_active, has_device_bound, has_webauthn_credential")
      .eq("instructor_id", userId)
      .order("name", { ascending: true }),
    supabase
      .from("courses")
      .select("id, title")
      .eq("instructor_id", userId),
    supabase
      .from("sessions")
      .select("id, course_id, is_active, opened_at")
      .eq("instructor_id", userId)
      .order("opened_at", { ascending: false })
      .limit(100),
    // Strict Model A scope: always filtered by owning instructor_id = userId after requireActiveInstructor()
    // Never selects public_key_spki or raw attestation blobs for UI serialization.
    admin
      .from("student_webauthn_credentials")
      .select(
        "id, student_id, credential_id, algorithm, sign_count, transports, authenticator_attachment, attestation_format, attestation_status, attestation_metadata, backup_eligible, backup_state, user_verified, created_at, last_used_at, last_failed_at, revoked_at, revocation_reason, replaces_credential_row_id, recovery_request_id"
      )
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false }),
  ]);

  if (eventErr) {
    console.error("[getInstructorSecurityDashboardAction] Failed:", eventErr.message);
    return {
      error: "تعذر تحميل بيانات لوحة الأمان حالياً.",
      metrics: emptyMetrics,
      events: [],
      groupedAlerts: [],
      recoveryRequests: [],
      enrollmentRequests: [],
      studentTrustList: [],
      sessions: [],
    };
  }

  const studentMap = new Map((studentRows ?? []).map((s) => [s.id, s]));
  const courseMap = new Map((courseRows ?? []).map((c) => [c.id, c.title]));
  const reviewMap = new Map(
    (reviewRows ?? []).map((r) => [
      r.event_id as string,
      { note: (r.review_note as string | null) ?? null, at: r.created_at as string },
    ])
  );

  const normalizedQuery = filters.studentQuery?.trim().toLowerCase() ?? "";

  const mappedEvents: InstructorSecurityEventItem[] = [];
  for (const row of eventRows ?? []) {
    const stu = row.student_id ? studentMap.get(row.student_id) : undefined;
    if (normalizedQuery) {
      const hay = `${stu?.name ?? ""} ${stu?.student_code ?? ""} ${row.credential_ref ?? ""} ${row.summary ?? ""}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) continue;
    }

    const rev = reviewMap.get(row.id);
    const isReviewed = Boolean(rev);
    if (filters.reviewStatus === "unreviewed" && isReviewed) continue;
    if (filters.reviewStatus === "reviewed" && !isReviewed) continue;

    mappedEvents.push({
      id: row.id,
      event_type: row.event_type as SecurityEventType,
      risk_level: row.risk_level as SecurityRiskLevel,
      dedupe_key: row.dedupe_key ?? null,
      summary: row.summary,
      recommended_action: row.recommended_action ?? null,
      student_id: row.student_id ?? null,
      student_name: stu?.name ?? null,
      student_code: stu?.student_code ?? null,
      session_id: row.session_id ?? null,
      course_id: row.course_id ?? null,
      course_title: row.course_id ? (courseMap.get(row.course_id) ?? null) : null,
      credential_row_id: row.credential_row_id ?? null,
      credential_ref: row.credential_ref ?? null,
      recovery_request_id: row.recovery_request_id ?? null,
      context: (row.context as Record<string, unknown>) ?? {},
      created_at: row.created_at,
      reviewed: isReviewed,
      reviewed_at: rev?.at ?? null,
      review_note: rev?.note ?? null,
    });
  }

  // Group repeated events by dedupe_key without suppressing HIGH incidents individually if distinct
  const groupsMap = new Map<string, GroupedSecurityAlertItem>();
  for (const ev of mappedEvents) {
    const key = ev.dedupe_key || ev.id;
    const existing = groupsMap.get(key);
    if (!existing) {
      groupsMap.set(key, {
        groupKey: key,
        representativeEventId: ev.id,
        event_type: ev.event_type,
        risk_level: ev.risk_level,
        summary: ev.summary,
        recommended_action: ev.recommended_action,
        occurrenceCount: 1,
        unreviewedCount: ev.reviewed ? 0 : 1,
        allReviewed: ev.reviewed,
        firstCreatedAt: ev.created_at,
        latestCreatedAt: ev.created_at,
        student_id: ev.student_id,
        student_name: ev.student_name,
        student_code: ev.student_code,
        session_id: ev.session_id,
        course_title: ev.course_title,
        credential_ref: ev.credential_ref,
        review_note: ev.review_note,
      });
    } else {
      existing.occurrenceCount += 1;
      if (!ev.reviewed) {
        existing.unreviewedCount += 1;
        existing.allReviewed = false;
      }
      if (ev.created_at < existing.firstCreatedAt) existing.firstCreatedAt = ev.created_at;
      if (ev.created_at > existing.latestCreatedAt) {
        existing.latestCreatedAt = ev.created_at;
        existing.representativeEventId = ev.id;
      }
      if (ev.risk_level === "HIGH") existing.risk_level = "HIGH";
      else if (ev.risk_level === "MEDIUM" && existing.risk_level === "LOW") {
        existing.risk_level = "MEDIUM";
      }
    }
  }

  const recoveryRequests: InstructorRecoveryRequestItem[] = (recoveryRows ?? []).map((r) => {
    const stu = studentMap.get(r.student_id);
    return {
      id: r.id,
      student_id: r.student_id,
      student_name: stu?.name ?? "طالب غير معروف",
      student_code: stu?.student_code ?? "—",
      session_id: r.session_id ?? null,
      course_id: r.course_id ?? null,
      course_title: r.course_id ? (courseMap.get(r.course_id) ?? null) : null,
      recovery_category: r.recovery_category as RecoveryCategory,
      student_reason: r.student_reason,
      status: r.status as RecoveryStatus,
      verification_note: r.verification_note ?? null,
      reviewed_at: r.reviewed_at ?? null,
      completed_at: r.completed_at ?? null,
      created_at: r.created_at,
    };
  });

  const enrollmentRequests: InstructorEnrollmentRequestItem[] = (enrollmentReqRows ?? []).map((er) => {
    const stu = studentMap.get(er.student_id);
    const nowIso = new Date().toISOString();
    let effectiveStatus = er.status as EnrollmentRequestStatus;
    if (
      (effectiveStatus === "pending" || effectiveStatus === "approved") &&
      er.expires_at &&
      er.expires_at <= nowIso
    ) {
      effectiveStatus = "expired";
    }
    return {
      id: er.id,
      student_id: er.student_id,
      student_name: stu?.name ?? "طالب غير معروف",
      student_code: stu?.student_code ?? "—",
      session_id: er.session_id,
      course_id: er.course_id,
      course_title: er.course_id ? (courseMap.get(er.course_id) ?? null) : null,
      status: effectiveStatus,
      review_note: er.review_note ?? null,
      expires_at: er.expires_at ?? null,
      reviewed_at: er.reviewed_at ?? null,
      consumed_at: er.consumed_at ?? null,
      created_at: er.created_at,
    };
  });

  const pendingEnrollments = enrollmentRequests.filter((r) => r.status === "pending").length;

  const credsByStudent = new Map<string, StudentTrustCredentialSummary[]>();
  let revokedOrReboundCount = 0;
  for (const c of credRows ?? []) {
    if (c.revoked_at || c.replaces_credential_row_id) {
      revokedOrReboundCount += 1;
    }
    const list = credsByStudent.get(c.student_id) ?? [];
    list.push({
      id: c.id,
      credential_ref: buildCredentialReference(String(c.credential_id)),
      algorithm: Number(c.algorithm),
      sign_count: Number(c.sign_count),
      transports: Array.isArray(c.transports) ? (c.transports as string[]) : [],
      authenticator_attachment:
        c.authenticator_attachment === "platform" || c.authenticator_attachment === "cross-platform"
          ? c.authenticator_attachment
          : null,
      attestation_format: String(c.attestation_format ?? "none"),
      attestation_status: (c.attestation_status as AttestationAssuranceStatus) ?? "unavailable",
      attestation_metadata: (c.attestation_metadata as Record<string, unknown>) ?? {},
      backup_eligible: typeof c.backup_eligible === "boolean" ? c.backup_eligible : null,
      backup_state: typeof c.backup_state === "boolean" ? c.backup_state : null,
      user_verified: Boolean(c.user_verified),
      created_at: c.created_at,
      last_used_at: c.last_used_at ?? null,
      last_failed_at: c.last_failed_at ?? null,
      revoked_at: c.revoked_at ?? null,
      revocation_reason: c.revocation_reason ?? null,
      replaces_credential_row_id: c.replaces_credential_row_id ?? null,
      recovery_request_id: c.recovery_request_id ?? null,
    });
    credsByStudent.set(c.student_id, list);
  }

  const highByStudent = new Map<string, number>();
  for (const ev of mappedEvents) {
    if (ev.student_id && ev.risk_level === "HIGH" && !ev.reviewed) {
      highByStudent.set(ev.student_id, (highByStudent.get(ev.student_id) ?? 0) + 1);
    }
  }

  const pendingRecByStudent = new Map<string, number>();
  let pendingRecoveries = 0;
  for (const rr of recoveryRequests) {
    if (rr.status === "pending") {
      pendingRecoveries += 1;
      pendingRecByStudent.set(rr.student_id, (pendingRecByStudent.get(rr.student_id) ?? 0) + 1);
    }
  }

  let boundStudentsCount = 0;
  const studentTrustList: StudentTrustOverviewItem[] = [];
  for (const s of studentRows ?? []) {
    const isBound = Boolean(s.has_device_bound || s.has_webauthn_credential);
    if (isBound) boundStudentsCount += 1;

    if (normalizedQuery) {
      const hay = `${s.name} ${s.student_code}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) continue;
    }

    const stuCreds = credsByStudent.get(s.id) ?? [];
    const activeCred = stuCreds.find((c) => c.revoked_at === null) ?? null;
    const revokedCount = stuCreds.filter((c) => c.revoked_at !== null).length;

    studentTrustList.push({
      student_id: s.id,
      student_code: s.student_code,
      name: s.name,
      is_active: s.is_active,
      has_device_bound: Boolean(s.has_device_bound),
      has_webauthn_credential: Boolean(s.has_webauthn_credential),
      active_credential: activeCred,
      credentials_count: stuCreds.length,
      revoked_count: revokedCount,
      pending_recovery_count: pendingRecByStudent.get(s.id) ?? 0,
      recent_high_risk_count: highByStudent.get(s.id) ?? 0,
    });
  }

  const metrics = {
    totalEvents: mappedEvents.length,
    unreviewedAlerts: mappedEvents.filter((e) => !e.reviewed).length,
    highRiskEvents: mappedEvents.filter((e) => e.risk_level === "HIGH").length,
    mediumRiskEvents: mappedEvents.filter((e) => e.risk_level === "MEDIUM").length,
    lowRiskEvents: mappedEvents.filter((e) => e.risk_level === "LOW").length,
    pendingRecoveries,
    pendingEnrollments,
    revokedOrReboundCount,
    boundStudentsCount,
  };

  const sessions = (sessionRows ?? []).map((sess) => ({
    id: sess.id,
    course_id: sess.course_id,
    course_title: courseMap.get(sess.course_id) ?? "مادة دراسية",
    opened_at: sess.opened_at,
    is_active: sess.is_active,
  }));

  return {
    metrics,
    events: mappedEvents,
    groupedAlerts: Array.from(groupsMap.values()),
    recoveryRequests,
    enrollmentRequests,
    studentTrustList,
    sessions,
  };
}

export async function getStudentTrustHistoryAction(
  studentId: string
): Promise<{ ok: true; data: StudentTrustHistoryDetail } | { ok: false; error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  if (!isValidUuid(studentId)) {
    return { ok: false, error: "معرف الطالب غير صالح." };
  }

  const { supabase, userId } = auth.context;
  const owns = await assertInstructorOwnsStudent(supabase, studentId, userId);
  if (!owns) {
    return { ok: false, error: "غير مصرح لك بعرض سجل ثقة هذا الطالب." };
  }

  const admin = createAdminSupabaseClient();

  const [
    { data: stu },
    { data: credRows },
    { data: sessionUsesRows },
    { data: recRows },
    { data: evRows },
    { data: revRows },
    { data: courseRows },
    { data: sessionRows },
  ] = await Promise.all([
    supabase
      .from("students")
      .select("id, student_code, name, academic_year, is_active, has_device_bound, has_webauthn_credential")
      .eq("id", studentId)
      .eq("instructor_id", userId)
      .single(),
    admin
      .from("student_webauthn_credentials")
      .select(
        "id, credential_id, algorithm, sign_count, transports, authenticator_attachment, attestation_format, attestation_status, attestation_metadata, backup_eligible, backup_state, user_verified, created_at, last_used_at, last_failed_at, revoked_at, revocation_reason, replaces_credential_row_id, recovery_request_id"
      )
      .eq("student_id", studentId)
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false }),
    admin
      .from("webauthn_session_uses")
      .select("session_id, credential_id, used_at")
      .eq("student_id", studentId)
      .eq("instructor_id", userId)
      .order("used_at", { ascending: false })
      .limit(50),
    supabase
      .from("passkey_recovery_requests")
      .select("*")
      .eq("student_id", studentId)
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("security_events")
      .select("*")
      .eq("student_id", studentId)
      .eq("instructor_id", userId)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("security_event_reviews")
      .select("event_id, review_note, created_at")
      .eq("instructor_id", userId),
    supabase.from("courses").select("id, title").eq("instructor_id", userId),
    supabase.from("sessions").select("id, course_id, opened_at").eq("instructor_id", userId),
  ]);

  if (!stu) {
    return { ok: false, error: "تعذر العثور على بيانات الطالب." };
  }

  const courseMap = new Map((courseRows ?? []).map((c) => [c.id, c.title]));
  const sessionMap = new Map((sessionRows ?? []).map((s) => [s.id, s]));
  const reviewMap = new Map(
    (revRows ?? []).map((r) => [
      r.event_id as string,
      { note: (r.review_note as string | null) ?? null, at: r.created_at as string },
    ])
  );

  const credentials: StudentTrustCredentialSummary[] = (credRows ?? []).map((c) => ({
    id: c.id,
    credential_ref: buildCredentialReference(String(c.credential_id)),
    algorithm: Number(c.algorithm),
    sign_count: Number(c.sign_count),
    transports: Array.isArray(c.transports) ? (c.transports as string[]) : [],
    authenticator_attachment:
      c.authenticator_attachment === "platform" || c.authenticator_attachment === "cross-platform"
        ? c.authenticator_attachment
        : null,
    attestation_format: String(c.attestation_format ?? "none"),
    attestation_status: (c.attestation_status as AttestationAssuranceStatus) ?? "unavailable",
    attestation_metadata: (c.attestation_metadata as Record<string, unknown>) ?? {},
    backup_eligible: typeof c.backup_eligible === "boolean" ? c.backup_eligible : null,
    backup_state: typeof c.backup_state === "boolean" ? c.backup_state : null,
    user_verified: Boolean(c.user_verified),
    created_at: c.created_at,
    last_used_at: c.last_used_at ?? null,
    last_failed_at: c.last_failed_at ?? null,
    revoked_at: c.revoked_at ?? null,
    revocation_reason: c.revocation_reason ?? null,
    replaces_credential_row_id: c.replaces_credential_row_id ?? null,
    recovery_request_id: c.recovery_request_id ?? null,
  }));

  const sessionUses: StudentTrustSessionUseItem[] = (sessionUsesRows ?? []).map((u) => {
    const sess = sessionMap.get(u.session_id);
    return {
      session_id: u.session_id,
      course_title: sess ? (courseMap.get(sess.course_id) ?? null) : null,
      opened_at: sess?.opened_at ?? null,
      credential_ref: buildCredentialReference(String(u.credential_id)),
      used_at: u.used_at,
    };
  });

  const recoveryRequests: InstructorRecoveryRequestItem[] = (recRows ?? []).map((r) => ({
    id: r.id,
    student_id: r.student_id,
    student_name: stu.name,
    student_code: stu.student_code,
    session_id: r.session_id ?? null,
    course_id: r.course_id ?? null,
    course_title: r.course_id ? (courseMap.get(r.course_id) ?? null) : null,
    recovery_category: r.recovery_category as RecoveryCategory,
    student_reason: r.student_reason,
    status: r.status as RecoveryStatus,
    verification_note: r.verification_note ?? null,
    reviewed_at: r.reviewed_at ?? null,
    completed_at: r.completed_at ?? null,
    created_at: r.created_at,
  }));

  const securityEvents: InstructorSecurityEventItem[] = (evRows ?? []).map((row) => {
    const rev = reviewMap.get(row.id);
    return {
      id: row.id,
      event_type: row.event_type as SecurityEventType,
      risk_level: row.risk_level as SecurityRiskLevel,
      dedupe_key: row.dedupe_key ?? null,
      summary: row.summary,
      recommended_action: row.recommended_action ?? null,
      student_id: row.student_id ?? null,
      student_name: stu.name,
      student_code: stu.student_code,
      session_id: row.session_id ?? null,
      course_id: row.course_id ?? null,
      course_title: row.course_id ? (courseMap.get(row.course_id) ?? null) : null,
      credential_row_id: row.credential_row_id ?? null,
      credential_ref: row.credential_ref ?? null,
      recovery_request_id: row.recovery_request_id ?? null,
      context: (row.context as Record<string, unknown>) ?? {},
      created_at: row.created_at,
      reviewed: Boolean(rev),
      reviewed_at: rev?.at ?? null,
      review_note: rev?.note ?? null,
    };
  });

  return {
    ok: true,
    data: {
      student: {
        id: stu.id,
        student_code: stu.student_code,
        name: stu.name,
        academic_year: stu.academic_year ?? null,
        is_active: stu.is_active,
        has_device_bound: Boolean(stu.has_device_bound),
        has_webauthn_credential: Boolean(stu.has_webauthn_credential),
      },
      credentials,
      sessionUses,
      recoveryRequests,
      securityEvents,
    },
  };
}

export async function reviewSecurityAlertAction(
  eventId: string,
  reviewNote: string = "",
  markGroup: boolean = false
): Promise<{ success: true; reviewedCount: number } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(eventId)) {
    return { error: "معرف التنبيه الأمني غير صالح." };
  }

  const trimmedNote = typeof reviewNote === "string" ? reviewNote.trim().slice(0, 500) : "";
  const { supabase } = auth.context;
  const { data, error } = await supabase.rpc("instructor_review_security_event", {
    p_event_id: eventId,
    p_review_note: trimmedNote || null,
    p_mark_group: Boolean(markGroup),
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("SECURITY_EVENT_NOT_FOUND") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بمراجعة هذا التنبيه الأمني." };
    }
    console.error("[reviewSecurityAlertAction] RPC error:", msg);
    return { error: "تعذر تسجيل مراجعة التنبيه الأمني." };
  }

  revalidatePath("/admin/security");
  revalidatePath("/admin");
  return { success: true, reviewedCount: Number(data ?? 1) };
}

export async function decideRecoveryRequestAction(
  requestId: string,
  decision: "approved" | "rejected",
  verificationNote: string = ""
): Promise<{ success: true; status: "APPROVED" | "REJECTED" } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(requestId) || (decision !== "approved" && decision !== "rejected")) {
    return { error: "بيانات قرار الاستعادة غير صالحة." };
  }

  const cleanNote = typeof verificationNote === "string" ? verificationNote.trim().slice(0, 500) : "";
  if (decision === "approved" && cleanNote.length < 3) {
    return {
      error: "يرجى تدوين ملاحظة التحقق من هوية الطالب (3 أحرف على الأقل) قبل الموافقة.",
    };
  }

  const { supabase } = auth.context;
  const { data, error } = await supabase.rpc("instructor_decide_recovery_request", {
    p_request_id: requestId,
    p_decision: decision,
    p_verification_note: cleanNote || null,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("RECOVERY_ALREADY_DECIDED")) {
      return { error: "تم حسم طلب الاستعادة هذا مسبقاً." };
    }
    if (msg.includes("RECOVERY_REQUEST_NOT_FOUND") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بمعالجة طلب الاستعادة هذا." };
    }
    console.error("[decideRecoveryRequestAction] RPC error:", msg);
    return { error: "تعذر حفظ قرار الاستعادة." };
  }

  revalidatePath("/admin/security");
  revalidatePath("/admin/students");
  revalidatePath("/admin/courses");
  revalidatePath("/admin");
  return {
    success: true,
    status: data === "REJECTED" ? "REJECTED" : "APPROVED",
  };
}

export async function getInstructorEnrollmentRequestsAction(
  sessionId?: string
): Promise<{ ok: true; requests: InstructorEnrollmentRequestItem[] } | { ok: false; error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  if (sessionId && !isValidUuid(sessionId)) {
    return { ok: false, error: "معرف الجلسة غير صالح." };
  }

  const { supabase, userId } = auth.context;
  let query = supabase
    .from("webauthn_enrollment_requests")
    .select("*")
    .eq("instructor_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (sessionId) {
    query = query.eq("session_id", sessionId);
  }

  const [{ data: rows, error }, { data: stuRows }, { data: courseRows }] =
    await Promise.all([
      query,
      supabase
        .from("students")
        .select("id, name, student_code")
        .eq("instructor_id", userId),
      supabase
        .from("courses")
        .select("id, title")
        .eq("instructor_id", userId),
    ]);

  if (error) {
    console.error("[getInstructorEnrollmentRequestsAction] Failed:", error.message);
    return { ok: false, error: "تعذر تحميل طلبات ربط الأجهزة." };
  }

  const studentMap = new Map((stuRows ?? []).map((s) => [s.id, s]));
  const courseMap = new Map((courseRows ?? []).map((c) => [c.id, c.title]));
  const nowIso = new Date().toISOString();

  const requests: InstructorEnrollmentRequestItem[] = (rows ?? []).map((er) => {
    const stu = studentMap.get(er.student_id);
    let effectiveStatus = er.status as EnrollmentRequestStatus;
    if (
      (effectiveStatus === "pending" || effectiveStatus === "approved") &&
      er.expires_at &&
      er.expires_at <= nowIso
    ) {
      effectiveStatus = "expired";
    }
    return {
      id: er.id,
      student_id: er.student_id,
      student_name: stu?.name ?? "طالب غير معروف",
      student_code: stu?.student_code ?? "—",
      session_id: er.session_id,
      course_id: er.course_id,
      course_title: er.course_id ? (courseMap.get(er.course_id) ?? null) : null,
      status: effectiveStatus,
      review_note: er.review_note ?? null,
      expires_at: er.expires_at ?? null,
      reviewed_at: er.reviewed_at ?? null,
      consumed_at: er.consumed_at ?? null,
      created_at: er.created_at,
    };
  });

  return { ok: true, requests };
}

export async function decideFirstEnrollmentRequestAction(
  requestId: string,
  decision: "approved" | "rejected",
  reviewNote: string = ""
): Promise<
  | {
      success: true;
      outcome: "APPROVED" | "REJECTED" | "EXPIRED";
      expiresAt: string | null;
    }
  | { error: string }
> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(requestId) || (decision !== "approved" && decision !== "rejected")) {
    return { error: "بيانات قرار تسجيل الجهاز غير صالحة." };
  }

  const cleanNote =
    typeof reviewNote === "string" ? reviewNote.trim().slice(0, 500) : "";

  const { supabase } = auth.context;
  const { data, error } = await supabase.rpc("instructor_decide_enrollment_request", {
    p_request_id: requestId,
    p_decision: decision,
    p_note: cleanNote || null,
    p_ttl_seconds: 180,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("ENROLLMENT_ALREADY_DECIDED")) {
      return { error: "تم حسم هذا الطلب مسبقاً." };
    }
    if (msg.includes("ENROLLMENT_REQUEST_NOT_FOUND") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بمعالجة هذا الطلب." };
    }
    if (msg.includes("SESSION_CLOSED")) {
      return { error: "انتهت الجلسة أو تم إغلاقها ولا يمكن اعتماد التسجيل لها." };
    }
    if (msg.includes("RECOVERY_REQUIRED")) {
      return { error: "هذا الطالب لديه مفتاح ملغى ويتطلب موافقة عبر طلب استعادة." };
    }
    if (msg.includes("CREDENTIAL_ALREADY_BOUND")) {
      return { error: "هذا الطالب يمتلك مفتاح جهاز نشط بالفعل." };
    }
    console.error("[decideFirstEnrollmentRequestAction] RPC error:", msg);
    return { error: "تعذر تنفيذ قرار ربط الجهاز." };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const rawOutcome = String(row?.outcome ?? "");
  if (!row || (rawOutcome !== "APPROVED" && rawOutcome !== "REJECTED" && rawOutcome !== "EXPIRED")) {
    console.error("[decideFirstEnrollmentRequestAction] Unexpected RPC response:", data);
    return { error: "لم يرجع الخادم تأكيد حالة الطلب. يرجى تحديث القائمة والتحقق." };
  }

  const outcome: "APPROVED" | "REJECTED" | "EXPIRED" = rawOutcome;

  revalidatePath("/admin/security");
  revalidatePath("/admin/attendance");
  revalidatePath("/admin");

  return {
    success: true,
    outcome,
    expiresAt: row?.expires_at ? String(row.expires_at) : null,
  };
}

export async function getSessionSecurityReportAction(
  sessionId: string
): Promise<{ ok: true; report: SessionSecurityReportData } | { ok: false; error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  if (!isValidUuid(sessionId)) {
    return { ok: false, error: "معرف الجلسة غير صالح." };
  }

  const { supabase, userId } = auth.context;
  const [{ data: sess }, { data: attRows }, { data: eventRows }, { data: revRows }, { data: stuRows }] =
    await Promise.all([
      supabase
        .from("sessions")
        .select("id, course_id, is_active, opened_at, closed_at, courses(title, code)")
        .eq("id", sessionId)
        .eq("instructor_id", userId)
        .maybeSingle(),
      supabase
        .from("attendance")
        .select("status, attendance_source")
        .eq("session_id", sessionId)
        .eq("instructor_id", userId),
      supabase
        .from("security_events")
        .select("*")
        .eq("session_id", sessionId)
        .eq("instructor_id", userId)
        .order("created_at", { ascending: false }),
      supabase
        .from("security_event_reviews")
        .select("event_id, review_note, created_at")
        .eq("instructor_id", userId),
      supabase
        .from("students")
        .select("id, name, student_code")
        .eq("instructor_id", userId),
    ]);

  if (!sess) {
    return { ok: false, error: "الجلسة غير موجودة أو غير مصرح بعرض تقريرها." };
  }

  const courseRel = sess.courses as unknown as
    | { title?: string; code?: string | null }
    | Array<{ title?: string; code?: string | null }>
    | null;
  const courseObj = Array.isArray(courseRel) ? courseRel[0] : courseRel;
  const studentMap = new Map((stuRows ?? []).map((s) => [s.id, s]));
  const reviewMap = new Map(
    (revRows ?? []).map((r) => [
      r.event_id as string,
      { note: (r.review_note as string | null) ?? null, at: r.created_at as string },
    ])
  );

  let totalSuccessfulAttendance = 0;
  let electronicAttendanceCount = 0;
  let manualAttendanceCount = 0;
  for (const a of attRows ?? []) {
    if (a.status === "present" || a.status === "manual") {
      totalSuccessfulAttendance += 1;
      if (a.attendance_source === "manual") manualAttendanceCount += 1;
      else electronicAttendanceCount += 1;
    }
  }

  let authenticationFailures = 0;
  let identityMismatchAttempts = 0;
  let suspiciousCredentialActivity = 0;
  let challengeReplayAttempts = 0;
  let rateLimitEvents = 0;
  let recoveryActivityCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let unreviewedCount = 0;

  const confirmedViolations: InstructorSecurityEventItem[] = [];
  const suspiciousForReview: InstructorSecurityEventItem[] = [];

  for (const row of eventRows ?? []) {
    const stu = row.student_id ? studentMap.get(row.student_id) : undefined;
    const rev = reviewMap.get(row.id);
    const mapped: InstructorSecurityEventItem = {
      id: row.id,
      event_type: row.event_type as SecurityEventType,
      risk_level: row.risk_level as SecurityRiskLevel,
      dedupe_key: row.dedupe_key ?? null,
      summary: row.summary,
      recommended_action: row.recommended_action ?? null,
      student_id: row.student_id ?? null,
      student_name: stu?.name ?? null,
      student_code: stu?.student_code ?? null,
      session_id: row.session_id ?? null,
      course_id: row.course_id ?? null,
      course_title: courseObj?.title ?? null,
      credential_row_id: row.credential_row_id ?? null,
      credential_ref: row.credential_ref ?? null,
      recovery_request_id: row.recovery_request_id ?? null,
      context: (row.context as Record<string, unknown>) ?? {},
      created_at: row.created_at,
      reviewed: Boolean(rev),
      reviewed_at: rev?.at ?? null,
      review_note: rev?.note ?? null,
    };

    if (mapped.risk_level === "HIGH") highCount += 1;
    else if (mapped.risk_level === "MEDIUM") mediumCount += 1;
    else lowCount += 1;
    if (!mapped.reviewed) unreviewedCount += 1;

    switch (mapped.event_type) {
      case "CREDENTIAL_AUTHENTICATION_FAILED":
        authenticationFailures += 1;
        suspiciousForReview.push(mapped);
        break;
      case "CREDENTIAL_IDENTITY_MISMATCH":
      case "MULTI_IDENTITY_ATTEMPT":
        identityMismatchAttempts += 1;
        confirmedViolations.push(mapped);
        break;
      case "SESSION_LOCK_VIOLATION":
        suspiciousCredentialActivity += 1;
        confirmedViolations.push(mapped);
        break;
      case "CHALLENGE_REPLAY_ATTEMPT":
        challengeReplayAttempts += 1;
        confirmedViolations.push(mapped);
        break;
      case "SUSPICIOUS_ATTENDANCE_ACTIVITY":
      case "ATTESTATION_VALIDATION_FAILED":
        suspiciousCredentialActivity += 1;
        suspiciousForReview.push(mapped);
        break;
      case "RATE_LIMIT_TRIGGERED":
        rateLimitEvents += 1;
        suspiciousForReview.push(mapped);
        break;
      case "RECOVERY_REQUESTED":
      case "RECOVERY_APPROVED":
      case "RECOVERY_REJECTED":
      case "CREDENTIAL_REBOUND":
        recoveryActivityCount += 1;
        break;
      default:
        break;
    }
  }

  return {
    ok: true,
    report: {
      session: {
        id: sess.id,
        course_id: sess.course_id,
        course_title: courseObj?.title ?? "مادة دراسية",
        course_code: courseObj?.code ?? null,
        is_active: sess.is_active,
        opened_at: sess.opened_at,
        closed_at: sess.closed_at,
      },
      totalSuccessfulAttendance,
      electronicAttendanceCount,
      manualAttendanceCount,
      authenticationFailures,
      identityMismatchAttempts,
      suspiciousCredentialActivity,
      challengeReplayAttempts,
      rateLimitEvents,
      recoveryActivityCount,
      highCount,
      mediumCount,
      lowCount,
      unreviewedCount,
      confirmedViolations,
      suspiciousForReview,
    },
  };
}
