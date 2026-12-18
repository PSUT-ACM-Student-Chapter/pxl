/**
 * Process-wide `globalThis`-anchored fairness guard for Piston IDE runs by
 * authenticated contest teams during live ICPC contests (`authenticatedContestant`).
 *
 * Enforces three per-visitor protections so one stuck or spamming team never
 * starves 150+ other contestants sharing the self-hosted Piston runner:
 *   1. Max 1 active in-flight Piston run per visitor (with 65s TTL safety expiry
 *      and token-safe release so a hard-killed request never locks out a team).
 *   2. 2-second cooldown between consecutive runs.
 *   3. Automatic 15-second backoff after 3 TLE/OOM runs within a sliding 60s
 *      window (reset as soon as a clean run completes with no TLE/OOM).
 */

export const INFLIGHT_TTL_MS = 65_000;
export const INFLIGHT_RETRY_AFTER_SEC = 2;
export const CONTEST_RUN_COOLDOWN_MS = 2_000;
export const TLE_WINDOW_MS = 60_000;
export const TLE_THRESHOLD = 3;
export const TLE_BACKOFF_MS = 15_000;
export const MAX_FAIRNESS_ENTRIES = 2_000;

export const INFLIGHT_ERROR_MESSAGE =
  "A run is already in progress for your team — wait for it to finish before running again.";
export const COOLDOWN_ERROR_MESSAGE =
  "Slow down a bit — wait a couple of seconds between runs during a live contest.";
export const TLE_BACKOFF_ERROR_MESSAGE =
  "Your code timed out repeatedly — check for an infinite loop before running again.";

export type RunResultLike =
  | { ok: true; runs: ReadonlyArray<{ verdict: string; exitCode: number }> }
  | { ok: false };

export type FairnessRejectionReason = "in-flight" | "cooldown" | "tle-backoff";

export type FairnessRejection = {
  ok: false;
  reason: FairnessRejectionReason;
  retryAfterSec: number;
  message: string;
};

export type FairnessAcquireResult = { ok: true; token: symbol } | FairnessRejection;

export type IdeContestFairnessOptions = {
  inflightTtlMs?: number;
  cooldownMs?: number;
  tleWindowMs?: number;
  tleThreshold?: number;
  tleBackoffMs?: number;
  maxEntries?: number;
  now?: () => number;
};

type InflightEntry = {
  token: symbol;
  expiresAt: number;
};

type TleEntry = {
  hits: number[];
  backoffUntil: number;
};

/** Returns true when a completed Piston run hit a time limit or OOM kill (exit 137). */
export function hasTimeoutOrOom(result: RunResultLike): boolean {
  return result.ok && result.runs.some((r) => r.verdict === "time-limit" || r.exitCode === 137);
}

/**
 * Pure, testable fairness guard with strictly bounded Maps and injectable clock.
 */
export class IdeContestFairnessGuard {
  private readonly inflight = new Map<string, InflightEntry>();
  private readonly cooldownUntil = new Map<string, number>();
  private readonly tleState = new Map<string, TleEntry>();

  private readonly inflightTtlMs: number;
  private readonly cooldownMs: number;
  private readonly tleWindowMs: number;
  private readonly tleThreshold: number;
  private readonly tleBackoffMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(opts?: IdeContestFairnessOptions) {
    this.inflightTtlMs = Math.max(1, opts?.inflightTtlMs ?? INFLIGHT_TTL_MS);
    this.cooldownMs = Math.max(0, opts?.cooldownMs ?? CONTEST_RUN_COOLDOWN_MS);
    this.tleWindowMs = Math.max(1, opts?.tleWindowMs ?? TLE_WINDOW_MS);
    this.tleThreshold = Math.max(1, opts?.tleThreshold ?? TLE_THRESHOLD);
    this.tleBackoffMs = Math.max(1, opts?.tleBackoffMs ?? TLE_BACKOFF_MS);
    this.maxEntries = Math.max(1, opts?.maxEntries ?? MAX_FAIRNESS_ENTRIES);
    this.now = opts?.now ?? (() => Date.now());
  }

  private pruneInflightIfNeeded(nowMs: number): void {
    if (this.inflight.size < this.maxEntries) return;
    for (const [key, entry] of this.inflight) {
      if (entry.expiresAt <= nowMs) this.inflight.delete(key);
    }
    while (this.inflight.size >= this.maxEntries) {
      const oldest = this.inflight.keys().next().value;
      if (oldest === undefined) break;
      this.inflight.delete(oldest);
    }
  }

  private pruneCooldownIfNeeded(nowMs: number): void {
    if (this.cooldownUntil.size < this.maxEntries) return;
    for (const [key, expiresAt] of this.cooldownUntil) {
      if (expiresAt <= nowMs) this.cooldownUntil.delete(key);
    }
    while (this.cooldownUntil.size >= this.maxEntries) {
      const oldest = this.cooldownUntil.keys().next().value;
      if (oldest === undefined) break;
      this.cooldownUntil.delete(oldest);
    }
  }

  private pruneTleIfNeeded(nowMs: number): void {
    if (this.tleState.size < this.maxEntries) return;
    const cutoff = nowMs - this.tleWindowMs;
    for (const [key, entry] of this.tleState) {
      const hasRecentHit = entry.hits.some((ts) => ts > cutoff);
      if (entry.backoffUntil <= nowMs && !hasRecentHit) {
        this.tleState.delete(key);
      }
    }
    while (this.tleState.size >= this.maxEntries) {
      const oldest = this.tleState.keys().next().value;
      if (oldest === undefined) break;
      this.tleState.delete(oldest);
    }
  }

