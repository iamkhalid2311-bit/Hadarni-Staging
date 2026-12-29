"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme-provider";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="h-9 w-9" />; // Placeholder
  }

  const currentTheme = theme;

  return (
    <button
      type="button"
      onClick={() => toggleTheme()}
      className="flex h-11 w-11 sm:h-[42px] sm:w-[42px] items-center justify-center rounded-[10px] border border-[var(--hd-border)] bg-[var(--hd-surface)] text-[var(--hd-ink-muted)] hover:bg-[var(--hd-surface-subtle)] hover:text-[var(--hd-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hd-accent)] transition"
      aria-label="تبديل المظهر"
    >
      {currentTheme === "dark" ? (
        <Sun className="h-4 w-4" />
      ) : (
        <Moon className="h-4 w-4" />
      )}
    </button>
  );
}
