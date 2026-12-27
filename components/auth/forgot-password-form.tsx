"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { requestPasswordResetAction } from "@/app/login/actions";
import { ROUTES } from "@/lib/routes";

export function ForgotPasswordForm() {
  const [state, action, isPending] = useActionState(
    requestPasswordResetAction,
    undefined
  );

  if (!hasSupabaseEnv()) {
    return (
      <Card className="w-full max-w-md border-white/20 bg-white/10 backdrop-blur-xl">
        <CardContent className="pt-6">
          <p className="text-sm text-center text-rose-600 dark:text-rose-200">
            يرجى ضبط مفاتيح Supabase في .env.local أولاً.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md border-black/10 dark:border-white/20 bg-white/70 dark:bg-white/10 backdrop-blur-xl">
      <CardHeader>
        <CardTitle className="text-center text-2xl font-heading">
          استعادة كلمة المرور
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-center text-sm text-slate-700 dark:text-slate-200">
          أدخل بريدك الإلكتروني المسجل وسنرسل لك رابطاً لإعادة تعيين كلمة المرور.
        </p>

        <form action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">البريد الإلكتروني</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@university.edu"
              dir="ltr"
              required
              className="bg-white/90 text-slate-900 text-start"
            />
          </div>

          {state?.success ? (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
            >
              {state.success}
            </div>
          ) : null}

          {state?.error ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-sm font-semibold text-rose-700 dark:text-rose-200"
            >
              {state.error}
            </p>
          ) : null}

          <Button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2"
            disabled={isPending}
            aria-busy={isPending}
          >
            {isPending && <LoadingSpinner size="sm" />}
            <span>{isPending ? "جاري إرسال الرابط..." : "إرسال رابط الاستعادة"}</span>
          </Button>

          <p className="text-center text-sm mt-4 opacity-80">
            تذكرت كلمة المرور؟{" "}
            <Link
              href={ROUTES.login}
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold hover:underline"
            >
              <span>العودة لتسجيل الدخول</span>
              <NavLinkStatusIndicator />
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
