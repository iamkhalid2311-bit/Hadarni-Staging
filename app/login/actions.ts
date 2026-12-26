"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { buildServerAuthCallbackUrl } from "@/lib/auth-origin";
import { resolvePostAuthDestination } from "@/lib/auth-destination";
import { ROUTES } from "@/lib/routes";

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

  const dest = await resolvePostAuthDestination({
    supabase,
    userId: data.user.id,
    requestedNext,
  });

  if (!dest.ok) {
    return {
      error:
        dest.reason === "suspended"
          ? "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الإدارة."
          : "هذا الحساب غير مسجل في المنظومة.",
    };
  }

  redirect(dest.destination);
}

export async function signupAction(
  prevState: unknown,
  formData: FormData
): Promise<{ error?: string; success?: string } | undefined> {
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

  const emailRedirectTo = buildServerAuthCallbackUrl(await headers());
  if (!emailRedirectTo) {
    return {
      error: "تعذر تحديد رابط تأكيد البريد المعتمد للبيئة الحالية. يرجى التواصل مع الدعم.",
    };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name },
      emailRedirectTo,
    },
  });

  if (error || !data.user) {
    return { error: "تعذر إنشاء الحساب. قد يكون البريد الإلكتروني مستخدماً مسبقاً." };
  }

  // The auth.users trigger creates `public.instructors` with `account_status = 'active'`
  // automatically (self-service SaaS).
  if (!data.session) {
    return {
      success:
        "تم إنشاء الحساب بنجاح. أرسلنا رابط التأكيد إلى بريدك الإلكتروني؛ يرجى فتح الرسالة والضغط على الرابط لإكمال التفعيل ثم تسجيل الدخول.",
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
