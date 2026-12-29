import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clearWorkerWarmth,
  getWorkerWarmth,
  normalizeWorkerWarmthInput,
  recordWorkerWarmth,
  resetWorkerWarmthRegistryForTests,
} from "./icpc-worker-warmth";

describe("icpc-worker-warmth", () => {
  it("normalizes, stores, expires, and clears worker warmth telemetry safely", () => {
    resetWorkerWarmthRegistryForTests();
    const t0 = 1_700_000_000_000;

    const saved = recordWorkerWarmth(
      "wrk-lab-1",
      {
        warmProblemCount: 13,
        totalProblems: 13,
        checkersReady: 4,
        checkersTotal: 4,
        pchReady: true,
        casUsedMb: 1420,
        casMaxMb: 8192,
      },
      t0,
    );
    assert.ok(saved);
    assert.equal(saved.prewarmState, "ready");
    assert.equal(saved.pchReady, true);

    assert.deepEqual(getWorkerWarmth("wrk-lab-1", t0 + 60_000), saved);
    // Stale after 5 min TTL
    assert.equal(getWorkerWarmth("wrk-lab-1", t0 + 6 * 60_000), null);

    recordWorkerWarmth("wrk-lab-2", { warmProblemCount: 2, totalProblems: 13, prewarmState: "warming" }, t0);
    assert.equal(getWorkerWarmth("wrk-lab-2", t0 + 1000)?.prewarmState, "warming");
    clearWorkerWarmth("wrk-lab-2");
    assert.equal(getWorkerWarmth("wrk-lab-2", t0 + 1000), null);
  });

  it("clamps negative and oversized numbers", () => {
    const norm = normalizeWorkerWarmthInput({
      warmProblemCount: -5,
      totalProblems: 9999,
      checkersReady: -1,
      checkersTotal: 500,
      casUsedMb: -10,
      casMaxMb: 999_999_999,
    });
    assert.ok(norm);
    assert.equal(norm.warmProblemCount, 0);
    assert.equal(norm.totalProblems, 256);
    assert.equal(norm.checkersReady, 0);
    assert.equal(norm.checkersTotal, 256);
    assert.equal(norm.casUsedMb, 0);
    assert.equal(norm.casMaxMb, 1_048_576);
  });
});
