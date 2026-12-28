import React from "react";
import { HadarniBrandMark } from "@/components/ui/hadarni-brand-mark";
import { cn } from "@/lib/utils";

/**
 * Unified, full-screen branded Hadarni splash loading experience.
 *
 * Design traits:
 * - Warm Light (#fdfbf7) / Deep Slate Dark (#0f172a) homepage canvas with
 *   subtle diagonal ambient glows.
 * - Centered official HadarniBrandMark with calm halo pulse.
 * - Slim sweeping cobalt-blue progress bar (replaces generic spinning circles).
 * - Honors `prefers-reduced-motion` and preserves RTL Arabic layout.
 */
export function HadarniSplash({
  label = "جاري التحميل...",
  className,
  initial = false,
  exiting = false,
}: {
  label?: string;
  className?: string;
  initial?: boolean;
  exiting?: boolean;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
      data-hadarni-splash={initial ? "initial" : "navigation"}
      className={cn(
        "fixed inset-0 z-[100] flex flex-col items-center justify-center px-6 bg-[#fdfbf7] dark:bg-[#0f172a] overflow-hidden",
        initial ? "hd-initial-splash" : "hd-splash-enter",
        exiting && "hd-splash-exit",
        className
      )}
    >
      {/* Subtle diagonal ambient glows matching homepage */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(900px_520px_at_80%_10%,rgba(56,189,248,0.14),transparent_58%),radial-gradient(760px_480px_at_15%_88%,rgba(245,158,11,0.08),transparent_58%)]"
      />

      <div className="relative z-10 flex flex-col items-center">
        {/* Soft breathing brand mark container */}
        <div className="relative flex items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute -inset-5 rounded-full bg-blue-600/10 dark:bg-blue-500/15 blur-xl hd-splash-breath"
          />
          <div className="relative hd-splash-mark">
            <HadarniBrandMark size={136} priority />
          </div>
        </div>

        {/* Sleek indeterminate sweeping progress bar */}
        <div
          aria-hidden="true"
          className="relative mt-8 h-[3px] w-44 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/12"
        >
          <div className="hd-splash-bar absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-[#2563eb] via-[#38bdf8] to-[#2563eb]" />
        </div>

        <p className="mt-4 text-xs sm:text-sm font-semibold tracking-tight text-slate-600 dark:text-slate-300">
          {label}
        </p>
      </div>
    </div>
  );
}
