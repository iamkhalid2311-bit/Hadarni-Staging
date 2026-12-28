"use client";

import React from "react";
import { cn } from "@/lib/utils";

export const MODAL_SURFACE_CLASS =
  "w-full rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50";

export const MODAL_MUTED_TEXT_CLASS = "text-slate-600 dark:text-slate-300";

export const MODAL_INPUT_CLASS =
  "w-full min-h-[42px] rounded-[10px] border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400";

export const MODAL_CANCEL_BUTTON_CLASS =
  "min-h-[40px] rounded-[10px] border border-slate-300 bg-slate-100 px-4 py-2 text-sm font-bold text-slate-900 transition hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

interface ModalDialogProps {
  children: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  className?: string;
  ariaLabelledBy?: string;
}

/**
 * Shared accessible modal container with guaranteed WCAG-compliant foreground/background
 * contrast in both Light and Dark themes (immune to translucent `.glass-panel` overrides).
 */
export function ModalDialog({
  children,
  maxWidthClass = "max-w-md",
  zIndexClass = "z-50",
  className,
  ariaLabelledBy,
}: ModalDialogProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      className={cn(
        "fixed inset-0 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm",
        zIndexClass
      )}
    >
      <div className={cn(MODAL_SURFACE_CLASS, maxWidthClass, className)}>
        {children}
      </div>
    </div>
  );
}
