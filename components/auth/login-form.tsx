"use client";

import Link from "next/link";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { useTerminology } from "@/components/terminology-provider";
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
  const { terms } = useTerminology("login-neutral");

  if (!hasSupabaseEnv()) {
    return (
      <Card className="hd-surface w-full max-w-md rounded-2xl border">
        <CardContent className="pt-6">
          <p className="text-sm text-center font-semibold text-rose-600 dark:text-rose-300">
            يرجى ضبط مفاتيح Supabase في .env.local أولاً.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="hd-surface w-full max-w-md rounded-2xl border">
      <CardHeader className="space-y-1.5 pb-2">
        <CardTitle className="text-center text-2xl font-heading font-extrabold tracking-tight text-[var(--hd-ink)]">
          تسجيل الدخول
        </CardTitle>
        <p className="text-center text-sm leading-[1.6] text-balance text-[var(--hd-ink-muted)]">
          {terms.auth.loginSubtitle}
        </p>
      </CardHeader>
      <CardContent>
        {confirmedNotice ? (
          <div
            role="status"
            className="mb-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200"
          >
            {confirmedNotice}
          </div>
        ) : null}

        {authErrorMessage ? (
          <div
            role="alert"
            className="mb-4 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-700 dark:text-rose-200"
          >
            {authErrorMessage}
          </div>
        ) : null}

        <form action={action} className="space-y-4">
          <input type="hidden" name="next" value={initialNext} />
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
              className="hd-input min-h-[44px] rounded-[10px] text-start"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="password" className="text-sm font-bold">
                كلمة المرور
              </Label>
              <Link
                href="/forgot-password"
                className="inline-flex items-center gap-1 text-xs font-bold text-[var(--hd-accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] rounded"
              >
                <span>نسيت كلمة المرور؟</span>
                <NavLinkStatusIndicator />
              </Link>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="hd-input min-h-[44px] rounded-[10px]"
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
            <span>{isPending ? "جارِ تسجيل الدخول..." : "دخول"}</span>
          </Button>
          
          <p className="text-center text-sm pt-2 text-slate-600 dark:text-slate-300">
            ليس لديك حساب؟{" "}
            <Link
              href="/signup"
              className="inline-flex items-center gap-1 text-[var(--hd-accent)] font-bold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] rounded"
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
