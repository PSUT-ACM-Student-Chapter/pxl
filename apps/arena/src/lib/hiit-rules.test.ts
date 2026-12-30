import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  bestDayStreak,
  buildHiitCalendarSlots,
  editionTotalSlots,
  hiitDayDate,
  hiitDayDeadlineAt,
  hiitDayReadiness,
  hiitDayUnlockAt,
  isHiitDayUnlocked,
  isHiitDayUnlockedAt,
  isHiitEditorialUnlocked,
  isHiitEditorialUnlockedAt,
  isHiitOnTime,
  isHiitOnTimeAt,
  isIsoDate,
  isValidUnlockTime,
  normalizeUnlockTime,
  pickOpenDayNumbers,
} from "./hiit-rules";

test("hiit day dates and midnight unlock windows follow Amman calendar", () => {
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
  // 2026-11-06 00:00 Amman = 2026-11-05T21:00:00Z
  assert.equal(isHiitOnTime(new Date("2026-11-05T21:00:00Z"), "2026-11-05"), false);
});

test("configurable Amman unlock time and 24-hour rolling window", () => {
  assert.equal(isValidUnlockTime("09:00"), true);
  assert.equal(isValidUnlockTime("23:59"), true);
  assert.equal(isValidUnlockTime("24:00"), false);
  assert.equal(isValidUnlockTime("9:00"), false);
  assert.equal(normalizeUnlockTime("bad"), "00:00");

  // 2026-11-05 09:00 Amman (UTC+3) = 2026-11-05T06:00:00Z
  const unlock = hiitDayUnlockAt("2026-11-05", "09:00");
  assert.equal(unlock.toISOString(), "2026-11-05T06:00:00.000Z");
  const deadline = hiitDayDeadlineAt("2026-11-05", "09:00");
  assert.equal(deadline.toISOString(), "2026-11-06T06:00:00.000Z");

  assert.equal(isHiitDayUnlockedAt(new Date("2026-11-05T05:59:59Z"), "2026-11-05", "09:00"), false);
  assert.equal(isHiitDayUnlockedAt(new Date("2026-11-05T06:00:00Z"), "2026-11-05", "09:00"), true);

  // On-time stays open for full 24h until 2026-11-06 09:00 Amman
  assert.equal(isHiitOnTimeAt(new Date("2026-11-06T05:59:59Z"), "2026-11-05", "09:00"), true);
  assert.equal(isHiitOnTimeAt(new Date("2026-11-06T06:00:00Z"), "2026-11-05", "09:00"), false);

  // Editorial unlocks at the 24h cutoff
  assert.equal(isHiitEditorialUnlockedAt(new Date("2026-11-06T05:59:59Z"), "2026-11-05", "09:00"), false);
  assert.equal(isHiitEditorialUnlockedAt(new Date("2026-11-06T06:00:00Z"), "2026-11-05", "09:00"), true);

  // Per-day override supersedes edition unlockTime
  const override = new Date("2026-11-05T15:00:00Z");
  assert.equal(isHiitDayUnlockedAt(new Date("2026-11-05T14:59:00Z"), "2026-11-05", "09:00", override), false);
  assert.equal(isHiitDayUnlockedAt(new Date("2026-11-05T15:00:00Z"), "2026-11-05", "09:00", override), true);
  assert.equal(isHiitOnTimeAt(new Date("2026-11-06T14:59:59Z"), "2026-11-05", "09:00", override), true);
});

test("calendar slots include empty days and pickOpenDayNumbers fills gaps first", () => {
  assert.equal(editionTotalSlots("2026-11-01", "2026-11-05"), 5);
  const slots = buildHiitCalendarSlots("2026-11-01", "2026-11-05", [
    { dayNumber: 1, day: "2026-11-01", id: "a" },
    { dayNumber: 3, day: "2026-11-03", id: "c" },
  ]);
  assert.equal(slots.length, 5);
  assert.equal(slots[0]?.item?.id, "a");
  assert.equal(slots[1]?.item, null);
  assert.equal(slots[1]?.day, "2026-11-02");
  assert.equal(slots[2]?.item?.id, "c");
  assert.equal(slots[4]?.day, "2026-11-05");

  const picked = pickOpenDayNumbers(new Set([1, 3]), 4);
  assert.deepEqual(picked, [2, 4, 5, 6]);
  assert.deepEqual(pickOpenDayNumbers(new Set([1, 3]), 2, 3), [4, 5]);
});

