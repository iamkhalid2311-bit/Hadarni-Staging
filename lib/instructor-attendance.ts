import type { createServerSupabaseClient } from "@/lib/supabase/server";
import { assertInstructorOwnsSession } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  generateQrToken,
  generateTOTP,
  getServerTimingMetadata,
  type ServerTimingMetadata,
} from "@/lib/totp";
import type {
  EnrollmentRequestStatus,
} from "@/lib/database.types";
import type { InstructorEnrollmentRequestItem } from "@/app/admin/security/actions";
import type { LiveAttendeeItem, ManualCandidateItem } from "@/lib/attendance-live";

type ServerSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

export async function getSessionDisplayTokensForInstructor(
  sessionId: string,
  instructorId: string
): Promise<
  | {
      otp: string;
      qrToken: string;
      remainingSeconds: number;
      timing: ServerTimingMetadata;
      error?: undefined;
    }
  | {
      error: string;
      otp?: undefined;
      qrToken?: undefined;
      remainingSeconds?: undefined;
      timing?: undefined;
    }
> {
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
  const timing = getServerTimingMetadata(nowMs);
  const otp = generateTOTP(secretRow.secret_key, timing.step);
  const qrToken = generateQrToken(secretRow.secret_key, sessionId, nowMs);

  return {
    otp,
    qrToken,
    remainingSeconds: timing.remainingSeconds,
    timing,
  };
}

export async function fetchSessionAttendeesForInstructor(
  supabase: ServerSupabase,
  sessionId: string,
  userId: string
): Promise<{ attendees: LiveAttendeeItem[]; error?: string }> {
  const sessionCheck = await assertInstructorOwnsSession(supabase, sessionId, userId);
  if (!sessionCheck.ok) {
    return { attendees: [], error: "الجلسة غير مصرح بها." };
  }

  const { data, error } = await supabase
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

  if (error) {
    return { attendees: [], error: "تعذر تحميل سجل الحضور." };
  }

  return { attendees: (data as unknown as LiveAttendeeItem[]) ?? [] };
}

