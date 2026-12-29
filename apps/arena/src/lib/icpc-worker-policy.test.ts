import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWorkerJoinCommands,
  computeEffectiveClaimBatchSize,
  computeJobHardCapMs,
  computeStageCapMs,
  countEligibleFleetFreeSlots,
  detectStuckRunningJob,
  eligibleJobPoolsForWorker,
  evaluateTimingHomogeneity,
  HashedTimingWheel,
  HierarchicalTokenBucket,
  pickBestCandidateJob,
} from "./icpc-worker-policy";

describe("icpc-worker-policy", () => {
  it("flags gray-zone AC and TLE runs on non-reference workers for reference verification", () => {
    // Fast AC (<= 0.70 * TL) on official worker -> accepted immediately
    const fastAc = evaluateTimingHomogeneity({
      rawCpuMs: 650,
      cpuScaleMilli: 1000,
      timeLimitMs: 1000,
      workerPool: "official",
      verdict: "AC",
    });
    assert.equal(fastAc.needsReferenceVerify, false);
    assert.equal(fastAc.normalizedCpuMs, 650);

    // Borderline AC (> 0.70 * TL) on official worker -> needs reference verify
    const borderlineAc = evaluateTimingHomogeneity({
      rawCpuMs: 850,
      cpuScaleMilli: 1000,
      timeLimitMs: 1000,
      workerPool: "official",
      verdict: "AC",
    });
    assert.equal(borderlineAc.needsReferenceVerify, true);

    // Borderline TLE (< 1.35 * TL) on a 1.25x slower worker -> normalized = 1250 / 1.25 = 1000ms -> needs verify
    const borderlineTle = evaluateTimingHomogeneity({
      rawCpuMs: 1250,
      cpuScaleMilli: 1250,
      timeLimitMs: 1000,
      workerPool: "official",
      verdict: "TLE",
    });
    assert.equal(borderlineTle.normalizedCpuMs, 1000);
    assert.equal(borderlineTle.needsReferenceVerify, true);

    // Clear TLE (>= 1.35 * TL) -> no re-verify needed
    const clearTle = evaluateTimingHomogeneity({
      rawCpuMs: 1500,
      cpuScaleMilli: 1000,
      timeLimitMs: 1000,
      workerPool: "official",
      verdict: "TLE",
    });
    assert.equal(clearTle.needsReferenceVerify, false);

    // Reference pool is always authoritative
    const refBorderline = evaluateTimingHomogeneity({
      rawCpuMs: 950,
      cpuScaleMilli: 1000,
      timeLimitMs: 1000,
      workerPool: "reference",
      verdict: "AC",
    });
    assert.equal(refBorderline.needsReferenceVerify, false);

    // Non-timing verdicts (WA/RTE/CE) never trigger reference verification
    const wa = evaluateTimingHomogeneity({
      rawCpuMs: 900,
      cpuScaleMilli: 1000,
      timeLimitMs: 1000,
      workerPool: "official",
      verdict: "WA",
    });
    assert.equal(wa.needsReferenceVerify, false);
  });

  it("detects zombie workers stuck in a stage even when lease has not expired", () => {
    const now = 100_000;
    // Lease still valid (+10s), but stuck in compiling for 26s (> 25s cap)
    assert.equal(
      detectStuckRunningJob({
        nowMs: now,
        leaseExpiresAtMs: now + 10_000,
        hardDeadlineAtMs: now + 60_000,
        stage: "compiling",
        stageStartedAtMs: now - 26_000,
        timeLimitMs: 2_000,
        cpuScaleMilli: 1000,
      }),
      "stage_timeout",
    );

    // Hard deadline overrides valid lease
    assert.equal(
      detectStuckRunningJob({
        nowMs: now,
        leaseExpiresAtMs: now + 10_000,
        hardDeadlineAtMs: now - 1,
        stage: "running",
        stageStartedAtMs: now - 1_000,
        timeLimitMs: 2_000,
        cpuScaleMilli: 1000,
      }),
      "hard_deadline",
    );

    // Healthy progressing run
    assert.equal(
      detectStuckRunningJob({
        nowMs: now,
        leaseExpiresAtMs: now + 10_000,
        hardDeadlineAtMs: now + 60_000,
        stage: "running",
        stageStartedAtMs: now - 3_000,
        timeLimitMs: 2_000,
        cpuScaleMilli: 1000,
      }),
      null,
    );

    assert.equal(computeStageCapMs("downloading", 2000, 1000), 30_000);
    assert.equal(computeJobHardCapMs(200, 3000), 180_000);
  });

  it("picks jobs using strict priority, per-team WFQ fairness, and warm-worker affinity", () => {
    const picked = pickBestCandidateJob(
      [
        { id: "p1-warm", priority: 1, teamId: "t2", manifestSha256: "m1", createdAtMs: 100 },
        { id: "p0-spammer", priority: 0, teamId: "t1", manifestSha256: "m1", createdAtMs: 110 },
        { id: "p0-fair-cold", priority: 0, teamId: "t2", manifestSha256: "m2", createdAtMs: 120 },
        { id: "p0-fair-warm", priority: 0, teamId: "t3", manifestSha256: "m1", createdAtMs: 130 },
      ],
      {
        teamInFlightCounts: new Map([["t1", 3]]),
        warmManifests: new Set(["m1"]),
      },
    );
    // P0 beats P1; fair teams (load 0) beat spamming team t1 (load 3); warm manifest m1 beats cold m2.
    assert.equal(picked?.id, "p0-fair-warm");
  });

  it("gates emergency pool strictly on 0 official/reference workers online", () => {
    assert.deepEqual(eligibleJobPoolsForWorker("ide", { officialOrRefOnlineCount: 2 }), ["ide", "any"]);
    assert.deepEqual(eligibleJobPoolsForWorker("ide", { officialOrRefOnlineCount: 0 }), [
      "ide",
      "emergency",
      "any",
    ]);
    assert.deepEqual(eligibleJobPoolsForWorker("emergency", { officialOrRefOnlineCount: 1 }), []);
    assert.deepEqual(
      eligibleJobPoolsForWorker("emergency", { officialOrRefOnlineCount: 1, ideOnlineCount: 0 }),
      [],
    );
    assert.deepEqual(
      eligibleJobPoolsForWorker("emergency", { officialOrRefOnlineCount: 0, ideOnlineCount: 2 }),
      ["emergency"],
    );
    assert.deepEqual(
      eligibleJobPoolsForWorker("emergency", { officialOrRefOnlineCount: 0, ideOnlineCount: 0 }),
      ["emergency", "ide", "any"],
    );
    assert.deepEqual(eligibleJobPoolsForWorker("reference", { officialOrRefOnlineCount: 1 }), [
      "reference",
      "official",
      "ide",
      "emergency",
      "any",
    ]);
    // Standby emergency slots must NOT inflate free fleet slots when external official or ide workers are online.
    assert.equal(
      countEligibleFleetFreeSlots(
        [
          { pool: "official", scopedContestId: null, freeSlots: 4 },
          { pool: "emergency", scopedContestId: null, freeSlots: 8 },
        ],
        "ide",
        null,
      ),
      4,
    );
    assert.equal(
      countEligibleFleetFreeSlots(
        [
          { pool: "ide", scopedContestId: null, freeSlots: 2 },
          { pool: "emergency", scopedContestId: null, freeSlots: 8 },
        ],
        "ide",
        null,
      ),
      2,
    );
    assert.equal(
      countEligibleFleetFreeSlots(
        [{ pool: "emergency", scopedContestId: null, freeSlots: 8 }],
        "emergency",
        null,
      ),
      8,
    );
  });

  it("expires items accurately in HashedTimingWheel with cancel support", () => {
    const wheel = new HashedTimingWheel<string>(8, 1000);
    wheel.schedule("j1", "first", 2_000);
    wheel.schedule("j2", "cancelled", 2_000);
    wheel.schedule("j3", "later", 10_000); // > 1 full round
    assert.equal(wheel.size, 3);
    assert.equal(wheel.cancel("j2"), true);
    assert.equal(wheel.size, 2);

    assert.deepEqual(wheel.tick(), []); // t=1s
    assert.deepEqual(
      wheel.tick().map((e) => e.key),
      ["j1"],
    ); // t=2s

    let foundJ3At = -1;
    for (let t = 3; t <= 12; t++) {
      const fired = wheel.tick();
      if (fired.some((e) => e.key === "j3")) foundJ3At = t;
    }
    assert.equal(foundJ3At, 10);
    assert.equal(wheel.size, 0);
  });

  it("throttles public IDE runs when P0 live contest queue spikes", () => {
    const bucket = new HierarchicalTokenBucket();
    const normal = bucket.consume({ actorKey: "pub:1", tier: "public_ide", p0QueueDepth: 0, nowMs: 1_000 });
    assert.equal(normal.allowed, true);

    const saturated = bucket.consume({ actorKey: "pub:2", tier: "public_ide", p0QueueDepth: 15, nowMs: 1_000 });
    assert.equal(saturated.allowed, false);

    // Contest IDE stays allowed even during P0 spikes
    const contestRun = bucket.consume({ actorKey: "team:1", tier: "contest_ide", p0QueueDepth: 15, nowMs: 1_000 });
    assert.equal(contestRun.allowed, true);
  });

  it("builds shell-safe worker join commands without leaking tokens in CLI flags", () => {
    const cmds = buildWorkerJoinCommands({
      arenaUrl: "https://arena.psutacm.com/",
      token: "pxl_wrk_secret123",
      name: "Lab 301 PC",
      pool: "reference",
      slots: 4,
    });
    assert.ok(cmds.linux.includes("PXL_WORKER_TOKEN='pxl_wrk_secret123'"));
    assert.ok(!cmds.linux.includes("--token"));
    assert.ok(cmds.linux.includes("'https://arena.psutacm.com'"));
    assert.ok(cmds.linux.includes("--pool 'reference' --slots 4"));
    assert.ok(cmds.usbLinux.includes("bash ./run-usb.sh join"));
    assert.ok(!cmds.usbLinux.includes("--token"));
    assert.ok(cmds.windowsUsb.includes("$env:PXL_WORKER_TOKEN='pxl_wrk_secret123'"));
    assert.ok(cmds.windowsUsb.includes(".\\run-usb.ps1"));
    assert.ok(!cmds.windowsUsb.includes("-Token"));
    assert.ok(cmds.usbEnv.includes("PXL_ARENAS=https://arena.psutacm.com"));
    assert.ok(cmds.usbEnv.includes("PXL_WORKER_TOKEN=pxl_wrk_secret123"));
    assert.ok(cmds.wsl2.includes("-Pool 'reference'"));
    assert.ok(cmds.docker.includes("-e PXL_WORKER_TOKEN"));
    assert.ok(cmds.docker.includes("--privileged --cgroupns=private"));
  });

  it("caps micro-batch claiming to 1 on shallow queues and scales up to 4 on deep bursts", () => {
    // Shallow queue: stay at 1 even when worker requests 4
    assert.equal(
      computeEffectiveClaimBatchSize({
        requestedMaxJobs: 4,
        freeWorkerSlots: 8,
        candidateCount: 10,
        totalOnlineFreeSlots: 12,
      }),
      1,
    );
    // Deep burst: candidateCount >= 2 * totalOnlineFreeSlots -> allow up to 4
    assert.equal(
      computeEffectiveClaimBatchSize({
        requestedMaxJobs: 4,
        freeWorkerSlots: 8,
        candidateCount: 32,
        totalOnlineFreeSlots: 12,
      }),
      4,
    );
    // Clamped by freeWorkerSlots
    assert.equal(
      computeEffectiveClaimBatchSize({
        requestedMaxJobs: 4,
        freeWorkerSlots: 2,
        candidateCount: 32,
        totalOnlineFreeSlots: 4,
      }),
      2,
    );
    // Backward-compatible default (requestedMaxJobs omitted -> 1)
    assert.equal(
      computeEffectiveClaimBatchSize({
        freeWorkerSlots: 8,
        candidateCount: 32,
        totalOnlineFreeSlots: 4,
      }),
      1,
    );
    // Large fleet (>16 free slots): full 32-row snapshot still activates micro-batching
    assert.equal(
      computeEffectiveClaimBatchSize({
        requestedMaxJobs: 4,
        freeWorkerSlots: 8,
        candidateCount: 32,
        totalOnlineFreeSlots: 40,
        candidateLimit: 32,
      }),
      4,
    );

    // countEligibleFleetFreeSlots excludes idle ide workers and other-contest workers for official jobs
    const fleet = [
      { pool: "official" as const, scopedContestId: "c1", freeSlots: 4 },
      { pool: "official" as const, scopedContestId: "c2", freeSlots: 8 },
      { pool: "reference" as const, scopedContestId: null, freeSlots: 2 },
      { pool: "ide" as const, scopedContestId: null, freeSlots: 16 },
    ];
    assert.equal(countEligibleFleetFreeSlots(fleet, "official", "c1"), 6); // 4 (c1 official) + 2 (global ref)
    assert.equal(countEligibleFleetFreeSlots(fleet, "reference", "c1"), 2); // only global ref
    assert.equal(countEligibleFleetFreeSlots(fleet, "ide", null), 18); // global ref (2) + global ide (16), excludes c1/c2 scoped
  });
});
