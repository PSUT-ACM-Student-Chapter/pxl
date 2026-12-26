import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getIcpcContestantListenerCount,
  subscribeIcpcContestantEvents,
} from "./icpc-contestant-events";
import {
  getWarmScoreboardTelemetry,
  IncrementalScoreboardState,
  invalidateIncrementalScoreboard,
  setIncrementalScoreboard,
  WARM_SCOREBOARD_SAFETY_TTL_MS,
} from "./icpc-scoreboard-delta";
import {
  buildTopologySuggestions,
  classifyLatencyTone,
  classifyLoadTone,
  computePercentile,
  estimateTopologyCapacity,
  projectTopologySnapshotForScope,
  type TopologySnapshot,
} from "./icpc-topology-rules";

describe("icpc-topology-rules", () => {
  it("classifies normal and inverted load thresholds accurately", () => {
    assert.equal(classifyLoadTone(0), "ok");
    assert.equal(classifyLoadTone(59), "ok");
    assert.equal(classifyLoadTone(60), "warn");
    assert.equal(classifyLoadTone(84), "warn");
    assert.equal(classifyLoadTone(85), "danger");
    assert.equal(classifyLoadTone(100), "danger");
    assert.equal(classifyLoadTone(12, { offline: true }), "danger");

    // Inverted (CAS / P2P hit %)
    assert.equal(classifyLoadTone(92, { inverted: true }), "ok");
    assert.equal(classifyLoadTone(75, { inverted: true }), "ok");
    assert.equal(classifyLoadTone(74, { inverted: true }), "warn");
    assert.equal(classifyLoadTone(50, { inverted: true }), "warn");
    assert.equal(classifyLoadTone(49, { inverted: true }), "danger");
  });

  it("classifies latency thresholds and computes nearest-rank percentiles safely", () => {
    assert.equal(classifyLatencyTone(400), "ok");
    assert.equal(classifyLatencyTone(1500), "warn");
    assert.equal(classifyLatencyTone(4200), "danger");
    assert.equal(computePercentile([], 0.95), 0);
    assert.equal(computePercentile([100, 500, 200, 1000, 300], Number.NaN), 0);
    assert.equal(computePercentile([100, 500, 200, 1000, 300], 0.5), 300);
    // Nearest-rank p95 of 5 values -> ceil(5 * 0.95) - 1 = 4 -> 1000
    assert.equal(computePercentile([100, 500, 200, 1000, 300], 0.95), 1000);
  });

  it("estimates capacity, limiting factor, and what-if laptop addition", () => {
    const cap = estimateTopologyCapacity({
      contestCapableSlots: 8,
      totalOnlineSlots: 8,
      activeSlots: 6,
      pendingTotal: 12,
      currentSubsPerMin: 40,
      verdictP50Ms: 2000,
      arenaCpuPct: 35,
      arenaRamPct: 45,
      dbPoolPct: 30,
      dbOk: true,
      referenceOnlineCount: 1,
      judgeBackend: "native",
    });

    assert.equal(cap.limitingFactor, "queue_backlog");
    assert.equal(cap.status, "warn");
    assert.equal(cap.headroomPct, 25);
    assert.ok(cap.safeSubsPerMin > 100);
    assert.ok(cap.whatIfSubsPerMin > cap.safeSubsPerMin);
    assert.ok((cap.estimatedDrainSec ?? 0) > 0);
    assert.match(cap.whatIfSummary, /Adding 1 laptop with 4 slots/);
  });

  it("handles DB outage, IDE-only workers, RAM bottleneck, stalled queue, and DOMjudge backend", () => {
    // DB outage forces danger and 0 headroom even when dbPoolPct is low
    const dbDown = estimateTopologyCapacity({
      contestCapableSlots: 8,
      totalOnlineSlots: 8,
      activeSlots: 0,
      pendingTotal: 0,
      currentSubsPerMin: 0,
      verdictP50Ms: 0,
      arenaCpuPct: 10,
      arenaRamPct: 20,
      dbPoolPct: 0,
      dbOk: false,
      referenceOnlineCount: 1,
      judgeBackend: "native",
    });
    assert.equal(dbDown.status, "danger");
    assert.equal(dbDown.headroomPct, 0);
    assert.equal(dbDown.limitingFactor, "database_pool");
    assert.equal(dbDown.safeSubsPerMin, 0);

    // IDE-only workers do NOT mask zero contest-capable slots; pending queue reports stalled (null)
    const ideOnly = estimateTopologyCapacity({
      contestCapableSlots: 0,
      totalOnlineSlots: 4,
      activeSlots: 0,
      pendingTotal: 3,
      currentSubsPerMin: 5,
      verdictP50Ms: 0,
      arenaCpuPct: 15,
      arenaRamPct: 25,
      dbPoolPct: 10,
      dbOk: true,
      referenceOnlineCount: 0,
      judgeBackend: "native",
    });
    assert.equal(ideOnly.status, "danger");
    assert.equal(ideOnly.limitingFactor, "official_workers");
    assert.equal(ideOnly.estimatedDrainSec, null);

    // RAM bottleneck on idle contest is attributed to arena_memory, not workers
    const ramBusy = estimateTopologyCapacity({
      contestCapableSlots: 8,
      totalOnlineSlots: 8,
      activeSlots: 0,
      pendingTotal: 0,
      currentSubsPerMin: 0,
      verdictP50Ms: 0,
      arenaCpuPct: 12,
      arenaRamPct: 72,
      dbPoolPct: 10,
      dbOk: true,
      referenceOnlineCount: 1,
      judgeBackend: "native",
    });
    assert.equal(ramBusy.limitingFactor, "arena_memory");
    assert.equal(ramBusy.status, "warn");

    // DOMjudge backend stays healthy with 0 native workers
    const dj = estimateTopologyCapacity({
      contestCapableSlots: 0,
      totalOnlineSlots: 0,
      activeSlots: 0,
      pendingTotal: 0,
      currentSubsPerMin: 15,
      verdictP50Ms: 1200,
      arenaCpuPct: 20,
      arenaRamPct: 30,
      dbPoolPct: 15,
      dbOk: true,
      referenceOnlineCount: 0,
      judgeBackend: "domjudge",
    });
    assert.equal(dj.status, "ok");
    assert.ok(dj.safeSubsPerMin > 0);
  });

  it("surfaces at most 3 prioritized suggestions, prioritizes offline peer over lag, and suppresses LAN tip when ended", () => {
    const busyTips = buildTopologySuggestions({
      judgeBackend: "native",
      contestStatus: "running",
      protectionMode: false,
      workerUtilPct: 88,
      contestCapableSlots: 8,
      referenceOnlineCount: 0,
      onlineWorkerCount: 2,
      pendingTotal: 12,
      arenaCpuPct: 84,
      arenaRamPct: 50,
      sseTotal: 300,
      dbOk: true,
      dbPoolPct: 40,
      avgCasHitPct: 45,
      p2pWorkerCount: 0,
      peers: [],
      headroomPct: 12,
    });
    assert.equal(busyTips.length, 3);
    assert.equal(busyTips[0]?.id, "worker-capacity");
    assert.equal(busyTips[1]?.id, "arena-protection");
    assert.equal(busyTips[2]?.id, "cas-cache-low");

    // Offline peer with historical eventLag > 0 surfaces as offline, not lagging
    const offlineTips = buildTopologySuggestions({
      judgeBackend: "native",
      contestStatus: "running",
      protectionMode: false,
      workerUtilPct: 20,
      contestCapableSlots: 8,
      referenceOnlineCount: 1,
      onlineWorkerCount: 2,
      pendingTotal: 0,
      arenaCpuPct: 20,
      arenaRamPct: 30,
      sseTotal: 10,
      dbOk: true,
      dbPoolPct: 15,
      avgCasHitPct: 90,
      p2pWorkerCount: 2,
      peers: [{ nodeId: "lan-1", name: "Hall A", health: "offline", eventLag: 42 }],
      headroomPct: 70,
    });
    assert.equal(offlineTips[0]?.id, "lan-peer-offline");

    // Ended contest with 0 peers returns calm healthy chip
    const endedTips = buildTopologySuggestions({
      judgeBackend: "native",
      contestStatus: "ended",
      protectionMode: false,
      workerUtilPct: 0,
      contestCapableSlots: 4,
      referenceOnlineCount: 1,
      onlineWorkerCount: 1,
      pendingTotal: 0,
      arenaCpuPct: 10,
      arenaRamPct: 20,
      sseTotal: 0,
      dbOk: true,
      dbPoolPct: 10,
      avgCasHitPct: 100,
      p2pWorkerCount: 1,
      peers: [],
      headroomPct: 80,
    });
    assert.equal(endedTips.length, 1);
    assert.equal(endedTips[0]?.id, "all-healthy");
  });

  it("filters stale/expired warm scoreboard entries in getWarmScoreboardTelemetry", () => {
    const contestId = "topo-test-sb-1";
    const baseMs = 1_700_000_000_000;
    const engine = new IncrementalScoreboardState({
      contestId,
      problems: [],
      teams: [],
      submissions: [],
      verdicts: new Map(),
      contestStartsAtMs: baseMs,
      freezeCutoffMs: null,
      publicOnly: true,
      syncedCacheGen: 5,
      loadedAtMs: baseMs,
    });
    setIncrementalScoreboard(contestId, "public", engine);
    try {
      const fresh = getWarmScoreboardTelemetry(contestId, baseMs + 5_000, 5);
      assert.equal(fresh.publicWarm, true);
      assert.equal(fresh.ageMs, 5_000);

      // Stale cache gen -> not warm
      const staleGen = getWarmScoreboardTelemetry(contestId, baseMs + 5_000, 6);
      assert.equal(staleGen.publicWarm, false);

      // Expired TTL -> not warm
      const expired = getWarmScoreboardTelemetry(
        contestId,
        baseMs + WARM_SCOREBOARD_SAFETY_TTL_MS + 1000,
        5,
      );
      assert.equal(expired.publicWarm, false);
    } finally {
      invalidateIncrementalScoreboard(contestId);
    }
  });

  it("projects out global-only peers for contest-scoped staff without leaking them", () => {
    const base: TopologySnapshot = {
      generatedAtIso: "2026-12-26T00:00:00.000Z",
      contestId: "contest-a",
      contestSlug: "psut-open",
      contestStatus: "running",
      judgeBackend: "native",
      isNonProd: true,
      protectionMode: false,
      traffic: { subsPerMin: 10, sseTotal: 5, sseContestants: 4, sseRelays: 1, sseJudges: 0, sseBalloons: 0, httpErrorRatePct: 0 },
      arena: { localNodeId: "cloud-1", runtimeProfile: "full", cpuPct: 15, ramMb: 200, ramLimitMb: 1024, ramPct: 20, eventLoopLagMs: 1, loadAvg1m: 0.2, uptimeSec: 100, scoreboardCacheWarm: true, scoreboardCacheHitPct: 100, scoreboardSeq: 2 },
      database: { ok: true, active: 1, idle: 4, waiting: 0, max: 20, poolPct: 5, pingMs: 2, queryP95Ms: 2, diskFreeGb: 50, diskTotalGb: 100, diskUsedPct: 50, diskStatus: "ok" },
      queue: { p0: 0, p1: 0, p2: 0, p3: 0, pendingTotal: 0, running: 0, oldestQueuedAgeSec: null, verdictP50Ms: 900, verdictP95Ms: 1200, recentVerdicts: {}, estimatedDrainSec: 0 },
      fleet: { onlineCount: 2, totalCount: 2, referenceOnlineCount: 1, officialOnlineCount: 1, ideOnlineCount: 0, emergencyOnlineCount: 0, activeSlots: 1, totalOnlineSlots: 8, contestCapableSlots: 8, utilizationPct: 13, avgCasHitPct: 100, p2pWorkerCount: 2, problemCount: 5, workers: [] },
      cluster: {
        contestSnapshotHash: null,
        localMaxSeq: 10,
        totalContestEvents: 10,
        onlinePeerCount: 2,
        peers: [
          { nodeId: "global-1", name: "Global Replica", role: "cloud_replica", status: "active", health: "online", lastSeq: 10, eventLag: 0, lastSeenAgeSec: 2, scopedContestId: null },
          { nodeId: "lan-a", name: "Hall B LAN", role: "lan_contest", status: "active", health: "online", lastSeq: 10, eventLag: 0, lastSeenAgeSec: 2, scopedContestId: "contest-a" },
        ],
      },
      capacity: { status: "ok", headroomPct: 80, safeSubsPerMin: 200, currentSubsPerMin: 10, limitingFactor: "official_workers", limitingLabel: "Official workers", estimatedDrainSec: 0, whatIfAddLaptopSlots: 4, whatIfSubsPerMin: 300, whatIfSummary: "ok" },
      suggestions: [],
      trends: [],
    };

    const forGlobal = projectTopologySnapshotForScope(base, "contest-a", true);
    assert.equal(forGlobal.cluster.peers.length, 2);

    const forScoped = projectTopologySnapshotForScope(base, "contest-a", false);
    assert.equal(forScoped.cluster.peers.length, 1);
    assert.equal(forScoped.cluster.peers[0]?.nodeId, "lan-a");
    assert.equal(forScoped.cluster.onlinePeerCount, 1);
    assert.equal(forScoped.suggestions[0]?.id, "all-healthy");
  });

  it("tracks direct and relay contestant SSE listener counts accurately", () => {
    const cid = "topo-sse-test-contest";
    const unsubDirect = subscribeIcpcContestantEvents(cid, () => {}, {
      actorId: "u1",
      teamId: "t1",
      userId: "u1",
    });
    const unsubRelay = subscribeIcpcContestantEvents(cid, () => {}, {
      actorId: "relay-1",
      teamId: null,
      userId: null,
      isRelay: true,
    });
    try {
      const counts = getIcpcContestantListenerCount(cid);
      assert.equal(counts.direct, 1);
      assert.equal(counts.relay, 1);
      assert.equal(counts.total, 2);
    } finally {
      unsubDirect();
      unsubRelay();
    }
    assert.equal(getIcpcContestantListenerCount(cid).total, 0);
  });
});
