"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { signupAction } from "@/app/login/actions";

export function SignupForm() {
  const [state, action, isPending] = useActionState(signupAction, undefined);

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
          إنشاء حساب جديد
        </CardTitle>
        <p className="text-center text-sm text-balance text-slate-600 dark:text-slate-300">
          أنشئ مساحة عمل مستقلة لإدارة مقرراتك وحضور طلابك.
        </p>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name" className="text-sm font-bold">
              الاسم الكامل
            </Label>
            <Input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              dir="rtl"
              placeholder="د. أحمد محمد"
              required
              className="hd-input min-h-[44px] rounded-xl px-3.5 text-right placeholder:text-right"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="email" className="text-sm font-bold">
              البريد الإلكتروني
            </Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              dir="ltr"
              placeholder="name@university.edu"
              required
              className="hd-input min-h-[44px] rounded-xl text-start"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password" className="text-sm font-bold">
              كلمة المرور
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
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.
            </p>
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
            <span>{isPending ? "جاري إنشاء الحساب..." : "إنشاء حساب"}</span>
          </Button>
          
          <p className="text-center text-sm pt-2 text-slate-600 dark:text-slate-300">
            لديك حساب بالفعل؟{" "}
            <Link
              href="/login"
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-bold hover:underline"
            >
              <span>تسجيل الدخول</span>
              <NavLinkStatusIndicator />
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
