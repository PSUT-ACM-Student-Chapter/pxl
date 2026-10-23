import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ammanMidnight,
  currentStreak,
  dayKey,
  decideDuel,
  elo,
  longestStreak,
  longestWeekendRun,
  monthStart,
  PENALTY_SEC,
  sideScore,
  solvePoints,
  weekStart,
} from "./scoring";

test("solve points scale with difficulty relative to the member", () => {
  assert.equal(solvePoints(1100, 1100), 10);
  assert.equal(solvePoints(1400, 1100), 20);
  assert.equal(solvePoints(800, 1100), 5);
  assert.equal(solvePoints(2200, 2200), 10);
  // Unrated members count as 800.
  assert.equal(solvePoints(800, null), 10);
  assert.equal(solvePoints(800, 0), 10);
  // Clamped.
  assert.equal(solvePoints(3500, 800), 40);
  assert.equal(solvePoints(800, 3000), 1);
  // Problems without a rating.
  assert.equal(solvePoints(undefined, 1500), 5);
});

test("Amman calendar: weeks start on Sunday midnight local time", () => {
  // Amman is UTC+3: 22:30 UTC on Saturday is already Sunday in Amman.
  const satNightUtc = new Date("2026-10-10T22:30:00Z");
  assert.equal(dayKey(satNightUtc), "2026-10-11");
  assert.equal(weekStart(satNightUtc).toISOString(), "2026-10-10T21:00:00.000Z");
  assert.equal(weekStart(new Date("2026-10-14T12:00:00Z")).toISOString(), "2026-10-10T21:00:00.000Z");
  assert.equal(monthStart(new Date("2026-10-14T12:00:00Z")).toISOString(), "2026-09-30T21:00:00.000Z");
  assert.equal(ammanMidnight("2026-01-01").toISOString(), "2025-12-31T21:00:00.000Z");
});

test("streaks", () => {
  const now = new Date("2026-10-12T12:00:00Z");
  assert.equal(currentStreak(["2026-10-12", "2026-10-11", "2026-10-10"], now), 3);
  // Nothing today yet: yesterday's streak still stands.
  assert.equal(currentStreak(["2026-10-11", "2026-10-10"], now), 2);
  assert.equal(currentStreak(["2026-10-09"], now), 0);
  assert.equal(longestStreak(["2026-01-01", "2026-01-02", "2026-01-04", "2026-01-05", "2026-01-06"]), 3);
  assert.equal(longestStreak([]), 0);
});

const start = new Date("2026-10-12T10:00:00Z");
const end = new Date("2026-10-12T11:00:00Z");
const at = (min: number) => new Date(start.getTime() + min * 60000);

test("CPC score: time plus 20 minutes per rejected attempt", () => {
  assert.equal(sideScore({ solvedAt: at(15), wrong: 2 }, start), 15 * 60 + 2 * PENALTY_SEC);
  assert.equal(sideScore({ solvedAt: null, wrong: 3 }, start), null);
});

test("duel: both solved, lower score wins even if it was later", () => {
  // A: 10 min + 2 WA = 50. B: 30 min clean = 30.
  const r = decideDuel({ solvedAt: at(10), wrong: 2 }, { solvedAt: at(30), wrong: 0 }, start, end, at(31));
  assert.deepEqual(r, { decided: true, winner: "b" });
});

test("duel: not decided while the other side can still beat the solver", () => {
  // A solved at 10 with 2 WA (=50). At minute 20 B could still finish under 50.
  const r = decideDuel({ solvedAt: at(10), wrong: 2 }, { solvedAt: null, wrong: 0 }, start, end, at(20));
  assert.deepEqual(r, { decided: false });
});

test("duel: decided early once the other side can't catch up", () => {
  // A: 10 min clean. B has 1 WA, so at minute 11 B's best is 11 + 20 > 10.
  const r = decideDuel({ solvedAt: at(10), wrong: 0 }, { solvedAt: null, wrong: 1 }, start, end, at(11));
  assert.deepEqual(r, { decided: true, winner: "a" });
});

test("duel: time up with nobody solving is a draw; exact tie is a draw", () => {
  assert.deepEqual(decideDuel({ solvedAt: null, wrong: 4 }, { solvedAt: null, wrong: 0 }, start, end, end), {
    decided: true,
    winner: "draw",
  });
  assert.deepEqual(decideDuel({ solvedAt: at(5), wrong: 0 }, { solvedAt: at(5), wrong: 0 }, start, end, at(6)), {
    decided: true,
    winner: "draw",
  });
});

