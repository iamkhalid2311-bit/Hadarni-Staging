"use server";

import { revalidatePath } from "next/cache";
import {
  assertInstructorOwnsSession,
  requireActiveInstructor,
} from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  generateQrToken,
  generateTOTP,
  getCurrentTimeStep,
  getRemainingSecondsInStep,
} from "@/lib/totp";

export interface InstructorSessionSummary {
  id: string;
  course_id: string;
  is_active: boolean;
  opened_at: string;
}

async function getSessionDisplayTokensInternal(
  sessionId: string,
  instructorId: string
) {
  const admin = createAdminSupabaseClient();
  const { data: secretRow, error } = await admin
    .from("session_secrets")
    .select("secret_key")
    .eq("session_id", sessionId)
    .eq("instructor_id", instructorId)
    .single();

  if (error || !secretRow?.secret_key) {
    return { error: "تعذر استرجاع رمز الجلسة." };
  }

  const nowMs = Date.now();
  const timeStep = getCurrentTimeStep(nowMs);
  const otp = generateTOTP(secretRow.secret_key, timeStep);
  const qrToken = generateQrToken(secretRow.secret_key, sessionId, nowMs);
  const remainingSeconds = getRemainingSecondsInStep(nowMs);

  return { otp, qrToken, remainingSeconds };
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
    .select("id, course_id, is_active, opened_at")
    .eq("instructor_id", userId)
    .in("course_id", courseIds)
    .eq("is_active", true)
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

  revalidatePath("/admin/attendance");

  return {
    session,
    otp: tokens.otp,
    qrToken: tokens.qrToken,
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

  revalidatePath("/admin/attendance");
  return { success: true };
}

export async function getSessionAttendeesAction(sessionId: string) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { attendees: [] };
  }

  const { supabase, userId } = auth.context;
  const sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok) {
    return { attendees: [] };
  }

  const { data } = await supabase
    .from("attendance")
    .select(
      `
      status,
      attendance_source,
      manual_reason,
      recorded_at,
      students (id, name, student_code, academic_year)
    `
    )
    .eq("session_id", sessionId)
    .eq("instructor_id", userId)
    .order("recorded_at", { ascending: false });

  return { attendees: data ?? [] };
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

  const { supabase, userId } = auth.context;
  const sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok || !sessionCheck.isActive || !sessionCheck.courseId) {
    return { candidates: [], error: "الجلسة غير نشطة أو غير مصرح بها." };
  }

  const [{ data: enrollments, error: enrollErr }, { data: attended }] =
    await Promise.all([
      supabase
        .from("course_enrollments")
        .select(
          `
          students!inner (
            id,
            student_code,
            name,
            academic_year,
            is_active
          )
        `
        )
        .eq("course_id", sessionCheck.courseId)
        .eq("instructor_id", userId),
      supabase
        .from("attendance")
        .select("student_id")
        .eq("session_id", sessionId)
        .eq("instructor_id", userId),
    ]);

  if (enrollErr) {
    return { candidates: [], error: "تعذر تحميل قائمة الطلاب المسجلين." };
  }

  const attendedIds = new Set((attended ?? []).map((a) => a.student_id));
  const candidates: ManualAttendanceCandidate[] = [];

  for (const row of enrollments ?? []) {
    const rel = row.students as unknown as
      | (ManualAttendanceCandidate & { is_active?: boolean })
      | Array<ManualAttendanceCandidate & { is_active?: boolean }>
      | null;
    const st = Array.isArray(rel) ? rel[0] : rel;
    if (!st || !st.is_active || attendedIds.has(st.id)) continue;
    candidates.push({
      id: st.id,
      student_code: st.student_code,
      name: st.name,
      academic_year: st.academic_year,
    });
  }

  candidates.sort((a, b) => a.name.localeCompare(b.name, "ar"));
  return { candidates };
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

  if (!isValidUuid(sessionId) || !isValidUuid(studentId)) {
    return { error: "بيانات الجلسة أو الطالب غير صالحة." };
  }

  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (trimmedReason.length < 3 || trimmedReason.length > 300) {
    return { error: "يرجى كتابة سبب واضح للتسجيل اليدوي (من 3 إلى 300 حرف)." };
  }

  if (status !== "manual" && status !== "absent") {
    return { error: "حالة الحضور اليدوي غير صالحة." };
  }

  const cleanNotes =
    typeof notes === "string" && notes.trim().length > 0
      ? notes.trim().slice(0, 500)
      : null;

  const { supabase } = auth.context;
  const { error } = await supabase.rpc("instructor_record_manual_attendance", {
    p_session_id: sessionId,
    p_student_id: studentId,
    p_reason: trimmedReason,
    p_status: status,
    p_notes: cleanNotes,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("ALREADY_ATTENDED")) {
      return { error: "تم تسجيل حضور هذا الطالب مسبقاً في هذه الجلسة." };
    }
    if (msg.includes("SESSION_CLOSED")) {
      return { error: "لا يمكن التسجيل اليدوي في جلسة مغلقة." };
    }
    if (
      msg.includes("SESSION_NOT_OWNED") ||
      msg.includes("STUDENT_NOT_OWNED") ||
      msg.includes("UNAUTHORIZED_INSTRUCTOR")
    ) {
      return { error: "غير مصرح لك بتسجيل حضور هذا الطالب في هذه الجلسة." };
    }
    if (msg.includes("STUDENT_NOT_ENROLLED")) {
      return { error: "الطالب غير مقيد في مادة هذه الجلسة." };
    }
    if (msg.includes("STUDENT_INACTIVE")) {
      return { error: "حساب الطالب غير نشط." };
    }
    if (msg.includes("INSTRUCTOR_SUSPENDED")) {
      return { error: "تم تعليق حسابك من قبل إدارة المنصة." };
    }
    console.error("[recordManualAttendanceAction] RPC error:", msg);
    return { error: "تعذر تسجيل الحضور اليدوي." };
  }

  revalidatePath("/admin/attendance");
  return { success: true };
}
