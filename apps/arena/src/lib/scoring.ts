// Pure scoring rules (no database, no network) so they can be unit-tested.

export const TIME_ZONE = "Asia/Amman";

// ---------------------------------------------------------------------------
// Problem points: harder *for you* is worth more. A problem at your own rating
// is worth 10; every 300 rating above doubles it, every 300 below halves it.
// A newbie's 1100 and a master's 2200 both score ~10.
// ---------------------------------------------------------------------------

export const UNRATED_BASE = 800;

export function solvePoints(problemRating: number | null | undefined, memberRating: number | null | undefined) {
  const you = Math.max(memberRating || 0, UNRATED_BASE);
  // Brand-new or gym problems have no rating yet: a flat, modest value.
  if (!problemRating) return 5;
  const raw = 10 * 2 ** ((problemRating - you) / 300);
  return Math.min(40, Math.max(1, Math.round(raw)));
}

// ---------------------------------------------------------------------------
// Leagues by current Codeforces rating.
// ---------------------------------------------------------------------------

export const LEAGUES = [
  { id: "bronze", name: "Bronze", min: -Infinity, max: 1199, color: "bg-amber" },
  { id: "silver", name: "Silver", min: 1200, max: 1599, color: "bg-sky" },
  { id: "gold", name: "Gold", min: 1600, max: Infinity, color: "bg-phosphor" },
] as const;

export type LeagueId = (typeof LEAGUES)[number]["id"];

export function leagueOf(rating: number | null | undefined) {
  const r = rating ?? 0;
  return LEAGUES.find((l) => r >= l.min && r <= l.max)!;
}

// Codeforces rank colors, for handles.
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

function addDays(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function weekStart(now = new Date()) {
  const key = dayKey(now);
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return ammanMidnight(addDays(key, -weekday));
}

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

export function formatPenaltyTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
