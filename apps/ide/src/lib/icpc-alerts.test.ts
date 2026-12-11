import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectNewJudgeClarifications, detectVerdictTransitions, isPendingVerdict } from "./icpc-alerts";

describe("icpc-alerts", () => {
  it("treats PENDING, QUEUED, RUNNING, and empty verdicts as pending", () => {
    assert.equal(isPendingVerdict("PENDING"), true);
    assert.equal(isPendingVerdict("QUEUED"), true);
    assert.equal(isPendingVerdict("running"), true);
    assert.equal(isPendingVerdict(""), true);
    assert.equal(isPendingVerdict("AC"), false);
    assert.equal(isPendingVerdict("WA"), false);
  });

  it("detects PENDING/QUEUED -> AC transition, flags first AC, and ignores subsequent AC on same problem", () => {
    const known = new Map<string, string>([
      ["s1", "PENDING"],
      ["s2", "QUEUED"],
    ]);
    const solved = new Set<string>();
    const next = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 42, contestTime: "00:12:00", time: "" },
      { id: "s2", problemId: "p2", problemLetter: "B", language: "cpp", verdict: "RUNNING", maxRunTimeMs: null, contestTime: "00:13:00", time: "" },
    ];
    const events = detectVerdictTransitions(known, solved, next, new Map([["A", "#EF4444"]]));
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, "ac");
    assert.equal(events[0].isFirstAc, true);
    assert.equal(events[0].balloonColor, "#EF4444");

    known.set("s1", "AC");
    solved.add("A");
    const events2 = detectVerdictTransitions(
      known,
      solved,
      [
        ...next,
        { id: "s3", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "AC", maxRunTimeMs: 30, contestTime: "00:15:00", time: "" },
      ],
      new Map([["A", "#EF4444"]]),
    );
    assert.equal(events2.length, 1);
    assert.equal(events2[0].isFirstAc, false);
  });

  it("does not re-fire alerts after an empty snapshot recovery when knownVerdicts is monotonic", () => {
    const known = new Map<string, string>([["s1", "WA"]]);
    const solved = new Set<string>();
    const same = [
      { id: "s1", problemId: "p1", problemLetter: "A", language: "cpp", verdict: "WA", maxRunTimeMs: 12, contestTime: "00:10:00", time: "" },
    ];
    assert.equal(detectVerdictTransitions(known, solved, [], new Map()).length, 0);
    assert.equal(detectVerdictTransitions(known, solved, same, new Map()).length, 0);
  });

  it("detects new judge broadcasts and replies while ignoring team questions", () => {
    const prev = new Set(["c1"]);
    const next = [
      { id: "c1", problemLetter: "A", text: "Old", fromJudge: true, isBroadcast: true, contestTime: "00:00:00", time: "2026-01-01T00:00:00Z", replyToId: null },
      { id: "c2", problemLetter: "B", text: "My question", fromJudge: false, isBroadcast: false, contestTime: "00:01:00", time: "2026-01-01T00:01:00Z", replyToId: null },
      { id: "c3", problemLetter: "B", text: "Read statement carefully.", fromJudge: true, isBroadcast: false, contestTime: "00:02:00", time: "2026-01-01T00:02:00Z", replyToId: "c2" },
    ];
    const events = detectNewJudgeClarifications(prev, next);
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, "clar");
    assert.ok(events[0].title.includes("Problem B"));
  });
});
