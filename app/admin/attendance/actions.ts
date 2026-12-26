"use server";

import {
  assertInstructorOwnsSession,
  requireActiveInstructor,
} from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import type { ServerTimingMetadata } from "@/lib/totp";
import {
  computeSessionLifecycleStatus,
  resolveSessionExpiresAtMs,
  type SessionLifecycleStatus,
} from "@/lib/session-lifecycle";
import {
  extendSessionForInstructor,
  fetchManualCandidatesForInstructor,
  fetchSessionAttendeesForInstructor,
  getSessionDisplayTokensForInstructor,
  reconcileExpiredSessions,
  recordManualAttendanceForInstructor,
} from "@/lib/instructor-attendance";

export interface InstructorSessionSummary {
  id: string;
  course_id: string;
  is_active: boolean;
  opened_at: string;
  expires_at?: string;
}

export interface InstructorCourseOption {
  id: string;
  title: string;
  code: string | null;
}

export interface InstructorSessionRecord {
  id: string;
  course_id: string;
  course_title: string;
  course_code: string | null;
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
  expires_at: string;
  close_reason: string | null;
  lifecycle_status: SessionLifecycleStatus;
  attendance_count: number;
}

async function getSessionDisplayTokensInternal(
  sessionId: string,
  instructorId: string
) {
  return getSessionDisplayTokensForInstructor(sessionId, instructorId);
}

export async function getInstructorAttendanceInitAction() {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return {
      error: auth.error,
      courses: [],
      activeSession: null,
      otp: "",
      qrToken: "",
    };
  }

  await reconcileExpiredSessions();

  const { supabase, userId } = auth.context;
  const { data: courses } = await supabase
    .from("courses")
    .select("id, title")
    .eq("instructor_id", userId)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  const courseIds = (courses ?? []).map((c) => c.id);
  if (courseIds.length === 0) {
    return { courses: [], activeSession: null, otp: "", qrToken: "" };
  }

  const { data: activeSession } = await supabase
    .from("sessions")
    .select("id, course_id, is_active, opened_at, closed_at, expires_at")
    .eq("instructor_id", userId)
    .in("course_id", courseIds)
    .eq("is_active", true)
    .is("closed_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("opened_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!activeSession) {
    return { courses: courses ?? [], activeSession: null, otp: "", qrToken: "" };
  }

  const tokens = await getSessionDisplayTokensInternal(activeSession.id, userId);
  return {
    courses: courses ?? [],
    activeSession: activeSession as InstructorSessionSummary,
    otp: tokens.otp ?? "",
    qrToken: tokens.qrToken ?? "",
    timing: tokens.timing ?? null,
  };
}

export async function getSessionsManagementInitAction(
  requestedCourseId?: string,
  requestedSessionId?: string
): Promise<{
  error?: string;
  courses: InstructorCourseOption[];
  sessions: InstructorSessionRecord[];
  initialCourseId: string;
  initialPresentSession: InstructorSessionRecord | null;
  initialHistorySession: InstructorSessionRecord | null;
  otp: string;
  qrToken: string;
  timing: ServerTimingMetadata | null;
}> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return {
      error: auth.error,
      courses: [],
      sessions: [],
      initialCourseId: "",
      initialPresentSession: null,
      initialHistorySession: null,
      otp: "",
      qrToken: "",
      timing: null,
    };
  }

  await reconcileExpiredSessions();

  const { supabase, userId } = auth.context;
  const [{ data: courseRows }, { data: sessionRows }] = await Promise.all([
    supabase
      .from("courses")
      .select("id, title, code")
      .eq("instructor_id", userId)
      .is("archived_at", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("sessions")
      .select("id, course_id, is_active, opened_at, closed_at, expires_at, close_reason, courses(title, code), attendance(count)")
      .eq("instructor_id", userId)
      .order("opened_at", { ascending: false })
      .limit(100),
  ]);

  const courses: InstructorCourseOption[] = (courseRows ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    code: c.code ?? null,
  }));

  const nowMs = Date.now();
  const sessions: InstructorSessionRecord[] = (sessionRows ?? []).map((row) => {
    const courseRel = row.courses as unknown as
      | { title?: string; code?: string | null }
      | Array<{ title?: string; code?: string | null }>
      | null;
    const courseObj = Array.isArray(courseRel) ? courseRel[0] : courseRel;
    const attRel = row.attendance as unknown as Array<{ count?: number }> | null;
    const expiresMs = resolveSessionExpiresAtMs(row);
    const expiresAtIso = Number.isNaN(expiresMs)
      ? row.opened_at
      : new Date(expiresMs).toISOString();
    const closeReason =
      (row as { close_reason?: string | null }).close_reason ?? null;
    return {
      id: row.id,
      course_id: row.course_id,
      course_title: courseObj?.title ?? "مادة دراسية",
      course_code: courseObj?.code ?? null,
      is_active: row.is_active,
      opened_at: row.opened_at,
      closed_at: row.closed_at,
      expires_at: expiresAtIso,
      close_reason: closeReason,
      lifecycle_status: computeSessionLifecycleStatus(
        {
          is_active: row.is_active,
          opened_at: row.opened_at,
          closed_at: row.closed_at,
          expires_at: expiresAtIso,
          close_reason: closeReason,
        },
        nowMs
      ),
      attendance_count: Number(attRel?.[0]?.count ?? 0),
    };
  });

  const validCourseIds = new Set(courses.map((c) => c.id));
  const deepSession =
    requestedSessionId && isValidUuid(requestedSessionId)
      ? sessions.find((s) => s.id === requestedSessionId) ?? null
      : null;

  let initialCourseId = "";
  if (deepSession && validCourseIds.has(deepSession.course_id)) {
    initialCourseId = deepSession.course_id;
  } else if (requestedCourseId && isValidUuid(requestedCourseId) && validCourseIds.has(requestedCourseId)) {
    initialCourseId = requestedCourseId;
  }

  let initialPresentSession: InstructorSessionRecord | null = null;
  let initialHistorySession: InstructorSessionRecord | null = null;
  let otp = "";
  let qrToken = "";
  let timing: ServerTimingMetadata | null = null;

  if (deepSession) {
    if (deepSession.lifecycle_status === "active") {
      const tokens = await getSessionDisplayTokensInternal(deepSession.id, userId);
      if (!tokens.error) {
        initialPresentSession = deepSession;
        otp = tokens.otp ?? "";
        qrToken = tokens.qrToken ?? "";
        timing = tokens.timing ?? null;
      }
    } else {
      initialHistorySession = deepSession;
    }
  }

  return {
    courses,
    sessions,
    initialCourseId,
    initialPresentSession,
    initialHistorySession,
    otp,
    qrToken,
    timing,
  };
}