  /**
   * Check whether `visitor` is currently blocked by an in-flight run, TLE/OOM
   * backoff, or inter-run cooldown without acquiring a slot.
   */
  check(visitor: string): FairnessRejection | null {
    const nowMs = this.now();

    const active = this.inflight.get(visitor);
    if (active) {
      if (active.expiresAt > nowMs) {
        return {
          ok: false,
          reason: "in-flight",
          retryAfterSec: INFLIGHT_RETRY_AFTER_SEC,
          message: INFLIGHT_ERROR_MESSAGE,
        };
      }
      this.inflight.delete(visitor);
    }

    const tle = this.tleState.get(visitor);
    if (tle) {
      if (tle.backoffUntil > nowMs) {
        return {
          ok: false,
          reason: "tle-backoff",
          retryAfterSec: Math.max(1, Math.ceil((tle.backoffUntil - nowMs) / 1000)),
          message: TLE_BACKOFF_ERROR_MESSAGE,
        };
      }
      const cutoff = nowMs - this.tleWindowMs;
      const recentHits = tle.hits.filter((ts) => ts > cutoff);
      if (recentHits.length === 0) {
        this.tleState.delete(visitor);
      } else if (recentHits.length !== tle.hits.length || tle.backoffUntil !== 0) {
        tle.hits = recentHits;
        tle.backoffUntil = 0;
      }
    }

    const cdUntil = this.cooldownUntil.get(visitor);
    if (cdUntil !== undefined) {
      if (cdUntil > nowMs) {
        return {
          ok: false,
          reason: "cooldown",
          retryAfterSec: Math.max(1, Math.ceil((cdUntil - nowMs) / 1000)),
          message: COOLDOWN_ERROR_MESSAGE,
        };
      }
      this.cooldownUntil.delete(visitor);
    }

    return null;
  }

  /**
   * Atomically check fairness constraints and claim the visitor's single
   * in-flight slot, returning a unique release token on success.
   */
  acquire(visitor: string): FairnessAcquireResult {
    const blocked = this.check(visitor);
    if (blocked) return blocked;

    const nowMs = this.now();
    const token = Symbol("ide-contest-run");
    this.inflight.delete(visitor);
    this.pruneInflightIfNeeded(nowMs);
    this.inflight.set(visitor, { token, expiresAt: nowMs + this.inflightTtlMs });
    return { ok: true, token };
  }

  /**
   * Record a completed run's TLE/OOM outcome. Infrastructure failures (`ok: false`)
   * are ignored; TLE/OOM hits accumulate in a sliding 60s window and trigger a
   * 15s backoff on reaching the threshold; clean runs reset the streak.
   */
  recordRunResult(visitor: string, result: RunResultLike): { backedOff: boolean; retryAfterSec: number } {
    if (!result.ok) {
      return { backedOff: false, retryAfterSec: 0 };
    }

    const nowMs = this.now();
    if (!hasTimeoutOrOom(result)) {
      const existing = this.tleState.get(visitor);
      if (existing) {
        if (existing.backoffUntil > nowMs) {
          existing.hits = [];
        } else {
          this.tleState.delete(visitor);
        }
      }
      return { backedOff: false, retryAfterSec: 0 };
    }

    const cutoff = nowMs - this.tleWindowMs;
    const prev = this.tleState.get(visitor);
    const hits = prev ? prev.hits.filter((ts) => ts > cutoff) : [];
    hits.push(nowMs);
    if (hits.length > this.tleThreshold) {
      hits.splice(0, hits.length - this.tleThreshold);
    }

    const triggered = hits.length >= this.tleThreshold;
    const backoffUntil = triggered
      ? nowMs + this.tleBackoffMs
      : prev && prev.backoffUntil > nowMs
        ? prev.backoffUntil
        : 0;

    this.tleState.delete(visitor);
    this.pruneTleIfNeeded(nowMs);
    this.tleState.set(visitor, { hits, backoffUntil });

    return {
      backedOff: triggered,
      retryAfterSec: triggered ? Math.max(1, Math.ceil(this.tleBackoffMs / 1000)) : 0,
    };
  }

  /**
   * Token-safe release for `finally` blocks: only deletes the in-flight entry if
   * `token` still matches the active run, then applies cooldown and optional
   * TLE/OOM outcome tracking.
   */
  release(
    visitor: string,
    token: symbol,
    opts?: { applyCooldown?: boolean; result?: RunResultLike },
  ): boolean {
    const current = this.inflight.get(visitor);
    if (!current || current.token !== token) {
      return false;
    }

    this.inflight.delete(visitor);
    const nowMs = this.now();

    if (opts?.applyCooldown !== false && this.cooldownMs > 0) {
      this.cooldownUntil.delete(visitor);
      this.pruneCooldownIfNeeded(nowMs);
      this.cooldownUntil.set(visitor, nowMs + this.cooldownMs);
    }

    if (opts?.result !== undefined) {
      this.recordRunResult(visitor, opts.result);
    }

    return true;
  }

  clear(): void {
    this.inflight.clear();
    this.cooldownUntil.clear();
    this.tleState.clear();
  }

  get inflightSize(): number {
    return this.inflight.size;
  }

  get cooldownSize(): number {
    return this.cooldownUntil.size;
  }

  get tleStateSize(): number {
    return this.tleState.size;
  }
}

const globalFairness = globalThis as typeof globalThis & {
  __pxlIdeContestFairnessGuard?: IdeContestFairnessGuard;
};

/**
 * Process-wide `globalThis`-anchored fairness guard shared across Next.js route
 * bundles (matching `icpc-runtime-cache.ts`).
 */
export function getIdeContestFairnessGuard(): IdeContestFairnessGuard {
  return (globalFairness.__pxlIdeContestFairnessGuard ??= new IdeContestFairnessGuard());
}
