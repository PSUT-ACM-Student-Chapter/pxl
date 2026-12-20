/**
 * Process-wide `globalThis`-anchored caches for ICPC hot paths.
 *
 * Next.js `output: "standalone"` can bundle App Router route handlers and Server Actions
 * into separate chunks. Anchoring shared caches and the invalidation generation counter on
 * `globalThis` ensures every route bundle shares the same singleflight state and immediately
 * observes admin/judge invalidations.
 */

const globalCaches = globalThis as typeof globalThis & {
  __pxlIcpcCacheGen?: number;
  __pxlIcpcCacheSlots?: Record<string, unknown>;
};

function getSlot<T>(name: string, create: () => T): T {
  const slots = (globalCaches.__pxlIcpcCacheSlots ??= {});
  if (!(name in slots)) {
    slots[name] = create();
  }
  return slots[name] as T;
}

/** Monotonic generation counter bumped whenever `invalidateIcpcCache()` runs. */
export function getIcpcCacheGen(): number {
  return globalCaches.__pxlIcpcCacheGen ?? 0;
}

export function bumpIcpcCacheGen(): number {
  const next = (globalCaches.__pxlIcpcCacheGen ?? 0) + 1;
  globalCaches.__pxlIcpcCacheGen = next;
  return next;
}

type TtlEntry<T> = { value: T; expiresAt: number };
type InflightToken<T> = { promise: Promise<T>; invalidated: boolean };

/**
 * Bounded TTL + singleflight cache with invalidation guards.
 * Prevents N concurrent polls from issuing duplicate Postgres or disk queries.
 */
export class TtlSingleflightCache<T> {
  private readonly entries = new Map<string, TtlEntry<T>>();
  private readonly inflight = new Map<string, InflightToken<T>>();
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(opts?: { maxEntries?: number; now?: () => number }) {
    this.maxEntries = Math.max(1, opts?.maxEntries ?? 500);
    this.now = opts?.now ?? (() => Date.now());
  }

  private evictIfNeeded(nowMs: number): void {
    if (this.entries.size < this.maxEntries) return;
    for (const [k, v] of this.entries) {
      if (v.expiresAt <= nowMs) this.entries.delete(k);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (ttlMs <= 0) return;
    const nowMs = this.now();
    this.entries.delete(key);
    this.evictIfNeeded(nowMs);
    this.entries.set(key, { value, expiresAt: nowMs + ttlMs });
  }

  async getOrLoad(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true,
  ): Promise<T> {
    if (ttlMs <= 0) return loader();

    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existing = this.inflight.get(key);
    if (existing) return existing.promise;

    const token: InflightToken<T> = {
      promise: null as unknown as Promise<T>,
      invalidated: false,
    };
    const promise = loader()
      .then((value) => {
        if (!token.invalidated && shouldCache(value)) {
          this.set(key, value, ttlMs);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === token) {
          this.inflight.delete(key);
        }
      });
    token.promise = promise;
    this.inflight.set(key, token);
    return promise;
  }

  delete(key: string): void {
    this.entries.delete(key);
    const token = this.inflight.get(key);
    if (token) {
      token.invalidated = true;
      this.inflight.delete(key);
    }
  }

  deletePrefix(prefix: string): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
    for (const [key, token] of this.inflight) {
      if (key.startsWith(prefix)) {
        token.invalidated = true;
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    for (const token of this.inflight.values()) {
      token.invalidated = true;
    }
    this.entries.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function getGlobalTtlCache<T>(slotName: string, maxEntries = 500): TtlSingleflightCache<T> {
  return getSlot(slotName, () => new TtlSingleflightCache<T>({ maxEntries }));
}

type ByteLruEntry<T> = { value: T; bytes: number };

/**
 * Bounded byte-budget + entry-count LRU cache with singleflight coalescing.
 * Used for immutable/versioned heavy assets (problem statement PDFs, parsed JSON
 * statements, and extracted testcase previews) so kickoff bursts and concurrent
 * judge inspections read disk / inflate ZIPs at most once per version.
 */
export class ByteLruSingleflightCache<T> {
  private readonly entries = new Map<string, ByteLruEntry<T>>();
  private readonly inflight = new Map<string, InflightToken<T>>();
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private readonly maxItemBytes: number;
  private currentBytes = 0;

  constructor(opts: { maxBytes: number; maxEntries?: number; maxItemBytes?: number }) {
    this.maxBytes = Math.max(1, opts.maxBytes);
    this.maxEntries = Math.max(1, opts.maxEntries ?? 256);
    this.maxItemBytes = Math.max(1, opts.maxItemBytes ?? Math.floor(this.maxBytes / 2));
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh recency (Map iteration order is insertion order).
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, rawBytes: number): void {
    const bytes = Math.max(1, Math.round(rawBytes));
    if (bytes > this.maxItemBytes) return;

    const existing = this.entries.get(key);
    if (existing) {
      this.currentBytes -= existing.bytes;
      this.entries.delete(key);
    }

    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxEntries || this.currentBytes + bytes > this.maxBytes)
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      if (oldest) this.currentBytes -= oldest.bytes;
      this.entries.delete(oldestKey);
    }

    this.entries.set(key, { value, bytes });
    this.currentBytes += bytes;
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>,
    sizeOf: (value: T) => number,
    shouldCache: (value: T) => boolean = () => true,
  ): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existing = this.inflight.get(key);
    if (existing) return existing.promise;

    const token: InflightToken<T> = {
      promise: null as unknown as Promise<T>,
      invalidated: false,
    };
    const promise = loader()
      .then((value) => {
        if (!token.invalidated && shouldCache(value)) {
          this.set(key, value, sizeOf(value));
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === token) {
          this.inflight.delete(key);
        }
      });
    token.promise = promise;
    this.inflight.set(key, token);
    return promise;
  }

  deletePrefix(prefix: string): void {
    for (const [key, entry] of this.entries) {
      if (key.startsWith(prefix)) {
        this.currentBytes -= entry.bytes;
        this.entries.delete(key);
      }
    }
    for (const [key, token] of this.inflight) {
      if (key.startsWith(prefix)) {
        token.invalidated = true;
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    for (const token of this.inflight.values()) {
      token.invalidated = true;
    }
    this.entries.clear();
    this.inflight.clear();
    this.currentBytes = 0;
  }

  get bytes(): number {
    return this.currentBytes;
  }

  get size(): number {
    return this.entries.size;
  }
}

export function getGlobalByteLruCache<T>(
  slotName: string,
  opts: { maxBytes: number; maxEntries?: number; maxItemBytes?: number },
): ByteLruSingleflightCache<T> {
  return getSlot(slotName, () => new ByteLruSingleflightCache<T>(opts));
}
