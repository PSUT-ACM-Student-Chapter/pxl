import assert from "node:assert/strict";
import { test } from "node:test";
import { rankIndex, rankName, roundMoves, signed } from "./rating-moves";
import { isSheetRating, SHEET_PROBLEMS, SHEET_RATINGS, TLE_SHEET, tleGoalTitle, tleRangeSummary, tleRangeTotal, tleRatingsInRange } from "./tle-sheet";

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

test("TLE range helpers: ratings, totals, summary slicing, and default titles", () => {
  assert.equal(isSheetRating(800), true);
  assert.equal(isSheetRating(1900), true);
  assert.equal(isSheetRating(700), false);
  assert.equal(isSheetRating(2000), false);
  assert.deepEqual(tleRatingsInRange(1000, 1200), [1000, 1100, 1200]);
  assert.equal(tleRangeTotal(1000, 1000), 31);
  assert.equal(tleRangeTotal(1000, 1200), 93);

  const levels = [
    { rating: 900, done: 31, total: 31 },
    { rating: 1000, done: 31, total: 31 },
    { rating: 1100, done: 14, total: 31 },
    { rating: 1200, done: 0, total: 31 },
    { rating: 1300, done: 2, total: 31 },
  ];
  assert.deepEqual(tleRangeSummary(levels, 1000, 1200), {
    levels: [
      { rating: 1000, done: 31, total: 31 },
      { rating: 1100, done: 14, total: 31 },
      { rating: 1200, done: 0, total: 31 },
    ],
    done: 45,
    total: 93,
  });

  assert.equal(tleGoalTitle(1000, 1000), "TLE 1000");
  assert.equal(tleGoalTitle(1000, 1200), "TLE 1000–1200");
  assert.equal(tleGoalTitle(1000, 1200, 93), "TLE 1000–1200");
  assert.equal(tleGoalTitle(1000, 1200, 30), "Solve 30 from TLE 1000–1200");
  assert.equal(tleGoalTitle(1100, 1100, 15), "Solve 15 from TLE 1100");
});
