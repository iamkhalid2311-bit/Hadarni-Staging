"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resetPasswordAction } from "@/app/login/actions";
import { ROUTES } from "@/lib/routes";

export function ResetPasswordForm() {
  const [state, action, isPending] = useActionState(resetPasswordAction, undefined);

  return (
    <Card className="w-full max-w-md border-black/10 dark:border-white/20 bg-white/70 dark:bg-white/10 backdrop-blur-xl">
      <CardHeader>
        <CardTitle className="text-center text-2xl font-heading">
          تعيين كلمة مرور جديدة
        </CardTitle>
      </CardHeader>
      <CardContent>
        {state?.success ? (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
            >
              {state.success}
            </div>
            <Link
              href={ROUTES.login}
              className="inline-flex w-full min-h-[40px] items-center justify-center gap-1 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 transition"
            >
              <span>الانتقال إلى تسجيل الدخول</span>
              <NavLinkStatusIndicator />
            </Link>
          </div>
        ) : (
          <form action={action} className="space-y-4">
            <p className="text-xs text-slate-700 dark:text-slate-200">
              يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.
            </p>

            <div className="space-y-2">
              <Label htmlFor="password">كلمة المرور الجديدة</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="bg-white/90 text-slate-900"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">تأكيد كلمة المرور الجديدة</Label>
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="bg-white/90 text-slate-900"
              />
            </div>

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
              <span>{isPending ? "جاري التحديث..." : "حفظ كلمة المرور الجديدة"}</span>
            </Button>

            <p className="text-center text-sm mt-4 opacity-80">
              <Link
                href={ROUTES.login}
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold hover:underline"
              >
                <span>العودة إلى تسجيل الدخول</span>
                <NavLinkStatusIndicator />
              </Link>
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
