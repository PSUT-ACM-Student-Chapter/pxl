import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTopologyEtagHashPayload,
  computeSmartPollBackoffMs,
  formatUpdatedAgo,
  resolveAdminLivePollIntervalMs,
  resolveTopologyPollIntervalMs,
} from "./icpc-smart-poll";

describe("resolveAdminLivePollIntervalMs", () => {
  it("uses tight cadence while running and slows down or stops off-contest", () => {
    assert.equal(resolveAdminLivePollIntervalMs("running"), 8_000);
    assert.equal(resolveAdminLivePollIntervalMs("scheduled"), 15_000);
    assert.equal(resolveAdminLivePollIntervalMs("ended"), 30_000);
    assert.equal(resolveAdminLivePollIntervalMs("ended", { hasActiveAlerts: true }), 15_000);
    assert.equal(resolveAdminLivePollIntervalMs("draft"), 60_000);
    assert.equal(resolveAdminLivePollIntervalMs("archived"), null);
  });

  it("falls back safely on unknown status", () => {
    assert.equal(resolveAdminLivePollIntervalMs(undefined), 15_000);
    assert.equal(resolveAdminLivePollIntervalMs(null), 15_000);
  });
});

describe("resolveTopologyPollIntervalMs", () => {
  it("adapts interval to active load and contest lifecycle", () => {
    assert.equal(resolveTopologyPollIntervalMs("running", true), 2_500);
    assert.equal(resolveTopologyPollIntervalMs("running", false), 6_000);
    assert.equal(resolveTopologyPollIntervalMs("draft", false), 15_000);
    assert.equal(resolveTopologyPollIntervalMs("ended", true), 5_000);
    assert.equal(resolveTopologyPollIntervalMs("archived", true), null);
    assert.equal(resolveTopologyPollIntervalMs("archived", false), null);
  });
});

describe("computeSmartPollBackoffMs", () => {
  it("doubles interval per consecutive failure up to 60s cap", () => {
    assert.equal(computeSmartPollBackoffMs(8_000, 0), 8_000);
    assert.equal(computeSmartPollBackoffMs(8_000, 1), 16_000);
    assert.equal(computeSmartPollBackoffMs(8_000, 2), 32_000);
    assert.equal(computeSmartPollBackoffMs(8_000, 3), 60_000);
    assert.equal(computeSmartPollBackoffMs(8_000, 10), 60_000);
    assert.equal(computeSmartPollBackoffMs(2_500, 2), 10_000);
    assert.equal(computeSmartPollBackoffMs(60_000, 2), 60_000);
  });
});

describe("formatUpdatedAgo", () => {
  it("formats seconds, minutes, hours, and initial syncing state", () => {
    const now = 1_700_000_000_000;
    assert.equal(formatUpdatedAgo(null, now), "syncing…");
    assert.equal(formatUpdatedAgo(now, now), "just now");
    assert.equal(formatUpdatedAgo(now - 4_000, now), "just now");
    assert.equal(formatUpdatedAgo(now - 12_000, now), "12s ago");
    assert.equal(formatUpdatedAgo(now - 125_000, now), "2m ago");
    assert.equal(formatUpdatedAgo(now - 7_200_000, now), "2h ago");
  });

  it("clamps negative clock skew cleanly to just now", () => {
    const now = 1_700_000_000_000;
    assert.equal(formatUpdatedAgo(now + 5_000, now), "just now");
  });
});

describe("buildTopologyEtagHashPayload", () => {
  it("stabilizes ETag across routine wall-clock, GC/RAM, CPU, and probe-jitter changes", () => {
    const a = buildTopologyEtagHashPayload({
      generatedAtIso: "2026-12-29T10:00:00.000Z",
      trends: [{ atIso: "2026-12-29T10:00:00.000Z", queueDepth: 0 }],
      contestId: "c1",
      arena: { uptimeSec: 100, eventLoopLagMs: 1.2, loadAvg1m: 0.3, ramMb: 214.3, cpuPct: 11, ramPct: 41 },
      database: { ok: true, pingMs: 2, queryP95Ms: 8, active: 3, idle: 7 },
      fleet: {
        onlineCount: 2,
        workers: [
          {
            id: "w1",
            heartbeatAgeSec: 1,
            activeSlots: 1,
            activeJobs: [{ id: "j1", stage: "run", ageSec: 3 }],
          },
        ],
      },
      cluster: {
        peers: [{ nodeId: "p1", eventLag: 0, lastSeenAgeSec: 2 }],
      },
      queue: { pendingTotal: 0 },
    });
    const b = buildTopologyEtagHashPayload({
      generatedAtIso: "2026-12-29T10:00:05.000Z",
      trends: [{ atIso: "2026-12-29T10:00:05.000Z", queueDepth: 0 }],
      contestId: "c1",
      arena: { uptimeSec: 105, eventLoopLagMs: 2.9, loadAvg1m: 0.7, ramMb: 218.7, cpuPct: 12, ramPct: 42 },
      database: { ok: true, pingMs: 6, queryP95Ms: 14, active: 3, idle: 5 },
      fleet: {
        onlineCount: 2,
        workers: [
          {
            id: "w1",
            heartbeatAgeSec: 6,
            activeSlots: 1,
            activeJobs: [{ id: "j1", stage: "run", ageSec: 8 }],
          },
        ],
      },
      cluster: {
        peers: [{ nodeId: "p1", eventLag: 0, lastSeenAgeSec: 7 }],
      },
      queue: { pendingTotal: 0 },
    });
    assert.deepEqual(a, b);
    assert.equal("generatedAtIso" in a, false);
    assert.equal("trends" in a, false);
    assert.equal("uptimeSec" in (a.arena as Record<string, unknown>), false);
    assert.equal("ramMb" in (a.arena as Record<string, unknown>), false);
    assert.equal("pingMs" in (a.database as Record<string, unknown>), false);
    assert.equal("idle" in (a.database as Record<string, unknown>), false);
  });

  it("changes hash when real load spikes occur", () => {
    const idle = buildTopologyEtagHashPayload({
      arena: { cpuPct: 10, ramPct: 40 },
      queue: { pendingTotal: 0 },
    });
    const spiked = buildTopologyEtagHashPayload({
      arena: { cpuPct: 55, ramPct: 40 },
      queue: { pendingTotal: 0 },
    });
    assert.notDeepEqual(idle, spiked);
  });
});
