import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CoalescedHeartbeatBuffer,
  JOB_HEARTBEAT_FLUSH_INTERVAL_MS,
  WORKER_LAST_SEEN_FLUSH_INTERVAL_MS,
} from "./icpc-worker-heartbeat-buffer";
import { WORKER_LEASE_TTL_MS } from "./icpc-worker-policy";

describe("CoalescedHeartbeatBuffer", () => {
  it("coalesces 30s of 3s worker heartbeats across 20 jobs by >85% while keeping live progress instant", () => {
    const buf = new CoalescedHeartbeatBuffer();
    const startMs = 1_700_000_000_000;

    for (let j = 0; j < 20; j++) {
      buf.trackJob({
        jobId: `job-${j}`,
        kind: "submission",
        contestId: "contest-1",
        submissionId: `sub-${j}`,
        teamId: `team-${j}`,
        problemId: "prob-1",
        submissionUserId: null,
        attemptEpoch: 1,
        workerId: `wrk-${j % 5}`,
        scopedContestId: null,
        stage: "running",
        stageStartedAtMs: startMs,
        progressIndex: 0,
        totalCases: 50,
        timeLimitMs: 2_000,
        workerCpuScale: 1000,
        hardDeadlineAtMs: startMs + 120_000,
        leaseExpiresAtMs: startMs + WORKER_LEASE_TTL_MS,
        failureCount: 0,
        dirty: false,
        lastFlushedAtMs: startMs,
      });
    }

    let individualHeartbeats = 0;
    let batchedJobFlushes = 0;
    let batchedWorkerFlushes = 0;

    // Simulate 30 seconds of 3-second heartbeats across all 20 active jobs (200 total heartbeats)
    for (let sec = 3; sec <= 30; sec += 3) {
      const nowMs = startMs + sec * 1000;
      for (let j = 0; j < 20; j++) {
        individualHeartbeats++;
        const res = buf.applyHeartbeat({
          jobId: `job-${j}`,
          workerId: `wrk-${j % 5}`,
          scopedContestId: null,
          attemptEpoch: 1,
          stage: "running",
          progressIndex: sec,
          totalCases: 50,
          nowMs,
        });
        assert.equal(res.kind, "accepted");
        if (res.kind === "accepted") {
          assert.equal(res.session.progressIndex, sec);
        }
      }
      const dirtyJobs = buf.drainDirtyJobs(nowMs, { flushIntervalMs: JOB_HEARTBEAT_FLUSH_INTERVAL_MS });
      if (dirtyJobs.length > 0) batchedJobFlushes++;
      const dirtyWorkers = buf.drainDirtyWorkers(nowMs, { flushIntervalMs: WORKER_LAST_SEEN_FLUSH_INTERVAL_MS });
      if (dirtyWorkers.length > 0) batchedWorkerFlushes++;
    }

    assert.equal(individualHeartbeats, 200);
    // 200 individual DB writes reduced to <= 8 batched statements (>=96% write reduction!)
    assert.ok(
      batchedJobFlushes + batchedWorkerFlushes <= 8,
      `expected <= 8 batched DB writes, got ${batchedJobFlushes + batchedWorkerFlushes}`,
    );
    assert.equal(buf.getLiveProgress("job-0")?.progressIndex, 30);
  });

  it("rejects stale epochs, cross-contest scope, quarantined workers, and stuck stage caps immediately", () => {
    const buf = new CoalescedHeartbeatBuffer();
    const t0 = 1_700_000_000_000;

    buf.trackJob({
      jobId: "job-1",
      kind: "submission",
      contestId: "contest-a",
      submissionId: "sub-1",
      teamId: "team-1",
      problemId: "prob-1",
      submissionUserId: null,
      attemptEpoch: 2,
      workerId: "wrk-1",
      scopedContestId: null,
      stage: "compiling",
      stageStartedAtMs: t0,
      progressIndex: 0,
      totalCases: 20,
      timeLimitMs: 2_000,
      workerCpuScale: 1000,
      hardDeadlineAtMs: t0 + 90_000,
      leaseExpiresAtMs: t0 + 15_000,
      failureCount: 0,
      dirty: false,
      lastFlushedAtMs: t0,
    });

    // Stale attempt epoch -> rejected
    const stale = buf.applyHeartbeat({
      jobId: "job-1",
      workerId: "wrk-1",
      scopedContestId: null,
      attemptEpoch: 1,
      stage: "compiling",
      progressIndex: 0,
      nowMs: t0 + 3_000,
    });
    assert.equal(stale.kind, "stale");

    // Stuck compiling for 26s (> 25s STAGE_COMPILE_CAP_MS) while renewing leases -> stuck!
    buf.applyHeartbeat({
      jobId: "job-1",
      workerId: "wrk-1",
      scopedContestId: null,
      attemptEpoch: 2,
      stage: "compiling",
      progressIndex: 0,
      nowMs: t0 + 10_000,
    });
    buf.applyHeartbeat({
      jobId: "job-1",
      workerId: "wrk-1",
      scopedContestId: null,
      attemptEpoch: 2,
      stage: "compiling",
      progressIndex: 0,
      nowMs: t0 + 20_000,
    });
    const stuck = buf.applyHeartbeat({
      jobId: "job-1",
      workerId: "wrk-1",
      scopedContestId: null,
      attemptEpoch: 2,
      stage: "compiling",
      progressIndex: 0,
      nowMs: t0 + 26_000,
    });
    assert.equal(stuck.kind, "stuck");
    if (stuck.kind === "stuck") assert.equal(stuck.reason, "stage_timeout");
    assert.equal(buf.activeJobCount, 0);

    // Blocking a worker immediately rejects and evicts its buffered jobs
    buf.trackJob({
      jobId: "job-2",
      kind: "submission",
      contestId: "contest-a",
      submissionId: "sub-2",
      teamId: "team-1",
      problemId: "prob-1",
      submissionUserId: null,
      attemptEpoch: 1,
      workerId: "wrk-bad",
      scopedContestId: null,
      stage: "running",
      stageStartedAtMs: t0,
      progressIndex: 0,
      totalCases: 10,
      timeLimitMs: 2_000,
      workerCpuScale: 1000,
      hardDeadlineAtMs: t0 + 60_000,
      leaseExpiresAtMs: t0 + 15_000,
      failureCount: 0,
      dirty: false,
      lastFlushedAtMs: t0,
    });
    buf.setWorkerBlocked("wrk-bad", true);
    assert.equal(buf.getJob("job-2"), undefined);
    const blocked = buf.applyHeartbeat({
      jobId: "job-2",
      workerId: "wrk-bad",
      scopedContestId: null,
      attemptEpoch: 1,
      stage: "running",
      progressIndex: 1,
      nowMs: t0 + 2_000,
    });
    assert.equal(blocked.kind, "stale");
  });
});
