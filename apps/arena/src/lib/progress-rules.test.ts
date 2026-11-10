import assert from "node:assert/strict";
import test from "node:test";
import { progress, ratingStatus, struggled, tagStatus, windowed } from "./progress-rules";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n));
const solves = (rating: number, solo: number, help: number, tags: string[] = ["dp"]) => [
  ...Array.from({ length: solo }, (_, i) => ({ rating, tags, help: null, solvedAt: day(i) })),
  ...Array.from({ length: help }, (_, i) => ({ rating, tags, help: true, solvedAt: day(100 + i) })),
];

test("rating status thresholds", () => {
  assert.equal(ratingStatus(9, 9), "calibrating");
  assert.equal(ratingStatus(8, 10), "ready");
  assert.equal(ratingStatus(7, 10), "consolidate");
  assert.equal(ratingStatus(6, 10), "consolidate");
  assert.equal(ratingStatus(5, 10), "review");
});

test("tag status thresholds", () => {
  assert.equal(tagStatus(2, 2), "more-data");
  assert.equal(tagStatus(4, 5), "strong");
  assert.equal(tagStatus(3, 5), "practice");
  assert.equal(tagStatus(1, 3), "critical");
});

test("only the newest 20 per rating count", () => {
  // 30 old solo solves, then 10 recent ones with help: the window is 10 solo + 10 help.
  const w = windowed(solves(1400, 30, 10)).get(1400)!;
  assert.equal(w.length, 20);
  assert.equal(w.filter((s) => s.help).length, 10);
});

test("ready for the rating above the highest ready one", () => {
  const p = progress([...solves(1200, 20, 0), ...solves(1300, 17, 3), ...solves(1400, 5, 5)]);
  assert.equal(p.readyFor, 1400);
  assert.deepEqual(p.ratings.map((r) => r.status), ["ready", "ready", "review"]);
  assert.equal(p.marked, 8);
  assert.equal(progress(solves(1400, 3, 0)).readyFor, null);
});

test("weakest topics first, special tags ignored", () => {
  const p = progress([...solves(1400, 2, 4, ["dp", "*special"]), ...solves(1300, 5, 0, ["greedy"])]);
  assert.deepEqual(p.weakness.map((w) => [w.tag, w.status]), [["dp", "critical"], ["greedy", "strong"]]);
});

test("struggles: 3+ wrong tries or 2+ days", () => {
  assert.equal(struggled(null, day(0)), false);
  assert.equal(struggled({ wrong: 3, firstAt: day(0) }, day(0)), true);
  assert.equal(struggled({ wrong: 1, firstAt: day(0) }, day(2)), true);
  assert.equal(struggled({ wrong: 2, firstAt: day(0) }, day(1)), false);
});
