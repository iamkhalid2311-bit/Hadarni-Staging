import React from "react";
import { cn } from "@/lib/utils";

export function CorePageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-4 text-start",
        className
      )}
    >
      <div className="min-w-0">
        <h1
          className="tracking-tight leading-tight text-[var(--hd-ink)]"
          style={{ fontSize: "27px", fontWeight: 700 }}
        >
          {title}
        </h1>
        {description ? (
          <p className="mt-0.5 text-[13px] text-[var(--hd-ink-muted)] max-w-2xl leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}

export function CoreBentoCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "hd-surface rounded-[22px] p-5 sm:p-6 text-start",
        className
      )}
    >
      {children}
    </section>
  );
}

export function CoreSwitchBox({
  children,
  columns = 2,
  className,
}: {
  children: React.ReactNode;
  columns?: 2 | 3;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "hd-surface-subtle rounded-[18px] p-1.5 grid gap-1.5",
        columns === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2",
        className
      )}
    >
      {children}
    </div>
  );
}

export function CoreSwitchTile({
  label,
  value,
  badge,
  active = false,
  className,
}: {
  label: string;
  value: React.ReactNode;
  badge?: React.ReactNode;
  active?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-[14px] p-4 transition",
        active
          ? "bg-[var(--hd-surface)] border border-[var(--hd-border)] shadow-sm"
          : "border border-transparent",
        className
      )}
    >
      <div className="text-[12px] font-semibold text-[var(--hd-ink-muted)]">
        {label}
      </div>
      <div className="mt-1.5 flex items-center gap-2.5 flex-wrap">
        <span className="text-[32px] font-bold tabular-nums leading-none text-[var(--hd-ink)]">
          {value}
        </span>
        {badge}
      </div>
    </div>
  );
}

export function CoreStatusBadge({
  tone,
  children,
}: {
  tone: "emerald" | "amber" | "red" | "blue" | "neutral";
  children: React.ReactNode;
}) {
  const toneStyles: Record<typeof tone, string> = {
    emerald: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    amber: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    red: "bg-red-500/12 text-red-600 dark:text-red-400",
    blue: "bg-blue-500/12 text-blue-700 dark:text-blue-300",
    neutral: "bg-[var(--hd-surface-subtle)] text-[var(--hd-ink-muted)]",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
        toneStyles[tone]
      )}
    >
      {children}
    </span>
  );
}
