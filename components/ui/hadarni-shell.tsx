import React from "react";
import Link from "next/link";
import { ArrowRight, QrCode } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/lib/routes";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="w-full px-4 pt-5 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <Link
            href={ROUTES.home}
            className="inline-flex items-center gap-2.5 rounded-full px-3 py-1.5 text-sm font-extrabold text-slate-900 dark:text-slate-50 hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label="العودة إلى الصفحة الرئيسية"
          >
            <span
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/30"
              aria-hidden="true"
            >
              <QrCode className="h-4 w-4" />
            </span>
            <span className="font-heading text-lg font-extrabold tracking-tight text-blue-600 dark:text-blue-400">
              حضّرني
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href={ROUTES.home}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>الرئيسية</span>
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex flex-1 w-full max-w-6xl items-center justify-center px-4 py-8 sm:px-6 lg:px-8">
        {children}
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
        "flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between",
        className
      )}
    >
      <div className="space-y-1.5 min-w-0">
        {eyebrow ? (
          <p className="inline-flex items-center rounded-full border border-blue-600/20 bg-blue-600/8 px-3 py-0.5 text-xs font-bold text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/10 dark:text-blue-300">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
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
    <div className={cn("hd-surface rounded-3xl p-5 sm:p-6", className)}>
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
    blue: "bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
    emerald: "bg-emerald-600/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    amber: "bg-amber-500/15 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
    rose: "bg-rose-600/10 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    slate: "bg-slate-900/6 text-slate-700 dark:bg-slate-100/10 dark:text-slate-300",
  };

  return (
    <div className="hd-surface rounded-2xl p-5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
          {label}
        </span>
        {icon ? (
          <span
            className={cn(
              "inline-flex h-8 w-8 items-center justify-center rounded-xl shrink-0",
              toneClasses[tone]
            )}
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div className="font-heading text-3xl font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-slate-50">
        {value}
      </div>
      {hint ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}
