/**
 * Bounded, deterministic, failure-backed-off batcher for `icpc_teams.last_seen_at` writes.
 * Coalesces hundreds of concurrent `/api/icpc/[slug]/state` polls into a single sorted SQL
 * UPDATE every 30s (or early at 100 dirty teams), with automatic timer teardown when idle.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LastSeenBatchEntry = { id: string; ts: string };

export class IcpcLastSeenBatcher {
  private readonly touchByTeam = new Map<string, number>();
  private readonly dirtyByTeam = new Map<string, number>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private flushing = false;
  private lastFailedAt = 0;

  private readonly touchCooldownMs: number;
  private readonly flushIntervalMs: number;
  private readonly maxEntries: number;
  private readonly earlyFlushSize: number;
  private readonly now: () => number;
  private readonly onFlush: (batch: LastSeenBatchEntry[]) => Promise<void>;
  private readonly onError?: (err: unknown) => void;

  constructor(opts: {
    onFlush: (batch: LastSeenBatchEntry[]) => Promise<void>;
    onError?: (err: unknown) => void;
    touchCooldownMs?: number;
    flushIntervalMs?: number;
    maxEntries?: number;
    earlyFlushSize?: number;
    now?: () => number;
  }) {
    this.onFlush = opts.onFlush;
    this.onError = opts.onError;
    this.touchCooldownMs = opts.touchCooldownMs ?? 60_000;
    this.flushIntervalMs = opts.flushIntervalMs ?? 30_000;
    this.maxEntries = Math.max(1, opts.maxEntries ?? 2_000);
    this.earlyFlushSize = Math.max(1, opts.earlyFlushSize ?? 100);
    this.now = opts.now ?? (() => Date.now());
  }

  private stopTimerIfIdle(): void {
    if (this.dirtyByTeam.size === 0 && this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private ensureTimer(): void {
    if (this.flushTimer) return;
    const timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    timer.unref?.();
    this.flushTimer = timer;
  }

  touch(teamId: string, nowMs: number = this.now()): boolean {
    if (!UUID_RE.test(teamId)) return false;
    const prev = this.touchByTeam.get(teamId) ?? 0;
    if (nowMs - prev < this.touchCooldownMs) return false;

    this.touchByTeam.delete(teamId);
    this.touchByTeam.set(teamId, nowMs);
    while (this.touchByTeam.size > this.maxEntries) {
      const oldest = this.touchByTeam.keys().next().value;
      if (oldest === undefined) break;
      this.touchByTeam.delete(oldest);
    }

    this.dirtyByTeam.delete(teamId);
    this.dirtyByTeam.set(teamId, nowMs);
    while (this.dirtyByTeam.size > this.maxEntries) {
      const oldest = this.dirtyByTeam.keys().next().value;
      if (oldest === undefined) break;
      this.dirtyByTeam.delete(oldest);
    }

    const inErrorBackoff =
      this.lastFailedAt > 0 && nowMs - this.lastFailedAt < this.flushIntervalMs;
    if (!inErrorBackoff && this.dirtyByTeam.size >= this.earlyFlushSize) {
      void this.flush();
    }
    this.ensureTimer();
    return true;
  }

  async flush(): Promise<boolean> {
    if (this.flushing) return false;
    if (this.dirtyByTeam.size === 0) {
      this.stopTimerIfIdle();
      return false;
    }

    this.flushing = true;
    // Sort by team UUID so Postgres acquires row locks in a deterministic order (avoids 40P01 deadlocks).
    const snapshot = Array.from(this.dirtyByTeam.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );
    this.dirtyByTeam.clear();

    try {
      const batch: LastSeenBatchEntry[] = snapshot.map(([id, tsMs]) => ({
        id,
        ts: new Date(tsMs).toISOString(),
      }));
      await this.onFlush(batch);
      this.lastFailedAt = 0;
      return true;
    } catch (err) {
      const failedNow = this.now();
      const shouldLog =
        this.lastFailedAt === 0 || failedNow - this.lastFailedAt >= this.flushIntervalMs;
      this.lastFailedAt = failedNow;
      if (shouldLog) this.onError?.(err);

      // Restore unsaved entries (preserving any newer timestamp recorded while the flush was in flight).
      for (const [id, tsMs] of snapshot) {
        const existing = this.dirtyByTeam.get(id);
        if (existing === undefined) {
          if (this.dirtyByTeam.size < this.maxEntries) {
            this.dirtyByTeam.set(id, tsMs);
          }
        } else if (tsMs > existing) {
          this.dirtyByTeam.set(id, tsMs);
        }
      }
      return false;
    } finally {
      this.flushing = false;
      this.stopTimerIfIdle();
    }
  }

  get dirtySize(): number {
    return this.dirtyByTeam.size;
  }

  get hasActiveTimer(): boolean {
    return this.flushTimer !== null;
  }

  dispose(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }
}
