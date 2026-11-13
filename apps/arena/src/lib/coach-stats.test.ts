import assert from "node:assert/strict";
import test from "node:test";
import { wouldCycle } from "./coach-stats";

test("wouldCycle: no coaching yourself or anyone above you", () => {
  // a coaches b, b coaches c.
  const coachOf = new Map([
    ["b", "a"],
    ["c", "b"],
  ]);
  assert.equal(wouldCycle(coachOf, "a", "a"), true);
  assert.equal(wouldCycle(coachOf, "c", "b"), true);
  assert.equal(wouldCycle(coachOf, "c", "a"), true);
  assert.equal(wouldCycle(coachOf, "a", "c"), false);
  assert.equal(wouldCycle(coachOf, "c", "d"), false);
  assert.equal(wouldCycle(coachOf, "d", "a"), false);
});

test("wouldCycle: stops on a loop already in the data", () => {
  const coachOf = new Map([
    ["x", "y"],
    ["y", "x"],
  ]);
  assert.equal(wouldCycle(coachOf, "x", "z"), false);
});
