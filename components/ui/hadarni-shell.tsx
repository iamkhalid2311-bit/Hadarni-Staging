import React from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/lib/routes";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="w-full px-4 pt-5 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <Link
            href={ROUTES.home}
            className="inline-flex items-center gap-2 rounded-2xl px-2 py-1 text-sm font-extrabold text-slate-900 dark:text-slate-50 hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label="العودة إلى الصفحة الرئيسية"
          >
            <HadarniBrandMark size={44} priority />
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href={ROUTES.home}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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
        "flex w-full flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-1 text-start",
        className
      )}
    >
      <div className="min-w-0 flex-1 space-y-1.5 text-start">
        {eyebrow ? (
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#665e57] dark:text-slate-400">
            <span>{eyebrow}</span>
            <span aria-hidden="true" className="opacity-50">
              /
            </span>
            <span className="text-[#141210] dark:text-slate-200 font-bold">{title}</span>
          </div>
        ) : null}
        <h1 className="font-heading text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#141210] dark:text-slate-50 leading-tight">
          {title}
        </h1>
        {description ? (
          <p className="max-w-2xl text-sm leading-relaxed text-[#4a433d] dark:text-slate-300">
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
    blue: "bg-blue-600/10 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300",
    emerald: "bg-emerald-600/10 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
    amber: "bg-amber-600/10 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
    rose: "bg-rose-600/10 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
    slate: "bg-[#141210]/6 text-[#4a433d] dark:bg-slate-100/10 dark:text-slate-300",
  };

  return (
    <div className="hd-surface rounded-2xl p-5 flex flex-col gap-2.5 text-start">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#4a433d] dark:text-slate-300">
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
      <div className="font-heading text-[28px] font-extrabold tracking-tight tabular-nums text-[#141210] dark:text-slate-50 leading-none">
        {value}
      </div>
      {hint ? (
        <p className="text-xs text-[#665e57] dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}
