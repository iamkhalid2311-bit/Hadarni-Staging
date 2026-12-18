"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { requireActiveInstructor } from "@/lib/auth";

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

  revalidatePath("/admin");
  revalidatePath("/admin/courses");
  return { success: true };
}
