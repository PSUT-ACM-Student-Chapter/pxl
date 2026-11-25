import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, bestDayStreak, hiitDayDate, isHiitDayUnlocked, isHiitEditorialUnlocked, isHiitOnTime, isIsoDate } from "./hiit-rules";

test("hiit day dates and unlock windows follow Amman calendar", () => {
  assert.equal(hiitDayDate("2026-11-01", 1), "2026-11-01");
  assert.equal(hiitDayDate("2026-11-01", 14), "2026-11-14");
  assert.equal(addDays("2026-11-30", 1), "2026-12-01");

  assert.equal(isHiitDayUnlocked("2026-11-05", "2026-11-05"), true);
  assert.equal(isHiitDayUnlocked("2026-11-06", "2026-11-05"), false);

  assert.equal(isHiitEditorialUnlocked("2026-11-05", "2026-11-05"), false);
  assert.equal(isHiitEditorialUnlocked("2026-11-04", "2026-11-05"), true);
});

test("hiit on-time solve checks against end of Amman day (UTC+3)", () => {
  // 2026-11-05 23:59 Amman = 2026-11-05T20:59:00Z
  assert.equal(isHiitOnTime(new Date("2026-11-05T20:59:00Z"), "2026-11-05"), true);
  // 2026-11-06 00:00 Amman = 2026-11-05T21:00:00Z (upsolve)
  assert.equal(isHiitOnTime(new Date("2026-11-05T21:00:00Z"), "2026-11-05"), false);
});

test("bestDayStreak counts longest consecutive run", () => {
  assert.equal(bestDayStreak([]), 0);
  assert.equal(bestDayStreak([1, 2, 3, 5, 6]), 3);
  assert.equal(bestDayStreak([4, 2, 3, 3, 1]), 4);
});

test("isIsoDate validates real calendar dates", () => {
  assert.equal(isIsoDate("2026-11-22"), true);
  assert.equal(isIsoDate("2026-02-30"), false);
  assert.equal(isIsoDate("not-a-date"), false);
});
