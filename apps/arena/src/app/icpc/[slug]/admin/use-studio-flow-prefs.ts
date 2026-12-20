"use client";

import { useEffect, useRef, useState } from "react";
import type { FlowManualStepKey } from "@/lib/icpc-studio-flow";

type FlowPrefsState = {
  manualChecks: Partial<Record<FlowManualStepKey, boolean>>;
};

const DEFAULT_PREFS: FlowPrefsState = { manualChecks: {} };

const STORAGE_PREFIX = "pxl:icpc-flow:";

function parseStoredFlowPrefs(raw: string | null): FlowPrefsState {
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_PREFS;
    const obj = parsed as Record<string, unknown>;
    const rawChecks = obj.manualChecks;
    const manualChecks: Partial<Record<FlowManualStepKey, boolean>> = {};
    if (rawChecks && typeof rawChecks === "object" && !Array.isArray(rawChecks)) {
      const checksObj = rawChecks as Record<string, unknown>;
      if (checksObj.packets_printed === true) manualChecks.packets_printed = true;
      if (checksObj.venue_ready === true) manualChecks.venue_ready = true;
    }
    return { manualChecks };
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * Persists manual offline/venue runbook checkboxes (`packets_printed`, `venue_ready`)
 * per contest in localStorage so both `/admin` and `/admin/flow` stay in sync.
 */
export function useStudioFlowPrefs(contestId: string) {
  const [prefs, setPrefs] = useState<FlowPrefsState>(DEFAULT_PREFS);
  const prefsRef = useRef<FlowPrefsState>(DEFAULT_PREFS);
  const mutatedContestRef = useRef<string | null>(null);

  useEffect(() => {
    const storageKey = `${STORAGE_PREFIX}${contestId}`;
    const timer = setTimeout(() => {
      if (mutatedContestRef.current === contestId) return;
      let loaded = DEFAULT_PREFS;
      try {
        loaded = parseStoredFlowPrefs(window.localStorage.getItem(storageKey));
      } catch {
        loaded = DEFAULT_PREFS;
      }
      prefsRef.current = loaded;
      setPrefs(loaded);
    }, 0);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      const synced = parseStoredFlowPrefs(event.newValue);
      prefsRef.current = synced;
      setPrefs(synced);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, [contestId]);

  function commitPrefs(next: FlowPrefsState) {
    mutatedContestRef.current = contestId;
    prefsRef.current = next;
    setPrefs(next);
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${contestId}`, JSON.stringify(next));
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  function toggleManualCheck(key: FlowManualStepKey) {
    const cur = prefsRef.current;
    commitPrefs({
      ...cur,
      manualChecks: { ...cur.manualChecks, [key]: !cur.manualChecks[key] },
    });
  }

  return {
    manualChecks: prefs.manualChecks,
    toggleManualCheck,
  };
}
