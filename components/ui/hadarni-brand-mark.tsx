import React from "react";
import { cn } from "@/lib/utils";

const LIGHT_LOGO_SRC = "/brand/hadarni-logo.png";
const DARK_LOGO_SRC = "/brand/hadarni-logo-dark.png";

/**
 * Centralized official Hadarni logo component.
 * Uses the exact supplied PNG asset (Light) and its charcoal-to-white dark-mode
 * variant (preserving the vivid cobalt-blue checkmark intact) with zero redrawing
 * or distortion.
 */
export function HadarniBrandMark({
  className,
  size = 40,
  priority = false,
  alt = "شعار حضّرني",
}: {
  className?: string;
  size?: number;
  priority?: boolean;
  alt?: string;
  /** @deprecated The official PNG already includes the Arabic & English wordmark. */
  showWordmark?: boolean;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        className
      )}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={LIGHT_LOGO_SRC}
        alt={alt}
        width={size}
        height={size}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        className="h-full w-full object-contain dark:hidden"
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={DARK_LOGO_SRC}
        alt={alt}
        width={size}
        height={size}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        className="hidden h-full w-full object-contain dark:block"
      />
    </span>
  );
}
