// Pure date, unlock, on-time, slot-calendar, readiness, and streak rules for HIIT campaigns.
// All calendar dates are Amman calendar days ("YYYY-MM-DD") and unlock times are Amman "HH:MM".

import { ammanMidnight, dayKey, TIME_ZONE } from "./scoring";

export const HIIT_STATUSES = ["draft", "active", "finished"] as const;
export type HiitStatus = (typeof HIIT_STATUSES)[number];

export const HIIT_ROLES = ["co_lead", "author"] as const;
export type HiitRole = (typeof HIIT_ROLES)[number];

export const DEFAULT_HIIT_UNLOCK_TIME = "00:00";
const MAX_EDITION_SLOTS = 366;
const UNLOCK_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Validate an Amman wall-clock unlock time ("HH:MM", 00:00–23:59). */
export function isValidUnlockTime(t: string): boolean {
  return UNLOCK_TIME_RE.test(t.trim());
}

/** Normalize an unlock time string, defaulting invalid/empty values to "00:00". */
export function normalizeUnlockTime(t: string | null | undefined): string {
  const clean = (t ?? "").trim();
  return UNLOCK_TIME_RE.test(clean) ? clean : DEFAULT_HIIT_UNLOCK_TIME;
}

/** Minutes past Amman midnight for a validated "HH:MM" string. */
export function unlockTimeOffsetMs(unlockTime: string | null | undefined): number {
  const norm = normalizeUnlockTime(unlockTime);
  const [h, m] = norm.split(":").map(Number);
  return (h * 60 + m) * 60_000;
}

/** Add `offsetDays` to an Amman calendar date ("YYYY-MM-DD"). */
export function addDays(day: string, offsetDays: number): string {
  const ms = ammanMidnight(day).getTime() + offsetDays * 86_400_000;
  return dayKey(new Date(ms));
}

/** Amman date for Day `dayNumber` (1-indexed) of an edition starting on `startsOn`. */
export function hiitDayDate(startsOn: string, dayNumber: number): string {
  return addDays(startsOn, Math.max(0, dayNumber - 1));
}

