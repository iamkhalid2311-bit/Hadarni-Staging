"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/auth";
import type { AccountStatus } from "@/lib/database.types";
import { isValidUuid } from "@/lib/security";

export interface PlatformInstructorSummary {
  id: string;
  name: string;
  email: string;
  account_status: AccountStatus;
  suspended_at: string | null;
  suspended_reason: string | null;
  created_at: string;
  courses_count: number;
  active_sessions_count: number;
}

export interface PlatformAuditLogItem {
  id: string;
  admin_user_id: string;
  target_instructor_id: string;
  target_instructor_name: string;
  action: "SUSPEND_INSTRUCTOR" | "REACTIVATE_INSTRUCTOR";
  reason: string | null;
  created_at: string;
}

export async function listPlatformInstructorsAction(): Promise<
  | {
      ok: true;
      currentAdminUserId: string;
      instructors: PlatformInstructorSummary[];
      auditLogs: PlatformAuditLogItem[];
    }
  | { ok: false; error: string }
> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  const { admin, adminUserId } = auth;

  const [
    { data: instructorRows, error: instErr },
    { data: courseRows },
    { data: sessionRows },
    { data: logRows },
    usersResult,
  ] = await Promise.all([
    admin
      .from("instructors")
      .select("id, name, account_status, suspended_at, suspended_reason, created_at")
      .order("created_at", { ascending: false }),
    admin.from("courses").select("instructor_id").is("archived_at", null),
    admin.from("sessions").select("instructor_id, is_active").eq("is_active", true),
    admin
      .from("platform_audit_logs")
      .select("id, admin_user_id, target_instructor_id, action, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(50),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
  ]);

  if (instErr) {
    console.error("[listPlatformInstructorsAction] Failed to query instructors:", instErr.message);
    return { ok: false, error: "تعذر تحميل قائمة المحاضرين." };
  }

  const emailMap = new Map<string, string>();
  const authUsers = usersResult?.data?.users ?? [];
  for (const u of authUsers) {
    if (u.id && u.email) {
      emailMap.set(u.id, u.email);
    }
  }

  const courseCounts = new Map<string, number>();
  for (const c of courseRows ?? []) {
    courseCounts.set(c.instructor_id, (courseCounts.get(c.instructor_id) ?? 0) + 1);
  }

  const activeSessionCounts = new Map<string, number>();
  for (const s of sessionRows ?? []) {
    if (s.is_active) {
      activeSessionCounts.set(
        s.instructor_id,
        (activeSessionCounts.get(s.instructor_id) ?? 0) + 1
      );
    }
  }

  const nameMap = new Map<string, string>();
  const instructors: PlatformInstructorSummary[] = (instructorRows ?? []).map((row) => {
    nameMap.set(row.id, row.name);
    return {
      id: row.id,
      name: row.name,
      email: emailMap.get(row.id) ?? "غير متوفر",
      account_status: (row.account_status as AccountStatus) === "suspended" ? "suspended" : "active",
      suspended_at: row.suspended_at,
      suspended_reason: row.suspended_reason,
      created_at: row.created_at,
      courses_count: courseCounts.get(row.id) ?? 0,
      active_sessions_count: activeSessionCounts.get(row.id) ?? 0,
    };
  });

  const auditLogs: PlatformAuditLogItem[] = (logRows ?? []).map((log) => ({
    id: log.id,
    admin_user_id: log.admin_user_id,
    target_instructor_id: log.target_instructor_id,
    target_instructor_name: nameMap.get(log.target_instructor_id) ?? log.target_instructor_id,
    action: log.action as "SUSPEND_INSTRUCTOR" | "REACTIVATE_INSTRUCTOR",
    reason: log.reason,
    created_at: log.created_at,
  }));

  return {
    ok: true,
    currentAdminUserId: adminUserId,
    instructors,
    auditLogs,
  };
}

