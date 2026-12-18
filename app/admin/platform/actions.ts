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
  revalidatePath("/admin");
  return { success: true };
}