test("elo is zero-sum and favours upsets", () => {
  const even = elo(1200, 1200, 1);
  assert.equal(even.a, 16);
  assert.equal(even.b, -16);
  const upset = elo(1000, 1400, 1);
  const expected = elo(1400, 1000, 1);
  assert.ok(upset.a > expected.a);
});

import { comboMultiplier, dailyNumber, dailyWindow, questGp } from "./scoring";

test("combo multiplier steps and caps", () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(comboMultiplier), [1, 1.2, 1.5, 2, 2]);
});

test("quest GP: fast, no reroll, with combo", () => {
  // At your own rating: 10 points × 1.5 = 15; within an hour ×1.5; no reroll ×1.25; combo 2 → ×1.5.
  const gp = questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 1800, rerolls: 0, comboBefore: 2 });
  assert.equal(gp.total, Math.round(15 * 1.5 * 1.25 * 1.5));
});

test("quest GP: slow and rerolled a lot", () => {
  // 3 rerolls: no bonus, penalty 1 − 0.2 = 0.8; after a day no speed bonus.
  const gp = questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 3 * 86400, rerolls: 3, comboBefore: 0 });
  assert.equal(gp.total, Math.round(15 * 0.8));
  // Penalty floors at 0.5.
  assert.equal(questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 3 * 86400, rerolls: 20, comboBefore: 0 }).rerollPenalty, 0.5);
  // First reroll is free.
  assert.equal(questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 7200, rerolls: 1, comboBefore: 0 }).rerollPenalty, 1);
});

test("daily window: the first rounds released at 08:00 Amman", () => {
  // 07:30 Amman (04:30 UTC) on the 14th still belongs to the 13th's daily.
  assert.equal(dailyWindow(new Date("2026-10-14T04:30:00Z")).day, "2026-10-13");
  // 08:00 Amman (05:00 UTC) starts the 14th's.
  const w = dailyWindow(new Date("2026-10-14T05:00:00Z"));
  assert.equal(w.day, "2026-10-14");
  assert.equal(w.start.toISOString(), "2026-10-14T05:00:00.000Z");
  assert.equal(w.end.toISOString(), "2026-10-15T05:00:00.000Z");
  assert.equal(dailyNumber("2026-10-12"), 1);
  assert.equal(dailyNumber("2026-10-23"), 12);
});

test("daily window: from 2026-10-24 rounds start at 00:00 Amman", () => {
  // The last 08:00 round (the 23rd) ends at midnight, when the 24th's starts.
  const last = dailyWindow(new Date("2026-10-23T12:00:00Z"));
  assert.equal(last.day, "2026-10-23");
  assert.equal(last.start.toISOString(), "2026-10-23T05:00:00.000Z");
  assert.equal(last.end.toISOString(), "2026-10-23T21:00:00.000Z");
  // 23:59 Amman on the 23rd is still the 23rd's; 00:00 Amman (21:00 UTC) starts the 24th's.
  assert.equal(dailyWindow(new Date("2026-10-23T20:59:00Z")).day, "2026-10-23");
  const first = dailyWindow(new Date("2026-10-23T21:00:00Z"));
  assert.equal(first.day, "2026-10-24");
  assert.equal(first.start.toISOString(), "2026-10-23T21:00:00.000Z");
  assert.equal(first.end.toISOString(), "2026-10-24T21:00:00.000Z");
  // 03:00 Amman on the 25th belongs to the 25th (no more early-morning carry-over).
  assert.equal(dailyWindow(new Date("2026-10-25T00:00:00Z")).day, "2026-10-25");
});

import { isDoubleWeek, nextMonthStart } from "./scoring";

test("double GP week = last 7 days of the month (Amman)", () => {
  assert.equal(nextMonthStart(new Date("2026-10-12T12:00:00Z")).toISOString(), "2026-10-31T21:00:00.000Z");
  assert.equal(isDoubleWeek(new Date("2026-10-24T12:00:00Z")), false);
  assert.equal(isDoubleWeek(new Date("2026-10-25T12:00:00Z")), true);
  assert.equal(isDoubleWeek(new Date("2026-10-31T20:59:00Z")), true);
  assert.equal(isDoubleWeek(new Date("2026-10-31T21:00:00Z")), false); // already November in Amman
  const normal = questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 7200, rerolls: 1, comboBefore: 0 });
  const doubled = questGp({ problemRating: 1500, ratingAtRoll: 1500, elapsedSec: 7200, rerolls: 1, comboBefore: 0, doubleWeek: true });
  assert.equal(doubled.total, normal.total * 2);
});

import { type TrainingState, trainingStep } from "./scoring";

