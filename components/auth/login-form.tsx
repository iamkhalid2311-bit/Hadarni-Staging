"use client";

import Link from "next/link";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { loginAction } from "@/app/login/actions";

export function LoginForm({
  initialNext = "",
  authErrorMessage = "",
  confirmedNotice = "",
}: {
  initialNext?: string;
  authErrorMessage?: string;
  confirmedNotice?: string;
}) {
  const [state, action, isPending] = useActionState(loginAction, undefined);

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
        <CardTitle className="text-center text-2xl font-heading">تسجيل الدخول</CardTitle>
      </CardHeader>
      <CardContent>
        {confirmedNotice ? (
          <div
            role="status"
            className="mb-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
          >
            {confirmedNotice}
          </div>
        ) : null}

        {authErrorMessage ? (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-sm font-semibold text-rose-700 dark:text-rose-200"
          >
            {authErrorMessage}
          </div>
        ) : null}

        <form action={action} className="space-y-4">
          <input type="hidden" name="next" value={initialNext} />
          <div className="space-y-2">
            <Label htmlFor="email">البريد الإلكتروني</Label>
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="admin@example.com"
              required
              className="bg-white/90 text-slate-900"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="password">كلمة المرور</Label>
              <Link
                href="/forgot-password"
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
              >
                <span>نسيت كلمة المرور؟</span>
                <NavLinkStatusIndicator />
              </Link>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              required
              className="bg-white/90 text-slate-900"
            />
          </div>

          {state?.error ? <p className="text-sm text-rose-600 dark:text-rose-200">{state.error}</p> : null}

          <Button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2"
            disabled={isPending}
            aria-busy={isPending}
          >
            {isPending && <LoadingSpinner size="sm" />}
            <span>{isPending ? "جارِ تسجيل الدخول..." : "دخول"}</span>
          </Button>
          
          <p className="text-center text-sm mt-4 opacity-70">
            ليس لديك حساب؟{" "}
            <Link
              href="/signup"
              className="inline-flex items-center gap-1 text-blue-600 font-bold hover:underline"
            >
              <span>إنشاء حساب جديد</span>
              <NavLinkStatusIndicator />
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
