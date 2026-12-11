import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectHubVerdictTransitions, formatHubCountdown, isHubPendingVerdict } from "./icpc-hub-alerts";

describe("icpc-hub-alerts", () => {
  it("classifies PENDING, QUEUED, RUNNING, and empty as pending", () => {
    assert.equal(isHubPendingVerdict("PENDING"), true);
    assert.equal(isHubPendingVerdict("QUEUED"), true);
    assert.equal(isHubPendingVerdict("running"), true);
    assert.equal(isHubPendingVerdict(""), true);
    assert.equal(isHubPendingVerdict("AC"), false);
  });

  it("detects transitions without re-firing on empty snapshots or repeat ACs", () => {
    const known = new Map<string, string>([["s1", "PENDING"]]);
    const solved = new Set<string>();
    const next = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 25, contestTime: "00:05:00", time: "" },
    ];
    const events = detectHubVerdictTransitions(known, solved, next, new Map([["A", "#3B82F6"]]));
    assert.equal(events.length, 1);
    assert.equal(events[0].isFirstAc, true);

    known.set("s1", "AC");
    solved.add("A");
    assert.equal(detectHubVerdictTransitions(known, solved, [], new Map()).length, 0);
    assert.equal(detectHubVerdictTransitions(known, solved, next, new Map()).length, 0);
  });

  it("formats countdown HH:MM:SS and clamps negative values", () => {
    assert.equal(formatHubCountdown(-5000), "00:00:00");
    assert.equal(formatHubCountdown(3661_000), "01:01:01");
  });
});
