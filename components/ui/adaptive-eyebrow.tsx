"use client";

import React from "react";
import { useTerminology } from "@/components/terminology-provider";

const INSTRUCTOR_DEFAULT_EYEBROWS = new Set([
  "لوحة المحاضر",
  "بوابة المحاضر",
  "مساحة المحاضر",
]);

/**
 * Client leaf that adapts hardcoded instructor workspace eyebrows to the
 * active user's display-only professional title without converting parent
 * Server Components into Client Components.
 */
export function AdaptiveEyebrow({ fallback }: { fallback: string }) {
  const { terms } = useTerminology();
  if (INSTRUCTOR_DEFAULT_EYEBROWS.has(fallback.trim())) {
    return <span>{terms.dashboard.eyebrow}</span>;
  }
  return <span>{fallback}</span>;
}
