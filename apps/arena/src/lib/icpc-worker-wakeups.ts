// Tiny zero-dependency in-process wakeup bus for instant worker job dispatch (zero polling lag).

const MAX_WAITERS = 128;

const g = globalThis as typeof globalThis & {
  __pxlWorkerWakeups?: Set<() => void>;
};

const workerWakeups = (g.__pxlWorkerWakeups ??= new Set<() => void>());

/** Wake all currently long-polling workers immediately when a job enters `judge_jobs`. */
export function notifyWorkersOfNewJob(): void {
  if (workerWakeups.size === 0) return;
  const pending = [...workerWakeups];
  workerWakeups.clear();
  for (const wake of pending) {
    try {
      wake();
    } catch {
      // ignore callback error
    }
  }
}

/**
 * Wait up to `waitMs` for a wakeup signal. Returns `true` if explicitly woken by a newly
 * enqueued job, or `false` if the timeout elapsed or the request aborted (allowing callers
 * to skip redundant DB re-queries on plain timeouts).
 */
export function waitForJobNotification(waitMs: number, signal?: AbortSignal): Promise<boolean> {
  const boundedMs = Math.max(0, Math.min(4_000, Math.round(waitMs)));
  if (boundedMs <= 0 || signal?.aborted) return Promise.resolve(false);
  if (workerWakeups.size >= MAX_WAITERS) {
    return new Promise((resolve) => setTimeout(() => resolve(false), Math.min(500, boundedMs)));
  }

  return new Promise((resolve) => {
    let done = false;
    const finish = (woken: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      workerWakeups.delete(onWake);
      signal?.removeEventListener("abort", onAbort);
      resolve(woken);
    };
    const onWake = () => finish(true);
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), boundedMs);
    workerWakeups.add(onWake);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
