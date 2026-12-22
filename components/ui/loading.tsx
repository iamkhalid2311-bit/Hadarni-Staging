"use client";

import React from "react";
import { useFormStatus } from "react-dom";
import { useLinkStatus } from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type SpinnerSize = "xs" | "sm" | "md" | "lg";

const SPINNER_SIZES: Record<SpinnerSize, string> = {
  xs: "h-3 w-3",
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-7 w-7",
};

export function LoadingSpinner({
  size = "sm",
  className,
}: {
  size?: SpinnerSize;
  className?: string;
}) {
  return (
    <Loader2
      aria-hidden="true"
      className={cn(
        "shrink-0 animate-spin motion-reduce:animate-none",
        SPINNER_SIZES[size],
        className
      )}
    />
  );
}

export interface SubmitButtonProps extends React.ComponentProps<typeof Button> {
  pendingText?: string;
  spinnerClassName?: string;
}

/**
 * Form submit button automatically bound to the enclosing React Server Action
 * `<form action={...}>` status via `useFormStatus()`. Prevents duplicate submits
 * and renders accessible loading feedback immediately on click.
 */
export function SubmitButton({
  children,
  pendingText,
  disabled,
  spinnerClassName,
  className,
  ...props
}: SubmitButtonProps) {
  const { pending } = useFormStatus();
  const isDisabled = Boolean(disabled || pending);

  return (
    <Button
      type="submit"
      disabled={isDisabled}
      aria-busy={pending}
      className={cn("inline-flex items-center justify-center gap-2", className)}
      {...props}
    >
      {pending ? (
        <>
          <LoadingSpinner size="sm" className={spinnerClassName} />
          <span>{pendingText ?? children}</span>
        </>
      ) : (
        children
      )}
    </Button>
  );
}

export interface ActionButtonProps extends React.ComponentProps<typeof Button> {
  pending?: boolean;
  pendingText?: string;
  icon?: React.ReactNode;
}

/**
 * Client action button with standardized pending spinner, `aria-busy`,
 * double-click protection, and non-shifting inline layout.
 */
export function ActionButton({
  children,
  pending = false,
  pendingText,
  icon,
  disabled,
  className,
  type = "button",
  ...props
}: ActionButtonProps) {
  return (
    <Button
      type={type}
      disabled={Boolean(disabled || pending)}
      aria-busy={pending}
      className={cn("inline-flex items-center justify-center gap-2", className)}
      {...props}
    >
      {pending ? (
        <>
          <LoadingSpinner size="sm" />
          <span>{pendingText ?? children}</span>
        </>
      ) : (
        <>
          {icon}
          {children}
        </>
      )}
    </Button>
  );
}

/**
 * Fixed-width status indicator designed to be placed inside `<Link>` elements.
 * Uses Next.js `useLinkStatus()` and toggles opacity smoothly with zero layout shift.
 */
export function NavLinkStatusIndicator({
  className,
  idleSlot,
}: {
  className?: string;
  idleSlot?: React.ReactNode;
}) {
  const { pending } = useLinkStatus();

  if (idleSlot) {
    return (
      <span className={cn("inline-flex items-center justify-center shrink-0", className)}>
        {pending ? <LoadingSpinner size="xs" /> : idleSlot}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex h-3.5 w-3.5 items-center justify-center shrink-0 transition-opacity duration-150",
        pending ? "opacity-100" : "opacity-0",
        className
      )}
    >
      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
    </span>
  );
}

/**
 * Inline status banner for async loads and submission states (screen-reader polite).
 */
export function InlineLoadingBanner({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn(
        "inline-flex items-center justify-center gap-2.5 rounded-xl border border-blue-500/25 bg-blue-500/10 px-4 py-2.5 text-xs sm:text-sm font-bold text-blue-700 dark:text-blue-300",
        className
      )}
    >
      <LoadingSpinner size="sm" />
      <span>{label}</span>
    </div>
  );
}

function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "rounded-xl bg-slate-200/80 dark:bg-slate-800/80 animate-pulse motion-reduce:animate-none",
        className
      )}
    />
  );
}

export type SkeletonVariant =
  | "dashboard"
  | "table"
  | "courses"
  | "course-detail"
  | "students"
  | "attendance"
  | "security"
  | "analytics"
  | "platform"
  | "attend";

/**
 * Route-level and section-level RTL skeleton layouts preserving visual hierarchy
 * without layout shift while Server Components or data fetches complete.
 */
export function PageLoadingSkeleton({
  variant = "dashboard",
  label = "جاري تحميل الصفحة...",
}: {
  variant?: SkeletonVariant;
  label?: string;
}) {
  if (variant === "attend") {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="min-h-screen flex items-center justify-center p-4"
      >
        <div className="glass-panel p-8 rounded-3xl w-full max-w-md space-y-6">
          <div className="flex items-center justify-center gap-2 text-blue-600 dark:text-blue-400 font-bold text-sm">
            <LoadingSpinner size="sm" />
            <span>{label}</span>
          </div>
          <div className="space-y-2 text-center">
            <SkeletonBlock className="h-8 w-44 mx-auto" />
            <SkeletonBlock className="h-4 w-56 mx-auto" />
          </div>
          <SkeletonBlock className="h-12 w-full rounded-xl" />
          <SkeletonBlock className="h-12 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <SkeletonBlock className="h-9 w-56" />
          <SkeletonBlock className="h-4 w-80 max-w-full" />
        </div>
        <InlineLoadingBanner label={label} />
      </div>

      {variant === "courses" ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <SkeletonBlock className="h-6 w-36" />
            <SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-11 w-full" />
          </div>
          <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="glass-panel rounded-2xl p-5 space-y-4">
                <SkeletonBlock className="h-6 w-2/3" />
                <SkeletonBlock className="h-4 w-1/2" />
                <div className="flex gap-2 pt-2">
                  <SkeletonBlock className="h-9 flex-1" />
                  <SkeletonBlock className="h-9 w-20" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : variant === "table" || variant === "students" || variant === "platform" ? (
        <div className="space-y-5">
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <SkeletonBlock className="h-6 w-48" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <SkeletonBlock className="h-11 w-full" />
              <SkeletonBlock className="h-11 w-full" />
              <SkeletonBlock className="h-11 w-full" />
            </div>
          </div>
          <div className="glass-panel rounded-2xl p-6 space-y-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <SkeletonBlock key={n} className="h-12 w-full" />
            ))}
          </div>
        </div>
      ) : variant === "security" || variant === "analytics" || variant === "course-detail" ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="glass-panel rounded-2xl p-4 space-y-2">
                <SkeletonBlock className="h-3.5 w-24" />
                <SkeletonBlock className="h-8 w-16" />
              </div>
            ))}
          </div>
          <div className="glass-panel rounded-3xl p-6 space-y-4">
            <SkeletonBlock className="h-7 w-44" />
            {[1, 2, 3, 4].map((n) => (
              <SkeletonBlock key={n} className="h-16 w-full" />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div key={n} className="glass-panel rounded-2xl p-6 space-y-3">
                <SkeletonBlock className="h-4 w-28" />
                <SkeletonBlock className="h-10 w-20" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((n) => (
              <div key={n} className="glass-panel rounded-3xl p-6 space-y-4">
                <SkeletonBlock className="h-6 w-40" />
                <SkeletonBlock className="h-4 w-full" />
                <SkeletonBlock className="h-10 w-36" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
