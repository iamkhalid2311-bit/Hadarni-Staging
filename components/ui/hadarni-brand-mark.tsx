import React from "react";
import { cn } from "@/lib/utils";

/**
 * Centralized official Hadarni logo component.
 * Renders the crisp vector QR + Cobalt checkmark mark with the "حضّرني" wordmark
 * underneath, scaling proportionally for any size across Light & Dark themes.
 */
export function HadarniBrandMark({
  className,
  size = 40,
  layout = "stacked",
  alt = "شعار حضّرني",
}: {
  className?: string;
  size?: number;
  layout?: "stacked" | "horizontal";
  priority?: boolean;
  alt?: string;
  showWordmark?: boolean;
}) {
  const isHorizontal = layout === "horizontal";
  // Scale icon and wordmark proportionally based on container size
  const iconSize = isHorizontal ? size : Math.round(size * 0.72);
  const fontSize = isHorizontal
    ? Math.max(15, Math.round(size * 0.46))
    : Math.max(9, Math.round(size * 0.21));
  const gap = isHorizontal ? Math.max(8, Math.round(size * 0.25)) : Math.max(2, Math.round(size * 0.05));

  return (
    <span
      role="img"
      aria-label={alt}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none text-[#1a1d1f] dark:text-[#fcfcfc]",
        isHorizontal ? "flex-row" : "flex-col",
        className
      )}
      style={{ minWidth: size, minHeight: size, gap }}
    >
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 88 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Top-left finder */}
        <rect x="6" y="6" width="28" height="28" rx="7" stroke="currentColor" strokeWidth="5.5" />
        <rect x="15.5" y="15.5" width="9" height="9" rx="2.5" fill="currentColor" />

        {/* Top-right finder */}
        <rect x="54" y="6" width="28" height="28" rx="7" stroke="currentColor" strokeWidth="5.5" />
        <rect x="63.5" y="15.5" width="9" height="9" rx="2.5" fill="currentColor" />

        {/* Bottom-left finder */}
        <rect x="6" y="54" width="28" height="28" rx="7" stroke="currentColor" strokeWidth="5.5" />
        <rect x="15.5" y="63.5" width="9" height="9" rx="2.5" fill="currentColor" />

        {/* Bottom-right Hadarni Cobalt Checkmark */}
        <path
          d="M52 67.5L61.5 77L81 56.5"
          stroke="#2a85ff"
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Subtle QR center matrix dots */}
        <rect x="41" y="15" width="6" height="6" rx="1.5" fill="currentColor" fillOpacity="0.85" />
        <rect x="41" y="26" width="6" height="6" rx="1.5" fill="currentColor" fillOpacity="0.65" />
        <rect x="15" y="41" width="6" height="6" rx="1.5" fill="currentColor" fillOpacity="0.85" />
        <rect x="26" y="41" width="6" height="6" rx="1.5" fill="currentColor" fillOpacity="0.65" />
        <rect x="40" y="40" width="8" height="8" rx="2" fill="#2a85ff" />
      </svg>

      <span
        aria-hidden="true"
        className="font-heading font-extrabold leading-none tracking-tight text-current whitespace-nowrap"
        style={{ fontSize }}
      >
        حضّرني
      </span>
    </span>
  );
}
