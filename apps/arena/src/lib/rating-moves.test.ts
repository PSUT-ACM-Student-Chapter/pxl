import assert from "node:assert/strict";
import { test } from "node:test";
import { rankIndex, rankName, roundMoves, signed } from "./rating-moves";
import { SHEET_PROBLEMS, SHEET_RATINGS, TLE_SHEET } from "./tle-sheet";

test("ratings map to Codeforces ranks at the exact thresholds", () => {
  assert.equal(rankName(rankIndex(0)), "Newbie");
  assert.equal(rankName(rankIndex(1199)), "Newbie");
  assert.equal(rankName(rankIndex(1200)), "Pupil");
  assert.equal(rankName(rankIndex(1899)), "Expert");
  assert.equal(rankName(rankIndex(1900)), "Candidate Master");
  assert.equal(rankName(rankIndex(2300)), "International Master");
  assert.equal(rankName(rankIndex(3800)), "Legendary Grandmaster");
  assert.equal(rankName(rankIndex(null)), "Unrated");
});

test("a round's deltas, promotions and drops", () => {
  const r = roundMoves([
    { handle: "steady", rank: 900, oldRating: 1300, newRating: 1310, first: false },
    { handle: "up", rank: 120, oldRating: 1350, newRating: 1452, first: false },
    { handle: "down", rank: 4000, oldRating: 1610, newRating: 1580, first: false },
    { handle: "rookie", rank: 2000, oldRating: 0, newRating: 400, first: true },
    { handle: "flat", rank: 1500, oldRating: 1500, newRating: 1500, first: false },
  ]);
  assert.deepEqual(r.deltas.map((d) => d.handle), ["rookie", "up", "steady", "flat", "down"]);
  assert.deepEqual(r.promotions.map((m) => `${m.handle}:${m.from}→${m.to}`), ["up:Pupil→Specialist", "rookie:Unrated→Newbie"]);
  assert.deepEqual(r.drops.map((m) => `${m.handle}:${m.from}→${m.to}`), ["down:Expert→Specialist"]);
  assert.equal(r.gained, 3);
  assert.equal(r.lost, 1);
  assert.equal(signed(5), "+5");
  assert.equal(signed(-5), "-5");
  assert.equal(signed(0), "±0");
});

test("the CP-31 sheet: 31 distinct problems at each rating from 800 to 1900", () => {
  assert.deepEqual(SHEET_RATINGS, [800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900]);
  for (const r of SHEET_RATINGS) assert.equal(TLE_SHEET[r].length, 31, `${r}`);
  assert.equal(new Set(SHEET_PROBLEMS.map((p) => p.key)).size, SHEET_PROBLEMS.length);
  for (const p of SHEET_PROBLEMS) assert.match(p.key, /^\d+-[A-Z]\d?$/);
});
