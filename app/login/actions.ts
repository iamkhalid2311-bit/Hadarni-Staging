"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { buildServerAuthCallbackUrl } from "@/lib/auth-origin";
import { resolvePostAuthDestination } from "@/lib/auth-destination";
import { requireActiveInstructor } from "@/lib/auth";
import { ROUTES } from "@/lib/routes";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const GENERIC_RESET_REQUEST_SUCCESS =
  "إذا كان هذا البريد الإلكتروني مسجلاً لدينا، فقد أرسلنا رابط إعادة تعيين كلمة المرور. يرجى التحقق من بريدك الوارد ومجلد الرسائل غير المرغوب فيها.";

function isRateLimitError(err: { status?: number; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.status === 429) return true;
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("rate limit") || msg.includes("too many requests");
}

function isReauthError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = (err.code ?? "").toLowerCase();
  const msg = (err.message ?? "").toLowerCase();
  return (
    code.includes("reauthentication") ||
    msg.includes("reauthentication") ||
    msg.includes("re-authenticate") ||
    msg.includes("recent login")
  );
}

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

  if (password.length < MIN_PASSWORD_LENGTH) {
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

export async function requestPasswordResetAction(
  prevState: unknown,
  formData: FormData
): Promise<{ error?: string; success?: string }> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();

  if (!email || !EMAIL_REGEX.test(email)) {
    return { error: "يرجى إدخال بريد إلكتروني صحيح." };
  }

  const callbackUrl = buildServerAuthCallbackUrl(await headers());
  if (!callbackUrl) {
    return {
      error: "تعذر تحديد رابط الاستعادة المعتمد للبيئة الحالية. يرجى التواصل مع الدعم.",
    };
  }

  const redirectTo = `${callbackUrl}?next=${encodeURIComponent(ROUTES.resetPassword)}`;

  try {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    });

    if (error) {
      if (isRateLimitError(error)) {
        return {
          error: "تم تجاوز الحد المسموح به لطلبات الاستعادة. يرجى الانتظار قليلاً والمحاولة مرة أخرى.",
        };
      }
      const lowerMsg = (error.message ?? "").toLowerCase();
      const status = (error as { status?: number }).status;
      if (
        (typeof status === "number" && status >= 500) ||
        lowerMsg.includes("fetch failed") ||
        lowerMsg.includes("network") ||
        lowerMsg.includes("timeout")
      ) {
        return {
          error: "تعذر الاتصال بخدمة البريد حالياً. يرجى المحاولة مرة أخرى لاحقاً.",
        };
      }
      // Anti-enumeration: never reveal whether the email exists.
      return { success: GENERIC_RESET_REQUEST_SUCCESS };
    }

    return { success: GENERIC_RESET_REQUEST_SUCCESS };
  } catch {
    return {
      error: "تعذر الاتصال بخدمة البريد حالياً. يرجى المحاولة مرة أخرى لاحقاً.",
    };
  }
}

export async function resetPasswordAction(
  prevState: unknown,
  formData: FormData
): Promise<{ error?: string; success?: string }> {
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل." };
  }

  if (password !== confirmPassword) {
    return { error: "كلمتا المرور غير متطابقتين." };
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();

    if (userError || !userData?.user) {
      return {
        error:
          "جلسة إعادة التعيين غير صالحة أو منتهية الصلاحية. يرجى طلب رابط جديد من صفحة استعادة كلمة المرور.",
      };
    }

    const dest = await resolvePostAuthDestination({
      supabase,
      userId: userData.user.id,
    });

    if (!dest.ok) {
      return {
        error:
          dest.reason === "suspended"
            ? "تم تعليق حسابك من قبل إدارة المنصة. يرجى التواصل مع الإدارة."
            : "هذا الحساب غير مسجل في المنظومة.",
      };
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password,
    });

    if (updateError) {
      if (isRateLimitError(updateError)) {
        return {
          error: "تم تجاوز الحد المسموح به للمحاولات. يرجى الانتظار قليلاً والمحاولة مرة أخرى.",
        };
      }
      if (isReauthError(updateError)) {
        return {
          error:
            "يتطلب تحديث كلمة المرور إعادة التحقق من جلسة الاستعادة. يرجى طلب رابط جديد.",
        };
      }
      return {
        error: "تعذر تحديث كلمة المرور حالياً. يرجى طلب رابط استعادة جديد والمحاولة مرة أخرى.",
      };
    }

    // Explicitly revoke all existing sessions globally after a successful password reset.
    const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
    if (signOutError) {
      console.error("[resetPasswordAction] Global sign-out failed after password reset.");
    }

    return {
      success: "تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.",
    };
  } catch {
    return {
      error: "حدث خطأ غير متوقع أثناء تحديث كلمة المرور. يرجى المحاولة لاحقاً.",
    };
  }
}

export async function changePasswordAction(
  prevState: unknown,
  formData: FormData
): Promise<{ error?: string; success?: string }> {
  const auth = await requireActiveInstructor();
  if (!auth.ok) {
    return { error: auth.error };
  }

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!currentPassword) {
    return { error: "يرجى إدخال كلمة المرور الحالية." };
  }

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return { error: "كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل." };
  }

  if (newPassword !== confirmPassword) {
    return { error: "كلمتا المرور الجديدتان غير متطابقتين." };
  }

  if (newPassword === currentPassword) {
    return { error: "يجب أن تكون كلمة المرور الجديدة مختلفة عن كلمة المرور الحالية." };
  }

  const email = auth.context.email?.trim().toLowerCase();
  if (!email) {
    return { error: "تعذر التحقق من البريد الإلكتروني المرتبط بالحساب." };
  }

  try {
    const supabase = auth.context.supabase;
    const { data: verifyData, error: verifyError } =
      await supabase.auth.signInWithPassword({
        email,
        password: currentPassword,
      });

    if (verifyError || !verifyData?.user || verifyData.user.id !== auth.context.userId) {
      if (isRateLimitError(verifyError)) {
        return {
          error: "تم تجاوز الحد المسموح به للمحاولات. يرجى الانتظار قليلاً والمحاولة مرة أخرى.",
        };
      }
      return { error: "كلمة المرور الحالية غير صحيحة." };
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      if (isRateLimitError(updateError)) {
        return {
          error: "تم تجاوز الحد المسموح به للمحاولات. يرجى الانتظار قليلاً والمحاولة مرة أخرى.",
        };
      }
      if (isReauthError(updateError)) {
        return {
          error:
            "يتطلب هذا الإجراء إعادة تسجيل الدخول مؤخراً. يرجى تسجيل الخروج ثم الدخول والمحاولة مجدداً.",
        };
      }
      return { error: "تعذر تحديث كلمة المرور حالياً. يرجى المحاولة لاحقاً." };
    }

    return { success: "تم تغيير كلمة المرور بنجاح." };
  } catch {
    return { error: "حدث خطأ غير متوقع أثناء تغيير كلمة المرور. يرجى المحاولة لاحقاً." };
  }
}