export async function fetchManualCandidatesForInstructor(
  supabase: ServerSupabase,
  sessionId: string,
  userId: string
): Promise<{ candidates: ManualCandidateItem[]; error?: string }> {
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
        .eq("instructor_id", userId)
        .is("removed_at", null),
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
  const candidates: ManualCandidateItem[] = [];

  for (const row of enrollments ?? []) {
    const rel = row.students as unknown as
      | (ManualCandidateItem & { is_active?: boolean })
      | Array<ManualCandidateItem & { is_active?: boolean }>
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

function mapManualRpcError(msg: string): string {
  if (msg.includes("ALREADY_ATTENDED")) {
    return "تم تسجيل حضور هذا الطالب مسبقاً في هذه الجلسة.";
  }
  if (msg.includes("SESSION_CLOSED")) {
    return "لا يمكن التسجيل اليدوي في جلسة مغلقة.";
  }
  if (msg.includes("COURSE_ARCHIVED")) {
    return "لا يمكن تسجيل الحضور اليدوي لمادة مؤرشفة.";
  }
  if (
    msg.includes("SESSION_NOT_OWNED") ||
    msg.includes("STUDENT_NOT_OWNED") ||
    msg.includes("UNAUTHORIZED_COURSE") ||
    msg.includes("UNAUTHORIZED_INSTRUCTOR")
  ) {
    return "غير مصرح لك بتسجيل حضور هذا الطالب في هذه الجلسة.";
  }
  if (msg.includes("STUDENT_NOT_ENROLLED")) {
    return "الطالب غير مقيد في مادة هذه الجلسة.";
  }
  if (msg.includes("STUDENT_INACTIVE")) {
    return "حساب الطالب غير نشط.";
  }
  if (msg.includes("INSTRUCTOR_SUSPENDED")) {
    return "تم تعليق حسابك من قبل إدارة المنصة.";
  }
  return "تعذر تسجيل الحضور اليدوي.";
}

export async function recordManualAttendanceForInstructor(
  supabase: ServerSupabase,
  userId: string,
  input: {
    sessionId: string;
    studentId: string;
    reason: string;
    status?: "manual" | "absent";
    notes?: string;
  }
): Promise<
  | { success: true; attendee: LiveAttendeeItem | null; error?: undefined }
  | { error: string; success?: undefined; attendee?: undefined }
> {
  const { sessionId, studentId, reason, status = "manual", notes } = input;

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

  const { data: rpcData, error } = await supabase.rpc(
    "instructor_record_manual_attendance",
    {
      p_session_id: sessionId,
      p_student_id: studentId,
      p_reason: trimmedReason,
      p_status: status,
      p_notes: cleanNotes,
    }
  );

  if (error) {
    const mapped = mapManualRpcError(error.message ?? "");
    if (mapped === "تعذر تسجيل الحضور اليدوي.") {
      console.error("[recordManualAttendanceForInstructor] RPC error:", error.message);
    }
    return { error: mapped };
  }

  const rpcRow = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
    | {
        attendance_id?: string;
        status?: string;
        attendance_source?: string;
        recorded_at?: string;
      }
    | null
    | undefined;

  let attendee: LiveAttendeeItem | null = null;
  if (rpcRow?.recorded_at) {
    const { data: stu } = await supabase
      .from("students")
      .select("id, name, student_code, academic_year")
      .eq("id", studentId)
      .eq("instructor_id", userId)
      .maybeSingle();

    if (stu) {
      attendee = {
        status: rpcRow.status ?? status,
        attendance_source: rpcRow.attendance_source ?? "manual",
        manual_reason: trimmedReason,
        recorded_at: rpcRow.recorded_at,
        students: {
          id: stu.id,
          name: stu.name,
          student_code: stu.student_code,
          academic_year: stu.academic_year ?? null,
        },
      };
    }
  }

  return { success: true, attendee };
}

export async function fetchInstructorEnrollmentRequests(
  supabase: ServerSupabase,
  userId: string,
  sessionId?: string
): Promise<
  | { ok: true; requests: InstructorEnrollmentRequestItem[] }
  | { ok: false; error: string }
> {
  if (sessionId && !isValidUuid(sessionId)) {
    return { ok: false, error: "معرف الجلسة غير صالح." };
  }

  let query = supabase
    .from("webauthn_enrollment_requests")
    .select("*")
    .eq("instructor_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (sessionId) {
    query = query.eq("session_id", sessionId);
  }

  const { data: rows, error } = await query;

  if (error) {
    console.error("[fetchInstructorEnrollmentRequests] Failed:", error.message);
    return { ok: false, error: "تعذر تحميل طلبات ربط الأجهزة." };
  }

  const reqRows = rows ?? [];
  if (reqRows.length === 0) {
    return { ok: true, requests: [] };
  }

  const uniqueStudentIds = Array.from(new Set(reqRows.map((r) => r.student_id)));
  const uniqueCourseIds = Array.from(
    new Set(reqRows.map((r) => r.course_id).filter((id): id is string => Boolean(id)))
  );

  let stuQuery = supabase
    .from("students")
    .select("id, name, student_code")
    .eq("instructor_id", userId);
  if (uniqueStudentIds.length === 1) {
    stuQuery = stuQuery.eq("id", uniqueStudentIds[0]);
  }

  let courseQuery = supabase
    .from("courses")
    .select("id, title")
    .eq("instructor_id", userId);
  if (uniqueCourseIds.length === 1) {
    courseQuery = courseQuery.eq("id", uniqueCourseIds[0]);
  }

  const [{ data: stuRows }, { data: courseRows }] = await Promise.all([
    stuQuery,
    uniqueCourseIds.length > 0
      ? courseQuery
      : Promise.resolve({ data: [] as Array<{ id: string; title: string }> }),
  ]);

  const studentMap = new Map((stuRows ?? []).map((s) => [s.id, s]));
  const courseMap = new Map((courseRows ?? []).map((c) => [c.id, c.title]));
  const nowIso = new Date().toISOString();

  const requests: InstructorEnrollmentRequestItem[] = reqRows.map((er) => {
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
