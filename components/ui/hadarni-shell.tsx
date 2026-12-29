import React from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, QrCode, ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { AdaptiveEyebrow } from "@/components/ui/adaptive-eyebrow";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/lib/routes";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="w-full px-4 pt-5 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <Link
            href={ROUTES.home}
            className="inline-flex items-center gap-2 rounded-xl px-2 py-1 text-sm font-extrabold text-[var(--hd-ink)] hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
            aria-label="العودة إلى الصفحة الرئيسية"
          >
            <HadarniBrandMark size={40} priority />
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href={ROUTES.home}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-bold text-[var(--hd-ink-muted)] hover:text-[var(--hd-ink)] hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)]"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>الرئيسية</span>
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex flex-1 w-full max-w-6xl items-center justify-center px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
        <div className="grid w-full items-center gap-8 lg:grid-cols-12 lg:gap-12">
          {/* Brand Anchor Panel */}
          <section
            aria-label="هوية حضّرني"
            className="lg:col-span-5 flex flex-col items-center text-center lg:items-start lg:text-start"
          >
            <div className="hd-surface-subtle w-full rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-col items-center lg:items-start gap-4">
                <div className="inline-flex items-center justify-center rounded-2xl bg-[var(--hd-surface)] p-4 shadow-xs border border-[var(--hd-border)]">
                  <HadarniBrandMark size={96} priority />
                </div>
                <div className="space-y-2">
                  <h2 className="font-heading text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--hd-ink)] leading-[1.35]">
                    إدارة حضور ذكية، دقيقة، وموثوقة
                  </h2>
                  <p className="text-sm leading-[1.65] text-[var(--hd-ink-muted)]">
                    منصة عربية مصممة للمعلمين والمحاضرين لإدارة الجلسات، التحقق الحيوي، وتقارير الالتزام بسلاسة.
                  </p>
                </div>
              </div>

              <ul className="hidden lg:grid gap-3 pt-2 border-t border-[var(--hd-border)] text-xs font-semibold text-[var(--hd-ink-muted)]">
                <li className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--hd-accent-soft)] text-[var(--hd-accent)]">
                    <QrCode className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>رمز حضور متجدد لحظياً داخل القاعة</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--hd-accent-soft)] text-[var(--hd-accent)]">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>تحقق موثوق يمنع تسجيل الحضور بالإنابة</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--hd-accent-soft)] text-[var(--hd-accent)]">
                    <BarChart3 className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>ملخصات فورية وتصدير منظّم لكل مجموعة ومقرر</span>
                </li>
              </ul>
            </div>
          </section>

          {/* Focused Form Area */}
          <div className="lg:col-span-7 flex w-full justify-center lg:justify-end">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-full flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-1 text-start",
        className
      )}
    >
      <div className="min-w-0 flex-1 space-y-1.5 text-start">
        {eyebrow ? (
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--hd-ink-muted)]">
            <AdaptiveEyebrow fallback={eyebrow} />
            <span aria-hidden="true" className="opacity-50">
              /
            </span>
            <span className="text-[var(--hd-ink)] font-bold">{title}</span>
          </div>
        ) : null}
        <h1 className="font-heading text-2xl sm:text-[28px] font-extrabold tracking-tight text-[var(--hd-ink)] leading-[1.25]">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-[1.6] text-[var(--hd-ink-muted)]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex w-full sm:w-auto flex-wrap items-center justify-start sm:justify-end gap-2 shrink-0">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function SurfaceCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("hd-surface rounded-2xl p-5 sm:p-6 text-start", className)}>
      {children}
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = "blue",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  tone?: "blue" | "emerald" | "amber" | "rose" | "slate";
}) {
  const toneClasses: Record<typeof tone, string> = {
    blue: "bg-[var(--hd-accent-soft)] text-[var(--hd-accent)]",
    emerald: "bg-emerald-600/10 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    amber: "bg-amber-600/10 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
    rose: "bg-rose-600/10 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
    slate: "bg-[#141210]/6 text-[#4a433d] dark:bg-slate-100/10 dark:text-slate-300",
  };

  return (
    <div className="hd-surface rounded-2xl p-5 flex flex-col gap-2.5 text-start">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[var(--hd-ink-muted)]">
          {label}
        </span>
        {icon ? (
          <span
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-[10px] shrink-0",
              toneClasses[tone]
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div className="font-heading text-[28px] font-extrabold tracking-tight tabular-nums text-[var(--hd-ink)] leading-none">
        {value}
      </div>
      {hint ? (
        <p className="text-xs text-[#665e57] dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}
