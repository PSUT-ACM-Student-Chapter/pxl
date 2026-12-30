"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeSmartPollBackoffMs, type SmartPollState } from "@/lib/icpc-smart-poll";

export type SmartPollFetchResult = {
  ok: boolean;
  etag?: string | null;
  unchanged?: boolean;
  /** Return `true` on fatal auth errors (401/403) to stop automatic retries. */
  stop?: boolean;
};

export type SmartPollSnapshot = {
  status: SmartPollState;
  paused: boolean;
  refreshing: boolean;
  lastUpdatedAtMs: number | null;
};

export type SmartPollStore = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => SmartPollSnapshot;
  togglePaused: () => void;
  refreshNow: () => void;
};

type UseSmartPollOptions = {
  /** Cache/reset key (e.g. contest slug); changing it resets stored ETag and initial-sync state. */
  resetKey: string;
  /** Whether the consumer is currently active/visible on screen. */
  enabled: boolean;
  /** Automatic polling cadence in ms, or `null` to run once on mount/enable and stop auto-looping. */
  intervalMs: number | null;
  /** Optional delay before the initial poll fires (default: 0ms). */
  initialDelayMs?: number;
  /** Controlled pause state (optional). If omitted, hook manages its own pause state. */
  paused?: boolean;
  /** Controlled pause setter (optional). */
  onPausedChange?: (paused: boolean) => void;
  /** Callback executing one poll cycle; receives AbortSignal and last stored weak ETag. */
  onPoll: (ctx: { signal: AbortSignal; etag: string | null }) => Promise<SmartPollFetchResult>;
};

