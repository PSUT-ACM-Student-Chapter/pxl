// Bounded in-memory sliding-window hourly rate limiter for POST /api/ide/public-run
// and pure fallback-polling schedule helper for single-node vs multi-node IDE job waiters.
//
// Uses 1-minute bucket counters (at most 60 buckets per active visitor and 60 global buckets)
// so tracking 20,000+ runs/hour uses only kilobytes of RAM with O(1) amortized writes and
// ZERO synchronous Postgres COUNT(*) queries on the hot path.

export const IDE_RATE_WINDOW_MINUTES = 60;
export const IDE_RATE_BUCKET_MS = 60_000;
export const IDE_RATE_MAX_VISITORS = 25_000;
const VISITOR_SWEEP_INTERVAL_MS = 60_000;

export const IDE_DB_FALLBACK_DELAY_MS = 4_500;
export const IDE_DB_FALLBACK_INTERVAL_MS = 4_500;

type MinuteBucket = { minute: number; count: number };

export type IdePublicRunScope = "contest" | "public";

export type IdePublicRunConsumeResult =
  | { allowed: true; visitorCount: number; globalCount: number }
  | { allowed: false; reason: "visitor" | "global"; visitorCount: number; globalCount: number };

function pruneAndSum(buckets: MinuteBucket[], cutoffMinute: number): number {
  let drop = 0;
  while (drop < buckets.length && buckets[drop].minute <= cutoffMinute) {
    drop += 1;
  }
  if (drop > 0) buckets.splice(0, drop);
  let total = 0;
  for (let i = 0; i < buckets.length; i++) {
    total += buckets[i].count;
  }
  return total;
}

/**
 * Increment count for `currentMinute` while preserving strictly ascending `minute` order
 * even if the system clock steps backward (NTP skew) or callers pass out-of-order `nowMs`.
 */
function incrementBucket(buckets: MinuteBucket[], currentMinute: number): void {
  const len = buckets.length;
  if (len === 0 || currentMinute > buckets[len - 1].minute) {
    buckets.push({ minute: currentMinute, count: 1 });
    return;
  }
  if (buckets[len - 1].minute === currentMinute) {
    buckets[len - 1].count += 1;
    return;
  }
  // Backward clock skew: scan backward (at most ~60 entries) to merge or insert in sorted order.
  let idx = len - 1;
  while (idx >= 0 && buckets[idx].minute > currentMinute) {
    idx -= 1;
  }
  if (idx >= 0 && buckets[idx].minute === currentMinute) {
    buckets[idx].count += 1;
  } else {
    buckets.splice(idx + 1, 0, { minute: currentMinute, count: 1 });
  }
}

export class IdePublicRunRateLimiter {
  private readonly globalBuckets: MinuteBucket[] = [];
  private readonly visitorBuckets = new Map<string, MinuteBucket[]>();
  private readonly maxVisitors: number;
  private lastSweepMs = 0;

  constructor(opts?: { maxVisitors?: number }) {
    this.maxVisitors = Math.max(1, opts?.maxVisitors ?? IDE_RATE_MAX_VISITORS);
  }

  private evictIfNeeded(cutoffMinute: number, nowMs: number): void {
    if (this.visitorBuckets.size <= this.maxVisitors) return;
    if (nowMs < this.lastSweepMs || nowMs - this.lastSweepMs >= VISITOR_SWEEP_INTERVAL_MS) {
      this.lastSweepMs = nowMs;
      for (const [k, buckets] of this.visitorBuckets) {
        if (pruneAndSum(buckets, cutoffMinute) === 0) {
          this.visitorBuckets.delete(k);
        }
      }
    }
    while (this.visitorBuckets.size > this.maxVisitors) {
      const oldestKey = this.visitorBuckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.visitorBuckets.delete(oldestKey);
    }
  }

  /** Inspect current hourly counts without mutating them. */
  getCounts(visitor: string, nowMs: number = Date.now()): { visitorCount: number; globalCount: number } {
    const currentMinute = Math.floor(nowMs / IDE_RATE_BUCKET_MS);
    const cutoffMinute = currentMinute - IDE_RATE_WINDOW_MINUTES;
    const globalCount = pruneAndSum(this.globalBuckets, cutoffMinute);
    const vBuckets = this.visitorBuckets.get(visitor);
    const visitorCount = vBuckets ? pruneAndSum(vBuckets, cutoffMinute) : 0;
    if (vBuckets && visitorCount === 0) {
      this.visitorBuckets.delete(visitor);
    }
    return { visitorCount, globalCount };
  }