export async function setPlatformInstructorStatusAction(
  instructorId: string,
  nextStatus: AccountStatus,
  reason?: string
): Promise<{ success: true } | { error: string }> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(instructorId)) {
    return { error: "معرف المحاضر غير صالح." };
  }

  if (nextStatus !== "active" && nextStatus !== "suspended") {
    return { error: "حالة الحساب المطلوبة غير صالحة." };
  }

  if (instructorId === auth.adminUserId && nextStatus === "suspended") {
    return { error: "لا يمكن تعليق حساب مالك المنصة النشط حالياً." };
  }

  const trimmedReason = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (nextStatus === "suspended" && trimmedReason.length < 3) {
    return { error: "يرجى إدخال سبب واضح لتعليق الحساب (3 أحرف على الأقل)." };
  }

  const { error } = await auth.admin.rpc("platform_set_instructor_status", {
    p_admin_user_id: auth.adminUserId,
    p_instructor_id: instructorId,
    p_status: nextStatus,
    p_reason: trimmedReason || null,
  });

  if (error) {
    console.error("[setPlatformInstructorStatusAction] RPC failed:", error.message);
    if (error.message.includes("INSTRUCTOR_NOT_FOUND")) {
      return { error: "المحاضر غير موجود في المنظومة." };
    }
    return { error: "تعذر تحديث حالة الحساب." };
  }

  revalidatePath("/admin/platform");
  revalidatePath("/platform");
  revalidatePath("/admin");
  return { success: true };
}

export interface PlatformCourseSummary {
  id: string;
  title: string;
  code: string | null;
  instructor_id: string;
  instructor_name: string;
  archived_at: string | null;
  created_at: string;
  enrollments_count: number;
  sessions_count: number;
}

export interface PlatformStudentSummary {
  id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
  instructor_id: string;
  instructor_name: string;
  has_device_bound: boolean;
  is_active: boolean;
  courses_titles: string[];
  created_at: string;
}

export interface PlatformSessionMonitorItem {
  id: string;
  course_title: string;
  instructor_name: string;
  is_active: boolean;
  opened_at: string;
  closed_at: string | null;
  attendance_count: number;
}

export interface PlatformSystemSettingsSummary {
  vercelRuntime: boolean;
  strictTrustedProxy: boolean;
  hmacSecretConfigured: boolean;
  trustedProxyHeaderConfigured: boolean;
  selfRegistrationOpen: boolean;
  modelArchitecture: string;
}

export async function getPlatformWorkspaceDataAction(): Promise<
  | {
      ok: true;
      currentAdminUserId: string;
      instructors: PlatformInstructorSummary[];
      courses: PlatformCourseSummary[];
      students: PlatformStudentSummary[];
      sessions: PlatformSessionMonitorItem[];
      auditLogs: PlatformAuditLogItem[];
      stats: {
        totalInstructors: number;
        activeInstructors: number;
        suspendedInstructors: number;
        totalCourses: number;
        archivedCourses: number;
        totalStudents: number;
        totalEnrollments: number;
        activeSessions: number;
        totalSessions: number;
        totalAttendanceRecords: number;
      };
      systemSettings: PlatformSystemSettingsSummary;
    }
  | { ok: false; error: string }
