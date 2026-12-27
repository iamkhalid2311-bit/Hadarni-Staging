import Link from "next/link";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolvePostAuthDestination } from "@/lib/auth-destination";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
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
      <div className="flex-1">
        <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
          <Card className="w-full max-w-md border-white/20 bg-white/10 backdrop-blur-xl">
            <CardContent className="pt-6">
              <p className="text-sm text-center text-rose-600 dark:text-rose-200">
                يرجى ضبط مفاتيح Supabase في .env.local أولاً.
              </p>
            </CardContent>
          </Card>
        </main>
      </div>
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
      <div className="flex-1">
        <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
          <Card className="w-full max-w-md border-black/10 dark:border-white/20 bg-white/70 dark:bg-white/10 backdrop-blur-xl">
            <CardHeader>
              <CardTitle className="text-center text-2xl font-heading">
                تعذر التحقق من رابط الاستعادة
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-3 text-sm font-semibold text-rose-700 dark:text-rose-200"
              >
                {message}
              </div>
              <div className="flex flex-col gap-2">
                <Link
                  href={ROUTES.forgotPassword}
                  className="inline-flex w-full min-h-[40px] items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 transition"
                >
                  طلب رابط استعادة جديد
                </Link>
                <Link
                  href={ROUTES.login}
                  className="inline-flex w-full min-h-[40px] items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  العودة إلى تسجيل الدخول
                </Link>
              </div>
            </CardContent>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className="flex-1">
      <main className="mx-auto flex min-h-[70vh] w-full max-w-6xl items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
        <ResetPasswordForm />
      </main>
    </div>
  );
}
