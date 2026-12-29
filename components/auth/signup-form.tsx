"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { LoadingSpinner, NavLinkStatusIndicator } from "@/components/ui/loading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { hasSupabaseEnv } from "@/lib/supabase/config";
import { useTerminology } from "@/components/terminology-provider";
import {
  PROFESSIONAL_TITLE_OPTIONS,
  type ProfessionalTitle,
} from "@/lib/terminology";
import { signupAction } from "@/app/login/actions";

export function SignupForm() {
  const [state, action, isPending] = useActionState(signupAction, undefined);
  const { professionalTitle, setProfessionalTitle, terms } =
    useTerminology("signup-draft");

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
          إنشاء حساب جديد
        </CardTitle>
        <p className="text-center text-sm leading-[1.6] text-balance text-[var(--hd-ink-muted)]">
          {terms.auth.signupSubtitle}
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
              placeholder={terms.auth.namePlaceholder}
              required
              className="hd-input min-h-[44px] rounded-[10px] px-3.5 text-start placeholder:text-start"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="signup-professional-title" className="text-sm font-bold">
              الصفة المهنية <span className="text-xs font-normal text-[var(--hd-ink-muted)]">(لتخصيص العرض)</span>
            </Label>
            <select
              id="signup-professional-title"
              value={professionalTitle}
              onChange={(e) =>
                setProfessionalTitle(e.target.value as ProfessionalTitle)
              }
              className="hd-input min-h-[44px] w-full rounded-[10px] px-3 text-sm font-semibold"
            >
              {PROFESSIONAL_TITLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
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
              className="hd-input min-h-[44px] rounded-[10px] text-start"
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
              className="hd-input min-h-[44px] rounded-[10px]"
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
              className="inline-flex items-center gap-1 text-[var(--hd-accent)] font-bold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] rounded"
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
