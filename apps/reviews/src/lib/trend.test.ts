// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { lectureTrend } from "./trend";

const p = (value: number | null, reviews = 10) => ({ value, reviews });

test("fewer than 4 rated lectures is too early to call", () => {
  assert.equal(lectureTrend([p(3), p(4), p(5)]).verdict, "new");
  assert.equal(lectureTrend([p(3), p(4), p(5), p(null, 0)]).verdict, "new");
});

test("rising averages read as improving", () => {
  const t = lectureTrend([p(3), p(3.2), p(3.9), p(4.2)]);
  assert.equal(t.verdict, "improving");
  assert.equal(t.window, 2);
  assert.equal(t.first, 3.1);
  assert.equal(t.latest, 4.05);
});

test("small wobbles are steady, real drops are dipping", () => {
  assert.equal(lectureTrend([p(4), p(4.1), p(3.95), p(4.05)]).verdict, "steady");
  assert.equal(lectureTrend([p(4.5), p(4.4), p(3.9), p(3.8)]).verdict, "dipping");
});

test("compares at most 3 lectures at each end, weighted by review count", () => {
  const t = lectureTrend([p(2, 1), p(4, 9), p(4), p(4), p(4), p(4), p(4), p(4)]);
  assert.equal(t.window, 3);
  assert.equal(t.first, 3.9); // (2*1 + 4*9 + 4*10) / 20
  assert.equal(t.latest, 4);
  assert.equal(t.verdict, "steady");
});