  /**
   * Atomically check per-visitor and global hourly limits and reserve 1 slot if allowed.
   * - Fails closed on non-positive or NaN caps (unless bypassed via `unlimitedVisitor` / `unlimitedGlobal`).
   * - Refreshes a blocked visitor's LRU position so actively blocked abusers are never evicted first.
   * - Tracks global buckets independently so visitor-map eviction never loses global counts.
   */
  tryConsume(params: {
    visitor: string;
    visitorCap: number;
    globalCap: number;
    unlimitedVisitor?: boolean;
    unlimitedGlobal?: boolean;
    nowMs?: number;
  }): IdePublicRunConsumeResult {
    const nowMs = params.nowMs ?? Date.now();
    const currentMinute = Math.floor(nowMs / IDE_RATE_BUCKET_MS);
    const cutoffMinute = currentMinute - IDE_RATE_WINDOW_MINUTES;

    const globalCount = pruneAndSum(this.globalBuckets, cutoffMinute);
    let vBuckets = this.visitorBuckets.get(params.visitor);
    const visitorCount = vBuckets ? pruneAndSum(vBuckets, cutoffMinute) : 0;
    if (vBuckets && visitorCount === 0) {
      this.visitorBuckets.delete(params.visitor);
      vBuckets = undefined;
    }

    if (
      !params.unlimitedVisitor &&
      (!(params.visitorCap > 0) || visitorCount >= params.visitorCap)
    ) {
      // Keep actively rate-limited visitors hot in LRU so high churn cannot evict and reset their count.
      if (vBuckets) {
        this.visitorBuckets.delete(params.visitor);
        this.visitorBuckets.set(params.visitor, vBuckets);
      }
      return { allowed: false, reason: "visitor", visitorCount, globalCount };
    }
    if (
      !params.unlimitedGlobal &&
      (!(params.globalCap > 0) || globalCount >= params.globalCap)
    ) {
      return { allowed: false, reason: "global", visitorCount, globalCount };
    }

    incrementBucket(this.globalBuckets, currentMinute);
    if (!vBuckets) {
      vBuckets = [];
    } else {
      // Refresh LRU insertion order.
      this.visitorBuckets.delete(params.visitor);
    }
    incrementBucket(vBuckets, currentMinute);
    this.visitorBuckets.set(params.visitor, vBuckets);
    this.evictIfNeeded(cutoffMinute, nowMs);

    return {
      allowed: true,
      visitorCount: visitorCount + 1,
      globalCount: globalCount + 1,
    };
  }

  /** Current number of tracked visitor buckets (for tests & telemetry). */
  get trackedVisitors(): number {
    return this.visitorBuckets.size;
  }
}

const globalForIdeRate = globalThis as typeof globalThis & {
  __pxlIdePublicRunRateLimiters__?: Record<IdePublicRunScope, IdePublicRunRateLimiter>;
};

/**
 * Return the scoped hourly rate limiter (`"contest"` vs `"public"`).
 * Keeping contest and public global budgets separate ensures high contest traffic (up to 20,000/hr)
 * never leaves the public IDE locked out for 60 minutes after the contest ends.
 */
export function getSharedIdePublicRunRateLimiter(
  scope: IdePublicRunScope = "public",
): IdePublicRunRateLimiter {
  const map = (globalForIdeRate.__pxlIdePublicRunRateLimiters__ ??= {
    contest: new IdePublicRunRateLimiter(),
    public: new IdePublicRunRateLimiter(),
  });
  return map[scope];
}

export type IdeDbFallbackSchedule = {
  enabled: boolean;
  initialDelayMs: number;
  intervalMs: number;
};

/**
 * Determine whether IDE run waiters should run a delayed multi-node Postgres fallback poll.
 * - Single-node deployments (`PXL_SINGLE_NODE=1` or `"true"`) rely purely on the instant in-process
 *   `ideWaiters` callback with 0 fallback DB queries.
 * - Multi-node deployments delay the first fallback DB check to 4.5s (then every 4.5s), so normal
 *   <4.5s runs perform 0 fallback Postgres queries while cross-node completions still resolve cleanly.
 */
export function resolveIdeDbFallbackSchedule(
  env: Record<string, string | undefined> = process.env,
): IdeDbFallbackSchedule {
  const singleNode = (env.PXL_SINGLE_NODE ?? "").trim().toLowerCase();
  if (singleNode === "1" || singleNode === "true" || singleNode === "yes") {
    return { enabled: false, initialDelayMs: 0, intervalMs: 0 };
  }
  return {
    enabled: true,
    initialDelayMs: IDE_DB_FALLBACK_DELAY_MS,
    intervalMs: IDE_DB_FALLBACK_INTERVAL_MS,
  };
}
