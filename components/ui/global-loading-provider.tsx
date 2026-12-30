"use client";

import React, {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { HadarniSplash } from "@/components/ui/hadarni-splash";

const SHOW_DELAY_MS = 120;
const SAFETY_CLEAR_MS = 10000;
const INITIAL_EXIT_MS = 220;
const INITIAL_SAFETY_CLEAR_MS = 4000;

interface GlobalLoadingContextValue {
  isActive: boolean;
  start: (label?: string) => void;
  end: () => void;
  withGlobalLoading: <T>(task: () => Promise<T>, label?: string) => Promise<T>;
}

const GlobalLoadingContext = createContext<GlobalLoadingContextValue>({
  isActive: false,
  start: () => {},
  end: () => {},
  withGlobalLoading: async (task) => task(),
});

export function useGlobalLoading(): GlobalLoadingContextValue {
  return useContext(GlobalLoadingContext);
}

function RouteChangeWatcher({ onRouteSettled }: { onRouteSettled: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() ?? "";

  useEffect(() => {
    onRouteSettled();
  }, [pathname, searchKey, onRouteSettled]);

  return null;
}

/**
 * Provides a concurrency-safe, anti-flicker full-screen HadarniSplash overlay
 * for major Next.js App Router navigations and blocking async operations.
 *
 * Safety guarantees:
 * - Waits 120ms before displaying to eliminate flashing on fast/cached transitions.
 * - Tracks concurrent operations via a reference counter (`activeCount`).
 * - Always clears on route completion, error, or a 10s safety timeout so users
 *   can never get stuck on an indefinite loading screen.
 */
export function GlobalLoadingProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [label, setLabel] = useState("جاري التحميل...");
  const [initialPhase, setInitialPhase] = useState<"active" | "exiting" | "done">("active");

  const activeCountRef = useRef(0);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Dismiss the SSR-rendered full-refresh Splash as soon as the initial document is ready.
  useEffect(() => {
    let cancelled = false;
    let exitTimer: ReturnType<typeof setTimeout> | null = null;

    const beginExit = () => {
      if (cancelled) return;
      setInitialPhase((prev) => (prev === "active" ? "exiting" : prev));
      if (!exitTimer) {
        exitTimer = setTimeout(() => {
          if (!cancelled) {
            setInitialPhase("done");
          }
        }, INITIAL_EXIT_MS);
      }
    };

    const safetyTimer = setTimeout(beginExit, INITIAL_SAFETY_CLEAR_MS);

    if (document.readyState === "complete") {
      // Allow one paint frame so the splash dismisses smoothly without blocking interactivity.
      requestAnimationFrame(() => beginExit());
    } else {
      window.addEventListener("load", beginExit, { once: true });
    }

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
      if (exitTimer) clearTimeout(exitTimer);
      window.removeEventListener("load", beginExit);
    };
  }, []);

  const clearTimers = useCallback(() => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (safetyTimerRef.current) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const forceReset = useCallback(() => {
    activeCountRef.current = 0;
    clearTimers();
    setVisible(false);
  }, [clearTimers]);

  const start = useCallback(
    (nextLabel?: string) => {
      if (nextLabel) {
        setLabel(nextLabel);
      }
      activeCountRef.current += 1;

      if (!showTimerRef.current && !visible) {
        showTimerRef.current = setTimeout(() => {
          showTimerRef.current = null;
          if (activeCountRef.current > 0) {
            setVisible(true);
          }
        }, SHOW_DELAY_MS);
      }

      if (safetyTimerRef.current) {
        clearTimeout(safetyTimerRef.current);
      }
      safetyTimerRef.current = setTimeout(() => {
        forceReset();
      }, SAFETY_CLEAR_MS);
    },
    [forceReset, visible]
  );

  const end = useCallback(() => {
    activeCountRef.current = Math.max(0, activeCountRef.current - 1);
    if (activeCountRef.current === 0) {
      clearTimers();
      setVisible(false);
    }
  }, [clearTimers]);

  const withGlobalLoading = useCallback(
    async <T,>(task: () => Promise<T>, nextLabel?: string): Promise<T> => {
      start(nextLabel);
      try {
        return await task();
      } finally {
        end();
      }
    },
    [start, end]
  );

  // Intercept major internal link clicks so route transitions display the branded splash
  // without leaving small spinning icons across every page link.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const hrefAttr = anchor.getAttribute("href") ?? "";
      if (
        !hrefAttr ||
        hrefAttr.startsWith("#") ||
        hrefAttr.startsWith("mailto:") ||
        hrefAttr.startsWith("tel:")
      ) {
        return;
      }

      let dest: URL;
      try {
        dest = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }

      if (dest.origin !== window.location.origin) return;
      if (
        dest.pathname === window.location.pathname &&
        dest.search === window.location.search
      ) {
        return;
      }

      start("جاري الانتقال...");
    };

    const onPageShow = () => {
      forceReset();
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("pageshow", onPageShow);
      clearTimers();
    };
  }, [start, forceReset, clearTimers]);

  return (
    <GlobalLoadingContext.Provider
      value={{ isActive: visible, start, end, withGlobalLoading }}
    >
      <Suspense fallback={null}>
        <RouteChangeWatcher onRouteSettled={forceReset} />
      </Suspense>
      {children}
      {initialPhase !== "done" ? (
        <HadarniSplash
          label="جاري التحميل..."
          initial
          exiting={initialPhase === "exiting"}
        />
      ) : visible ? (
        <div
          role="progressbar"
          aria-label={label}
          aria-busy="true"
          className="pointer-events-none fixed top-0 inset-x-0 z-[100] h-[3px] overflow-hidden bg-[#2a85ff]/15"
        >
          <div className="h-full w-1/2 animate-pulse rounded-full bg-gradient-to-r from-[#2a85ff]/60 via-[#2a85ff] to-[#60a5fa] shadow-[0_0_12px_rgba(42,133,255,0.65)]" />
        </div>
      ) : null}
    </GlobalLoadingContext.Provider>
  );
}
