// Bounded 5-minute TTL + LRU query cache with in-flight deduplication, process-wide upstream
// semaphore, per-key refresh cooldown, and dashboard concurrency cap.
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
   * Fetch a value by key with 5-minute TTL caching and in-flight deduplication (even on bypassCache).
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
    }

    const inflightKey = opts.bypassCache ? `bypass:${key}` : key;
    const pending = this.inflight.get(inflightKey) as Promise<T> | undefined;
    if (pending) {
      const value = await pending;
      this.hits++;
      return { value, cached: !opts.bypassCache, cachedAt: now };
    }

    this.misses++;
    const promise = compute();
    this.inflight.set(inflightKey, promise);

    try {
      const value = await promise;
      const cacheable = opts.shouldCache ? opts.shouldCache(value) : true;
      const doneAt = (opts.nowMs ?? Date.now)();
      if (cacheable) {
        this.set(key, value, doneAt, doneAt + ttlMs);
      }
      return { value, cached: false, cachedAt: doneAt };
    } finally {
      if (this.inflight.get(inflightKey) === promise) {
        this.inflight.delete(inflightKey);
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

/** Bounded async semaphore protecting the shared 4-core VPS from cross-request query bursts. */
export class AsyncSemaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  private readonly maxConcurrent: number;

  constructor(maxConcurrent: number) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.maxConcurrent) {
      this.active++;
    } else {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) {
        // Transfer this active slot directly to the queued waiter so no caller can sneak in.
        next();
      } else {
        this.active--;
      }
    }
  }
}

const globalForCache = globalThis as unknown as {
  analyticsQueryCache?: BoundedQueryCache;
  analyticsRefreshCooldowns?: Map<string, number>;
  analyticsUpstreamSemaphore?: AsyncSemaphore;
};

export function getAnalyticsQueryCache(): BoundedQueryCache {
  if (!globalForCache.analyticsQueryCache) {
    globalForCache.analyticsQueryCache = new BoundedQueryCache();
  }
  return globalForCache.analyticsQueryCache;
}

export function getUpstreamQuerySemaphore(): AsyncSemaphore {
  if (!globalForCache.analyticsUpstreamSemaphore) {
    globalForCache.analyticsUpstreamSemaphore = new AsyncSemaphore(6);
  }
  return globalForCache.analyticsUpstreamSemaphore;
}

/**
 * Per-key cooldown for `bypassCache: true` refreshes so no single staff user can hammer
 * PostHog `force_blocking` or shared Postgres read-only pools.
 */
export function claimRefreshCooldown(
  key: string,
  cooldownMs = 15_000,
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const map = (globalForCache.analyticsRefreshCooldowns ??= new Map<string, number>());
  for (const [k, exp] of map) {
    if (exp <= now) map.delete(k);
  }
  const existing = map.get(key);
  if (existing && existing > now) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing - now) / 1000)) };
  }
  if (map.size >= 500) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, now + cooldownMs);
  return { allowed: true };
}

/**
 * Execute an array of async tasks with a strict concurrency cap (default 3 for dashboards)
 * to avoid overloading Postgres 16 or PostHog when a dashboard has many widgets.
 */
export async function runWithConcurrencyLimit<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number = DEFAULT_DASHBOARD_MAX_CONCURRENCY,
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const cap = Math.max(1, Math.min(limit, tasks.length));
  const results = new Array<T>(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= tasks.length) return;
      results[idx] = await tasks[idx]();
    }
  }

  await Promise.all(Array.from({ length: cap }, () => worker()));
  return results;
}
