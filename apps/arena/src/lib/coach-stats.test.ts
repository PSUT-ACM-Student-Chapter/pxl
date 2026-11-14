import assert from "node:assert/strict";
import test from "node:test";
import { assignmentState, assignmentSummary, goalProgress, parseProblem, treeRoots, weakTopics, wouldCycle } from "./coach-stats";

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

test("parseProblem: IDs and problemset, contest and gym links", () => {
  assert.deepEqual(parseProblem("1950A"), { key: "1950-A", contestId: 1950, index: "A", gym: false });
  assert.equal(parseProblem(" 1950 c2 ")?.key, "1950-C2");
  assert.equal(parseProblem("1950-B")?.key, "1950-B");
  assert.equal(parseProblem("1950/B")?.key, "1950-B");
  assert.equal(parseProblem("https://codeforces.com/problemset/problem/1950/D")?.key, "1950-D");
  assert.equal(parseProblem("codeforces.com/contest/1950/problem/E?locale=en")?.key, "1950-E");
  assert.equal(parseProblem("https://m1.codeforces.com/contest/1950/problem/F1")?.key, "1950-F1");
  assert.deepEqual(parseProblem("https://codeforces.com/gym/104114/problem/K"), { key: "104114-K", contestId: 104114, index: "K", gym: true });
  assert.equal(parseProblem("https://codeforces.com/contest/1950"), null);
  assert.equal(parseProblem("https://example.com/problemset/problem/1950/A"), null);
  assert.equal(parseProblem("hello"), null);
  assert.equal(parseProblem(""), null);
});

test("assignmentState: done once solved (even before it was assigned), else overdue past the due time", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const past = new Date("2026-11-10T00:00:00Z");
  const later = new Date("2026-11-20T00:00:00Z");
  assert.equal(assignmentState({ dueAt: null, solvedAt: new Date("2025-01-01") }, now), "done");
  assert.equal(assignmentState({ dueAt: past, solvedAt: new Date("2026-11-12") }, now), "done");
  assert.equal(assignmentState({ dueAt: past, solvedAt: null }, now), "overdue");
  assert.equal(assignmentState({ dueAt: later, solvedAt: null }, now), "open");
  assert.equal(assignmentState({ dueAt: null, solvedAt: null }, now), "open");
});

test("assignmentSummary: counts each state", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  const list = [
    { dueAt: null, solvedAt: now },
    { dueAt: new Date("2026-11-01"), solvedAt: null },
    { dueAt: null, solvedAt: null },
    { dueAt: null, solvedAt: null },
  ];
  assert.deepEqual(assignmentSummary(list, now), { total: 4, done: 1, open: 2, overdue: 1 });
  assert.deepEqual(assignmentSummary([], now), { total: 0, done: 0, open: 0, overdue: 0 });
});

test("goalProgress: rating from the rating when it was set, solves since then, custom ticked by hand", () => {
  const none = { ratingThen: null, ratingNow: null, solvesSince: 0 };
  const rating = { kind: "rating" as const, target: 1600, doneAt: null };
  assert.deepEqual(goalProgress(rating, { ratingThen: 1200, ratingNow: 1400, solvesSince: 0 }), { done: false, from: 1200, now: 1400, target: 1600, fraction: 0.5 });
  assert.deepEqual(goalProgress(rating, { ratingThen: 1200, ratingNow: 1100, solvesSince: 0 }).fraction, 0, "a drop isn't negative");
  assert.equal(goalProgress(rating, { ratingThen: 1200, ratingNow: 1650, solvesSince: 0 }).done, true);
  assert.equal(goalProgress(rating, { ratingThen: 1200, ratingNow: 1650, solvesSince: 0 }).fraction, 1);
  assert.deepEqual(goalProgress(rating, { ratingThen: null, ratingNow: 1300, solvesSince: 0 }).from, 1300, "no history: from today's rating");
  assert.deepEqual(goalProgress(rating, none), { done: false, from: 0, now: 0, target: 1600, fraction: 0 }, "unrated");
  assert.equal(goalProgress(rating, { ratingThen: 1700, ratingNow: 1700, solvesSince: 0 }).done, true, "already there");
  assert.equal(goalProgress(rating, { ratingThen: 1700, ratingNow: 1500, solvesSince: 0 }).fraction, 0, "set above the target, then dropped below it");

  const solves = { kind: "solves" as const, target: 20, doneAt: null };
  assert.deepEqual(goalProgress(solves, { ...none, solvesSince: 5 }), { done: false, from: 0, now: 5, target: 20, fraction: 0.25 });
  assert.equal(goalProgress(solves, { ...none, solvesSince: 25 }).done, true);

  assert.equal(goalProgress({ kind: "custom", target: null, doneAt: null }, none).done, false);
  assert.deepEqual(goalProgress({ kind: "custom", target: null, doneAt: new Date() }, none), { done: true, from: 0, now: 1, target: 1, fraction: 1 });
});
