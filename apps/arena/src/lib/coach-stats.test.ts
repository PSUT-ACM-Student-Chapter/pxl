import assert from "node:assert/strict";
import test from "node:test";
import { treeRoots, weakTopics, wouldCycle } from "./coach-stats";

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

test("weakTopics: the worst critical or practice topics, at most 3", () => {
  const at = new Date("2026-01-01");
  const solves = (tag: string, solo: number, helped: number) => [
    ...Array.from({ length: solo }, () => ({ rating: 1200, tags: [tag], help: false, solvedAt: at })),
    ...Array.from({ length: helped }, () => ({ rating: 1300, tags: [tag], help: true, solvedAt: at })),
  ];
  const list = [...solves("dp", 1, 4), ...solves("graphs", 2, 2), ...solves("math", 5, 0), ...solves("trees", 3, 2), ...solves("greedy", 0, 2), ...solves("strings", 2, 3)];
  // greedy has too few to judge; math is strong.
  assert.deepEqual(weakTopics(list), ["dp", "strings", "graphs"]);
  assert.deepEqual(weakTopics([]), []);
});

test("treeRoots: coaches nobody coaches, with their trainees below", () => {
  const pairs = [
    { coachId: "a", traineeId: "b" },
    { coachId: "b", traineeId: "c" },
    { coachId: "x", traineeId: "y" },
  ];
  const { roots, trainees } = treeRoots(pairs);
  assert.deepEqual(roots, ["a", "x"]);
  assert.deepEqual(trainees.get("a"), ["b"]);
  assert.deepEqual(trainees.get("b"), ["c"]);
  assert.equal(trainees.get("c"), undefined);
});
