import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatCountdownMs,
  groupIcpcClarifications,
  parseIcpcHash,
  problemVerdictMap,
  sortIdeProblems,
} from "./icpc-cockpit";

describe("parseIcpcHash", () => {
  it("extracts icpc slug and token from combined Arena hash", () => {
    const parsed = parseIcpcHash("#icpc=psut-2026&icpc-token=abc.def&arena-auth=xyz");
    assert.deepEqual(parsed, { slug: "psut-2026", token: "abc.def" });
    assert.equal(parseIcpcHash("#arena-auth=xyz"), null);
    assert.equal(parseIcpcHash("#share=something"), null);
  });
});

describe("problemVerdictMap", () => {
  it("prioritizes AC over PENDING and ATTEMPTED", () => {
    const map = problemVerdictMap([
      { problemId: "pA", verdict: "WA" },
      { problemId: "pA", verdict: "AC" },
      { problemId: "pB", verdict: "WA" },
      { problemId: "pB", verdict: "PENDING" },
      { problemId: "pC", verdict: "TLE" },
    ]);
    assert.equal(map.get("pA"), "AC");
    assert.equal(map.get("pB"), "PENDING");
    assert.equal(map.get("pC"), "ATTEMPTED");
  });
});

describe("formatCountdownMs", () => {
  it("formats HH:MM:SS and clamps negatives to 00:00:00", () => {
    assert.equal(formatCountdownMs(5 * 3600_000 + 4 * 60_000 + 9_000), "05:04:09");
    assert.equal(formatCountdownMs(-1000), "00:00:00");
  });
});

describe("groupIcpcClarifications", () => {
  it("pairs a question with its judge reply into 1 thread and keeps broadcasts standalone", () => {
    const threads = groupIcpcClarifications([
      {
        id: "q1",
        fromJudge: false,
        isBroadcast: false,
        problemLetter: "B",
        text: "Can input be empty?",
        time: "2026-05-01T10:01:00Z",
        contestTime: "0:01:00",
        replyToId: null,
      },
      {
        id: "r1",
        fromJudge: true,
        isBroadcast: false,
        problemLetter: "B",
        text: "No, N >= 1.",
        time: "2026-05-01T10:02:00Z",
        contestTime: "0:02:00",
        replyToId: "q1",
      },
      {
        id: "b1",
        fromJudge: true,
        isBroadcast: true,
        problemLetter: null,
        text: "10 minutes left!",
        time: "2026-05-01T10:10:00Z",
        contestTime: "0:10:00",
        replyToId: null,
      },
    ]);
    assert.equal(threads.length, 2);
    assert.equal(threads[0].kind, "broadcast");
    assert.equal(threads[1].kind, "question");
    assert.equal(threads[1].replies.length, 1);
    assert.equal(threads[1].replies[0].text, "No, N >= 1.");
  });
});

describe("sortIdeProblems", () => {
  it("sorts by solvedCount descending with letter tie-breaker and respects allowSolveCounts", () => {
    const list = [
      { id: "1", letter: "A", solvedCount: 4 },
      { id: "2", letter: "B", solvedCount: 15 },
      { id: "3", letter: "C", solvedCount: 15 },
      { id: "4", letter: "D", solvedCount: 0 },
    ];
    assert.deepEqual(
      sortIdeProblems(list, "solves_desc", true).map((p) => p.letter),
      ["B", "C", "A", "D"],
    );
    assert.deepEqual(
      sortIdeProblems(list, "solves_desc", false).map((p) => p.letter),
      ["A", "B", "C", "D"],
    );
  });
});
