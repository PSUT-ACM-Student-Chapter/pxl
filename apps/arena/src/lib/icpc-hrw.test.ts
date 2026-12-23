import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hrwScore, pickHrwPreferredWorker, rankWorkersByHrw } from "./icpc-hrw";
import { pickBestCandidateJob } from "./icpc-worker-policy";

describe("Rendezvous Hashing (HRW) worker affinity", () => {
  it("picks the same preferred worker regardless of input array permutation", () => {
    const workers = ["wrk-lab-01", "wrk-lab-02", "wrk-lab-03", "wrk-cloud-01", "wrk-cloud-02"];
    const reversed = [...workers].reverse();
    const rotated = [...workers.slice(2), ...workers.slice(0, 2)];

    for (let p = 0; p < 25; p++) {
      const manifest = `${p.toString(16).padStart(2, "0")}${"a".repeat(62)}`;
      const w1 = pickHrwPreferredWorker(manifest, workers);
      const w2 = pickHrwPreferredWorker(manifest, reversed);
      const w3 = pickHrwPreferredWorker(manifest, rotated);
      assert.ok(w1);
      assert.equal(w1, w2);
      assert.equal(w1, w3);
    }
  });

  it("remaps only ~1/N keys when one worker joins or leaves (minimal disruption)", () => {
    const baseWorkers = ["wrk-1", "wrk-2", "wrk-3", "wrk-4", "wrk-5"];
    const afterFailure = ["wrk-1", "wrk-2", "wrk-3", "wrk-4"]; // wrk-5 crashed
    const totalKeys = 200;
    let moved = 0;

    for (let i = 0; i < totalKeys; i++) {
      const key = `problem-manifest-${i.toString().padStart(4, "0")}`;
      const before = pickHrwPreferredWorker(key, baseWorkers);
      const after = pickHrwPreferredWorker(key, afterFailure);
      if (before !== after) {
        // ONLY keys previously owned by wrk-5 should ever move!
        assert.equal(before, "wrk-5");
        moved++;
      }
    }
    // Expect roughly 20% (40/200) to move, certainly within 10%..35%
    assert.ok(moved >= 20 && moved <= 70, `expected ~40 moved keys, got ${moved}`);
  });

  it("distributes problems reasonably evenly across identical worker names", () => {
    const workers = ["wrk-01", "wrk-02", "wrk-03", "wrk-04"];
    const counts = new Map<string, number>();
    for (let i = 0; i < 400; i++) {
      const w = pickHrwPreferredWorker(`manifest-${i}`, workers)!;
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    for (const w of workers) {
      const c = counts.get(w) ?? 0;
      assert.ok(c >= 70 && c <= 130, `worker ${w} got skewed count ${c}`);
    }
  });

  it("ranks workers deterministically and avoids score collisions on prefix-similar IDs", () => {
    const s1 = hrwScore("wrk-1", "ab");
    const s2 = hrwScore("wrk-1a", "b");
    assert.notEqual(s1, s2);

    const ranked = rankWorkersByHrw("manifest-x", ["wrk-c", "wrk-a", "wrk-b", "wrk-a"]);
    assert.equal(ranked.length, 3);
    assert.equal(ranked[0], pickHrwPreferredWorker("manifest-x", ["wrk-a", "wrk-b", "wrk-c"]));
    assert.equal(pickHrwPreferredWorker("manifest-x", []), null);
  });

  it("routes jobs to HRW-preferred free worker and immediately steals under burst load", () => {
    const workers = ["wrk-alpha", "wrk-beta", "wrk-gamma"];
    const manifestA = "a".repeat(64);
    const manifestB = "b".repeat(64);

    // Find two manifests with distinct HRW owners among `workers`
    let mAlpha = manifestA;
    let mBeta = manifestB;
    for (let i = 0; i < 100; i++) {
      const cand = i.toString(16).padStart(64, "0");
      const owner = pickHrwPreferredWorker(cand, workers);
      if (owner === "wrk-alpha") mAlpha = cand;
      if (owner === "wrk-beta") mBeta = cand;
      if (
        pickHrwPreferredWorker(mAlpha, workers) === "wrk-alpha" &&
        pickHrwPreferredWorker(mBeta, workers) === "wrk-beta"
      ) {
        break;
      }
    }
    assert.equal(pickHrwPreferredWorker(mAlpha, workers), "wrk-alpha");
    assert.equal(pickHrwPreferredWorker(mBeta, workers), "wrk-beta");

    const jobs = [
      { id: "job-beta-older", priority: 0, teamId: "t1", manifestSha256: mBeta, createdAtMs: 1000 },
      { id: "job-alpha-newer", priority: 0, teamId: "t2", manifestSha256: mAlpha, createdAtMs: 2000 },
    ];

    // Both workers free: wrk-alpha prefers its HRW-owned job even though job-beta is slightly older
    const pickedForAlpha = pickBestCandidateJob(jobs, {
      teamInFlightCounts: new Map(),
      warmManifests: new Set([mAlpha, mBeta]),
      claimingWorkerId: "wrk-alpha",
      freeOnlineWorkerIds: workers,
    });
    assert.equal(pickedForAlpha?.id, "job-alpha-newer");

    // Work-stealing: if ONLY job-beta is in queue and wrk-alpha is idle, wrk-alpha steals it immediately!
    const stolenByAlpha = pickBestCandidateJob([jobs[0]!], {
      teamInFlightCounts: new Map(),
      warmManifests: new Set(),
      claimingWorkerId: "wrk-alpha",
      freeOnlineWorkerIds: workers,
    });
    assert.equal(stolenByAlpha?.id, "job-beta-older");

    // Priority still strictly preempts HRW affinity (P0 beats P1 always)
    const p0vsP1 = pickBestCandidateJob(
      [
        { id: "job-p1-owned", priority: 1, teamId: "t1", manifestSha256: mAlpha, createdAtMs: 1000 },
        { id: "job-p0-foreign", priority: 0, teamId: "t2", manifestSha256: mBeta, createdAtMs: 2000 },
      ],
      {
        teamInFlightCounts: new Map(),
        warmManifests: new Set([mAlpha]),
        claimingWorkerId: "wrk-alpha",
        freeOnlineWorkerIds: workers,
      },
    );
    assert.equal(p0vsP1?.id, "job-p0-foreign");

    // Reference-only job must NEVER be demoted by official workers in the HRW ring!
    const refOnly = pickBestCandidateJob(
      [
        {
          id: "job-official",
          priority: 0,
          teamId: "t1",
          manifestSha256: mAlpha,
          createdAtMs: 1000,
          requiredPool: "official",
          contestId: "c1",
        },
        {
          id: "job-ref-verify",
          priority: 0,
          teamId: "t2",
          manifestSha256: mBeta,
          createdAtMs: 1000,
          requiredPool: "reference",
          contestId: "c1",
        },
      ],
      {
        teamInFlightCounts: new Map(),
        warmManifests: new Set([mBeta]),
        claimingWorkerId: "wrk-ref-1",
        freeOnlineWorkers: [
          { id: "wrk-ref-1", pool: "reference", scopedContestId: null },
          { id: "wrk-off-1", pool: "official", scopedContestId: null },
          { id: "wrk-off-2", pool: "official", scopedContestId: null },
          { id: "wrk-off-3", pool: "official", scopedContestId: null },
        ],
      },
    );
    assert.equal(refOnly?.id, "job-ref-verify");
  });
});

