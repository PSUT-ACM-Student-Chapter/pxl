// Pure, DB-free scheduling, homogeneity calibration, lease watchdog,
// Hashed Timing Wheel, and Hierarchical Token Bucket primitives for PXL Native Judging.

export type WorkerPool = "reference" | "official" | "ide" | "emergency";
export type WorkerStatus = "online" | "draining" | "quarantined" | "offline" | "revoked";
export type JudgeJobKind = "submission" | "shadow_testcase" | "ide_run";
export type JudgeJobStage = "queued" | "downloading" | "compiling" | "running" | "checking" | "finalizing";

export const WORKER_LEASE_TTL_MS = 15_000;
export const WORKER_HEARTBEAT_INTERVAL_MS = 3_000;
export const WORKER_OFFLINE_AFTER_MS = 45_000;
export const WORKER_AUTO_QUARANTINE_FAILURES = 2;
export const JOB_POISON_PILL_FAILURES = 3;

export const GRAY_ZONE_LOW_RATIO = 0.70;
export const GRAY_ZONE_HIGH_RATIO = 1.35;

export const STAGE_DOWNLOAD_CAP_MS = 30_000;
export const STAGE_COMPILE_CAP_MS = 25_000;
export const JOB_TOTAL_HARD_CAP_MS = 180_000;
export const JOB_TOTAL_MIN_CAP_MS = 45_000;

export const MIN_CPU_SCALE_MILLI = 250;
export const MAX_CPU_SCALE_MILLI = 4_000;

/** Clamp reported worker CPU speed factor (1000 = 1.00x reference hardware). */
export function clampCpuScaleMilli(raw: number | null | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 1000;
  return Math.max(MIN_CPU_SCALE_MILLI, Math.min(MAX_CPU_SCALE_MILLI, Math.round(raw)));
}

/**
 * Compute normalized CPU time and whether a non-reference worker's outcome falls
 * inside the gray zone (0.70*TL < t_norm < 1.35*TL) requiring canonical verification
 * on the `reference` pool before publishing an official verdict.
 */
export function evaluateTimingHomogeneity(input: {
  rawCpuMs: number;
  cpuScaleMilli: number;
  timeLimitMs: number;
  workerPool: WorkerPool;
  verdict: string;
}): {
  normalizedCpuMs: number;
  needsReferenceVerify: boolean;
  reason: string | null;
} {
  const scale = clampCpuScaleMilli(input.cpuScaleMilli) / 1000;
  const rawCpuMs = Math.max(0, Math.round(input.rawCpuMs));
  const normalizedCpuMs = Math.round(rawCpuMs / scale);
  const tl = Math.max(100, input.timeLimitMs);
  const verdict = input.verdict.toUpperCase();

  if (input.workerPool === "reference") {
    return { normalizedCpuMs, needsReferenceVerify: false, reason: null };
  }

  // Only timing-sensitive verdicts (AC or TLE) can flip across heterogeneous CPUs.
  if (verdict !== "AC" && verdict !== "TLE") {
    return { normalizedCpuMs, needsReferenceVerify: false, reason: null };
  }

  const lowBound = tl * GRAY_ZONE_LOW_RATIO;
  const highBound = tl * GRAY_ZONE_HIGH_RATIO;

  if (verdict === "AC" && normalizedCpuMs > lowBound) {
    return {
      normalizedCpuMs,
      needsReferenceVerify: true,
      reason: `AC normalized time ${normalizedCpuMs}ms exceeds 70% of ${tl}ms limit`,
    };
  }

  if (verdict === "TLE" && normalizedCpuMs < highBound) {
    return {
      normalizedCpuMs,
      needsReferenceVerify: true,
      reason: `TLE normalized time ${normalizedCpuMs}ms is below 135% of ${tl}ms limit`,
    };
  }

  return { normalizedCpuMs, needsReferenceVerify: false, reason: null };
}

