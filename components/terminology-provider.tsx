"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import {
  getTerminology,
  type HadarniTerminology,
  type ProfessionalTitle,
} from "@/lib/terminology";

interface TerminologyContextValue {
  titlesByScope: Record<string, ProfessionalTitle>;
  setScopedTitle: (scopeKey: string, title: ProfessionalTitle) => void;
  clearScope: (scopeKey: string) => void;
}

const TerminologyContext = createContext<TerminologyContextValue>({
  titlesByScope: {},
  setScopedTitle: () => {},
  clearScope: () => {},
});

const ActiveTerminologyScopeContext = createContext<string>("neutral-default");

/**
 * In-memory, scope-isolated display preference provider for adaptive Arabic terminology.
 *
 * Security & Privacy Invariants:
 * - Strictly display-only; never alters roles, RLS, ownership, or routes.
 * - Never writes to browser-wide localStorage, preventing cross-account,
 *   logout-to-login, or signup-to-login leakage on shared browsers.
 * - Durable per-account persistence requires a future approved database column.
 */
export function TerminologyProvider({ children }: { children: React.ReactNode }) {
  const [titlesByScope, setTitlesByScope] = useState<
    Record<string, ProfessionalTitle>
  >({});

  const setScopedTitle = useCallback(
    (scopeKey: string, title: ProfessionalTitle) => {
      setTitlesByScope((prev) => ({
        ...prev,
        [scopeKey]: title,
      }));
    },
    []
  );

  const clearScope = useCallback((scopeKey: string) => {
    setTitlesByScope((prev) => {
      if (!(scopeKey in prev)) return prev;
      const next = { ...prev };
      delete next[scopeKey];
      return next;
    });
  }, []);

  return (
    <TerminologyContext.Provider
      value={{ titlesByScope, setScopedTitle, clearScope }}
    >
      {children}
    </TerminologyContext.Provider>
  );
}

/**
 * Binds descendant components (such as adaptive PageHeader eyebrows) to the
 * authenticated instructor's isolated in-memory terminology scope.
 */
export function TerminologyScopeProvider({
  scopeKey,
  children,
}: {
  scopeKey: string;
  children: React.ReactNode;
}) {
  return (
    <ActiveTerminologyScopeContext.Provider value={scopeKey}>
      {children}
    </ActiveTerminologyScopeContext.Provider>
  );
}

export function useTerminology(explicitScopeKey?: string) {
  const activeScopeKey = useContext(ActiveTerminologyScopeContext);
  const scopeKey = explicitScopeKey ?? activeScopeKey;
  const { titlesByScope, setScopedTitle, clearScope } =
    useContext(TerminologyContext);

  const professionalTitle: ProfessionalTitle =
    titlesByScope[scopeKey] ?? "lecturer";

  const setProfessionalTitle = useCallback(
    (title: ProfessionalTitle) => setScopedTitle(scopeKey, title),
    [scopeKey, setScopedTitle]
  );

  const clearTerminology = useCallback(
    () => clearScope(scopeKey),
    [scopeKey, clearScope]
  );

  const terms: HadarniTerminology = getTerminology(professionalTitle);

  return {
    professionalTitle,
    setProfessionalTitle,
    clearTerminology,
    terms,
  };
}
