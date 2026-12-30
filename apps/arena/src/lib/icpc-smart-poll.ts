// Pure, client+server safe polling cadence, backoff, staleness formatting, and ETag hashing helpers (#778).

export type SmartPollState = "live" | "paused" | "stopped" | "error";

const MAX_BACKOFF_MS = 60_000;

/**
 * Resolve the automatic polling interval for `/api/icpc/[slug]/admin/live` based
 * on contest lifecycle status. Returns `null` when automatic polling should stop
 * (manual Refresh remains available).
 */
export function resolveAdminLivePollIntervalMs(
  contestStatus: string | null | undefined,
  opts?: { hasActiveAlerts?: boolean },
): number | null {
  switch (contestStatus) {
    case "running":
      return 8_000;
    case "scheduled":
      return 15_000;
    case "ended":
      return opts?.hasActiveAlerts ? 15_000 : 30_000;
    case "draft":
      return 60_000;
    case "archived":
      return null;
    default:
      return 15_000;
  }
}

/**
 * Resolve the automatic polling interval for `/api/icpc/[slug]/topology` when
 * the Topology Canvas is expanded and on-screen.
 */
export function resolveTopologyPollIntervalMs(
  contestStatus: string | null | undefined,
  isActiveLoad: boolean,
): number | null {
  if (contestStatus === "archived") return null;
  if (contestStatus === "draft" || contestStatus === "ended") {
    return isActiveLoad ? 5_000 : 15_000;
  }
  return isActiveLoad ? 2_500 : 6_000;
}

/**
 * Compute capped exponential backoff delay after consecutive polling errors so
 * recovering servers aren't hammered at full cadence.
 */
export function computeSmartPollBackoffMs(
  baseIntervalMs: number,
  consecutiveFailures: number,
): number {
  const safeBase = Math.max(1_000, Math.round(baseIntervalMs));
  if (consecutiveFailures <= 0) return safeBase;
  const exp = Math.min(3, Math.floor(consecutiveFailures));
  return Math.min(Math.max(MAX_BACKOFF_MS, safeBase), safeBase * 2 ** exp);
}

/**
 * Format a compact human-readable staleness label for the Studio live pill.
 */
export function formatUpdatedAgo(lastUpdatedAtMs: number | null, nowMs: number): string {
  if (lastUpdatedAtMs === null || !Number.isFinite(lastUpdatedAtMs)) {
    return "syncing…";
  }
  const diffSec = Math.max(0, Math.floor((nowMs - lastUpdatedAtMs) / 1000));
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

function quantizeStep(value: unknown, step: number): unknown {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value / step) * step
    : value;
}

/**
 * Strip pure wall-clock / probe-jitter fields and quantize noisy host metrics
 * (`cpuPct`, `ramPct`) from a topology snapshot before computing a weak ETag so
 * idle/unchanged polls return 0-byte `304 Not Modified` while real load spikes
 * bust the ETag immediately.
 */
export function buildTopologyEtagHashPayload<
  T extends {
    generatedAtIso?: string;
    trends?: unknown;
    arena?: {
      uptimeSec?: number;
      eventLoopLagMs?: number;
      loadAvg1m?: number | null;
      ramMb?: number;
      cpuPct?: number;
      ramPct?: number;
    } & Record<string, unknown>;
    database?: {
      pingMs?: number;
      queryP95Ms?: number;
      idle?: number;
    } & Record<string, unknown>;
    fleet?: {
      workers?: Array<
        {
          heartbeatAgeSec?: number | null;
          activeJobs?: Array<{ ageSec?: number } & Record<string, unknown>>;
        } & Record<string, unknown>
      >;
    } & Record<string, unknown>;
    cluster?: {
      peers?: Array<{ lastSeenAgeSec?: number | null } & Record<string, unknown>>;
    } & Record<string, unknown>;
  },
>(snapshot: T): Record<string, unknown> {
  const { generatedAtIso: _gen, trends: _trends, arena, database, fleet, cluster, ...rest } = snapshot;
  void _gen;
  void _trends;

  const out: Record<string, unknown> = { ...rest };

  if (arena) {
    const {
      uptimeSec: _up,
      eventLoopLagMs: _lag,
      loadAvg1m: _load,
      ramMb: _ramMb,
      cpuPct,
      ramPct,
      ...arenaRest
    } = arena;
    void _up;
    void _lag;
    void _load;
    void _ramMb;
    out.arena = {
      ...arenaRest,
      ...(cpuPct !== undefined ? { cpuPct: quantizeStep(cpuPct, 5) } : {}),
      ...(ramPct !== undefined ? { ramPct: quantizeStep(ramPct, 5) } : {}),
    };
  }

  if (database) {
    const { pingMs: _ping, queryP95Ms: _p95, idle: _idle, ...dbRest } = database;
    void _ping;
    void _p95;
    void _idle;
    out.database = dbRest;
  }

  if (fleet) {
    const { workers, ...fleetRest } = fleet;
    out.fleet = Array.isArray(workers)
      ? {
          ...fleetRest,
          workers: workers.map((w) => {
            const { heartbeatAgeSec: _hb, activeJobs, ...wRest } = w;
            void _hb;
            return {
              ...wRest,
              ...(Array.isArray(activeJobs)
                ? {
                    activeJobs: activeJobs.map((j) => {
                      const { ageSec: _age, ...jRest } = j;
                      void _age;
                      return jRest;
                    }),
                  }
                : {}),
            };
          }),
        }
      : fleetRest;
  }

  if (cluster) {
    const { peers, ...clusterRest } = cluster;
    out.cluster = Array.isArray(peers)
      ? {
          ...clusterRest,
          peers: peers.map((p) => {
            const { lastSeenAgeSec: _seen, ...pRest } = p;
            void _seen;
            return pRest;
          }),
        }
      : clusterRest;
  }

  return out;
}