/** Compute non-extendable per-stage wall-time ceiling (ms). */
export function computeStageCapMs(
  stage: JudgeJobStage,
  timeLimitMs: number,
  cpuScaleMilli: number,
): number {
  const scale = clampCpuScaleMilli(cpuScaleMilli) / 1000;
  const tl = Math.max(500, timeLimitMs);
  switch (stage) {
    case "downloading":
      return STAGE_DOWNLOAD_CAP_MS;
    case "compiling":
      return STAGE_COMPILE_CAP_MS;
    case "running":
    case "checking":
      // Single testcase must make progress within TL * max(1, scale) + 8s safety buffer.
      return Math.ceil(tl * Math.max(1, scale) + 8_000);
    case "finalizing":
      return 15_000;
    case "queued":
    default:
      return STAGE_DOWNLOAD_CAP_MS;
  }
}

/** Compute non-extendable total job hard deadline duration (ms). */
export function computeJobHardCapMs(testcaseCount: number, timeLimitMs: number): number {
  const cases = Math.max(1, Math.min(500, testcaseCount));
  const tl = Math.max(500, timeLimitMs);
  const dynamicCap = cases * (tl + 2_000) + 30_000;
  return Math.max(JOB_TOTAL_MIN_CAP_MS, Math.min(JOB_TOTAL_HARD_CAP_MS, dynamicCap));
}

export type StuckReason = "lease_expired" | "hard_deadline" | "stage_timeout" | null;

/**
 * Determine whether a running job is stuck (even if the worker is still sending heartbeats).
 * Enforces: lease expiry, non-extendable total hard deadline, and per-stage progress ceiling.
 */
export function detectStuckRunningJob(input: {
  nowMs: number;
  leaseExpiresAtMs: number | null;
  hardDeadlineAtMs: number | null;
  stage: JudgeJobStage;
  stageStartedAtMs: number | null;
  timeLimitMs: number;
  cpuScaleMilli: number;
}): StuckReason {
  if (input.hardDeadlineAtMs !== null && input.nowMs >= input.hardDeadlineAtMs) {
    return "hard_deadline";
  }
  if (input.leaseExpiresAtMs !== null && input.nowMs >= input.leaseExpiresAtMs) {
    return "lease_expired";
  }
  if (input.stageStartedAtMs !== null) {
    const capMs = computeStageCapMs(input.stage, input.timeLimitMs, input.cpuScaleMilli);
    if (input.nowMs - input.stageStartedAtMs >= capMs) {
      return "stage_timeout";
    }
  }
  return null;
}

export type JobPoolRequirement = WorkerPool | "any";

/**
 * Determine which `required_pool` values a worker is permitted to claim.
 * `emergency` pool only activates for `ide` workers when 0 `reference` + `official` workers are online.
 */
export function eligibleJobPoolsForWorker(
  workerPool: WorkerPool,
  opts: { officialOrRefOnlineCount: number },
): JobPoolRequirement[] {
  switch (workerPool) {
    case "reference":
      return ["reference", "official", "ide", "emergency", "any"];
    case "official":
      return ["official", "ide", "emergency", "any"];
    case "ide":
      return opts.officialOrRefOnlineCount <= 0 ? ["ide", "emergency", "any"] : ["ide", "any"];
    case "emergency":
      return opts.officialOrRefOnlineCount <= 0 ? ["emergency", "ide", "any"] : ["ide", "any"];
    default:
      return ["ide", "any"];
  }
}

export type CandidateJob = {
  id: string;
  priority: number;
  teamId: string | null;
  manifestSha256: string | null;
  createdAtMs: number;
};

/**
 * Weighted Fair Queueing (WFQ / DRR) + Warm-Worker Affinity job selector:
 * 1. Strict priority order (`P0 < P1 < P2 < P3`) — live contest submissions always preempt IDE/previews.
 * 2. Within the same priority tier, prefer teams with fewer active/in-flight jobs so one spamming team
 *    cannot starve other teams.
 * 3. Within equal priority & fairness load, prefer jobs whose problem manifest is already warm in the
 *    claiming worker's local CAS/RAM page cache (zero-copy hit), then FIFO `createdAtMs`.
 */
