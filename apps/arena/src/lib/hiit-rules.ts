// Pure date, unlock, on-time and streak rules for HIIT campaigns.
// All dates are Amman calendar days ("YYYY-MM-DD").

import { ammanMidnight, dayKey } from "./scoring";

export const HIIT_STATUSES = ["draft", "active", "finished"] as const;
export type HiitStatus = (typeof HIIT_STATUSES)[number];

/** Add `offsetDays` to an Amman calendar date ("YYYY-MM-DD"). */
export function addDays(day: string, offsetDays: number): string {
  const ms = ammanMidnight(day).getTime() + offsetDays * 86_400_000;
  return dayKey(new Date(ms));
}

/** Amman date for Day `dayNumber` (1-indexed) of an edition starting on `startsOn`. */
export function hiitDayDate(startsOn: string, dayNumber: number): string {
  return addDays(startsOn, Math.max(0, dayNumber - 1));
}

/** A HIIT day unlocks at 00:00 Amman on its scheduled date. */
export function isHiitDayUnlocked(day: string, todayAmman: string): boolean {
  return day <= todayAmman;
}

/** The editorial unlocks the morning after the problem's day. */
export function isHiitEditorialUnlocked(day: string, todayAmman: string): boolean {
  return day < todayAmman;
}

/** A solve counts as "on-time" if it was accepted before 23:59:59 Amman on `day`. */
export function isHiitOnTime(solvedAt: Date, day: string): boolean {
  const deadline = ammanMidnight(addDays(day, 1)).getTime();
  return solvedAt.getTime() < deadline;
}

/** Longest consecutive run of day numbers (e.g. [1, 2, 3, 5, 6] → 3). */
export function bestDayStreak(dayNumbers: number[]): number {
  if (!dayNumbers.length) return 0;
  const sorted = [...new Set(dayNumbers)].sort((a, b) => a - b);
  let best = 1;
  let cur = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) {
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 1;
    }
  }
  return best;
}

/** Validate a "YYYY-MM-DD" calendar string. */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