test("readiness flags missing hints, editorial, and rating", () => {
  assert.deepEqual(hiitDayReadiness({ hints: [], editorial: null, rating: null }), {
    ready: false,
    missing: ["hints", "editorial", "rating"],
  });
  assert.deepEqual(hiitDayReadiness({ hints: ["Sort it"], editorial: "## Idea", rating: 1400 }), {
    ready: true,
    missing: [],
  });
});

test("bestDayStreak finds longest consecutive day run", () => {
  assert.equal(bestDayStreak([]), 0);
  assert.equal(bestDayStreak([4]), 1);
  assert.equal(bestDayStreak([1, 2, 3, 5, 6, 7, 8, 10]), 4);
  assert.equal(bestDayStreak([3, 1, 2, 2]), 3);
});

test("isIsoDate validates calendar strings strictly", () => {
  assert.equal(isIsoDate("2026-11-01"), true);
  assert.equal(isIsoDate("2026-02-29"), false);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("not-a-date"), false);
});

test("formatHiitCountdown formats remaining on-time windows cleanly", async () => {
  const { formatHiitCountdown } = await import("./hiit-rules");
  assert.equal(formatHiitCountdown(0), "Ended");
  assert.equal(formatHiitCountdown(-5000), "Ended");
  assert.equal(formatHiitCountdown(Number.NaN), "Ended");
  assert.equal(formatHiitCountdown(Number.POSITIVE_INFINITY), "Ended");
  assert.equal(formatHiitCountdown(30_000), "<1m");
  assert.equal(formatHiitCountdown(15 * 60_000), "15m");
  assert.equal(formatHiitCountdown(2 * 3600_000), "2h");
  assert.equal(formatHiitCountdown((5 * 60 + 42) * 60_000), "5h 42m");

  const { formatAmmanShortDateTime } = await import("./hiit-rules");
  const formatted = formatAmmanShortDateTime(new Date("2026-03-14T15:05:00Z"));
  assert.ok(formatted.includes("14") && formatted.includes("18:05"), `unexpected Amman short date: ${formatted}`);
});

test("buildHiitShareSummary and sanitizeRefHandle produce clean share snippets", async () => {
  const { buildHiitShareSummary, sanitizeRefHandle } = await import("./hiit-rules");
  const text = buildHiitShareSummary({
    editionName: "HIIT · Fall 2026",
    dayNumber: 4,
    totalSlots: 14,
    streak: 3,
    solvedCount: 3,
    slots: [
      { unlocked: true, hasQuestion: true, state: "on_time" },
      { unlocked: true, hasQuestion: true, state: "upsolved" },
      { unlocked: true, hasQuestion: true, state: "tried" },
      { unlocked: true, hasQuestion: true, state: "on_time" },
      { unlocked: false, hasQuestion: false, state: "todo" },
    ],
    shareUrl: "https://arena.psutacm.com/hiit?edition=fall-2026",
  });
  assert.equal(
    text,
    "🌙 HIIT · Fall 2026 · Day 4/14\n✓ 3 solved · 🔥 3d streak\n🟩🟦🟨🟩\nhttps://arena.psutacm.com/hiit?edition=fall-2026",
  );

  assert.equal(sanitizeRefHandle("@tourist"), "tourist");
  assert.equal(sanitizeRefHandle("bad handle!"), null);
  assert.equal(sanitizeRefHandle("ab"), null);
});