export function pickBestCandidateJob(
  candidates: readonly CandidateJob[],
  opts: {
    teamInFlightCounts: ReadonlyMap<string, number>;
    warmManifests: ReadonlySet<string>;
  },
): CandidateJob | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore = scoreCandidate(best, opts);

  for (let i = 1; i < candidates.length; i++) {
    const c = candidates[i];
    const score = scoreCandidate(c, opts);
    if (compareCandidateScore(score, bestScore) < 0) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

type CandidateScore = [priority: number, teamLoad: number, coldPenalty: number, createdAtMs: number];

function scoreCandidate(
  c: CandidateJob,
  opts: {
    teamInFlightCounts: ReadonlyMap<string, number>;
    warmManifests: ReadonlySet<string>;
  },
): CandidateScore {
  const teamLoad = c.teamId ? (opts.teamInFlightCounts.get(c.teamId) ?? 0) : 0;
  const coldPenalty = c.manifestSha256 && opts.warmManifests.has(c.manifestSha256) ? 0 : 1;
  return [c.priority, teamLoad, coldPenalty, c.createdAtMs];
}

function compareCandidateScore(a: CandidateScore, b: CandidateScore): number {
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * O(1) insert/cancel/tick Hashed Timing Wheel for tracking active job leases & deadlines
 * in-memory without spawning thousands of individual JS timers.
 */
export class HashedTimingWheel<T> {
  private readonly slots: Array<Map<string, { value: T; remainingRounds: number }>>;
  private readonly index = new Map<string, number>();
  private cursor = 0;
  private readonly slotCount: number;
  private readonly tickMs: number;

  constructor(slotCount = 64, tickMs = 1_000) {
    this.slotCount = Math.max(4, slotCount);
    this.tickMs = Math.max(50, tickMs);
    this.slots = Array.from({ length: this.slotCount }, () => new Map());
  }

  get size(): number {
    return this.index.size;
  }

  schedule(key: string, value: T, delayMs: number): void {
    this.cancel(key);
    const ticks = Math.max(1, Math.ceil(Math.max(0, delayMs) / this.tickMs));
    const rounds = Math.floor((ticks - 1) / this.slotCount);
    const slotIdx = (this.cursor + ticks) % this.slotCount;
    this.slots[slotIdx].set(key, { value, remainingRounds: rounds });
    this.index.set(key, slotIdx);
  }

  cancel(key: string): boolean {
    const slotIdx = this.index.get(key);
    if (slotIdx === undefined) return false;
    this.index.delete(key);
    return this.slots[slotIdx].delete(key);
  }

  /** Advance the wheel by one tick and return all expired entries. */
  tick(): Array<{ key: string; value: T }> {
    this.cursor = (this.cursor + 1) % this.slotCount;
    const bucket = this.slots[this.cursor];
    const expired: Array<{ key: string; value: T }> = [];
    for (const [key, entry] of bucket.entries()) {
      if (entry.remainingRounds > 0) {
        entry.remainingRounds -= 1;
      } else {
        bucket.delete(key);
        this.index.delete(key);
        expired.push({ key, value: entry.value });
      }
    }
    return expired;
  }
}

/**
 * Hierarchical Token Bucket for IDE execution backpressure:
 * - Smooths per-actor bursts (contest teams or public IDE visitors).
 * - Automatically throttles public `ide` (P3) runs when `P0` live contest queue depth spikes.
 */
export class HierarchicalTokenBucket {
  private readonly buckets = new Map<string, { tokens: number; updatedAtMs: number }>();
  private readonly maxKeys: number;

  constructor(maxKeys = 1024) {
    this.maxKeys = Math.max(32, maxKeys);
  }

  consume(params: {
    actorKey: string;
    tier: "contest_ide" | "public_ide";
    p0QueueDepth: number;
    nowMs?: number;
  }): { allowed: boolean; retryAfterMs: number; reason?: string } {
    const now = params.nowMs ?? Date.now();

    // Global contest protection: pause public IDE runs when P0 live judging queue is saturated.
    if (params.tier === "public_ide" && params.p0QueueDepth >= 15) {
      return {
        allowed: false,
        retryAfterMs: 5_000,
        reason: "Live contest judging is currently busy — public IDE runs will resume in a few seconds.",
      };
    }

    const capacity = params.tier === "contest_ide" ? 6 : params.p0QueueDepth >= 5 ? 2 : 4;
    const refillPerSec = params.tier === "contest_ide" ? 0.5 : params.p0QueueDepth >= 5 ? 0.1 : 0.25;

    let state = this.buckets.get(params.actorKey);
    if (!state) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      state = { tokens: capacity, updatedAtMs: now };
    } else {
      const elapsedSec = Math.max(0, (now - state.updatedAtMs) / 1000);
      state.tokens = Math.min(capacity, state.tokens + elapsedSec * refillPerSec);
      state.updatedAtMs = now;
      // Refresh LRU insertion order.
      this.buckets.delete(params.actorKey);
    }

    if (state.tokens >= 1) {
      state.tokens -= 1;
      this.buckets.set(params.actorKey, state);
      return { allowed: true, retryAfterMs: 0 };
    }

    this.buckets.set(params.actorKey, state);
    const needed = 1 - state.tokens;
    const retryAfterMs = Math.max(1_000, Math.ceil((needed / refillPerSec) * 1000));
    return {
      allowed: false,
      retryAfterMs,
      reason: "Too many runs in a short burst. Wait a moment and try again.",
    };
  }
}

/** Escape a string safely for POSIX single-quoted shell arguments. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Escape a string safely for PowerShell single-quoted strings. */
function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Generate clean copyable join commands for Linux, Windows WSL2, and Docker workers.
 * Passes the worker secret via environment variable (`PXL_WORKER_TOKEN`) rather than CLI flags
 * so it is not exposed in `ps aux` / `/proc/<pid>/cmdline`.
 */
export function buildWorkerJoinCommands(input: {
  arenaUrl: string;
  token: string;
  name: string;
  pool: WorkerPool;
  slots?: number;
}): {
  linux: string;
  wsl2: string;
  docker: string;
} {
  const cleanUrl = input.arenaUrl.replace(/\/+$/, "");
  const slots = Math.max(1, Math.min(32, input.slots ?? 2));
  const linux =
    `PXL_WORKER_TOKEN=${shellQuote(input.token)} pxl-worker join ` +
    `--arenas ${shellQuote(cleanUrl)} --name ${shellQuote(input.name)} ` +
    `--pool ${shellQuote(input.pool)} --slots ${slots}`;

  const wsl2 =
    `./infra/worker/join-wsl2.ps1 -Arenas ${psQuote(cleanUrl)} -Token ${psQuote(input.token)} ` +
    `-Name ${psQuote(input.name)} -Pool ${psQuote(input.pool)} -Slots ${slots}`;

  const docker =
    `PXL_WORKER_TOKEN=${shellQuote(input.token)} docker run -d --restart unless-stopped ` +
    `--privileged --cgroupns=private -e PXL_WORKER_TOKEN ` +
    `-v pxl-worker-cas:/var/lib/pxl-cas ` +
    `ghcr.io/psut-acm-student-chapter/pxl-worker:latest ` +
    `join --arenas ${shellQuote(cleanUrl)} --name ${shellQuote(input.name)} ` +
    `--pool ${shellQuote(input.pool)} --slots ${slots}`;

  return { linux, wsl2, docker };
}
