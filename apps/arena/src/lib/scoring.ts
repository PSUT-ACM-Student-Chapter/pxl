// Pure scoring rules (no database, no network) so they can be unit-tested.

export const TIME_ZONE = "Asia/Amman";

// ---------------------------------------------------------------------------
// Problem points: harder *for you* is worth more. A problem at your own rating
// is worth 10; every 300 rating above doubles it, every 300 below halves it.
// A newbie's 1100 and a master's 2200 both score ~10.
// ---------------------------------------------------------------------------

export const UNRATED_BASE = 800;

/** Every Codeforces problem rating: 800, 900, …, 3500 (the rating dropdowns). */
export const PROBLEM_RATINGS = Array.from({ length: 28 }, (_, i) => 800 + i * 100);

export function solvePoints(problemRating: number | null | undefined, memberRating: number | null | undefined) {
  const you = Math.max(memberRating || 0, UNRATED_BASE);
  // Brand-new or gym problems have no rating yet: a flat, modest value.
  if (!problemRating) return 5;
  const raw = 10 * 2 ** ((problemRating - you) / 300);
  return Math.min(40, Math.max(1, Math.round(raw)));
}

// Codeforces rank colors, for handles.
/** Codeforces ranks by rating, with their colors (for chart legends). */
export const RANKS = [
  { name: "Newbie", min: 0, color: "#808080" },
  { name: "Pupil", min: 1200, color: "#008000" },
  { name: "Specialist", min: 1400, color: "#03a89e" },
  { name: "Expert", min: 1600, color: "#0000ff" },
  { name: "Candidate master", min: 1900, color: "#aa00aa" },
  { name: "Master", min: 2100, color: "#ff8c00" },
  { name: "Grandmaster", min: 2400, color: "#ff0000" },
] as const;

export function rankColor(rating: number | null | undefined) {
  const r = rating ?? 0;
  if (!r) return "#000000";
  if (r < 1200) return "#808080";
  if (r < 1400) return "#008000";
  if (r < 1600) return "#03a89e";
  if (r < 1900) return "#0000ff";
  if (r < 2100) return "#aa00aa";
  if (r < 2400) return "#ff8c00";
  return "#ff0000";
}

/**
 * The rank color for text on the page: a CSS variable (globals.css), so dark
 * mode can use lighter shades that stay readable. Charts and the PNG graphs
 * use rankColor's exact hex instead.
 */
export function rankInk(rating: number | null | undefined) {
  const r = rating ?? 0;
  const tier = !r ? "unrated" : r < 1200 ? "newbie" : r < 1400 ? "pupil" : r < 1600 ? "specialist" : r < 1900 ? "expert" : r < 2100 ? "cm" : r < 2400 ? "master" : "gm";
  return `var(--rank-${tier})`;
}

// ---------------------------------------------------------------------------
// Calendar helpers in Amman time. Weeks start on Sunday (the PSUT week).
// ---------------------------------------------------------------------------

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** "YYYY-MM-DD" in Amman time. */
export function dayKey(d: Date) {
  return dayFmt.format(d);
}

/** Offset of Amman from UTC at instant `d`, in minutes. */
function ammanOffsetMin(d: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** Midnight (Amman) of the given "YYYY-MM-DD", as a real instant. */
export function ammanMidnight(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - ammanOffsetMin(guess) * 60000);
}

/** "YYYY-MM-DD" moved by `n` days. */
export function addDaysKey(key: string, n: number) {
  return addDays(key, n);
}

function addDays(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Sunday 00:00 Amman of the week containing `now` (weekly boards reset here). */
export function weekStart(now = new Date()) {
  const key = dayKey(now);
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return ammanMidnight(addDays(key, -weekday));
}

/** The 1st of the month 00:00 Amman (monthly boards reset here). */
export function monthStart(now = new Date()) {
  return ammanMidnight(`${dayKey(now).slice(0, 7)}-01`);
}

/**
 * Current streak: consecutive Amman days with at least one solve, ending today
 * or yesterday (so it doesn't reset before you've had a chance to solve today).
 */
export function currentStreak(days: Iterable<string>, now = new Date()) {
  const set = new Set(days);
  const today = dayKey(now);
  let cursor = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(cursor)) {
    n++;
    cursor = addDays(cursor, -1);
  }
  return n;
}