> {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  const { admin, adminUserId } = auth;

  // Note: Auth listUsers is capped at 1000 accounts for instructor email enrichment;
  // all platform KPI counts below come from exact PostgreSQL HEAD queries.
  const [
    { data: instructorRows, error: instErr },
    { data: courseRows },
    { data: studentRows },
    { data: enrollmentRows },
    { data: sessionRows },
    { data: attendanceRows },
    { data: logRows },
    usersResult,
    { count: instructorsTotalCount },
    { count: activeInstructorsCount },
    { count: suspendedInstructorsCount },
    { count: coursesTotalCount },
    { count: archivedCoursesCount },
    { count: studentsTotalCount },
    { count: activeEnrollmentsCount },
    { count: sessionsTotalCount },
    { count: activeSessionsCount },
    { count: attendanceTotalCount },
  ] = await Promise.all([
    admin
      .from("instructors")
      .select("id, name, account_status, suspended_at, suspended_reason, created_at")
      .order("created_at", { ascending: false }),
    admin
      .from("courses")
      .select("id, instructor_id, title, code, archived_at, created_at")
      .order("created_at", { ascending: false }),
    admin
      .from("students")
      .select("id, instructor_id, student_code, name, academic_year, has_device_bound, has_webauthn_credential, is_active, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("course_enrollments")
      .select("course_id, student_id")
      .is("removed_at", null)
      .limit(2000),
    admin
      .from("sessions")
      .select("id, course_id, instructor_id, is_active, opened_at, closed_at")
      .order("opened_at", { ascending: false })
      .limit(200),
    admin
      .from("attendance")
      .select("session_id")
      .limit(5000),
    admin
      .from("platform_audit_logs")
      .select("id, admin_user_id, target_instructor_id, action, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    admin.from("instructors").select("id", { count: "exact", head: true }),
    admin
      .from("instructors")
      .select("id", { count: "exact", head: true })
      .eq("account_status", "active"),
    admin
      .from("instructors")
      .select("id", { count: "exact", head: true })
      .eq("account_status", "suspended"),
    admin.from("courses").select("id", { count: "exact", head: true }),
    admin
      .from("courses")
      .select("id", { count: "exact", head: true })
      .not("archived_at", "is", null),
    admin.from("students").select("id", { count: "exact", head: true }),
    admin
      .from("course_enrollments")
      .select("student_id", { count: "exact", head: true })
      .is("removed_at", null),
    admin.from("sessions").select("id", { count: "exact", head: true }),
    admin
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("is_active", true),
    admin.from("attendance").select("id", { count: "exact", head: true }),
  ]);

  if (instErr) {
    console.error("[getPlatformWorkspaceDataAction] Failed:", instErr.message);
    return { ok: false, error: "تعذر تحميل بيانات لوحة المنصة." };
  }

  const emailMap = new Map<string, string>();
  for (const u of usersResult?.data?.users ?? []) {
    if (u.id && u.email) emailMap.set(u.id, u.email);
  }

  const instructorNameMap = new Map<string, string>();
  for (const row of instructorRows ?? []) {
    instructorNameMap.set(row.id, row.name);
  }

  const courseTitleMap = new Map<string, string>();
  const courseEnrollCount = new Map<string, number>();
  const courseSessionCount = new Map<string, number>();
  const instCourseCount = new Map<string, number>();
  const instActiveSessionCount = new Map<string, number>();
  const studentCourseTitles = new Map<string, string[]>();

  for (const c of courseRows ?? []) {
    courseTitleMap.set(c.id, c.title);
    if (!c.archived_at) {
      instCourseCount.set(c.instructor_id, (instCourseCount.get(c.instructor_id) ?? 0) + 1);
    }
  }

  for (const e of enrollmentRows ?? []) {
    courseEnrollCount.set(e.course_id, (courseEnrollCount.get(e.course_id) ?? 0) + 1);
    const title = courseTitleMap.get(e.course_id);
    if (title) {
      const list = studentCourseTitles.get(e.student_id) ?? [];
      list.push(title);
      studentCourseTitles.set(e.student_id, list);
    }
  }

  const sessionAttendanceCount = new Map<string, number>();
  for (const a of attendanceRows ?? []) {
    sessionAttendanceCount.set(
      a.session_id,
      (sessionAttendanceCount.get(a.session_id) ?? 0) + 1
    );
  }

  for (const s of sessionRows ?? []) {
    courseSessionCount.set(s.course_id, (courseSessionCount.get(s.course_id) ?? 0) + 1);
    if (s.is_active) {
      instActiveSessionCount.set(
        s.instructor_id,
        (instActiveSessionCount.get(s.instructor_id) ?? 0) + 1
      );
    }
  }

  const instructors: PlatformInstructorSummary[] = (instructorRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    email: emailMap.get(row.id) ?? "غير متوفر",
    account_status: (row.account_status as AccountStatus) === "suspended" ? "suspended" : "active",
    suspended_at: row.suspended_at,
    suspended_reason: row.suspended_reason,
    created_at: row.created_at,
    courses_count: instCourseCount.get(row.id) ?? 0,
    active_sessions_count: instActiveSessionCount.get(row.id) ?? 0,
  }));

  const courses: PlatformCourseSummary[] = (courseRows ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    code: c.code ?? null,
    instructor_id: c.instructor_id,
    instructor_name: instructorNameMap.get(c.instructor_id) ?? c.instructor_id,
    archived_at: c.archived_at ?? null,
    created_at: c.created_at,
    enrollments_count: courseEnrollCount.get(c.id) ?? 0,
    sessions_count: courseSessionCount.get(c.id) ?? 0,
  }));

  const students: PlatformStudentSummary[] = (studentRows ?? []).map((st) => ({
    id: st.id,
    student_code: st.student_code,
    name: st.name,
    academic_year: st.academic_year ?? null,
    instructor_id: st.instructor_id,
    instructor_name: instructorNameMap.get(st.instructor_id) ?? st.instructor_id,
    has_device_bound: Boolean(st.has_device_bound || st.has_webauthn_credential),
    is_active: Boolean(st.is_active),
    courses_titles: studentCourseTitles.get(st.id) ?? [],
    created_at: st.created_at,
  }));

  const sessions: PlatformSessionMonitorItem[] = (sessionRows ?? []).map((s) => ({
    id: s.id,
    course_title: courseTitleMap.get(s.course_id) ?? "مادة دراسية",
    instructor_name: instructorNameMap.get(s.instructor_id) ?? s.instructor_id,
    is_active: s.is_active,
    opened_at: s.opened_at,
    closed_at: s.closed_at ?? null,
    attendance_count: sessionAttendanceCount.get(s.id) ?? 0,
  }));

  const auditLogs: PlatformAuditLogItem[] = (logRows ?? []).map((log) => ({
    id: log.id,
    admin_user_id: log.admin_user_id,
    target_instructor_id: log.target_instructor_id,
    target_instructor_name:
      instructorNameMap.get(log.target_instructor_id) ?? log.target_instructor_id,
    action: log.action as "SUSPEND_INSTRUCTOR" | "REACTIVATE_INSTRUCTOR",
    reason: log.reason,
    created_at: log.created_at,
  }));

  return {
    ok: true,
    currentAdminUserId: adminUserId,
    instructors,
    courses,
    students,
    sessions,
    auditLogs,
    stats: {
      totalInstructors: instructorsTotalCount ?? 0,
      activeInstructors: activeInstructorsCount ?? 0,
      suspendedInstructors: suspendedInstructorsCount ?? 0,
      totalCourses: coursesTotalCount ?? 0,
      archivedCourses: archivedCoursesCount ?? 0,
      totalStudents: studentsTotalCount ?? 0,
      totalEnrollments: activeEnrollmentsCount ?? 0,
      activeSessions: activeSessionsCount ?? 0,
      totalSessions: sessionsTotalCount ?? 0,
      totalAttendanceRecords: attendanceTotalCount ?? 0,
    },
    systemSettings: {
      vercelRuntime: process.env.VERCEL === "1",
      strictTrustedProxy:
        process.env.STRICT_TRUSTED_PROXY?.trim().toLowerCase() === "true",
      hmacSecretConfigured: Boolean(process.env.ATTENDANCE_HMAC_SECRET),
      trustedProxyHeaderConfigured: Boolean(process.env.TRUSTED_PROXY_HEADER),
      selfRegistrationOpen: true,
      modelArchitecture: "Model A — Independent Per-Instructor Workspaces + RLS",
    },
  };
}