export async function startSessionAction(courseId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId)) {
    return { error: "معرف المادة غير صالح." };
  }

  await reconcileExpiredSessions();

  const { supabase, userId } = auth.context;
  const { data, error: rpcError } = await supabase.rpc("start_session_atomic", {
    p_course_id: courseId,
  });

  const session = (Array.isArray(data) ? data[0] : data) as
    | InstructorSessionSummary
    | null
    | undefined;

  if (rpcError || !session?.id) {
    const errMsg = rpcError?.message ?? "";
    console.error("[startSessionAction] Atomic RPC rejected:", errMsg || "NO_SESSION_RETURNED");
    if (errMsg.includes("ACTIVE_SESSION_ALREADY_EXISTS")) {
      return { error: "توجد جلسة حضور نشطة حالياً؛ يرجى إغلاقها قبل بدء جلسة جديدة." };
    }
    if (errMsg.includes("INSTRUCTOR_SUSPENDED")) {
      return { error: "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الدعم." };
    }
    if (errMsg.includes("UNAUTHORIZED_COURSE")) {
      return { error: "غير مصرح لك ببدء جلسة لهذه المادة." };
    }
    if (errMsg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك. يرجى تسجيل الدخول." };
    }
    return { error: "حدث خطأ أثناء بدء الجلسة." };
  }

  const tokens = await getSessionDisplayTokensInternal(session.id, userId);
  if (tokens.error || !tokens.otp || !tokens.qrToken) {
    console.error("[startSessionAction] Display token setup failed for session:", session.id);
    const { error: cleanupError } = await supabase.rpc("close_session_atomic", {
      p_session_id: session.id,
    });
    if (cleanupError) {
      console.error(
        "[startSessionAction] Failed to close session after token setup failure:",
        session.id,
        cleanupError.message
      );
      return {
        error:
          "تعذر تهيئة رموز العرض وتعذر إغلاق الجلسة تلقائياً. يرجى تحديث الصفحة وإغلاق الجلسة يدوياً.",
      };
    }
    return { error: "تعذر تهيئة رموز العرض للجلسة وتم إغلاقها بأمان. يرجى المحاولة مرة أخرى." };
  }

  return {
    session,
    otp: tokens.otp,
    qrToken: tokens.qrToken,
    timing: tokens.timing,
  };
}

export async function getSessionOtpAction(sessionId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  const { supabase, userId } = auth.context;
  const sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok || !sessionCheck.isActive) {
    return { error: "الجلسة غير نشطة أو غير مصرح بها." };
  }

  return await getSessionDisplayTokensInternal(sessionId, userId);
}

export async function extendSessionAction(
  sessionId: string,
  extensionMinutes: number
) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  return extendSessionForInstructor(
    auth.context.supabase,
    auth.context.userId,
    sessionId,
    extensionMinutes
  );
}

export async function closeSessionAction(sessionId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(sessionId)) {
    return { error: "معرف الجلسة غير صالح." };
  }

  const { supabase } = auth.context;
  const { error } = await supabase.rpc("close_session_atomic", {
    p_session_id: sessionId,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("SESSION_NOT_OWNED") || msg.includes("UNAUTHORIZED_INSTRUCTOR")) {
      return { error: "غير مصرح لك بإغلاق هذه الجلسة." };
    }
    if (msg.includes("SESSION_ALREADY_CLOSED")) {
      return { error: "الجلسة مغلقة مسبقاً." };
    }
    if (msg.includes("INSTRUCTOR_SUSPENDED")) {
      return { error: "تم تعليق حسابك من قبل إدارة المنصة." };
    }
    console.error("[closeSessionAction] Atomic RPC failed:", msg);
    return { error: "تعذر إغلاق الجلسة." };
  }

  return { success: true };
}

export async function getSessionAttendeesAction(sessionId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { attendees: [] };
  }

  const { attendees } = await fetchSessionAttendeesForInstructor(
    auth.context.supabase,
    sessionId,
    auth.context.userId
  );
  return { attendees };
}

export interface ManualAttendanceCandidate {
  id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
}

export async function getSessionManualCandidatesAction(sessionId: string): Promise<{
  candidates: ManualAttendanceCandidate[];
  error?: string;
}> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { candidates: [], error: auth.error };
  }

  return fetchManualCandidatesForInstructor(
    auth.context.supabase,
    sessionId,
    auth.context.userId
  );
}

export async function recordManualAttendanceAction(
  sessionId: string,
  studentId: string,
  reason: string,
  status: "manual" | "absent" = "manual",
  notes?: string
) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  return recordManualAttendanceForInstructor(
    auth.context.supabase,
    auth.context.userId,
    {
      sessionId,
      studentId,
      reason,
      status,
      notes,
    }
  );
}
