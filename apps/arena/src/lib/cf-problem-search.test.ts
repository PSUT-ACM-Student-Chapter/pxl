import assert from "node:assert/strict";
import test from "node:test";
import { buildProblemSearchIndex, matchSyncedProblems } from "./cf-problem-search-core";

const SAMPLE = buildProblemSearchIndex([
  { key: "2000-A", name: "Primary Task", rating: 800, contestId: 2000 },
  { key: "2000-B", name: "Seating in a Bus", rating: 800, contestId: 2000 },
  { key: "1950-A1", name: "Stair Easy", rating: 1000, contestId: 1950 },
  { key: "1950-A2", name: "Stair Hard", rating: 1400, contestId: 1950 },
  { key: "1800-G", name: "Symmetree", rating: 2000, contestId: 1800 },
  { key: "4-A", name: "Watermelon", rating: 800, contestId: 4 },
]);

test("matchSyncedProblems handles exact hits, sub-version fallthrough, contestId precedence, and group URLs", () => {
  // Exact problem key match
  const exact = matchSyncedProblems(SAMPLE.rows, SAMPLE.byKey, "4A");
  assert.deepEqual(exact.map((p) => p.key), ["4-A"]);

  // Exact key miss falls through to prefix match so A1/A2 appear
  const sub = matchSyncedProblems(SAMPLE.rows, SAMPLE.byKey, "1950A");
  assert.deepEqual(sub.map((p) => p.key), ["1950-A1", "1950-A2"]);

  // Contest ID takes precedence over rating when numeric matches both ("2000")
  const num = matchSyncedProblems(SAMPLE.rows, SAMPLE.byKey, "2000");
  assert.deepEqual(num.map((p) => p.key), ["2000-A", "2000-B", "1800-G"]);

  // Name substring search
  const byName = matchSyncedProblems(SAMPLE.rows, SAMPLE.byKey, "water");
  assert.deepEqual(byName.map((p) => p.key), ["4-A"]);

  // Private group URL doesn't match synced public problemset
  const grp = matchSyncedProblems(SAMPLE.rows, SAMPLE.byKey, "https://codeforces.com/group/abc/contest/500001/problem/A");
  assert.deepEqual(grp, []);
});