test("training: solve climbs +100, skip drops −100", () => {
  const s = { mode: "infinite" as const, score: 0, lives: null, timeLeftSec: null, rating: 1200 };
  const a = trainingStep(s, "solved", 9999);
  assert.deepEqual([a.outcome, a.state.score, a.state.rating, a.alive], ["solved", 1, 1300, true]);
  const b = trainingStep(a.state, "skip", 10);
  assert.deepEqual([b.outcome, b.state.score, b.state.rating, b.state.lives, b.alive], ["skipped", 1, 1200, null, true]);
});

test("training: survival loses a life per skip and ends at 0", () => {
  let s: TrainingState = { mode: "survival", score: 0, lives: 3, timeLeftSec: null, rating: 800 };
  for (let i = 0; i < 2; i++) s = trainingStep(s, "skip", 1).state;
  assert.equal(s.rating, 800); // floors at 800
  const last = trainingStep(s, "skip", 1);
  assert.equal(last.state.lives, 0);
  assert.equal(last.alive, false);
});

test("training: time trial banks time, too slow costs a life", () => {
  const s = { mode: "timed15" as const, score: 0, lives: 3, timeLeftSec: 900, rating: 1500 };
  const fast = trainingStep(s, "solved", 300); // 600 left + 900 base = 1500
  assert.equal(fast.state.timeLeftSec, 1500);
  const capped = trainingStep({ ...s, timeLeftSec: 1700 }, "solved", 100); // capped at 2×900
  assert.equal(capped.state.timeLeftSec, 1800);
  const slow = trainingStep(s, "solved", 1000);
  assert.deepEqual([slow.outcome, slow.state.lives, slow.state.rating, slow.state.timeLeftSec], ["too-slow", 2, 1400, 900]);
});

import { paceCheck } from "./scoring";

test("below pace: own-history z-score with a grace minimum", () => {
  // Usually ~6 a week, 0 now: slacking.
  assert.equal(paceCheck([5, 6, 7, 6, 5, 7, 6, 6, 5, 7], 0).slacking, true);
  // Solved 2+ this week: always fine.
  assert.equal(paceCheck([5, 6, 7, 6, 5, 7, 6, 6, 5, 7], 2).slacking, false);
  // Usually ~1 a week with spread, 1 now: within normal range.
  assert.equal(paceCheck([0, 2, 1, 0, 2, 1, 1, 0, 2, 1], 1).slacking, false);
  // Perfectly steady at 3, now 1: below their exact mean.
  assert.equal(paceCheck([3, 3, 3, 3], 1).slacking, true);
});

import { gitgudTrend, rollingRating } from "./scoring";

test("git gud trend: harder problems, faster solves, or neither", () => {
  const day = 86400_000;
  const now = 100 * day;
  const make = (ratings: number[], hours: number[]) =>
    ratings.map((r, i) => ({ solvedAt: now - (ratings.length - i) * day, problemRating: r, hours: hours[i] ?? 2 }));
  assert.equal(gitgudTrend(make([1200, 1200, 1200, 1200, 1200], []), now).verdict, "new");
  assert.equal(gitgudTrend(make([1200, 1200, 1200, 1400, 1400, 1400], []), now).verdict, "improving");
  assert.equal(gitgudTrend(make([1200, 1200, 1200, 1200, 1200, 1200], [4, 4, 4, 1, 1, 1]), now).verdict, "faster");
  assert.equal(gitgudTrend(make([1200, 1200, 1200, 1200, 1200, 1200], [1, 1, 1, 4, 4, 4]), now).verdict, "slower");
  assert.equal(gitgudTrend(make([1500, 1500, 1500, 1300, 1300, 1300], []), now).verdict, "easing");
  assert.equal(gitgudTrend(make([1200, 1300, 1200, 1250, 1200, 1250], []), now).verdict, "steady");
  assert.equal(gitgudTrend(make([1200, 1200, 1200, 1400, 1400, 1400], []), now + 30 * day).verdict, "quiet");
  assert.deepEqual(rollingRating(make([1000, 1200, 1400], []), 2), [1000, 1100, 1300]);
});

test("weekend warrior: consecutive Friday/Saturday weekends with a solve", () => {
  // 2026-10-16 is a Friday.
  assert.equal(longestWeekendRun([]), 0);
  assert.equal(longestWeekendRun(["2026-10-14"]), 0); // a Wednesday
  // Friday and the Saturday after it are the same weekend.
  assert.equal(longestWeekendRun(["2026-10-16", "2026-10-17"]), 1);
  assert.equal(longestWeekendRun(["2026-10-17", "2026-10-23", "2026-10-31"]), 3);
  // Skipping a weekend restarts the run.
  assert.equal(longestWeekendRun(["2026-10-16", "2026-10-30", "2026-11-06"]), 2);
});
