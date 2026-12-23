import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  orderCasesBySmithRule,
  parseCanonicalOrderIds,
  SmithRuleKillerTracker,
} from "./icpc-killer-tests";

describe("Smith's Rule killer-test priority ordering (Max-Heap + EWMA)", () => {
  const cases = [
    { group: "sample", ordinal: 2, name: "sample-2" },
    { group: "sample", ordinal: 1, name: "sample-1" },
    { group: "secret", ordinal: 1, name: "secret-01" },
    { group: "secret", ordinal: 2, name: "secret-02-slow-killer" },
    { group: "secret", ordinal: 3, name: "secret-03-fast-killer" },
    { group: "secret", ordinal: 4, name: "secret-04-pass" },
  ];

  it("keeps samples first and prioritizes fast high-kill-rate tests over slow killers", () => {
    const tracker = new SmithRuleKillerTracker();
    // secret-02 kills 50% of runs but takes 1000ms -> ratio 0.0005
    tracker.recordOutcome("p1", "secret-02-slow-killer", true, 1000);
    tracker.recordOutcome("p1", "secret-02-slow-killer", false, 1000);
    // secret-03 kills 50% of runs and takes only 10ms -> ratio 0.05 (100x better!)
    tracker.recordOutcome("p1", "secret-03-fast-killer", true, 10);
    tracker.recordOutcome("p1", "secret-03-fast-killer", false, 10);
    // secret-04 never kills
    tracker.recordOutcome("p1", "secret-04-pass", false, 5);

    const ordered = orderCasesBySmithRule("p1", cases, tracker);
    assert.deepEqual(
      ordered.map((c) => c.name),
      [
        "sample-1",
        "sample-2",
        "secret-03-fast-killer",
        "secret-02-slow-killer",
        "secret-01",
        "secret-04-pass",
      ],
    );
  });

  it("preserves exact canonical order when canonicalOnly toggle is enabled", () => {
    const tracker = new SmithRuleKillerTracker();
    tracker.recordOutcome("p1", "secret-03-fast-killer", true, 5);

    const ordered = orderCasesBySmithRule("p1", cases, tracker, { canonicalOnly: true });
    assert.deepEqual(
      ordered.map((c) => c.name),
      [
        "sample-1",
        "sample-2",
        "secret-01",
        "secret-02-slow-killer",
        "secret-03-fast-killer",
        "secret-04-pass",
      ],
    );
  });

  it("parses canonical order KV JSON safely", () => {
    assert.deepEqual([...parseCanonicalOrderIds('["p-1","p-2"]')], ["p-1", "p-2"]);
    assert.equal(parseCanonicalOrderIds("invalid-json").size, 0);
    assert.equal(parseCanonicalOrderIds(null).size, 0);
  });
});
