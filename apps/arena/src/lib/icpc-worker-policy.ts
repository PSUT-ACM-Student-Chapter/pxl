// Pure, DB-free scheduling, homogeneity calibration, lease watchdog,
// Hashed Timing Wheel, and Hierarchical Token Bucket primitives for PXL Native Judging.
import { pickHrwPreferredWorker } from "./icpc-hrw";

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
 * - `ide` workers fall back to `emergency` only when 0 `reference` + `official` workers are online.
 * - `emergency` standby workers (e.g. standby VPS worker) stay 100% IDLE (`[]`, 0% CPU) whenever
 *   any external `reference` or `official` worker is online, and activate automatically on outage.
 */
export function eligibleJobPoolsForWorker(
  workerPool: WorkerPool,
  opts: { officialOrRefOnlineCount: number; ideOnlineCount?: number },
): JobPoolRequirement[] {
  switch (workerPool) {
    case "reference":
      return ["reference", "official", "ide", "emergency", "any"];
    case "official":
      return ["official", "ide", "emergency", "any"];
    case "ide":
      return opts.officialOrRefOnlineCount <= 0 ? ["ide", "emergency", "any"] : ["ide", "any"];
    case "emergency":
      if (opts.officialOrRefOnlineCount > 0) {
        return [];
      }
      return (opts.ideOnlineCount ?? 0) > 0 ? ["emergency"] : ["emergency", "ide", "any"];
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
  requiredPool?: JobPoolRequirement;
  contestId?: string | null;
};

export type FreeWorkerDescriptor = {
  id: string;
  pool: WorkerPool;
  scopedContestId: string | null;
};

function canWorkerServeJobPool(
  workerPool: WorkerPool,
  requiredPool: JobPoolRequirement | undefined,
  hasOfficialOrRefForContest: boolean,
  hasIdeForContest = false,
): boolean {
  if (workerPool === "emergency") {
    if (hasOfficialOrRefForContest) return false;
    if (hasIdeForContest && requiredPool !== "emergency") return false;
  }
  if (!requiredPool || requiredPool === "any") return true;
  switch (requiredPool) {
    case "reference":
      return workerPool === "reference";
    case "official":
      return workerPool === "reference" || workerPool === "official";
    case "emergency":
      if (workerPool === "reference" || workerPool === "official") return true;
      return !hasOfficialOrRefForContest;
    case "ide":
      return true;
    default:
      return true;
  }
}

/**
 * Weighted Fair Queueing (WFQ / DRR) + Rendezvous Hashing (HRW) Affinity + Work-Stealing selector:
 * 1. Strict priority order (`P0 < P1 < P2 < P3`) — live contest submissions always preempt IDE/previews.
 * 2. Within the same priority tier, prefer teams with fewer active/in-flight jobs so one spamming team
 *    cannot starve other teams.
 * 3. Within equal priority & fairness load, rank affinity for `manifestSha256` computed strictly over
 *    free online workers eligible for `(candidate.requiredPool, candidate.contestId)`:
 *    - `0`: This worker IS the HRW-preferred eligible free worker (`argmax_w hrwScore(w, manifestSha256)`) and warm.
 *    - `1`: This worker IS the HRW-preferred eligible free worker (even if cold) OR manifest is already warm here.
 *    - `2`: Work-stealing lane — no other eligible free worker owns this manifest, or manifest is absent.
 *    - `3`: Another eligible free worker is the HRW-preferred owner (still stolen immediately if no better
 *           job exists for this worker, guaranteeing queues NEVER stall!).
 * 4. FIFO `createdAtMs` tie-breaker.
 */
export function pickBestCandidateJob(
  candidates: readonly CandidateJob[],
  opts: {
    teamInFlightCounts: ReadonlyMap<string, number>;
    warmManifests: ReadonlySet<string>;
    claimingWorkerId?: string;
    freeOnlineWorkerIds?: readonly string[];
    freeOnlineWorkers?: readonly FreeWorkerDescriptor[];
  },
): CandidateJob | null {
  if (candidates.length === 0) return null;
  const preferredCache = new Map<string, string | null>();
  let best = candidates[0];
  let bestScore = scoreCandidate(best, opts, preferredCache);

  for (let i = 1; i < candidates.length; i++) {
    const c = candidates[i];
    const score = scoreCandidate(c, opts, preferredCache);
    if (compareCandidateScore(score, bestScore) < 0) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

type CandidateScore = [priority: number, teamLoad: number, affinityRank: number, createdAtMs: number];

function resolveHrwOwnerForCandidate(
  c: CandidateJob,
  opts: {
    claimingWorkerId?: string;
    freeOnlineWorkerIds?: readonly string[];
    freeOnlineWorkers?: readonly FreeWorkerDescriptor[];
  },
  preferredCache: Map<string, string | null>,
): string | null {
  if (!c.manifestSha256 || !opts.claimingWorkerId) return null;
  const cacheKey = `${c.manifestSha256}|${c.requiredPool ?? "any"}|${c.contestId ?? "*"}`;
  if (preferredCache.has(cacheKey)) {
    return preferredCache.get(cacheKey) ?? null;
  }

  let eligibleIds: readonly string[];
  if (opts.freeOnlineWorkers && opts.freeOnlineWorkers.length > 0) {
    let hasOfficialOrRef = false;
    let hasIde = false;
    for (let i = 0; i < opts.freeOnlineWorkers.length; i++) {
      const w = opts.freeOnlineWorkers[i]!;
      if (w.scopedContestId !== null && w.scopedContestId !== c.contestId) continue;
      if (w.pool === "reference" || w.pool === "official") {
        hasOfficialOrRef = true;
      } else if (w.pool === "ide") {
        hasIde = true;
      }
      if (hasOfficialOrRef && hasIde) break;
    }
    const filtered: string[] = [];
    for (let i = 0; i < opts.freeOnlineWorkers.length; i++) {
      const w = opts.freeOnlineWorkers[i]!;
      if (w.scopedContestId !== null && w.scopedContestId !== c.contestId) continue;
      if (!canWorkerServeJobPool(w.pool, c.requiredPool, hasOfficialOrRef, hasIde)) continue;
      filtered.push(w.id);
    }
    if (!filtered.includes(opts.claimingWorkerId)) {
      filtered.push(opts.claimingWorkerId);
    }
    eligibleIds = filtered;
  } else if (opts.freeOnlineWorkerIds && opts.freeOnlineWorkerIds.length > 0) {
    eligibleIds = opts.freeOnlineWorkerIds;
  } else {
    preferredCache.set(cacheKey, null);
    return null;
  }

  const owner = pickHrwPreferredWorker(c.manifestSha256, eligibleIds);
  preferredCache.set(cacheKey, owner);
  return owner;
}

function scoreCandidate(
  c: CandidateJob,
  opts: {
    teamInFlightCounts: ReadonlyMap<string, number>;
    warmManifests: ReadonlySet<string>;
    claimingWorkerId?: string;
    freeOnlineWorkerIds?: readonly string[];
    freeOnlineWorkers?: readonly FreeWorkerDescriptor[];
  },
  preferredCache: Map<string, string | null>,
): CandidateScore {
  const teamLoad = c.teamId ? (opts.teamInFlightCounts.get(c.teamId) ?? 0) : 0;
  const isWarm = Boolean(c.manifestSha256 && opts.warmManifests.has(c.manifestSha256));

  let affinityRank = isWarm ? 1 : 2;
  const preferred = resolveHrwOwnerForCandidate(c, opts, preferredCache);
  if (preferred) {
    if (preferred === opts.claimingWorkerId) {
      affinityRank = isWarm ? 0 : 1;
    } else if (!isWarm) {
      // Another eligible free worker is the HRW owner — prefer our own jobs first, steal this if nothing else.
      affinityRank = 3;
    }
  }
  return [c.priority, teamLoad, affinityRank, c.createdAtMs];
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
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Escape a string safely for PowerShell single-quoted strings. */
export function psQuote(value: string): string {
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
  usbLinux: string;
  windowsUsb: string;
  wsl2: string;
  docker: string;
  usbEnv: string;
} {
  const cleanUrl = input.arenaUrl.replace(/\/+$/, "");
  const slots = Math.max(1, Math.min(32, input.slots ?? 2));
  const linux =
    `PXL_WORKER_TOKEN=${shellQuote(input.token)} pxl-worker join ` +
    `--arenas ${shellQuote(cleanUrl)} --name ${shellQuote(input.name)} ` +
    `--pool ${shellQuote(input.pool)} --slots ${slots}`;

  const usbLinux =
    `PXL_WORKER_TOKEN=${shellQuote(input.token)} bash ./run-usb.sh join ` +
    `--arenas ${shellQuote(cleanUrl)} --name ${shellQuote(input.name)} ` +
    `--pool ${shellQuote(input.pool)} --slots ${slots}`;

  const windowsUsb =
    `$env:PXL_WORKER_TOKEN=${psQuote(input.token)}; .\\run-usb.ps1 ` +
    `-Arenas ${psQuote(cleanUrl)} -Name ${psQuote(input.name)} ` +
    `-Pool ${psQuote(input.pool)} -Slots ${slots}`;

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

  const sanitizeEnvVal = (val: string) => val.replace(/[\r\n]+/g, " ").trim();
  const usbEnv = [
    `PXL_ARENAS=${sanitizeEnvVal(cleanUrl)}`,
    `PXL_WORKER_TOKEN=${sanitizeEnvVal(input.token)}`,
    `PXL_WORKER_NAME=${sanitizeEnvVal(input.name)}`,
    `PXL_WORKER_POOL=${sanitizeEnvVal(input.pool)}`,
    `PXL_WORKER_SLOTS=${slots}`,
  ].join("\n");

  return { linux, usbLinux, windowsUsb, wsl2, docker, usbEnv };
}

export const MAX_CLAIM_BATCH_JOBS = 4;

/**
 * Determine how many jobs a multi-slot worker may claim in a single transaction (#589).
 * Preserves per-team DRR fairness and HRW warm affinity on shallow queues by returning 1
 * unless candidate backlog is deep (>= max(4, 2 * totalOnlineFreeSlots)).
 */
export function computeEffectiveClaimBatchSize(input: {
  requestedMaxJobs?: number;
  freeWorkerSlots: number;
  candidateCount: number;
  totalOnlineFreeSlots: number;
  candidateLimit?: number;
}): number {
  const requested = Math.max(1, Math.min(MAX_CLAIM_BATCH_JOBS, Math.floor(input.requestedMaxJobs ?? 1)));
  const workerFree = Math.max(0, Math.floor(input.freeWorkerSlots));
  const candidates = Math.max(0, Math.floor(input.candidateCount));
  if (workerFree === 0 || candidates === 0) return 0;
  if (requested <= 1 || workerFree <= 1) return 1;

  const snapshotCap = Math.max(4, Math.floor(input.candidateLimit ?? 32));
  const fleetFree = Math.max(workerFree, Math.floor(input.totalOnlineFreeSlots));
  // Cap deepThreshold at snapshotCap so a full 32-row snapshot is treated as deep even on 20+ slot fleets.
  const deepThreshold = Math.min(snapshotCap, Math.max(4, fleetFree * 2));
  if (candidates < deepThreshold) {
    return 1;
  }
  return Math.max(1, Math.min(requested, workerFree, Math.floor(candidates / 2)));
}

/**
 * Sum free slots strictly across online workers eligible to serve `topRequiredPool` in `topContestId`
 * (using the same pool/contest rules as HRW eligibility so idle `ide` workers never inflate official thresholds).
 */
export function countEligibleFleetFreeSlots(
  freeWorkers: ReadonlyArray<{ pool: WorkerPool; scopedContestId: string | null; freeSlots: number }>,
  topRequiredPool: JobPoolRequirement,
  topContestId: string | null,
): number {
  let hasOfficialOrRef = false;
  let hasIde = false;
  for (const w of freeWorkers) {
    if (topContestId === null && w.scopedContestId !== null) continue;
    if (topContestId !== null && w.scopedContestId !== null && w.scopedContestId !== topContestId) continue;
    if (w.pool === "reference" || w.pool === "official") {
      hasOfficialOrRef = true;
    } else if (w.pool === "ide") {
      hasIde = true;
    }
    if (hasOfficialOrRef && hasIde) break;
  }
  let total = 0;
  for (const w of freeWorkers) {
    if (w.freeSlots <= 0) continue;
    if (topContestId === null && w.scopedContestId !== null) continue;
    if (topContestId !== null && w.scopedContestId !== null && w.scopedContestId !== topContestId) continue;
    if (!canWorkerServeJobPool(w.pool, topRequiredPool, hasOfficialOrRef, hasIde)) continue;
    total += w.freeSlots;
  }
  return total;
}