/** Longest run of consecutive days in `days` ("YYYY-MM-DD" keys, any order). */
export function longestStreak(days: Iterable<string>) {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev = "";
  for (const d of sorted) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

/**
 * Longest run of consecutive weekends (Friday/Saturday, the Jordanian weekend)
 * with at least one solve. `days` are "YYYY-MM-DD" keys.
 */
export function longestWeekendRun(days: Iterable<string>) {
  // Each weekend is identified by its Friday.
  const fridays = new Set<string>();
  for (const key of new Set(days)) {
    const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (weekday === 5 || weekday === 6) fridays.add(addDays(key, 5 - weekday));
  }
  let run = 0;
  let best = 0;
  let prev = "";
  for (const friday of [...fridays].sort()) {
    run = prev && addDays(prev, 7) === friday ? run + 1 : 1;
    best = Math.max(best, run);
    prev = friday;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Duels: CPC / ICPC scoring. Score = seconds from start to the accepted
// submission + 20 minutes per rejected attempt before it. Compilation errors
// are free. Lower is better; no accepted submission = no score.
// ---------------------------------------------------------------------------

export const PENALTY_SEC = 20 * 60;

/** Verdicts that don't count as an attempt. */
export function isFreeVerdict(verdict: string | undefined) {
  return !verdict || verdict === "TESTING" || verdict === "COMPILATION_ERROR" || verdict === "SKIPPED";
}

export type Side = { solvedAt: Date | null; wrong: number };

/** One duel side's ICPC score in seconds (time to AC + penalties), or null if unsolved. */
export function sideScore(side: Side, start: Date) {
  if (!side.solvedAt) return null;
  return Math.max(0, Math.floor((side.solvedAt.getTime() - start.getTime()) / 1000)) + side.wrong * PENALTY_SEC;
}

export type DuelOutcome = { decided: false } | { decided: true; winner: "a" | "b" | "draw" };

/**
 * Decide a duel. Before the end, it is decided early when both sides solved,
 * or when the side still trying can no longer beat the solver's score even
 * with an instant accept (its elapsed time plus penalties is already worse).
 */
export function decideDuel(a: Side, b: Side, start: Date, end: Date, now: Date): DuelOutcome {
  const sa = sideScore(a, start);
  const sb = sideScore(b, start);
  const over = now.getTime() >= end.getTime();
  const elapsed = Math.max(0, Math.floor((Math.min(now.getTime(), end.getTime()) - start.getTime()) / 1000));

  if (sa != null && sb != null) {
    if (sa === sb) return { decided: true, winner: "draw" };
    return { decided: true, winner: sa < sb ? "a" : "b" };
  }
  if (sa != null) {
    if (over || elapsed + b.wrong * PENALTY_SEC > sa) return { decided: true, winner: "a" };
    return { decided: false };
  }
  if (sb != null) {
    if (over || elapsed + a.wrong * PENALTY_SEC > sb) return { decided: true, winner: "b" };
    return { decided: false };
  }
  return over ? { decided: true, winner: "draw" } : { decided: false };
}

/** Elo update. `score` is 1 for a win by `a`, 0.5 for a draw, 0 for a loss. */
export function elo(ra: number, rb: number, score: number, k = 32) {
  const expected = 1 / (1 + 10 ** ((rb - ra) / 400));
  const delta = Math.round(k * (score - expected));
  return { a: delta, b: -delta };
}

// ---------------------------------------------------------------------------
// GIT GUD quests: Gud Points (GP)
// ---------------------------------------------------------------------------

export const QUEST_EXPIRY_DAYS = 7;
/** TLE's ;nogud rule: think for 2 hours before you're allowed to give up. */
export const ABANDON_COOLDOWN_SEC = 2 * 60 * 60;

/** Start of next month (Amman), i.e. when the monthly board resets. */
export function nextMonthStart(now = new Date()) {
  const [y, m] = dayKey(now).split("-").map(Number);
  return ammanMidnight(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`);
}

/** The month's last 7 days (Amman): GIT GUD points are doubled, like TLE's "more points" week. */
export function isDoubleWeek(at = new Date()) {
  return at.getTime() >= nextMonthStart(at).getTime() - 7 * 86400_000;
}
const COMBO_STEPS = [1, 1.2, 1.5, 2];

/** Multiplier for a quest given how many were completed in a row before it. */
export function comboMultiplier(combo: number) {
  return COMBO_STEPS[Math.min(Math.max(0, combo), COMBO_STEPS.length - 1)];
}

export type GpBreakdown = { base: number; speed: number; noReroll: number; rerollPenalty: number; combo: number; double: number; total: number };

/**
 * GP for a finished quest: normal solve points × 1.5, then × speed bonus
 * (1.5 within an hour of rolling, 1.25 within a day), × 1.25 if never rerolled,
 * × (1 − 0.1 per reroll after the first free one, floor 0.5), × combo.
 */
export function questGp(opts: {
  problemRating: number;
  ratingAtRoll: number | null;
  elapsedSec: number;
  rerolls: number;
  comboBefore: number;
  /** Solved during the month's last 7 days (TLE's "more points" week): ×2. */
  doubleWeek?: boolean;
}): GpBreakdown {
  const base = solvePoints(opts.problemRating, opts.ratingAtRoll) * 1.5;
  const speed = opts.elapsedSec <= 3600 ? 1.5 : opts.elapsedSec <= 86400 ? 1.25 : 1;
  const noReroll = opts.rerolls === 0 ? 1.25 : 1;
  const rerollPenalty = Math.max(0.5, 1 - 0.1 * Math.max(0, opts.rerolls - 1));
  const combo = comboMultiplier(opts.comboBefore);
  const double = opts.doubleWeek ? 2 : 1;
  return { base, speed, noReroll, rerollPenalty, combo, double, total: Math.max(1, Math.round(base * speed * noReroll * rerollPenalty * combo * double)) };
}

// ---------------------------------------------------------------------------
// Daily Gud: a new round every day at 00:00 Amman. The first rounds started
// at 08:00; DAILY_MIDNIGHT_FROM is the first round that starts at midnight
// (older rounds keep their 08:00 start, so their results stay the same).
// ---------------------------------------------------------------------------

export const DAILY_TIERS = [800, 1200, 1600, 2000] as const;
export const DAILY_EPOCH = "2026-10-12";
export const DAILY_MIDNIGHT_FROM = "2026-10-24";
const OLD_RELEASE_HOUR = 8;

/** When the round of `day` starts. */
function dailyRelease(day: string) {
  const midnight = ammanMidnight(day);
  return day >= DAILY_MIDNIGHT_FROM ? midnight : new Date(midnight.getTime() + OLD_RELEASE_HOUR * 3600_000);
}

/**
 * The Daily Gud running at `now`: its day key and [start, end) window. A round
 * ends when the next one starts (so the last 08:00 round ended at midnight).
 */
export function dailyWindow(now = new Date()) {
  const today = dayKey(now);
  const day = now >= dailyRelease(today) ? today : addDays(today, -1);
  return { day, start: dailyRelease(day), end: dailyRelease(addDays(day, 1)) };
}

/** "PXL DAILY #12": days since the first Daily Gud, counting from 1. */
export function dailyNumber(day: string) {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${DAILY_EPOCH}T00:00:00Z`)) / 86400_000) + 1;
}

// ---------------------------------------------------------------------------
// Training ladder (TLE's ;training)
// ---------------------------------------------------------------------------

export const TRAINING_MODES = {
  infinite: { name: "Infinite", lives: null, clockSec: null, blurb: "Climb as high as you can. Skip as often as you like." },
  survival: { name: "Survival", lives: 3, clockSec: null, blurb: "3 lives: every skip costs one. How far can you get?" },
  timed15: { name: "Time trial 15", lives: 3, clockSec: 15 * 60, blurb: "15 minutes per problem. Too slow or skip = lose a life. Fast solves bank time." },
  timed30: { name: "Time trial 30", lives: 3, clockSec: 30 * 60, blurb: "30 minutes per problem. Too slow or skip = lose a life. Fast solves bank time." },
  timed60: { name: "Time trial 60", lives: 3, clockSec: 60 * 60, blurb: "60 minutes per problem. Too slow or skip = lose a life. Fast solves bank time." },
} as const;
export type TrainingMode = keyof typeof TRAINING_MODES;

export type TrainingState = { mode: TrainingMode; score: number; lives: number | null; timeLeftSec: number | null; rating: number };
export type TrainingOutcome = "solved" | "too-slow" | "skipped";

/**
 * One step of the ladder. Solving within the clock: +1 score, next problem
 * +100, and the clock becomes (time left − time used + base), capped at 2×
 * base. Too slow or skipping: −100 and (except infinite) a life lost.
 */
export function trainingStep(state: TrainingState, action: "solved" | "skip", durationSec: number): { state: TrainingState; outcome: TrainingOutcome; alive: boolean } {
  const base = TRAINING_MODES[state.mode].clockSec;
  const clamp = (r: number) => Math.min(3500, Math.max(800, r));
  const next = { ...state };
  let outcome: TrainingOutcome;
  if (action === "solved" && (base == null || durationSec <= (state.timeLeftSec ?? base))) {
    outcome = "solved";
    next.score += 1;
    next.rating = clamp(state.rating + 100);
    if (base != null) next.timeLeftSec = Math.min((state.timeLeftSec ?? base) - durationSec + base, 2 * base);
  } else {
    outcome = action === "solved" ? "too-slow" : "skipped";
    next.rating = clamp(state.rating - 100);
    if (state.lives != null) next.lives = state.lives - 1;
    if (base != null) next.timeLeftSec = base;
  }
  return { state: next, outcome, alive: next.lives == null || next.lives > 0 };
}

// ---------------------------------------------------------------------------
// Below pace (TLE's ;slackers): compare this week to your own last 10 weeks.
// ---------------------------------------------------------------------------

/**
 * Slacking = fewer than `grace` solves this week AND a z-score ≤ `threshold`
 * against your own weekly history (TLE defaults: 10 weeks, −0.5, grace 2).
 */
export function paceCheck(history: number[], current: number, threshold = -0.5, grace = 2) {
  const n = history.length;
  const mean = n ? history.reduce((s, x) => s + x, 0) / n : 0;
  const sd = n ? Math.sqrt(history.reduce((s, x) => s + (x - mean) ** 2, 0) / n) : 0;
  if (current >= grace) return { slacking: false, mean, sd, z: sd ? (current - mean) / sd : 0 };
  if (!n || sd === 0) return { slacking: current < mean || (mean === 0 && current === 0), mean, sd, z: current < mean ? -99 : 0 };
  const z = (current - mean) / sd;
  return { slacking: z <= threshold, mean, sd, z };
}

// ---------------------------------------------------------------------------
// GIT GUD trend: is a member improving? Compares their last N solved quests
// with the N before (N = up to 10, at least 3), on two things that only move
// when you get better: how hard the problems are, and how fast they fall.
// ---------------------------------------------------------------------------

export type TrendQuest = { solvedAt: number; problemRating: number; hours: number };
export type TrendVerdict = "improving" | "faster" | "steady" | "slower" | "easing" | "quiet" | "new";
export type TrendWindow = { n: number; avgRating: number; medianHours: number; perWeek: number };
export type GitGudTrend = { verdict: TrendVerdict; recent: TrendWindow | null; before: TrendWindow | null };

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function trendWindow(qs: TrendQuest[], until: number): TrendWindow {
  const weeks = Math.max(1, (until - qs[0].solvedAt) / (7 * 86400_000));
  return {
    n: qs.length,
    avgRating: Math.round(qs.reduce((s, q) => s + q.problemRating, 0) / qs.length),
    medianHours: median(qs.map((q) => q.hours)),
    perWeek: qs.length / weeks,
  };
}

/** Rolling mean of problem rating over the last `size` quests (oldest first in, same order out). */
export function rollingRating(sorted: TrendQuest[], size = 5) {
  return sorted.map((_, i) => {
    const w = sorted.slice(Math.max(0, i - size + 1), i + 1);
    return Math.round(w.reduce((s, q) => s + q.problemRating, 0) / w.length);
  });
}

/** Compare the last N solved quests with the N before them and name the trend. */
export function gitgudTrend(quests: TrendQuest[], now = Date.now()): GitGudTrend {
  const sorted = [...quests].sort((a, b) => a.solvedAt - b.solvedAt);
  const n = Math.min(10, Math.floor(sorted.length / 2));
  if (n < 3) return { verdict: "new", recent: null, before: null };
  const prev = sorted.slice(-2 * n, -n);
  const last = sorted.slice(-n);
  const before = trendWindow(prev, last[0].solvedAt);
  const recent = trendWindow(last, now);
  const dRating = recent.avgRating - before.avgRating;
  const tRatio = before.medianHours > 0 ? recent.medianHours / before.medianHours : 1;
  let verdict: TrendVerdict;
  if (now - last[n - 1].solvedAt > 21 * 86400_000) verdict = "quiet";
  else if (dRating >= 50 && tRatio <= 2) verdict = "improving";
  else if (dRating <= -100) verdict = "easing";
  else if (tRatio <= 0.75 && dRating > -50) verdict = "faster";
  else if (tRatio >= 1.5 && dRating < 50) verdict = "slower";
  else verdict = "steady";
  return { verdict, recent, before };
}
