import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolvePostAuthDestination } from "@/lib/auth-destination";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { AuthShell } from "@/components/ui/hadarni-shell";
import { ROUTES } from "@/lib/routes";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
} = {}) {
  const sp = searchParams ? await searchParams : undefined;
  const errorParam = typeof sp?.error === "string" ? sp.error.trim() : "";

  if (!hasSupabaseEnv()) {
    return (
      <AuthShell>
        <Card className="hd-surface w-full max-w-md rounded-3xl border-0">
          <CardContent className="pt-6">
            <p className="text-sm text-center font-semibold text-rose-600 dark:text-rose-300">
              يرجى ضبط مفاتيح Supabase في .env.local أولاً.
            </p>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  let hasValidSession = false;
  let unauthorizedReason: "suspended" | "unregistered" | null = null;
  if (!errorParam) {
    try {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase.auth.getUser();
      if (!error && data?.user) {
        const dest = await resolvePostAuthDestination({
          supabase,
          userId: data.user.id,
        });
        if (dest.ok) {
          hasValidSession = true;
        } else {
          unauthorizedReason = dest.reason;
        }
      }
    } catch {
      hasValidSession = false;
    }
  }

  if (unauthorizedReason) {
    redirect(`${ROUTES.login}?authError=${unauthorizedReason}`);
  }

  if (!hasValidSession) {
    const message =
      errorParam === "expired"
        ? "انتهت صلاحية رابط إعادة تعيين كلمة المرور أو تم استخدامه مسبقاً."
        : "جلسة إعادة التعيين غير صالحة أو مفقودة. يرجى طلب رابط جديد لإعادة تعيين كلمة المرور.";

    return (
      <AuthShell>
        <Card className="hd-surface w-full max-w-md rounded-3xl border-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-center text-2xl font-heading font-extrabold">
              تعذر التحقق من رابط الاستعادة
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              role="alert"
              className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-700 dark:text-rose-200"
            >
              {message}
            </div>
            <div className="flex flex-col gap-2.5">
              <Link
                href={ROUTES.forgotPassword}
                className="hd-btn-primary inline-flex w-full min-h-[44px] items-center justify-center rounded-xl px-4 py-2 text-sm font-bold"
              >
                طلب رابط استعادة جديد
              </Link>
              <Link
                href={ROUTES.login}
                className="inline-flex w-full min-h-[44px] items-center justify-center rounded-xl border border-slate-900/12 dark:border-white/15 px-4 py-2 text-sm font-bold text-slate-800 dark:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10 transition"
              >
                العودة إلى تسجيل الدخول
              </Link>
            </div>
          </CardContent>
        </Card>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <ResetPasswordForm />
    </AuthShell>
  );
}
