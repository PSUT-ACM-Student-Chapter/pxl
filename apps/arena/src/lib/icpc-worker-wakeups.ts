// Tiny zero-dependency in-process wakeup bus for targeted worker job dispatch.
// Wakes only 1-2 eligible waiting workers per enqueued job (matching requiredPool + contestId)
// instead of broadcasting to every idle worker, eliminating thundering-herd DB storms at 50-100+ hosts.

import type { JobPoolRequirement } from "./icpc-worker-policy";

const MAX_WAITERS = 128;
const DEFAULT_WAKE_COUNT = 2;
const MAX_WAKE_COUNT = 32;

type WaiterEntry = {
  wake: () => void;
  eligiblePools: ReadonlySet<JobPoolRequirement> | null;
  scopedContestId: string | null;
};

export type JobWakeupHint = {
  requiredPool?: JobPoolRequirement;
  contestId?: string | null;
  /** Number of eligible waiting workers to wake (defaults to 2; capped at 32). */
  count?: number;
};

export type WaiterMatchMeta = {
  eligiblePools?: readonly JobPoolRequirement[];
  scopedContestId?: string | null;
};

const g = globalThis as typeof globalThis & {
  __pxlWorkerWakeupEntries?: Set<WaiterEntry>;
};

const workerWakeups = (g.__pxlWorkerWakeupEntries ??= new Set<WaiterEntry>());

function waiterMatches(entry: WaiterEntry, hint?: JobWakeupHint): boolean {
  if (!hint) return true;
  if (hint.requiredPool && entry.eligiblePools && !entry.eligiblePools.has(hint.requiredPool)) {
    return false;
  }
  if (hint.contestId === null) {
    // Non-contest (global) jobs such as public IDE runs can only be claimed by global workers.
    return entry.scopedContestId === null;
  }
  if (hint.contestId !== undefined && entry.scopedContestId !== null && entry.scopedContestId !== hint.contestId) {
    return false;
  }
  return true;
}

/**
 * Wake up to `count` (default 2) eligible long-polling workers immediately when job(s) enter `judge_jobs`.
 * Passing no hint wakes up to 2 waiters in FIFO order (safe default for single-job enqueue).
 */
export function notifyWorkersOfNewJob(hint?: JobWakeupHint): number {
  if (workerWakeups.size === 0) return 0;
  const rawCount = hint?.count ?? DEFAULT_WAKE_COUNT;
  const targetCount = Number.isFinite(rawCount)
    ? Math.max(1, Math.min(MAX_WAKE_COUNT, Math.floor(rawCount)))
    : DEFAULT_WAKE_COUNT;

  const toWake: WaiterEntry[] = [];
  for (const entry of workerWakeups) {
    if (!waiterMatches(entry, hint)) continue;
    toWake.push(entry);
    if (toWake.length >= targetCount) break;
  }
  if (toWake.length === 0) return 0;

  for (const entry of toWake) {
    workerWakeups.delete(entry);
  }
  for (const entry of toWake) {
    try {
      entry.wake();
    } catch {
      // ignore callback error
    }
  }
  return toWake.length;
}

/** Current waiting worker count (for diagnostics and unit tests). */
export function getWaitingWorkerCount(): number {
  return workerWakeups.size;
}

/**
 * Wait up to `waitMs` for a targeted wakeup signal. Returns `true` if explicitly woken by a newly
 * enqueued job, or `false` if the timeout elapsed or the request aborted (allowing callers
 * to skip redundant DB re-queries on plain timeouts).
 */
export function waitForJobNotification(
  waitMs: number,
  signal?: AbortSignal,
  meta?: WaiterMatchMeta,
): Promise<boolean> {
  const boundedMs = Math.max(0, Math.min(4_000, Math.round(waitMs)));
  if (boundedMs <= 0 || signal?.aborted) return Promise.resolve(false);
  if (workerWakeups.size >= MAX_WAITERS) {
    return new Promise((resolve) => setTimeout(() => resolve(false), Math.min(500, boundedMs)));
  }

  return new Promise((resolve) => {
    let done = false;
    const entry: WaiterEntry = {
      wake: () => finish(true),
      eligiblePools:
        meta?.eligiblePools && meta.eligiblePools.length > 0 ? new Set(meta.eligiblePools) : null,
      scopedContestId: meta?.scopedContestId ?? null,
    };
    const finish = (woken: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      workerWakeups.delete(entry);
      signal?.removeEventListener("abort", onAbort);
      resolve(woken);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), boundedMs);
    workerWakeups.add(entry);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
