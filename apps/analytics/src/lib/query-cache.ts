// Bounded 5-minute TTL + LRU query cache with in-flight deduplication and dashboard concurrency cap.
// Protects the shared 4-core Coolify VPS (Postgres 16 + Piston + DOMjudge) and PostHog API rate limits.

export const DEFAULT_QUERY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const DEFAULT_QUERY_CACHE_MAX_ENTRIES = 120;
export const DEFAULT_DASHBOARD_MAX_CONCURRENCY = 3;

type CacheEntry<T> = {
  value: T;
  storedAt: number;
  expiresAt: number;
};

export type CachedResult<T> = {
  value: T;
  cached: boolean;
  cachedAt: number;
};

export class BoundedQueryCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private hits = 0;
  private misses = 0;

  constructor(opts: { maxEntries?: number; defaultTtlMs?: number } = {}) {
    this.maxEntries =
      opts.maxEntries && Number.isFinite(opts.maxEntries) && opts.maxEntries > 0
        ? Math.floor(opts.maxEntries)
        : DEFAULT_QUERY_CACHE_MAX_ENTRIES;
    this.defaultTtlMs =
      opts.defaultTtlMs && Number.isFinite(opts.defaultTtlMs) && opts.defaultTtlMs > 0
        ? Math.floor(opts.defaultTtlMs)
        : DEFAULT_QUERY_CACHE_TTL_MS;
  }

  /**
   * Fetch a value by key with 5-minute TTL caching and in-flight deduplication.
   * Only caches results for which `shouldCache(value)` returns true (default: always true).
   */
  async getOrCompute<T>(
    key: string,
    compute: () => Promise<T>,
    opts: {
      ttlMs?: number;
      bypassCache?: boolean;
      shouldCache?: (value: T) => boolean;
      nowMs?: () => number;
    } = {},
  ): Promise<CachedResult<T>> {
    const now = (opts.nowMs ?? Date.now)();
    const ttlMs =
      opts.ttlMs && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
        ? Math.floor(opts.ttlMs)
        : this.defaultTtlMs;

    if (!opts.bypassCache) {
      const existing = this.store.get(key) as CacheEntry<T> | undefined;
      if (existing) {
        if (existing.expiresAt > now) {
          // Refresh LRU order.
          this.store.delete(key);
          this.store.set(key, existing);
          this.hits++;
          return { value: existing.value, cached: true, cachedAt: existing.storedAt };
        }
        this.store.delete(key);
      }

      const pending = this.inflight.get(key) as Promise<T> | undefined;
      if (pending) {
        const value = await pending;
        this.hits++;
        return { value, cached: true, cachedAt: now };
      }
    }

    this.misses++;
    const promise = compute();
    if (!opts.bypassCache) {
      this.inflight.set(key, promise);
    }

    try {
      const value = await promise;
      const cacheable = opts.shouldCache ? opts.shouldCache(value) : true;
      const doneAt = (opts.nowMs ?? Date.now)();
      if (cacheable) {
        this.set(key, value, doneAt, doneAt + ttlMs);
      }
      return { value, cached: false, cachedAt: doneAt };
    } finally {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    }
  }

  private set<T>(key: string, value: T, storedAt: number, expiresAt: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
    this.store.set(key, { value, storedAt, expiresAt });
  }

  clear(): void {
    this.store.clear();
  }

  stats(): { entries: number; maxEntries: number; hits: number; misses: number; defaultTtlMs: number } {
    return {
      entries: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      defaultTtlMs: this.defaultTtlMs,
    };
  }
}

const globalForCache = globalThis as unknown as { pxlAnalyticsQueryCache?: BoundedQueryCache };

export function getAnalyticsQueryCache(): BoundedQueryCache {
  if (!globalForCache.pxlAnalyticsQueryCache) {
    globalForCache.pxlAnalyticsQueryCache = new BoundedQueryCache();
  }
  return globalForCache.pxlAnalyticsQueryCache;
}

/**
 * Run an array of async tasks with a strict concurrency cap (default 3) so dashboard renders
 * never burst Postgres or PostHog API connections simultaneously on the shared Coolify VPS.
 */
export async function runWithConcurrencyLimit<T>(
  tasks: readonly (() => Promise<T>)[],
  maxConcurrent: number = DEFAULT_DASHBOARD_MAX_CONCURRENCY,
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const cap =
    Number.isFinite(maxConcurrent) && maxConcurrent > 0
      ? Math.min(tasks.length, Math.floor(maxConcurrent))
      : Math.min(tasks.length, DEFAULT_DASHBOARD_MAX_CONCURRENCY);

  const results = new Array<T>(tasks.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) return;
      results[idx] = await tasks[idx]();
    }
  }

  await Promise.all(Array.from({ length: cap }, () => worker()));
  return results;
}