test("isHiitManualCheckEligible enforces anti-farming eligibility rules", async () => {
  const { isHiitManualCheckEligible } = await import("./hiit-rules");
  assert.equal(isHiitManualCheckEligible({ problemKey: "1950-C", groupCode: null, allowManualCheck: false }), false);
  assert.equal(isHiitManualCheckEligible({ problemKey: "1950-C", groupCode: null, allowManualCheck: true }), true);
  assert.equal(isHiitManualCheckEligible({ problemKey: "104114-A", groupCode: "abc123", allowManualCheck: false }), true);
  assert.equal(isHiitManualCheckEligible({ problemKey: null, groupCode: null, allowManualCheck: false }), true);
});

test("summarizeUserHiitSolves computes on-time, upsolve, streak milestones, and campaign finishers accurately", async () => {
  const { summarizeUserHiitSolves } = await import("./hiit-rules");
  const days: Array<{
    id: string;
    editionId: string;
    editionStatus: "draft" | "active" | "finished";
    dayNumber: number;
    day: string;
    unlockTime: string;
    unlockAtOverride: Date | null;
  }> = Array.from({ length: 7 }, (_, i) => ({
    id: `d${i + 1}`,
    editionId: "ed1",
    editionStatus: "finished",
    dayNumber: i + 1,
    day: `2026-03-0${i + 1}`,
    unlockTime: "00:00",
    unlockAtOverride: null,
  }));
  // Draft edition day must be ignored.
  days.push({
    id: "draft-1",
    editionId: "ed-draft",
    editionStatus: "draft",
    dayNumber: 1,
    day: "2026-03-01",
    unlockTime: "00:00",
    unlockAtOverride: null,
  });

  const solved = new Map<string, Date>([
    ["d1", new Date("2026-03-01T10:00:00+03:00")], // on time
    ["d2", new Date("2026-03-02T12:00:00+03:00")], // on time
    ["d3", new Date("2026-03-05T12:00:00+03:00")], // upsolved
    ["d4", new Date("2026-03-04T20:00:00+03:00")], // on time
    ["d5", new Date("2026-03-05T20:00:00+03:00")], // on time
    ["d6", new Date("2026-03-06T20:00:00+03:00")], // on time
    ["d7", new Date("2026-03-07T20:00:00+03:00")], // on time
    ["draft-1", new Date("2026-03-01T10:00:00+03:00")], // ignored
  ]);

  const res = summarizeUserHiitSolves(days, solved, { now: new Date("2026-04-01T00:00:00Z") });
  assert.equal(res.totalSolved, 7);
  assert.equal(res.onTimeSolved, 6);
  assert.equal(res.upsolved, 1);
  assert.equal(res.bestStreak, 7);
  assert.equal(res.bestOnTimeStreak, 4);
  assert.equal(res.editionsSolved, 1);
  assert.equal(res.editionsFinished, 1);
  assert.equal(res.streak7Milestones, 1);

  // An in-progress active edition with 7 authored days must NOT grant Campaign Finisher early.
  const activeDays = days.map((d) => (d.editionId === "ed1" ? { ...d, editionStatus: "active" as const } : d));
  const activeRes = summarizeUserHiitSolves(activeDays, solved, { now: new Date("2026-04-01T00:00:00Z") });
  assert.equal(activeRes.editionsFinished, 0);
  assert.equal(activeRes.streak7Milestones, 1);

  // A finished edition with < 7 days must NOT grant Campaign Finisher.
  const shortDays = days.filter((d) => d.editionId === "ed1" && d.dayNumber <= 6);
  const shortRes = summarizeUserHiitSolves(shortDays, solved, { now: new Date("2026-04-01T00:00:00Z") });
  assert.equal(shortRes.editionsFinished, 0);
  assert.equal(shortRes.totalSolved, 6);

  // Current-year Wrapped upper bound clamps to `now` so locked future days never unlock early.
  const { effectiveHiitWindowUpper } = await import("./hiit-rules");
  const midYear = new Date("2026-06-15T12:00:00Z");
  const nextYear = new Date("2027-01-01T00:00:00Z");
  const pastYearEnd = new Date("2026-01-01T00:00:00Z");
  assert.equal(effectiveHiitWindowUpper(nextYear, midYear).getTime(), midYear.getTime());
  assert.equal(effectiveHiitWindowUpper(pastYearEnd, midYear).getTime(), pastYearEnd.getTime());
});