export function useSmartPoll({
  resetKey,
  enabled,
  intervalMs,
  initialDelayMs = 0,
  paused: controlledPaused,
  onPausedChange,
  onPoll,
}: UseSmartPollOptions) {
  const [uncontrolledPaused, setUncontrolledPaused] = useState(false);
  const paused = controlledPaused ?? uncontrolledPaused;
  const setPaused = useCallback(
    (next: boolean) => {
      if (onPausedChange) onPausedChange(next);
      else setUncontrolledPaused(next);
    },
    [onPausedChange],
  );

  // External subscribable store for poll metadata so background 304 heartbeats never
  // force parent trees (like AdminContestStudio) to re-render on every poll tick.
  const snapshotRef = useRef<SmartPollSnapshot>({
    status: paused ? "paused" : intervalMs === null ? "stopped" : "live",
    paused,
    refreshing: false,
    lastUpdatedAtMs: null,
  });
  const listenersRef = useRef<Set<() => void>>(new Set());

  const emitSnapshot = useCallback((patch: Partial<SmartPollSnapshot>) => {
    const prev = snapshotRef.current;
    const next: SmartPollSnapshot = {
      status: patch.status ?? prev.status,
      paused: patch.paused ?? prev.paused,
      refreshing: patch.refreshing ?? prev.refreshing,
      lastUpdatedAtMs:
        patch.lastUpdatedAtMs !== undefined ? patch.lastUpdatedAtMs : prev.lastUpdatedAtMs,
    };
    if (
      next.status === prev.status &&
      next.paused === prev.paused &&
      next.refreshing === prev.refreshing &&
      next.lastUpdatedAtMs === prev.lastUpdatedAtMs
    ) {
      return;
    }
    snapshotRef.current = next;
    for (const listener of listenersRef.current) {
      listener();
    }
  }, []);

  const onPollRef = useRef(onPoll);
  const intervalMsRef = useRef(intervalMs);
  const pausedRef = useRef(paused);
  const enabledRef = useRef(enabled);
  const hadErrorRef = useRef(false);
  const haltedRef = useRef(false);
  const consecutiveFailuresRef = useRef(0);
  const hasCompletedInitialRef = useRef(false);

  const computeStatus = useCallback(
    (isPaused: boolean, currentInterval: number | null): SmartPollState => {
      if (isPaused) return "paused";
      if (haltedRef.current) return "stopped";
      if (hadErrorRef.current) return "error";
      return currentInterval === null ? "stopped" : "live";
    },
    [],
  );

  useEffect(() => {
    onPollRef.current = onPoll;
    intervalMsRef.current = intervalMs;
    pausedRef.current = paused;
    enabledRef.current = enabled;
    emitSnapshot({
      paused,
      status: computeStatus(paused, intervalMs),
    });
  }, [onPoll, intervalMs, paused, enabled, emitSnapshot, computeStatus]);

  const etagRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loopGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    etagRef.current = null;
    haltedRef.current = false;
    hadErrorRef.current = false;
    consecutiveFailuresRef.current = 0;
    hasCompletedInitialRef.current = false;
  }, [resetKey]);

  const clearTimerAndAbort = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const executePoll = useCallback(
    async function runPoll(gen: number, opts?: { scheduleNext?: boolean; isManual?: boolean }) {
      if (!mountedRef.current || gen !== loopGenRef.current) return;
      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      if (opts?.isManual) {
        emitSnapshot({ refreshing: true });
      }

      let shouldStop = false;
      try {
        const res = await onPollRef.current({ signal: ctrl.signal, etag: etagRef.current });
        if (!mountedRef.current || ctrl.signal.aborted || gen !== loopGenRef.current) return;
        if (res.etag !== undefined) {
          etagRef.current = res.etag;
        }
        if (res.stop) {
          haltedRef.current = true;
          hadErrorRef.current = false;
          shouldStop = true;
          emitSnapshot({
            status: computeStatus(pausedRef.current, intervalMsRef.current),
          });
        } else if (res.ok) {
          hasCompletedInitialRef.current = true;
          consecutiveFailuresRef.current = 0;
          hadErrorRef.current = false;
          haltedRef.current = false;
          emitSnapshot({
            lastUpdatedAtMs: Date.now(),
            status: computeStatus(pausedRef.current, intervalMsRef.current),
          });
        } else {
          consecutiveFailuresRef.current += 1;
          hadErrorRef.current = true;
          emitSnapshot({
            status: computeStatus(pausedRef.current, intervalMsRef.current),
          });
        }
      } catch (err) {
        if (!mountedRef.current || ctrl.signal.aborted || gen !== loopGenRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        consecutiveFailuresRef.current += 1;
        hadErrorRef.current = true;
        emitSnapshot({
          status: computeStatus(pausedRef.current, intervalMsRef.current),
        });
      } finally {
        if (abortRef.current === ctrl) {
          abortRef.current = null;
        }
        if (mountedRef.current && abortRef.current === null) {
          emitSnapshot({ refreshing: false });
        }
      }

      if (
        !shouldStop &&
        !haltedRef.current &&
        opts?.scheduleNext &&
        mountedRef.current &&
        gen === loopGenRef.current &&
        enabledRef.current &&
        !pausedRef.current &&
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        const baseInterval = intervalMsRef.current;
        if (baseInterval !== null && baseInterval > 0) {
          const nextDelay = computeSmartPollBackoffMs(baseInterval, consecutiveFailuresRef.current);
          if (timerRef.current !== null) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => {
            void runPoll(gen, { scheduleNext: true });
          }, nextDelay);
        }
      }
    },
    [emitSnapshot, computeStatus],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loopGenRef.current += 1;
      clearTimerAndAbort();
    };
  }, [clearTimerAndAbort]);

  // Restart only on enable/pause/reset changes — positive-to-positive intervalMs changes
  // are picked up seamlessly via intervalMsRef on the next scheduled tick without burst refetches.
  useEffect(() => {
    let effectActive = true;
    loopGenRef.current += 1;
    clearTimerAndAbort();

    if (!enabled || paused) return;

    const scheduleFreshRun = (delayMs: number) => {
      if (!effectActive || haltedRef.current) return;
      loopGenRef.current += 1;
      const gen = loopGenRef.current;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (!effectActive || gen !== loopGenRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
        void executePoll(gen, { scheduleNext: true });
      }, delayMs);
    };

    scheduleFreshRun(initialDelayMs);

    const onVisibilityChange = () => {
      if (!effectActive) return;
      if (document.visibilityState !== "visible") {
        loopGenRef.current += 1;
        clearTimerAndAbort();
      } else if (
        !haltedRef.current &&
        (intervalMsRef.current !== null || !hasCompletedInitialRef.current)
      ) {
        scheduleFreshRun(150);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      effectActive = false;
      loopGenRef.current += 1;
      clearTimerAndAbort();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, paused, initialDelayMs, resetKey, clearTimerAndAbort, executePoll]);

  // Resume auto-looping cleanly if intervalMs transitions from null -> positive while active.
  const prevAutoLoopRef = useRef<boolean>(intervalMs !== null);
  useEffect(() => {
    const isAutoLoop = intervalMs !== null;
    const wasAutoLoop = prevAutoLoopRef.current;
    prevAutoLoopRef.current = isAutoLoop;
    if (
      !wasAutoLoop &&
      isAutoLoop &&
      enabled &&
      !paused &&
      !haltedRef.current &&
      timerRef.current === null &&
      abortRef.current === null
    ) {
      loopGenRef.current += 1;
      const gen = loopGenRef.current;
      timerRef.current = setTimeout(() => {
        if (gen !== loopGenRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
        void executePoll(gen, { scheduleNext: true });
      }, intervalMs);
    }
  }, [intervalMs, enabled, paused, executePoll]);

  const refreshNow = useCallback(() => {
    haltedRef.current = false;
    loopGenRef.current += 1;
    const gen = loopGenRef.current;
    clearTimerAndAbort();
    void executePoll(gen, { scheduleNext: enabledRef.current && !pausedRef.current, isManual: true });
  }, [clearTimerAndAbort, executePoll]);

  const reschedule = useCallback(
    (delayMs: number) => {
      if (!enabledRef.current || pausedRef.current || haltedRef.current) return;
      loopGenRef.current += 1;
      const gen = loopGenRef.current;
      clearTimerAndAbort();
      timerRef.current = setTimeout(() => {
        if (gen !== loopGenRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
        void executePoll(gen, { scheduleNext: true });
      }, Math.max(0, delayMs));
    },
    [clearTimerAndAbort, executePoll],
  );

  const syncEtag = useCallback((etag: string | null) => {
    etagRef.current = etag;
  }, []);

  const markUpdatedNow = useCallback(() => {
    hasCompletedInitialRef.current = true;
    consecutiveFailuresRef.current = 0;
    hadErrorRef.current = false;
    emitSnapshot({
      lastUpdatedAtMs: Date.now(),
      status: computeStatus(pausedRef.current, intervalMsRef.current),
    });
  }, [emitSnapshot, computeStatus]);

  const togglePaused = useCallback(() => {
    setPaused(!pausedRef.current);
  }, [setPaused]);

  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getSnapshot = useCallback(() => snapshotRef.current, []);

  const store = useMemo<SmartPollStore>(
    () => ({
      subscribe,
      getSnapshot,
      togglePaused,
      refreshNow,
    }),
    [subscribe, getSnapshot, togglePaused, refreshNow],
  );

  return {
    paused,
    setPaused,
    togglePaused,
    refreshNow,
    reschedule,
    syncEtag,
    markUpdatedNow,
    store,
  };
}
