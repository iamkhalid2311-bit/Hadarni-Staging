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
      <Card className="hd-surface w-full max-w-md rounded-3xl border-0">
        <CardContent className="pt-6">
          <p className="text-sm text-center font-semibold text-rose-600 dark:text-rose-300">
            يرجى ضبط مفاتيح Supabase في .env.local أولاً.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="hd-surface w-full max-w-md rounded-3xl border-0">
      <CardHeader className="space-y-1.5 pb-2">
        <CardTitle className="text-center text-2xl font-heading font-extrabold tracking-tight">
          استعادة كلمة المرور
        </CardTitle>
        <p className="text-center text-sm text-balance text-slate-600 dark:text-slate-300">
          أدخل بريدك الإلكتروني المسجل وسنرسل لك رابطاً لإعادة تعيين كلمة المرور.
        </p>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-sm font-bold">
              البريد الإلكتروني
            </Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@university.edu"
              dir="ltr"
              required
              className="hd-input min-h-[44px] rounded-xl text-start"
            />
          </div>

          {state?.success ? (
            <div
              role="status"
              className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
            >
              {state.success}
            </div>
          ) : null}

          {state?.error ? (
            <p
              role="alert"
              className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-sm font-semibold text-rose-700 dark:text-rose-200"
            >
              {state.error}
            </p>
          ) : null}

          <Button
            type="submit"
            className="hd-btn-primary w-full min-h-[44px] rounded-[10px] text-sm font-bold inline-flex items-center justify-center gap-2"
            disabled={isPending}
            aria-busy={isPending}
          >
            {isPending && <LoadingSpinner size="sm" />}
            <span>{isPending ? "جاري إرسال الرابط..." : "إرسال رابط الاستعادة"}</span>
          </Button>

          <p className="text-center text-sm pt-2 text-slate-600 dark:text-slate-300">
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
