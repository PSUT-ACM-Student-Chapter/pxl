/**
 * Bounded in-memory concurrency semaphore for Piston `/api/v2/execute` requests.
 *
 * Keeps the 1-CPU / 2 GB RAM / 256-PID Piston container from thrashing or hitting
 * PID/OOM limits when 100+ contestants run code at the same time, while queueing
 * burst traffic smoothly and failing fast once the queue cap or wait budget expires.
 */

export class RunnerQueueError extends Error {
  readonly code: "QUEUE_FULL" | "QUEUE_TIMEOUT";

  constructor(code: "QUEUE_FULL" | "QUEUE_TIMEOUT", message: string) {
    super(message);
    this.name = "RunnerQueueError";
    this.code = code;
  }
}

export type PistonConcurrencyGateOptions = {
  maxConcurrency?: number;
  maxQueue?: number;
  queueTimeoutMs?: number;
};

type QueueWaiter = {
  resolve: () => void;
  reject: (err: RunnerQueueError) => void;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
};

export class PistonConcurrencyGate {
  private readonly maxConcurrency: number;
  private readonly maxQueue: number;
  private readonly queueTimeoutMs: number;
  private active = 0;
  private readonly queue: QueueWaiter[] = [];

  constructor(opts?: PistonConcurrencyGateOptions) {
    this.maxConcurrency = Math.max(1, Math.min(32, Math.round(opts?.maxConcurrency ?? 4)));
    this.maxQueue = Math.max(0, Math.min(500, Math.round(opts?.maxQueue ?? 40)));
    this.queueTimeoutMs = Math.max(500, Math.min(120_000, Math.round(opts?.queueTimeoutMs ?? 20_000)));
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxConcurrency) {
      this.active++;
      return Promise.resolve();
    }
    if (this.queue.length >= this.maxQueue) {
      return Promise.reject(
        new RunnerQueueError(
          "QUEUE_FULL",
          "The code runner is busy right now — please wait a few seconds and try again.",
        ),
      );
    }

    return new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = {
        resolve,
        reject,
        timer: null,
        settled: false,
      };
      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        const idx = this.queue.indexOf(waiter);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(
          new RunnerQueueError(
            "QUEUE_TIMEOUT",
            "The code runner queue is currently backed up — please try again in a moment.",
          ),
        );
      }, this.queueTimeoutMs);
      this.queue.push(waiter);
    });
  }

  private release(): void {
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (next.settled) continue;
      next.settled = true;
      if (next.timer !== null) clearTimeout(next.timer);
      next.resolve();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  stats(): { active: number; queued: number; maxConcurrency: number; maxQueue: number } {
    return {
      active: this.active,
      queued: this.queue.length,
      maxConcurrency: this.maxConcurrency,
      maxQueue: this.maxQueue,
    };
  }
}

const globalForPistonGate = globalThis as typeof globalThis & {
  __pxlPistonConcurrencyGate?: PistonConcurrencyGate;
};

/** Process-wide Piston gate anchored on globalThis so Next.js standalone chunks share one queue. */
export function getPistonConcurrencyGate(): PistonConcurrencyGate {
  if (!globalForPistonGate.__pxlPistonConcurrencyGate) {
    const envConcurrency = Number(process.env.IDE_RUNNER_MAX_CONCURRENCY);
    const envQueue = Number(process.env.IDE_RUNNER_MAX_QUEUE);
    const envTimeout = Number(process.env.IDE_RUNNER_QUEUE_TIMEOUT_MS);
    globalForPistonGate.__pxlPistonConcurrencyGate = new PistonConcurrencyGate({
      maxConcurrency: Number.isFinite(envConcurrency) && envConcurrency > 0 ? envConcurrency : 4,
      maxQueue: Number.isFinite(envQueue) && envQueue >= 0 ? envQueue : 40,
      queueTimeoutMs: Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : 20_000,
    });
  }
  return globalForPistonGate.__pxlPistonConcurrencyGate;
}
