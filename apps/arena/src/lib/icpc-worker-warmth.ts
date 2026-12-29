// Bounded in-process registry for live per-worker warmth telemetry (#731).
// Workers report warmth on /register and /claim (every ~3.5s), so state self-hydrates
// immediately after Arena restarts with zero extra Postgres writes or migrations.

export type WorkerWarmthTelemetry = {
  warmProblemCount: number;
  totalProblems: number;
  checkersReady: number;
  checkersTotal: number;
  pchReady: boolean;
  casUsedMb: number;
  casMaxMb: number;
  prewarmState: "idle" | "warming" | "ready";
  updatedAtMs: number;
};

export type WorkerWarmthInput = {
  warmProblemCount?: number;
  totalProblems?: number;
  checkersReady?: number;
  checkersTotal?: number;
  pchReady?: boolean;
  casUsedMb?: number;
  casMaxMb?: number;
  prewarmState?: "idle" | "warming" | "ready";
};

const MAX_WARMTH_ENTRIES = 512;
const WARMTH_TTL_MS = 5 * 60_000;

const WARMTH_STORE_KEY = Symbol.for("pxl.icpc.workerWarmthRegistry");

function getWarmthMap(): Map<string, WorkerWarmthTelemetry> {
  const g = globalThis as Record<symbol, Map<string, WorkerWarmthTelemetry> | undefined>;
  if (!g[WARMTH_STORE_KEY]) {
    g[WARMTH_STORE_KEY] = new Map();
  }
  return g[WARMTH_STORE_KEY]!;
}

function clampInt(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function normalizeWorkerWarmthInput(
  raw: WorkerWarmthInput | null | undefined,
  nowMs = Date.now(),
): WorkerWarmthTelemetry | null {
  if (!raw || typeof raw !== "object") return null;
  const totalProblems = clampInt(raw.totalProblems, 0, 256);
  const warmProblemCount = clampInt(raw.warmProblemCount, 0, Math.max(totalProblems, 256));
  const checkersTotal = clampInt(raw.checkersTotal, 0, 256);
  const checkersReady = clampInt(raw.checkersReady, 0, Math.max(checkersTotal, 256));
  const casMaxMb = clampInt(raw.casMaxMb, 0, 1_048_576);
  const casUsedMb = clampInt(raw.casUsedMb, 0, 1_048_576);
  const prewarmState =
    raw.prewarmState === "warming" || raw.prewarmState === "ready" || raw.prewarmState === "idle"
      ? raw.prewarmState
      : totalProblems > 0 && warmProblemCount >= totalProblems
        ? "ready"
        : "idle";

  return {
    warmProblemCount,
    totalProblems,
    checkersReady,
    checkersTotal,
    pchReady: raw.pchReady === true,
    casUsedMb,
    casMaxMb,
    prewarmState,
    updatedAtMs: nowMs,
  };
}

export function recordWorkerWarmth(
  workerId: string,
  input: WorkerWarmthInput | null | undefined,
  nowMs = Date.now(),
): WorkerWarmthTelemetry | null {
  const cleanId = workerId.trim();
  if (!cleanId) return null;
  const normalized = normalizeWorkerWarmthInput(input, nowMs);
  if (!normalized) return null;

  const map = getWarmthMap();
  if (map.has(cleanId)) {
    map.delete(cleanId);
  } else if (map.size >= MAX_WARMTH_ENTRIES) {
    // Evict stale entries first, then oldest LRU entry.
    for (const [k, v] of map) {
      if (nowMs - v.updatedAtMs > WARMTH_TTL_MS) {
        map.delete(k);
      }
      if (map.size < MAX_WARMTH_ENTRIES) break;
    }
    while (map.size >= MAX_WARMTH_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (!oldestKey) break;
      map.delete(oldestKey);
    }
  }
  map.set(cleanId, normalized);
  return normalized;
}

export function getWorkerWarmth(workerId: string, nowMs = Date.now()): WorkerWarmthTelemetry | null {
  const map = getWarmthMap();
  const entry = map.get(workerId);
  if (!entry) return null;
  if (nowMs - entry.updatedAtMs > WARMTH_TTL_MS) {
    map.delete(workerId);
    return null;
  }
  return entry;
}

export function clearWorkerWarmth(workerId: string): void {
  getWarmthMap().delete(workerId);
}

export function resetWorkerWarmthRegistryForTests(): void {
  getWarmthMap().clear();
}
