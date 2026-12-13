import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectNewScoreboardSolves, extractRecentSolves, type TickerRowInput } from "./icpc-ticker";

const problems = [
  { letter: "A", balloonColor: "#EF4444" },
  { letter: "B", balloonColor: "#3B82F6" },
];

const rows: TickerRowInput[] = [
  {
    teamId: "t1",
    teamName: "Alpha",
    problems: [
      { letter: "A", solved: true, time: 12, firstToSolve: true },
      { letter: "B", solved: true, time: 45, firstToSolve: false },
    ],
  },
  {
    teamId: "t2",
    teamName: "Beta",
    problems: [
      { letter: "A", solved: true, time: 45, firstToSolve: false },
      { letter: "B", solved: false, time: null, firstToSolve: false },
    ],
  },
];

describe("icpc-ticker", () => {
  it("sorts recent solves newest first and prioritizes fresh keys", () => {
    const items = extractRecentSolves(rows, problems, new Set(["t1:A"]), 10);
    assert.equal(items.length, 3);
    // Fresh key comes first even if earlier minute
    assert.equal(items[0].key, "t1:A");
    assert.equal(items[0].isNew, true);
    assert.equal(items[0].balloonColor, "#EF4444");
    // Remaining sorted by time DESC, then letter ASC
    assert.equal(items[1].key, "t2:A");
    assert.equal(items[2].key, "t1:B");
  });

  it("respects the limit parameter", () => {
    const items = extractRecentSolves(rows, problems, new Set(), 2);
    assert.equal(items.length, 2);
  });

  it("detects newly solved team:letter keys since last snapshot", () => {
    const known = new Set(["t1:A", "t2:A"]);
    const fresh = detectNewScoreboardSolves(known, rows);
    assert.deepEqual(fresh, ["t1:B"]);
  });
});
