"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Mail, UserPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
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
      <div className="w-full max-w-[380px] mx-auto rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center">
        <p className="text-sm font-semibold text-rose-600 dark:text-rose-300">
          يرجى ضبط مفاتيح Supabase في .env.local أولاً.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[380px] mx-auto flex flex-col items-center">
      {/* Brand Mark + Minimal Heading */}
      <div className="flex flex-col items-center text-center space-y-3 mb-7">
        <HadarniBrandMark size={64} priority />
        <h1 className="text-2xl font-heading font-extrabold tracking-tight text-[var(--hd-ink)]">
          تسجيل الدخول
        </h1>
      </div>

      {confirmedNotice ? (
        <div
          role="status"
          className="w-full mb-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-800 dark:text-emerald-200 text-center"
        >
          {confirmedNotice}
        </div>
      ) : null}

      {authErrorMessage ? (
        <div
          role="alert"
          className="w-full mb-4 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-700 dark:text-rose-200 text-center"
        >
          {authErrorMessage}
        </div>
      ) : null}

      <form action={action} className="w-full space-y-3.5">
        <input type="hidden" name="next" value={initialNext} />

        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-bold text-[var(--hd-ink-muted)] px-1">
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
            className="hd-input min-h-[46px] rounded-full px-5 text-start"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <Label htmlFor="password" className="text-xs font-bold text-[var(--hd-ink-muted)]">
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
            placeholder="••••••••"
            required
            className="hd-input min-h-[46px] rounded-full px-5"
          />
        </div>

        {state?.error ? (
          <p
            role="alert"
            className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-sm font-semibold text-rose-700 dark:text-rose-200 text-center"
          >
            {state.error}
          </p>
        ) : null}

        <div className="pt-2 space-y-2.5">
          <Button
            type="submit"
            className="w-full min-h-[46px] rounded-full bg-[#1a1d1f] text-[#fcfcfc] hover:bg-[#1a1d1f]/90 dark:bg-[#fcfcfc] dark:text-[#111315] dark:hover:bg-[#fcfcfc]/90 text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition"
            disabled={isPending}
            aria-busy={isPending}
          >
            {isPending ? <LoadingSpinner size="sm" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
            <span>{isPending ? "جارِ تسجيل الدخول..." : "تسجيل الدخول"}</span>
          </Button>

          <Link
            href="/signup"
            className="w-full min-h-[46px] rounded-full border border-[var(--hd-border)] bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-[var(--hd-ink)] text-sm font-bold inline-flex items-center justify-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
          >
            <UserPlus className="h-4 w-4 text-[var(--hd-accent)]" aria-hidden="true" />
            <span>إنشاء حساب جديد</span>
            <NavLinkStatusIndicator />
          </Link>
        </div>
      </form>

      {/* Bottom minimalist brand footer matching reference */}
      <div className="mt-8 flex items-center gap-2 text-xs font-extrabold tracking-widest text-[var(--hd-ink-muted)]">
        <span>حضرني</span>
        <span aria-hidden="true">•</span>
        <span dir="ltr">HADARNI</span>
      </div>
    </div>
  );
}