/** Exact UTC instant when a HIIT day unlocks (using per-day override if set, else `day` + `unlockTime` in Amman). */
export function hiitDayUnlockAt(
  day: string,
  unlockTime: string | null | undefined = DEFAULT_HIIT_UNLOCK_TIME,
  unlockAtOverride?: Date | string | null,
): Date {
  if (unlockAtOverride) {
    const dt = unlockAtOverride instanceof Date ? unlockAtOverride : new Date(unlockAtOverride);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  return new Date(ammanMidnight(day).getTime() + unlockTimeOffsetMs(unlockTime));
}

/**
 * 24-hour rolling on-time cutoff & editorial unlock instant for a HIIT day:
 * Day N stays on-time for 24 hours after its unlock instant (until Day N+1 unlocks).
 */
export function hiitDayDeadlineAt(
  day: string,
  unlockTime: string | null | undefined = DEFAULT_HIIT_UNLOCK_TIME,
  unlockAtOverride?: Date | string | null,
): Date {
  return new Date(hiitDayUnlockAt(day, unlockTime, unlockAtOverride).getTime() + 86_400_000);
}

/** True when a HIIT day is unlocked at `now` (respecting edition unlockTime and optional per-day override). */
export function isHiitDayUnlockedAt(
  now: Date,
  day: string,
  unlockTime: string | null | undefined = DEFAULT_HIIT_UNLOCK_TIME,
  unlockAtOverride?: Date | string | null,
): boolean {
  return now.getTime() >= hiitDayUnlockAt(day, unlockTime, unlockAtOverride).getTime();
}

/** True when a HIIT day's editorial is unlocked at `now` (24 hours after the day unlocks). */
export function isHiitEditorialUnlockedAt(
  now: Date,
  day: string,
  unlockTime: string | null | undefined = DEFAULT_HIIT_UNLOCK_TIME,
  unlockAtOverride?: Date | string | null,
): boolean {
  return now.getTime() >= hiitDayDeadlineAt(day, unlockTime, unlockAtOverride).getTime();
}

/** True when `solvedAt` beats the 24-hour rolling deadline for this HIIT day. */
export function isHiitOnTimeAt(
  solvedAt: Date,
  day: string,
  unlockTime: string | null | undefined = DEFAULT_HIIT_UNLOCK_TIME,
  unlockAtOverride?: Date | string | null,
): boolean {
  return solvedAt.getTime() < hiitDayDeadlineAt(day, unlockTime, unlockAtOverride).getTime();
}

/** Backwards-compatible midnight unlock check ("YYYY-MM-DD" Amman date). */
export function isHiitDayUnlocked(day: string, todayAmman: string): boolean {
  return day <= todayAmman;
}

/** Backwards-compatible midnight editorial unlock check (next Amman morning). */
export function isHiitEditorialUnlocked(day: string, todayAmman: string): boolean {
  return day < todayAmman;
}

/** Backwards-compatible midnight on-time check (before 23:59:59 Amman on `day`). */
export function isHiitOnTime(solvedAt: Date, day: string): boolean {
  return isHiitOnTimeAt(solvedAt, day, DEFAULT_HIIT_UNLOCK_TIME);
}

const ammanTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Format a UTC Date as an Amman wall-clock "HH:MM" string (for prefilling per-day unlock override inputs). */
export function formatAmmanTimeInput(d: Date | string | null | undefined): string {
  if (!d) return "";
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return ammanTimeFmt.format(dt);
}

/** Inclusive day count between `startsOn` and `endsOn` (bounded to [1, 366]). */
export function editionTotalSlots(startsOn: string, endsOn: string): number {
  if (!isIsoDate(startsOn) || !isIsoDate(endsOn)) return 1;
  const diffDays = Math.round((ammanMidnight(endsOn).getTime() - ammanMidnight(startsOn).getTime()) / 86_400_000) + 1;
  return Math.max(1, Math.min(MAX_EDITION_SLOTS, diffDays));
}

export type HiitCalendarSlot<T> = {
  dayNumber: number;
  day: string;
  item: T | null;
};

/**
 * Build a unified Day 1..N calendar slot list across `startsOn → endsOn` (extended to cover any
 * dayNumber beyond `endsOn`), shared by `/hiit/manage` and public `/hiit`.
 */
export function buildHiitCalendarSlots<T extends { dayNumber: number; day: string }>(
  startsOn: string,
  endsOn: string,
  days: readonly T[],
): HiitCalendarSlot<T>[] {
  const byNum = new Map<number, T>();
  let maxNum = editionTotalSlots(startsOn, endsOn);
  for (const d of days) {
    byNum.set(d.dayNumber, d);
    if (d.dayNumber > maxNum && d.dayNumber <= MAX_EDITION_SLOTS) maxNum = d.dayNumber;
  }
  const slots: HiitCalendarSlot<T>[] = [];
  for (let n = 1; n <= maxNum; n++) {
    const item = byNum.get(n) ?? null;
    slots.push({
      dayNumber: n,
      day: item?.day ?? hiitDayDate(startsOn, n),
      item,
    });
  }
  return slots;
}

/** Find up to `count` open (unfilled) day numbers starting from `fromDayNumber` (default 1), capped at MAX_EDITION_SLOTS (366). */
export function pickOpenDayNumbers(occupied: ReadonlySet<number>, count: number, fromDayNumber = 1): number[] {
  const out: number[] = [];
  let n = Math.max(1, fromDayNumber);
  while (out.length < count && n <= MAX_EDITION_SLOTS) {
    if (!occupied.has(n)) out.push(n);
    n++;
  }
  return out;
}

export type HiitReadinessMissing = "hints" | "editorial" | "rating";

/** Evaluate authoring readiness for a HIIT day card in `/hiit/manage`. */
export function hiitDayReadiness(day: {
  hints: readonly string[];
  editorial: string | null;
  rating: number | null;
}): { ready: boolean; missing: HiitReadinessMissing[] } {
  const missing: HiitReadinessMissing[] = [];
  if (!day.hints.length) missing.push("hints");
  if (!day.editorial?.trim()) missing.push("editorial");
  if (day.rating == null) missing.push("rating");
  return { ready: missing.length === 0, missing };
}

/** Browser storage key for persisting unsent Bulk Paste drafts per edition. */
export function hiitDraftStorageKey(editionId: string): string {
  return `pxl:hiit:bulk-draft:${editionId}`;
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

const ammanShortDateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Format a Date in Amman time with short date + 24h clock (e.g. `14 Mar, 18:05`). */
export function formatAmmanShortDateTime(d: Date): string {
  return ammanShortDateTimeFmt.format(d);
}

/** Format remaining milliseconds until a HIIT day's 24h on-time cutoff (`14h 22m`, `38m`, `<1m`, or `Ended`). */
export function formatHiitCountdown(msRemaining: number): string {
  if (!Number.isFinite(msRemaining) || msRemaining <= 0) return "Ended";
  const totalMin = Math.floor(msRemaining / 60_000);
  if (totalMin < 1) return "<1m";
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins}m`;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/** Wordle-style emoji for one HIIT calendar slot in a share summary. */
export function hiitSlotShareEmoji(
  state: "on_time" | "upsolved" | "tried" | "todo",
  unlocked: boolean,
  hasQuestion: boolean,
): string {
  if (!hasQuestion || !unlocked) return "⬜";
  if (state === "on_time") return "🟩";
  if (state === "upsolved") return "🟦";
  if (state === "tried") return "🟨";
  return "⬛";
}

/** Build a compact Wordle-style HIIT progress snippet for Discord/WhatsApp sharing. */
export function buildHiitShareSummary(input: {
  editionName: string;
  dayNumber: number;
  totalSlots: number;
  streak: number;
  solvedCount: number;
  slots: ReadonlyArray<{
    unlocked: boolean;
    hasQuestion: boolean;
    state: "on_time" | "upsolved" | "tried" | "todo";
  }>;
  shareUrl?: string;
}): string {
  const unlockedSlots = input.slots.filter((s) => s.hasQuestion && s.unlocked);
  const grid = unlockedSlots.map((s) => hiitSlotShareEmoji(s.state, s.unlocked, s.hasQuestion)).join("");
  const lines = [
    `🌙 ${input.editionName} · Day ${input.dayNumber}/${input.totalSlots}`,
    `✓ ${input.solvedCount} solved · 🔥 ${input.streak}d streak`,
  ];
  if (grid) lines.push(grid);
  if (input.shareUrl) lines.push(input.shareUrl);
  return lines.join("\n");
}

const REF_HANDLE_RE = /^[A-Za-z0-9_.\-]{3,24}$/;

/** Sanitize an optional `?ref=` Codeforces handle from a share link. */
export function sanitizeRefHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/^@/, "");
  return REF_HANDLE_RE.test(clean) ? clean : null;
}

/** Minimum scheduled days an edition must have to qualify for Campaign Finisher milestones & badges. */
export const HIIT_FINISHER_MIN_DAYS = 7;

/**
 * Clamp an upper time-window bound (e.g. Wrapped `year + 1` Jan 1) against `now`
 * so mid-campaign current-year queries never prematurely credit locked future HIIT days.
 */
export function effectiveHiitWindowUpper(to: Date, now = new Date()): Date {
  return to.getTime() < now.getTime() ? to : now;
}

/**
 * Anti-farming invariant: a manual `hiit_checks` row only counts when the day is
 * an external/non-CF link, a private CF Group problem, or explicitly marked `allowManualCheck`.
 */
export function isHiitManualCheckEligible(day: {
  problemKey: string | null;
  groupCode: string | null;
  allowManualCheck: boolean;
}): boolean {
  return !day.problemKey || Boolean(day.groupCode) || Boolean(day.allowManualCheck);
}

export type HiitDayRuleInput = {
  id: string;
  editionId: string;
  editionStatus: "draft" | "active" | "finished";
  dayNumber: number;
  day: string;
  unlockTime: string | null | undefined;
  unlockAtOverride: Date | null | undefined;
};

export type UserHiitSummary = {
  totalSolved: number;
  onTimeSolved: number;
  upsolved: number;
  bestStreak: number;
  bestOnTimeStreak: number;
  editionsSolved: number;
  editionsFinished: number;
  streak7Milestones: number;
};

/**
 * Single source of truth for computing a member's HIIT solve totals, on-time counts,
 * consecutive streaks, 7-day streak milestones, and completed campaigns across all
 * non-draft editions. Shared by Shop GP/goals, Badges, and Wrapped.
 */
export function summarizeUserHiitSolves(
  days: readonly HiitDayRuleInput[],
  solvedAtByDayId: ReadonlyMap<string, Date>,
  opts?: { now?: Date },
): UserHiitSummary {
  const now = opts?.now ?? new Date();
  let totalSolved = 0;
  let onTimeSolved = 0;

  const byEdition = new Map<
    string,
    {
      totalDays: number;
      unlockedDays: number;
      editionStatus: "draft" | "active" | "finished";
      solvedDayNums: number[];
      onTimeDayNums: number[];
    }
  >();

  for (const d of days) {
    if (d.editionStatus === "draft") continue;
    const unlocked = d.editionStatus === "finished" || isHiitDayUnlockedAt(now, d.day, d.unlockTime, d.unlockAtOverride);
    let ed = byEdition.get(d.editionId);
    if (!ed) {
      ed = { totalDays: 0, unlockedDays: 0, editionStatus: d.editionStatus, solvedDayNums: [], onTimeDayNums: [] };
      byEdition.set(d.editionId, ed);
    }
    ed.totalDays++;
    if (!unlocked) continue;
    ed.unlockedDays++;

    const solvedAt = solvedAtByDayId.get(d.id);
    if (!solvedAt) continue;

    totalSolved++;
    ed.solvedDayNums.push(d.dayNumber);
    if (isHiitOnTimeAt(solvedAt, d.day, d.unlockTime, d.unlockAtOverride)) {
      onTimeSolved++;
      ed.onTimeDayNums.push(d.dayNumber);
    }
  }

  let bestStreak = 0;
  let bestOnTimeStreak = 0;
  let editionsSolved = 0;
  let editionsFinished = 0;
  let streak7Milestones = 0;

  for (const ed of byEdition.values()) {
    if (ed.solvedDayNums.length > 0) editionsSolved++;
    const st = bestDayStreak(ed.solvedDayNums);
    const otSt = bestDayStreak(ed.onTimeDayNums);
    if (st > bestStreak) bestStreak = st;
    if (otSt > bestOnTimeStreak) bestOnTimeStreak = otSt;
    if (st >= 7) streak7Milestones++;
    // Campaign Finisher: finished edition with >= 7 scheduled days where member solved every day.
    if (
      ed.editionStatus === "finished" &&
      ed.totalDays >= HIIT_FINISHER_MIN_DAYS &&
      ed.unlockedDays === ed.totalDays &&
      ed.solvedDayNums.length === ed.totalDays
    ) {
      editionsFinished++;
    }
  }

  return {
    totalSolved,
    onTimeSolved,
    upsolved: totalSolved - onTimeSolved,
    bestStreak,
    bestOnTimeStreak,
    editionsSolved,
    editionsFinished,
    streak7Milestones,
  };
}

