"use server";

import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { normalizeSafeRedirectPath, ROUTES } from "@/lib/routes";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function loginAction(prevState: unknown, formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const requestedNext = String(formData.get("next") ?? "").trim();

  if (!email || !EMAIL_REGEX.test(email) || !password) {
    return { error: "يرجى إدخال بريد إلكتروني صحيح وكلمة مرور." };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.session || !data.user) {
    return { error: "فشل تسجيل الدخول. تأكد من البريد الإلكتروني وكلمة المرور." };
  }

  // Distinguish Platform Administrator from ordinary Instructors without conflating roles
  const admin = createAdminSupabaseClient();
  const [{ data: platformAdmin }, { data: instructor }] = await Promise.all([
    admin
      .from("platform_admins")
      .select("user_id, is_active, revoked_at")
      .eq("user_id", data.user.id)
      .eq("is_active", true)
      .is("revoked_at", null)
      .maybeSingle(),
    supabase
      .from("instructors")
      .select("id, account_status")
      .eq("id", data.user.id)
      .maybeSingle(),
  ]);

  if (platformAdmin) {
    const allowed =
      instructor && instructor.account_status === "active"
        ? [ROUTES.platformAdmin, ROUTES.instructor]
        : [ROUTES.platformAdmin];
    const target = normalizeSafeRedirectPath(requestedNext, allowed, ROUTES.platformAdmin);
    redirect(target);
  }

  if (!instructor) {
    await supabase.auth.signOut();
    return { error: "هذا الحساب غير مسجل في المنظومة." };
  }

  if (instructor.account_status !== "active") {
    await supabase.auth.signOut();
    return {
      error: "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الإدارة.",
    };
  }

  const target = normalizeSafeRedirectPath(
    requestedNext,
    [ROUTES.instructor],
    ROUTES.instructor
  );
  redirect(target);
}

export async function signupAction(prevState: unknown, formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  if (name.length < 2 || name.length > 100) {
    return { error: "يرجى إدخال اسم صحيح (من 2 إلى 100 حرف)." };
  }

  if (!EMAIL_REGEX.test(email)) {
    return { error: "يرجى إدخال بريد إلكتروني صحيح." };
  }

  if (password.length < 8) {
    return { error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل." };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name },
    },
  });

  if (error || !data.user) {
    return { error: "تعذر إنشاء الحساب. قد يكون البريد الإلكتروني مستخدماً مسبقاً." };
  }

  // The auth.users trigger creates `public.instructors` with `account_status = 'active'`
  // automatically (self-service SaaS).
  if (!data.session) {
    return {
      error: "تم إنشاء الحساب بنجاح. يرجى تأكيد بريدك الإلكتروني ثم تسجيل الدخول.",
    };
  }

  const { data: instructor } = await supabase
    .from("instructors")
    .select("account_status")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!instructor || instructor.account_status !== "active") {
    await supabase.auth.signOut();
    return {
      error: "تعذر تفعيل جلسة الحساب حالياً. يرجى المحاولة لاحقاً.",
    };
  }

  redirect(ROUTES.instructor);
}
