import { createHash } from "node:crypto";

export const DUPLICATE_SUBMIT_TTL_MS = 10 * 60_000;
export const DUPLICATE_INFLIGHT_TTL_MS = 65_000;
export const MAX_DUPLICATE_ENTRIES = 2_000;

export function hashSubmissionPayload(languageId: string, code: string): string {
  return createHash("sha256").update(languageId).update("\0").update(code).digest("hex");
}

/**
 * Process-wide bounded duplicate-submission guard with symbol-tokened in-flight locks.
 * Prevents accidental double-clicks or unchanged re-submissions from wasting judgehost slots,
 * even when contest `submissionCooldownSec` is 0.
 */
export class IcpcSubmitDedupGuard {
  private readonly lastHash = new Map<string, { hash: string; at: number }>();
  private readonly inFlight = new Map<string, { token: symbol; at: number }>();
  private readonly ttlMs: number;
  private readonly inFlightTtlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(opts?: {
    ttlMs?: number;
    inFlightTtlMs?: number;
    maxEntries?: number;
    now?: () => number;
  }) {
    this.ttlMs = Math.max(1, opts?.ttlMs ?? DUPLICATE_SUBMIT_TTL_MS);
    this.inFlightTtlMs = Math.max(1, opts?.inFlightTtlMs ?? DUPLICATE_INFLIGHT_TTL_MS);
    this.maxEntries = Math.max(1, opts?.maxEntries ?? MAX_DUPLICATE_ENTRIES);
    this.now = opts?.now ?? (() => Date.now());
  }

  private pruneMap<T extends { at: number }>(map: Map<string, T>, ttl: number, nowMs: number): void {
    if (map.size < this.maxEntries) return;
    for (const [k, v] of map) {
      if (nowMs - v.at >= ttl) map.delete(k);
    }
    while (map.size >= this.maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  /**
   * Synchronously check and reserve an in-flight lock for `(dupKey, codeHash)`.
   * Returns `{ ok: false }` if an identical submission is already in flight or was accepted
   * within `ttlMs`. Otherwise returns `{ ok: true, token }` which MUST be passed to `release`.
   */
  tryAcquire(dupKey: string, codeHash: string): { ok: true; token: symbol } | { ok: false } {
    const nowMs = this.now();
    const prev = this.lastHash.get(dupKey);
    if (prev && prev.hash === codeHash && nowMs - prev.at < this.ttlMs) {
      return { ok: false };
    }
    const lockKey = `${dupKey}:${codeHash}`;
    const existing = this.inFlight.get(lockKey);
    if (existing && nowMs - existing.at < this.inFlightTtlMs) {
      return { ok: false };
    }
    this.pruneMap(this.inFlight, this.inFlightTtlMs, nowMs);
    const token = Symbol("icpc-submit-dedup");
    this.inFlight.delete(lockKey);
    this.inFlight.set(lockKey, { token, at: nowMs });
    return { ok: true, token };
  }

  /** Record a successfully delivered submission so identical retries are blocked for `ttlMs`. */
  recordAccepted(dupKey: string, codeHash: string): void {
    const nowMs = this.now();
    this.pruneMap(this.lastHash, this.ttlMs, nowMs);
    this.lastHash.delete(dupKey);
    this.lastHash.set(dupKey, { hash: codeHash, at: nowMs });
  }

  /** Release an in-flight lock token-safely (stale releases cannot clear a newer lock). */
  release(dupKey: string, codeHash: string, token: symbol): void {
    const lockKey = `${dupKey}:${codeHash}`;
    if (this.inFlight.get(lockKey)?.token === token) {
      this.inFlight.delete(lockKey);
    }
  }

  get lastHashSize(): number {
    return this.lastHash.size;
  }

  get inFlightSize(): number {
    return this.inFlight.size;
  }
}

const globalForSubmitDedup = globalThis as typeof globalThis & {
  __pxlIcpcSubmitDedupGuard?: IcpcSubmitDedupGuard;
};

export function getIcpcSubmitDedupGuard(): IcpcSubmitDedupGuard {
  if (!globalForSubmitDedup.__pxlIcpcSubmitDedupGuard) {
    globalForSubmitDedup.__pxlIcpcSubmitDedupGuard = new IcpcSubmitDedupGuard();
  }
  return globalForSubmitDedup.__pxlIcpcSubmitDedupGuard;
}
