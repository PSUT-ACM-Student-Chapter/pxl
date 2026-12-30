"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FlowManualStepKey } from "@/lib/icpc-studio-flow";
import {
  createPresetWorkspacePrefs,
  DEFAULT_STUDIO_WORKSPACE_PREFS,
  parseStudioWorkspacePrefs,
  toggleStudioStation,
  toggleStudioWidget,
  type StudioPresetId,
  type StudioStationId,
  type StudioWidgetId,
  type StudioWorkspacePrefs,
} from "@/lib/icpc-studio-prefs";

type FlowPrefsState = {
  manualChecks: Partial<Record<FlowManualStepKey, boolean>>;
};

const DEFAULT_PREFS: FlowPrefsState = { manualChecks: {} };

const STORAGE_PREFIX = "pxl:icpc-flow:";
const WORKSPACE_PREFS_STORAGE_KEY = "pxl:icpc-studio-prefs:v1";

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

// Module-level external store for per-user workspace prefs so client snapshots are
// immediately synchronous on hydration (avoiding child-effect fetch races) and stay
// consistent across hooks and browser tabs.
const workspaceListeners = new Set<() => void>();
let cachedRawPrefs: string | null | undefined = undefined;
let cachedParsedPrefs: StudioWorkspacePrefs = DEFAULT_STUDIO_WORKSPACE_PREFS;

function notifyWorkspaceListeners() {
  for (const listener of workspaceListeners) listener();
}

function getWorkspaceSnapshot(): StudioWorkspacePrefs {
  if (typeof window === "undefined") return DEFAULT_STUDIO_WORKSPACE_PREFS;
  if (cachedRawPrefs !== undefined) return cachedParsedPrefs;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PREFS_STORAGE_KEY);
    cachedRawPrefs = raw;
    cachedParsedPrefs = raw
      ? parseStudioWorkspacePrefs(JSON.parse(raw) as unknown)
      : DEFAULT_STUDIO_WORKSPACE_PREFS;
    return cachedParsedPrefs;
  } catch {
    cachedRawPrefs = null;
    cachedParsedPrefs = DEFAULT_STUDIO_WORKSPACE_PREFS;
    return cachedParsedPrefs;
  }
}

function getServerWorkspaceSnapshot(): StudioWorkspacePrefs {
  return DEFAULT_STUDIO_WORKSPACE_PREFS;
}

function subscribeWorkspacePrefs(listener: () => void): () => void {
  workspaceListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      workspaceListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== WORKSPACE_PREFS_STORAGE_KEY) return;
    cachedRawPrefs = undefined;
    notifyWorkspaceListeners();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    workspaceListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function writeWorkspacePrefs(next: StudioWorkspacePrefs) {
  const serialized = JSON.stringify(next);
  cachedRawPrefs = serialized;
  cachedParsedPrefs = next;
  try {
    window.localStorage.setItem(WORKSPACE_PREFS_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage errors (private mode / quota)
  }
  notifyWorkspaceListeners();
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
      if (event.key !== null && event.key !== storageKey) return;
      const synced = parseStoredFlowPrefs(event.key === null ? null : event.newValue);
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

/**
 * Persists per-user ICPC Admin Studio workspace preferences (role preset, Control Room
 * widget visibility, pinned sidebar Live Stations, density, and lab-tools override)
 * in localStorage via useSyncExternalStore for synchronous client hydration and
 * cross-tab synchronization.
 */
export function useStudioWorkspacePrefs() {
  const prefs = useSyncExternalStore(
    subscribeWorkspacePrefs,
    getWorkspaceSnapshot,
    getServerWorkspaceSnapshot,
  );

  const applyPreset = useCallback((preset: StudioPresetId) => {
    const cur = getWorkspaceSnapshot();
    const base = createPresetWorkspacePrefs(preset);
    writeWorkspacePrefs({ ...base, showLabToolsOverride: cur.showLabToolsOverride });
  }, []);

  const resetToPreset = useCallback(() => {
    const cur = getWorkspaceSnapshot();
    writeWorkspacePrefs(createPresetWorkspacePrefs(cur.preset));
  }, []);

  const toggleWidget = useCallback((id: StudioWidgetId) => {
    writeWorkspacePrefs(toggleStudioWidget(getWorkspaceSnapshot(), id));
  }, []);

  const toggleStation = useCallback((id: StudioStationId) => {
    writeWorkspacePrefs(toggleStudioStation(getWorkspaceSnapshot(), id));
  }, []);

  const setCompactDensity = useCallback((compactDensity: boolean) => {
    writeWorkspacePrefs({ ...getWorkspaceSnapshot(), compactDensity });
  }, []);

  const setShowLabToolsOverride = useCallback((override: boolean | null) => {
    writeWorkspacePrefs({ ...getWorkspaceSnapshot(), showLabToolsOverride: override });
  }, []);

  return {
    prefs,
    applyPreset,
    resetToPreset,
    toggleWidget,
    toggleStation,
    setCompactDensity,
    setShowLabToolsOverride,
  };
}
