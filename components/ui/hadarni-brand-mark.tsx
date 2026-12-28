import React from "react";
import { cn } from "@/lib/utils";

/**
 * Exact geometric SVG recreation of the official Hadarni logo:
 * - Three rounded-square QR finder patterns (top-left, top-right, bottom-left)
 *   in deep charcoal (Light) / crisp off-white (Dark).
 * - One vivid cobalt-blue rounded checkmark (bottom-right).
 */
export function HadarniBrandMark({
  className,
  size = 64,
  showWordmark = false,
}: {
  className?: string;
  size?: number;
  showWordmark?: boolean;
}) {
  return (
    <div className={cn("inline-flex flex-col items-center select-none", className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        {/* Top-left QR finder square */}
        <rect
          x="10"
          y="10"
          width="42"
          height="42"
          rx="11"
          stroke="currentColor"
          strokeWidth="8.5"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />
        <rect
          x="22.5"
          y="22.5"
          width="17"
          height="17"
          rx="4.5"
          fill="currentColor"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />

        {/* Top-right QR finder square */}
        <rect
          x="68"
          y="10"
          width="42"
          height="42"
          rx="11"
          stroke="currentColor"
          strokeWidth="8.5"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />
        <rect
          x="80.5"
          y="22.5"
          width="17"
          height="17"
          rx="4.5"
          fill="currentColor"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />

        {/* Bottom-left QR finder square */}
        <rect
          x="10"
          y="68"
          width="42"
          height="42"
          rx="11"
          stroke="currentColor"
          strokeWidth="8.5"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />
        <rect
          x="22.5"
          y="80.5"
          width="17"
          height="17"
          rx="4.5"
          fill="currentColor"
          className="text-[#181a1d] dark:text-[#f8fafc]"
        />

        {/* Bottom-right Hadarni Blue rounded checkmark */}
        <path
          d="M72 90.5L84.5 102.5L109 76.5"
          stroke="#006fe6"
          strokeWidth="11.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="dark:stroke-[#3b82f6]"
        />
      </svg>

      {showWordmark ? (
        <div className="mt-3 flex flex-col items-center leading-none">
          <span className="font-heading text-[28px] font-extrabold tracking-tight text-[#181a1d] dark:text-[#f8fafc]">
            حضّرني
          </span>
          <span
            dir="ltr"
            className="mt-1.5 text-[11px] font-bold tracking-[0.28em] text-[#64748b] dark:text-[#94a3b8]"
          >
            HADARNI
          </span>
        </div>
      ) : null}
    </div>
  );
}
