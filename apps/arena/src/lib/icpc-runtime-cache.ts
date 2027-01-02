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
  __pxlIcpcConfigGen?: number;
  __pxlIcpcScoreboardGens?: Map<string, number>;
  __pxlIcpcCacheSlots?: Record<string, unknown>;
};

function getSlot<T>(name: string, create: () => T): T {
  const slots = (globalCaches.__pxlIcpcCacheSlots ??= {});
  if (!(name in slots)) {
    slots[name] = create();
  }
  return slots[name] as T;
}

/**
 * Monotonic combined generation counter bumped by both config mutations and live
 * submission/verdict activity. Use for activity-sensitive caches (scoreboard, judge console).
 */
export function getIcpcCacheGen(): number {
  return globalCaches.__pxlIcpcCacheGen ?? 0;
}

/**
 * Monotonic config/roster generation counter bumped ONLY by admin/config/roster/policy
 * mutations — never by normal submissions or auto-verdicts. Use for per-team auth/actor,
 * contest metadata, problem list, role policy, and contest policy caches.
 */
export function getIcpcConfigGen(): number {
  return globalCaches.__pxlIcpcConfigGen ?? 0;
}

const MAX_TRACKED_CONTEST_SB_GENS = 64;

/**
 * Per-contest scoreboard generation counter combining global config gen with a
 * contest-scoped verdict counter. Unaffected by clarifications or activity in other contests.
 */
export function getContestScoreboardGen(contestId: string): number {
  const map = (globalCaches.__pxlIcpcScoreboardGens ??= new Map<string, number>());
  return getIcpcConfigGen() * 1_000_000 + (map.get(contestId) ?? 0);
}

/** Bump ONLY the scoreboard generation for a specific contest (verdict applied). */
export function bumpContestScoreboardGen(contestId: string): number {
  const map = (globalCaches.__pxlIcpcScoreboardGens ??= new Map<string, number>());
  const prevLocal = map.get(contestId) ?? 0;
  map.delete(contestId);
  if (map.size >= MAX_TRACKED_CONTEST_SB_GENS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  const nextLocal = (prevLocal + 1) % 1_000_000;
  map.set(contestId, nextLocal);
  return getIcpcConfigGen() * 1_000_000 + nextLocal;
}

/** Bump ONLY the activity generation counter (submissions, auto-verdicts, clarifications). */
export function bumpIcpcActivityGen(): number {
  const next = (globalCaches.__pxlIcpcCacheGen ?? 0) + 1;
  globalCaches.__pxlIcpcCacheGen = next;
  return next;
}

/** Full invalidation: bumps both config and activity generation counters (contest edits, disqualifications, role policy). */
export function bumpIcpcCacheGen(): number {
  globalCaches.__pxlIcpcConfigGen = (globalCaches.__pxlIcpcConfigGen ?? 0) + 1;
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
  private hitCount = 0;
  private missCount = 0;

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

  private peek(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  get(key: string): T | undefined {
    const value = this.peek(key);
    if (value !== undefined) this.hitCount += 1;
    return value;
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
    if (ttlMs <= 0) {
      this.missCount += 1;
      return loader();
    }

    const cached = this.peek(key);
    if (cached !== undefined) {
      this.hitCount += 1;
      return cached;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      this.hitCount += 1;
      return existing.promise;
    }

    this.missCount += 1;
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

  get hits(): number {
    return this.hitCount;
  }

  get misses(): number {
    return this.missCount;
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
  private hitCount = 0;
  private missCount = 0;

  constructor(opts: { maxBytes: number; maxEntries?: number; maxItemBytes?: number }) {
    this.maxBytes = Math.max(1, opts.maxBytes);
    this.maxEntries = Math.max(1, opts.maxEntries ?? 256);
    this.maxItemBytes = Math.max(1, opts.maxItemBytes ?? Math.floor(this.maxBytes / 2));
  }

  private peek(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh recency (Map iteration order is insertion order).
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  get(key: string): T | undefined {
    const value = this.peek(key);
    if (value !== undefined) this.hitCount += 1;
    return value;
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
    const cached = this.peek(key);
    if (cached !== undefined) {
      this.hitCount += 1;
      return cached;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      this.hitCount += 1;
      return existing.promise;
    }

    this.missCount += 1;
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

  get hits(): number {
    return this.hitCount;
  }

  get misses(): number {
    return this.missCount;
  }
}

export function getGlobalByteLruCache<T>(
  slotName: string,
  opts: { maxBytes: number; maxEntries?: number; maxItemBytes?: number },
): ByteLruSingleflightCache<T> {
  return getSlot(slotName, () => new ByteLruSingleflightCache<T>(opts));
}

export type IcpcCacheSlotTelemetry = {
  name: string;
  entries: number;
  bytes: number | null;
  hits: number;
  misses: number;
};

export type IcpcRuntimeCacheTelemetry = {
  configGen: number;
  activityGen: number;
  totalEntries: number;
  totalTrackedBytes: number;
  totalTrackedMb: number;
  totalHits: number;
  totalMisses: number;
  hitRatePct: number | null;
  slots: IcpcCacheSlotTelemetry[];
};

/** Inspect live entry counts, byte budgets, and hit/miss ratios across all registered ICPC caches. */
export function getIcpcCacheTelemetry(): IcpcRuntimeCacheTelemetry {
  const rawSlots = globalCaches.__pxlIcpcCacheSlots ?? {};
  const slots: IcpcCacheSlotTelemetry[] = [];
  let totalEntries = 0;
  let totalTrackedBytes = 0;
  let totalHits = 0;
  let totalMisses = 0;

  for (const [name, instance] of Object.entries(rawSlots)) {
    if (!instance || typeof instance !== "object") continue;
    const maybe = instance as {
      size?: unknown;
      bytes?: unknown;
      hits?: unknown;
      misses?: unknown;
    };
    const entries = typeof maybe.size === "number" ? maybe.size : 0;
    const bytes = typeof maybe.bytes === "number" ? maybe.bytes : null;
    const hits = typeof maybe.hits === "number" ? maybe.hits : 0;
    const misses = typeof maybe.misses === "number" ? maybe.misses : 0;
    totalEntries += entries;
    if (bytes !== null) totalTrackedBytes += bytes;
    totalHits += hits;
    totalMisses += misses;
    slots.push({ name, entries, bytes, hits, misses });
  }

  slots.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0) || b.entries - a.entries);
  const totalLookups = totalHits + totalMisses;
  const hitRatePct = totalLookups > 0 ? Math.round((totalHits / totalLookups) * 1000) / 10 : null;
  const totalTrackedMb = Math.round((totalTrackedBytes / (1024 * 1024)) * 10) / 10;

  return {
    configGen: getIcpcConfigGen(),
    activityGen: getIcpcCacheGen(),
    totalEntries,
    totalTrackedBytes,
    totalTrackedMb,
    totalHits,
    totalMisses,
    hitRatePct,
    slots,
  };
}
