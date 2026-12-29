"use client";

import React, { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export const MODAL_SURFACE_CLASS =
  "w-full rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50";

export const MODAL_MUTED_TEXT_CLASS = "text-slate-600 dark:text-slate-300";

export const MODAL_INPUT_CLASS =
  "w-full min-h-[42px] rounded-[10px] border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400";

export const MODAL_CANCEL_BUTTON_CLASS =
  "min-h-[42px] rounded-[10px] border border-slate-300 bg-slate-100 px-4 py-2 text-sm font-bold text-slate-900 transition hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

interface ModalDialogProps {
  children: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  className?: string;
  ariaLabelledBy?: string;
  onClose?: () => void;
  closeOnEscape?: boolean;
  closeOnBackdrop?: boolean;
}

/**
 * Shared accessible modal container with guaranteed WCAG-compliant foreground/background
 * contrast in both Light and Dark themes (immune to translucent `.glass-panel` overrides),
 * Escape dismissal when `onClose` is provided, and trigger focus restoration.
 */
export function ModalDialog({
  children,
  maxWidthClass = "max-w-md",
  zIndexClass = "z-50",
  className,
  ariaLabelledBy,
  onClose,
  closeOnEscape = true,
  closeOnBackdrop = false,
}: ModalDialogProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const surface = surfaceRef.current;
      if (!surface) return;
      if (!surface.contains(document.activeElement)) {
        const firstFocusable = surface.querySelector<HTMLElement>(
          'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        (firstFocusable ?? surface).focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      if (
        previousFocus &&
        previousFocus.isConnected &&
        !(previousFocus as HTMLButtonElement).disabled
      ) {
        previousFocus.focus();
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented || !onClose || !closeOnEscape) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }

      if (e.key === "Tab") {
        const surface = surfaceRef.current;
        if (!surface) return;
        const focusables = Array.from(
          surface.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          e.preventDefault();
          surface.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || active === surface || !surface.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !surface.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, closeOnEscape]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      onClick={(e) => {
        if (closeOnBackdrop && onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
      className={cn(
        "fixed inset-0 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm",
        zIndexClass
      )}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        className={cn(MODAL_SURFACE_CLASS, maxWidthClass, "outline-none", className)}
      >
        {children}
      </div>
    </div>
  );
}
