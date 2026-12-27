"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ExperimentDecision } from "./engine";

export type ExperimentContextValue = {
  decisions: Readonly<Record<string, ExperimentDecision>>;
  variants: Readonly<Record<string, string>>;
  hasOverrides: boolean;
};

const EMPTY_CONTEXT: ExperimentContextValue = {
  decisions: {},
  variants: {},
  hasOverrides: false,
};

const ExperimentContext = createContext<ExperimentContextValue>(EMPTY_CONTEXT);

export type ExperimentProviderProps = {
  decisions: Readonly<Record<string, ExperimentDecision>>;
  variants: Readonly<Record<string, string>>;
  hasOverrides?: boolean;
  children: ReactNode;
};

/**
 * Provides SSR-resolved experiment decisions to client components with zero hydration flicker.
 */
export function ExperimentProvider({
  decisions,
  variants,
  hasOverrides = false,
  children,
}: ExperimentProviderProps) {
  const value = useMemo<ExperimentContextValue>(
    () => ({ decisions, variants, hasOverrides }),
    [decisions, variants, hasOverrides],
  );
  return <ExperimentContext.Provider value={value}>{children}</ExperimentContext.Provider>;
}

/** Read the full SSR-resolved experiment context. */
export function useExperiments(): ExperimentContextValue {
  return useContext(ExperimentContext);
}

/** Read a single experiment decision (or null if unknown). */
export function useExperiment(key: string): ExperimentDecision | null {
  const { decisions } = useContext(ExperimentContext);
  return Object.hasOwn(decisions, key) ? decisions[key] : null;
}

/** Read a single experiment's resolved variant key with a type-safe fallback. */
export function useExperimentVariant<T extends string = string>(key: string, fallback: T): T {
  const { variants } = useContext(ExperimentContext);
  if (Object.hasOwn(variants, key)) {
    return variants[key] as T;
  }
  return fallback;
}
