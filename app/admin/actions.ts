"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { requireActiveInstructor } from "@/lib/auth";
import { isValidUuid } from "@/lib/security";

export async function adminLogoutAction() {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function createCourseAction(prevState: unknown, formData: FormData) {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  const title = formData.get("title")?.toString().trim() ?? "";
  const code = formData.get("code")?.toString().trim() ?? "";

  if (title.length < 2 || title.length > 150) {
    return { error: "يرجى إدخال اسم مادة صحيح (من 2 إلى 150 حرفاً)." };
  }

  if (code.length > 30) {
    return { error: "كود المادة يجب ألا يتجاوز 30 حرفاً." };
  }

  const { error } = await auth.context.supabase.from("courses").insert([
    {
      instructor_id: auth.context.userId,
      title,
      code: code || null,
    },
  ]);

  if (error) {
    console.error("[createCourseAction] Insert failed:", error.message);
    return { error: "حدث خطأ أثناء إضافة المادة." };
  }

  revalidatePath("/instructor");
  revalidatePath("/instructor/courses");
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/analytics");
  return { success: true };
}

export async function updateCourseAction(
  courseId: string,
  rawTitle: string,
  rawCode?: string | null
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId)) {
    return { error: "معرف المادة غير صالح." };
  }

  const title = typeof rawTitle === "string" ? rawTitle.trim() : "";
  const code = typeof rawCode === "string" ? rawCode.trim() : "";

  if (title.length < 2 || title.length > 150) {
    return { error: "يرجى إدخال اسم مادة صحيح (من 2 إلى 150 حرفاً)." };
  }

  if (code.length > 30) {
    return { error: "كود المادة يجب ألا يتجاوز 30 حرفاً." };
  }

  const { supabase, userId } = auth.context;
  const { data: updated, error } = await supabase
    .from("courses")
    .update({
      title,
      code: code || null,
    })
    .eq("id", courseId)
    .eq("instructor_id", userId)
    .select("id")
    .maybeSingle();

  if (error || !updated) {
    if (error) {
      console.error("[updateCourseAction] Update failed:", error.message);
    }
    return { error: updated ? "تعذر تحديث بيانات المادة." : "غير مصرح لك بتعديل هذه المادة." };
  }

  revalidatePath("/instructor");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/students");
  return { success: true };
}

export async function setCourseArchivedAction(
  courseId: string,
  archived: boolean
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId)) {
    return { error: "معرف المادة غير صالح." };
  }

  const { supabase, userId } = auth.context;

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("instructor_id", userId)
    .maybeSingle();

  if (!course) {
    return { error: "غير مصرح لك بإدارة هذه المادة." };
  }

  if (archived) {
    const { count: activeSessions } = await supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("instructor_id", userId)
      .eq("is_active", true);

    if ((activeSessions ?? 0) > 0) {
      return {
        error: "لا يمكن أرشفة المادة أثناء وجود جلسة حضور نشطة لها؛ يرجى إنهاء الجلسة أولاً.",
      };
    }
  }

  const { error } = await supabase
    .from("courses")
    .update({
      archived_at: archived ? new Date().toISOString() : null,
    })
    .eq("id", courseId)
    .eq("instructor_id", userId);

  if (error) {
    console.error("[setCourseArchivedAction] Update failed:", error.message);
    return { error: archived ? "تعذر أرشفة المادة." : "تعذر استعادة المادة." };
  }

  revalidatePath("/instructor");
  revalidatePath("/instructor/courses");
  revalidatePath(`/instructor/courses/${courseId}`);
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/students");
  revalidatePath("/instructor/analytics");
  return { success: true };
}

export async function deleteCourseSafeAction(
  courseId: string
): Promise<{ success: true } | { error: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  if (!isValidUuid(courseId)) {
    return { error: "معرف المادة غير صالح." };
  }

  const { supabase, userId } = auth.context;

  const { data: course } = await supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("instructor_id", userId)
    .maybeSingle();

  if (!course) {
    return { error: "غير مصرح لك بحذف هذه المادة." };
  }

  const [
    { count: enrollmentsCount },
    { count: sessionsCount },
    { count: attendanceCount },
  ] = await Promise.all([
    supabase
      .from("course_enrollments")
      .select("student_id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("instructor_id", userId),
    supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("instructor_id", userId),
    supabase
      .from("attendance")
      .select("id", { count: "exact", head: true })
      .eq("course_id", courseId)
      .eq("instructor_id", userId),
  ]);

  if ((enrollmentsCount ?? 0) > 0 || (sessionsCount ?? 0) > 0 || (attendanceCount ?? 0) > 0) {
    return {
      error:
        "لا يمكن حذف هذه المادة لوجود طلاب مقيدين أو جلسات/سجلات حضور تاريخية مرتبطة بها؛ يمكنك أرشفتها بدلاً من الحذف للحفاظ على سلامة السجلات.",
    };
  }

  const { error } = await supabase
    .from("courses")
    .delete()
    .eq("id", courseId)
    .eq("instructor_id", userId);

  if (error) {
    console.error("[deleteCourseSafeAction] Delete failed:", error.message);
    return {
      error:
        "تعذر حذف المادة لارتباطها بسجلات قائمة؛ يرجى استخدام خيار الأرشفة بدلاً من الحذف.",
    };
  }

  revalidatePath("/instructor");
  revalidatePath("/instructor/courses");
  revalidatePath("/instructor/attendance");
  revalidatePath("/instructor/analytics");
  return { success: true };
}
