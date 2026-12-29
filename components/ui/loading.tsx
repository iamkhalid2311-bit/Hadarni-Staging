"use client";

import React from "react";
import { useFormStatus } from "react-dom";
import { useLinkStatus } from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HadarniSplash } from "@/components/ui/hadarni-splash";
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
        "inline-flex h-2 w-2 items-center justify-center shrink-0 rounded-full bg-[var(--hd-accent)] transition-opacity duration-150",
        pending ? "opacity-100 animate-pulse motion-reduce:animate-none" : "opacity-0",
        className
      )}
    />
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
        "inline-flex items-center justify-center gap-2.5 rounded-[10px] border border-[var(--hd-info-border)] bg-[var(--hd-info-bg)] px-4 py-2.5 text-xs sm:text-sm font-bold text-[var(--hd-info-ink)]",
        className
      )}
    >
      <LoadingSpinner size="sm" />
      <span>{label}</span>
    </div>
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
 * Route-level loading boundary rendering the unified full-screen HadarniSplash.
 * Preserves all existing variant props for backward compatibility across loading.tsx files.
 */
export function PageLoadingSkeleton({
  label = "جاري تحميل الصفحة...",
}: {
  variant?: SkeletonVariant;
  label?: string;
}) {
  return <HadarniSplash label={label} />;
}
