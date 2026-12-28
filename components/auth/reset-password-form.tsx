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
    <Card className="hd-surface w-full max-w-md rounded-3xl border-0">
      <CardHeader className="space-y-1.5 pb-2">
        <CardTitle className="text-center text-2xl font-heading font-extrabold tracking-tight">
          تعيين كلمة مرور جديدة
        </CardTitle>
        <p className="text-center text-sm text-slate-600 dark:text-slate-300">
          يجب أن تتكون كلمة المرور الجديدة من 8 أحرف على الأقل.
        </p>
      </CardHeader>
      <CardContent>
        {state?.success ? (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
            >
              {state.success}
            </div>
            <Link
              href={ROUTES.login}
              className="hd-btn-primary inline-flex w-full min-h-[44px] items-center justify-center gap-1 rounded-[10px] px-4 py-2 text-sm font-bold"
            >
              <span>الانتقال إلى تسجيل الدخول</span>
              <NavLinkStatusIndicator />
            </Link>
          </div>
        ) : (
          <form action={action} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="password" className="text-sm font-bold">
                كلمة المرور الجديدة
              </Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="hd-input min-h-[44px] rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword" className="text-sm font-bold">
                تأكيد كلمة المرور الجديدة
              </Label>
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="hd-input min-h-[44px] rounded-xl"
              />
            </div>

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
              <span>{isPending ? "جاري التحديث..." : "حفظ كلمة المرور الجديدة"}</span>
            </Button>

            <p className="text-center text-sm pt-2 text-slate-600 dark:text-slate-300">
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
