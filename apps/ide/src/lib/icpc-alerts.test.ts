import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectNewJudgeClarifications, detectVerdictTransitions } from "./icpc-alerts";
import type { IcpcClarificationItem, IcpcSubmissionInfo } from "./icpc-cockpit";

const sub = (id: string, letter: string, verdict: string, ms: number | null = 42): IcpcSubmissionInfo => ({
  id,
  problemId: `p-${letter}`,
  problemLetter: letter,
  language: "cpp",
  verdict,
  maxRunTimeMs: ms,
  contestTime: "0:12:00",
  time: "2026-12-10T10:12:00Z",
});

describe("icpc-alerts", () => {
  it("flags first AC with isFirstAc=true and balloonColor, and skips unchanged verdicts", () => {
    const colors = new Map([["A", "#EF4444"], ["B", "#3B82F6"]]);
    const prev = [sub("1", "A", "PENDING", null), sub("2", "B", "WA", 120)];
    const next = [sub("1", "A", "AC", 55), sub("2", "B", "WA", 120), sub("3", "B", "TLE", 2000)];

    const events = detectVerdictTransitions(prev, next, colors);
    assert.equal(events.length, 2);
    assert.equal(events[0].kind, "ac");
    assert.equal(events[0].isFirstAc, true);
    assert.equal(events[0].balloonColor, "#EF4444");
    assert.equal(events[1].kind, "wrong");
    assert.match(events[1].title, /Problem B — TLE/);

    // Second AC on already-solved A should NOT trigger isFirstAc
    const next2 = [...next, sub("4", "A", "AC", 40)];
    const events2 = detectVerdictTransitions(next, next2, colors);
    assert.equal(events2.length, 1);
    assert.equal(events2[0].isFirstAc, false);
  });

  it("detects new judge broadcasts and replies while ignoring team questions", () => {
    const clars: IcpcClarificationItem[] = [
      { id: "c1", fromJudge: false, isBroadcast: false, problemLetter: "A", text: "My Q", contestTime: "0:05:00", time: "", replyToId: null },
      { id: "c2", fromJudge: true, isBroadcast: true, problemLetter: "C", text: "N <= 2e5", contestTime: "0:06:00", time: "", replyToId: null },
      { id: "c3", fromJudge: true, isBroadcast: false, problemLetter: "A", text: "Read carefully", contestTime: "0:07:00", time: "", replyToId: null },
    ];
    const events = detectNewJudgeClarifications(new Set(["c3"]), clars);
    assert.equal(events.length, 1);
    assert.equal(events[0].id, "clar:c2");
    assert.match(events[0].title, /Judge Broadcast/);
  });
});
