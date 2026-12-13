import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeJudgeBacklog,
  formatWaitDuration,
  judgeVerdictBadgeClass,
  manualVerdictButtonClass,
} from "./icpc-judge-alerts";

describe("computeJudgeBacklog", () => {
  const now = Date.parse("2026-12-12T12:10:00Z");

  it("stays quiet when queue is small and fresh", () => {
    const res = computeJudgeBacklog({
      awaitingReview: [{ id: "s1", time: "2026-12-12T12:09:30Z" }],
      unclaimedClars: [{ id: "c1", time: "2026-12-12T12:09:45Z" }],
      nowMs: now,
    });
    assert.equal(res.totalCount, 2);
    assert.equal(res.isBulkAlert, false);
    assert.equal(res.isStaleAlert, false);
    assert.equal(res.shouldAlert, false);
    assert.equal(res.oldestSubmissionId, "s1");
  });

  it("triggers bulk alert when combined queue hits threshold and identifies oldest submission", () => {
    const res = computeJudgeBacklog({
      awaitingReview: [
        { id: "s-newer", time: "2026-12-12T12:09:50Z" },
        { id: "s-oldest", time: "2026-12-12T12:09:10Z" },
        { id: "s-mid", time: "2026-12-12T12:09:30Z" },
      ],
      unclaimedClars: [
        { id: "c1", time: "2026-12-12T12:09:40Z" },
        { id: "c2", time: "2026-12-12T12:09:55Z" },
      ],
      nowMs: now,
    });
    assert.equal(res.totalCount, 5);
    assert.equal(res.isBulkAlert, true);
    assert.equal(res.shouldAlert, true);
    assert.equal(res.oldestSubmissionId, "s-oldest");
  });

  it("triggers stale alert when even 1 item has waited >= 2 minutes", () => {
    const res = computeJudgeBacklog({
      awaitingReview: [{ id: "s1", time: "2026-12-12T12:07:00Z" }],
      unclaimedClars: [],
      nowMs: now,
    });
    assert.equal(res.isBulkAlert, false);
    assert.equal(res.isStaleAlert, true);
    assert.equal(res.shouldAlert, true);
    assert.equal(formatWaitDuration(res.oldestWaitMs), "3m 0s");
  });
});

describe("judge verdict semantic colors", () => {
  it("assigns distinct colors to AC, WA, TLE, RTE, and PENDING", () => {
    const ac = judgeVerdictBadgeClass("AC");
    const wa = judgeVerdictBadgeClass("WA");
    const tle = judgeVerdictBadgeClass("TLE");
    const rte = judgeVerdictBadgeClass("RTE");
    const pending = judgeVerdictBadgeClass("AWAITING_REVIEW");

    assert.ok(ac.includes("emerald"));
    assert.ok(wa.includes("rose"));
    assert.ok(tle.includes("amber"));
    assert.ok(rte.includes("fuchsia"));
    assert.ok(pending.includes("violet"));

    assert.ok(manualVerdictButtonClass("AC", true).includes("bg-emerald-600"));
    assert.ok(manualVerdictButtonClass("WA", true).includes("bg-rose-600"));
    assert.ok(manualVerdictButtonClass("TLE", false).includes("amber"));
  });
});
