import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db, duels, kv, problems, quests, ratingChanges, semesters, solves, users } from "@/db";
import { cached } from "./cache";
import { findMemberByHandleAlias } from "./cf-handles";
import { lastSyncAt } from "./sync";
import { addDaysKey, ammanMidnight, currentStreak, dayKey, longestStreak, monthStart, nextMonthStart, paceCheck, TIME_ZONE, weekStart } from "./scoring";
import { visibleMember } from "./filters";
import { buildRatingPerDay } from "./rating-heatmap";
import type { Equipped } from "./shop-catalog";

export const BOARDS = [
  { id: "gg-day", name: "Daily gitgudders", blurb: "GIT GUD points today (since midnight, Amman time). Resets every night." },
  { id: "gg-week", name: "Weekly gitgudders", blurb: "GIT GUD points this week. Speed, no rerolls and combos multiply them." },
  { id: "gg-month", name: "Monthly gitgudders", blurb: "GIT GUD points this month. The last 7 days of the month pay double." },
  { id: "gg-all", name: "All-time gitgudders", blurb: "Every GIT GUD point ever earned. The grind never lies." },
  { id: "streak", name: "Streaks", blurb: "Days in a row with at least one new solve." },
  { id: "improved", name: "Most improved", blurb: "Codeforces rating gained this season." },
  { id: "duel", name: "Duels", blurb: "Duel rating from 1v1 races (starts at 1200)." },
  { id: "rating", name: "CF rating", blurb: "Plain Codeforces rating. The all-time hall of fame." },
  { id: "pace", name: "Below pace", blurb: "Solving way less than usual this week, compared to their own last 10 weeks (TLE's slacker math)." },
  { id: "zzz", name: "ZZZ", blurb: "Members who haven't solved anything in 7+ days. Wake them up: challenge them to a duel!" },
] as const;
export type BoardId = (typeof BOARDS)[number]["id"];

export type Row = {
  id: string;
  handle: string;
  name: string;
  rating: number | null;
  avatar: string | null;
  batch: number | null;
  kind: string;
  value: number;
  detail?: string;
  /** Days since the member's last solve, when it's 7+ (they'd be on the ZZZ board). */
  sleepDays?: number;
  /** Shop cosmetics, shown next to the name on boards and the podium. */
  equipped?: Equipped;
};

export const SLEEP_AFTER_DAYS = 7;

/** Whole days since the member's last solve, or since they joined if they never solved (null if neither). */
function daysAsleep(lastSolve: Date | string | null, joined: Date | null, now = Date.now()) {
  const since = lastSolve ? new Date(lastSolve) : joined;
  return since ? Math.floor((now - since.getTime()) / 86400_000) : null;
}

const base = {
  id: users.id,
  handle: sql<string>`${users.cfHandle}`,
  name: users.name,
  rating: users.cfRating,
  avatar: users.cfAvatar,
  batch: users.batch,
  kind: users.kind,
  equipped: users.equipped,
};

/** Season start: set by an admin, otherwise when the current semester started (the PSUT calendar as a fallback). */
export async function seasonStart() {
  const [row] = await db.select().from(kv).where(eq(kv.key, "season:start"));
  if (row) return new Date(row.value);
  const [semester] = await db.select({ startsAt: semesters.startsAt }).from(semesters).where(eq(semesters.isCurrent, true));
  if (semester) return semester.startsAt;
  const now = new Date();
  const [y, m] = dayKey(now).split("-").map(Number);
  // Fall semester from Sep 1, spring from Feb 1, summer from Jun 15.
  if (m >= 9) return new Date(`${y}-09-01T00:00:00+03:00`);
  if (m === 1) return new Date(`${y - 1}-09-01T00:00:00+03:00`);
  if (m >= 6 && !(m === 6 && Number(dayKey(now).slice(8)) < 15)) return new Date(`${y}-06-15T00:00:00+03:00`);
  return new Date(`${y}-02-01T00:00:00+03:00`);
}

async function solveDaysByUser(since: Date) {
  const rows = await db
    .select({
      userId: solves.userId,
      day: sql<string>`to_char(${solves.solvedAt} at time zone ${TIME_ZONE}, 'YYYY-MM-DD')`,
    })
    .from(solves)
    .where(gte(solves.solvedAt, since))
    .groupBy(solves.userId, sql`2`);
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r.day]);
  return map;
}

async function streaks(): Promise<Row[]> {
  const days = await solveDaysByUser(new Date(Date.now() - 400 * 86400_000));
  const members = await db.select(base).from(users).where(visibleMember);
  return members
    .map((m) => {
      const d = days.get(m.id) ?? [];
      return { ...m, value: currentStreak(d), detail: `best ${longestStreak(d)}` };
    })
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
}

/** Rating gained per member since `start` (this season by default), up to `before`. */
async function improved(start?: Date, before?: Date): Promise<Row[]> {
  start ??= await seasonStart();
  const changes = await db
    .select({ userId: ratingChanges.userId, oldRating: ratingChanges.oldRating, newRating: ratingChanges.newRating })
    .from(ratingChanges)
    .where(and(gte(ratingChanges.at, start), before ? lt(ratingChanges.at, before) : undefined))
    .orderBy(asc(ratingChanges.at));
  const span = new Map<string, { from: number; to: number; n: number }>();
  for (const c of changes) {
    const s = span.get(c.userId);
    // A first-ever contest starts from 0 on Codeforces; use its result as the baseline instead.
    span.set(c.userId, s ? { ...s, to: c.newRating, n: s.n + 1 } : { from: c.oldRating || c.newRating, to: c.newRating, n: 1 });
  }
  const members = await db.select(base).from(users).where(visibleMember);
  return members
    .filter((m) => span.has(m.id))
    .map((m) => {
      const s = span.get(m.id)!;
      return { ...m, value: s.to - s.from, detail: `${s.n} contest${s.n === 1 ? "" : "s"} · ${s.from}→${s.to}` };
    })
    .sort((a, b) => b.value - a.value);
}

async function duelBoard(): Promise<Row[]> {
  const rows = await db
    .select({ ...base, value: users.duelRating, w: users.duelWins, l: users.duelLosses, d: users.duelDraws })
    .from(users)
    .where(and(visibleMember, sql`${users.duelWins} + ${users.duelLosses} + ${users.duelDraws} > 0`))
    .orderBy(desc(users.duelRating));
  return rows.map(({ w, l, d, ...r }) => ({ ...r, detail: `${w}W ${l}L${d ? ` ${d}D` : ""}` }));
}

export const SLEEP_TIERS = [
  { days: 90, name: "fossil" },
  { days: 30, name: "hibernating" },
  { days: 14, name: "asleep" },
  { days: 7, name: "dozing" },
] as const;

/** Fun name for how long a member has been asleep ("dozing" … "fossil"). */
export function sleepTier(days: number) {
  return SLEEP_TIERS.find((t) => days >= t.days)?.name ?? null;
}

/** TLE's ;slackers: this week's solves vs the member's own last 10 weeks. */
async function belowPace(): Promise<Row[]> {
  const now = Date.now();
  const since = new Date(now - 11 * 7 * 86400_000);
  const [recent, members] = await Promise.all([
    db.select({ userId: solves.userId, at: solves.solvedAt }).from(solves).where(gte(solves.solvedAt, since)),
    db.select(base).from(users).where(visibleMember),
  ]);
  const byUser = new Map<string, number[]>();
  for (const r of recent) {
    const w = Math.floor((now - r.at.getTime()) / (7 * 86400_000));
    if (w < 0 || w >= 11) continue;
    let weeks = byUser.get(r.userId);
    if (!weeks) {
      weeks = Array.from({ length: 11 }, () => 0);
      byUser.set(r.userId, weeks);
    }
    weeks[w]++;
  }
  const out: { row: Row; z: number }[] = [];
  for (const m of members) {
    const weeks = byUser.get(m.id);
    if (!weeks) continue;
    const history = weeks.slice(1);
    if (!history.some((x) => x > 0)) continue; // no recent history: that's the ZZZ board's job
    const pace = paceCheck(history, weeks[0]);
    if (!pace.slacking) continue;
    out.push({ row: { ...m, value: weeks[0], detail: `usually ${pace.mean.toFixed(1)}/week` }, z: pace.z });
  }
  return out.sort((a, b) => a.z - b.z).map((o) => o.row);
}

/** The ZZZ board: members with no solve (or no solve since joining) for SLEEP_AFTER_DAYS+ days. */
async function sleeping(): Promise<Row[]> {
  const rows = await db
    .select({ ...base, last: users.lastSolvedAt, joined: users.cfVerifiedAt })
    .from(users)
    .where(visibleMember);
  const now = Date.now();
  return rows
    .map(({ last, joined, ...r }) => {
      const value = daysAsleep(last, joined, now) ?? 0;
      const when = last ? `last solve ${new Date(last).toLocaleDateString("en-GB", { timeZone: TIME_ZONE, day: "numeric", month: "short", year: "numeric" })}` : "no solves yet";
      return { ...r, value, detail: `${sleepTier(value) ?? ""} · ${when}` };
    })
    .filter((r) => r.value >= SLEEP_AFTER_DAYS)
    .sort((a, b) => b.value - a.value);
}

/**
 * For a member who hasn't solved in a while: days asleep and a warm-up problem
 * slightly below their rating that they haven't solved. Same problem all day.
 */
export async function wakeUpQuest(userId: string, rating: number | null) {
  const [row] = await db
    .select({ last: sql<Date | null>`max(${solves.solvedAt})` })
    .from(solves)
    .where(eq(solves.userId, userId));
  const last = row?.last ? new Date(row.last) : null;
  const days = last ? Math.floor((Date.now() - last.getTime()) / 86400_000) : null;
  if (days != null && days < 3) return null;

  // Gentler after a long break.
  const drop = days == null || days >= 30 ? 300 : 100;
  const target = Math.min(3500, Math.max(800, Math.round(((rating || 800) - drop) / 100) * 100));
  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, userId));
  const [problem] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.rating, target), notInArray(problems.key, solved)))
    .orderBy(sql`md5(${problems.key} || ${userId} || ${dayKey(new Date())})`)
    .limit(1);
  return { days, problem: problem ?? null };
}

/** GIT GUD points (GP) from quests solved in [start, before). */
export async function gitGudBoard(start?: Date, before?: Date): Promise<Row[]> {
  const rows = await db
    .select({
      ...base,
      value: sql<number>`sum(${quests.gp})::int`,
      n: sql<number>`count(*)::int`,
      combo: users.questCombo,
    })
    .from(quests)
    .innerJoin(users, eq(users.id, quests.userId))
    .where(
      and(
        visibleMember,
        eq(quests.status, "solved"),
        start ? gte(quests.solvedAt, start) : undefined,
        before ? lt(quests.solvedAt, before) : undefined,
      ),
    )
    .groupBy(users.id)
    .orderBy(desc(sql`sum(${quests.gp})`), asc(sql`max(${quests.solvedAt})`));
  return rows.map(({ n, combo, ...r }) => ({ ...r, detail: `${n} gitgud${n === 1 ? "" : "s"}${combo ? ` · combo ${combo}` : ""}` }));
}

async function ratingBoard(): Promise<Row[]> {
  const rows = await db
    .select({ ...base, max: users.cfMaxRating, rank: users.cfRank })
    .from(users)
    .where(and(visibleMember, isNotNull(users.cfRating)))
    .orderBy(desc(users.cfRating));
  return rows.map(({ max, rank, ...r }) => ({ ...r, value: r.rating ?? 0, detail: `${rank ?? "unrated"} · max ${max ?? "-"}` }));
}

/** How each board's rows are computed (all sorted best first). */
const BOARD_ROWS: Record<BoardId, () => Promise<Row[]>> = {
  "gg-day": () => gitGudBoard(todayStart()),
  "gg-week": () => gitGudBoard(weekStart()),
  "gg-month": () => gitGudBoard(monthStart()),
  "gg-all": () => gitGudBoard(),
  streak: streaks,
  improved,
  duel: duelBoard,
  rating: ratingBoard,
  pace: belowPace,
  zzz: sleeping,
};

const loadBoard = cached(
  async (id: BoardId) => {
    const rows = await BOARD_ROWS[id]();
    // The ZZZ board is all sleepers already; no need to tag each row there.
    const asleep = id === "zzz" ? new Map<string, number>() : await sleepDaysByUser(rows.map((r) => r.id));
    return rows.map((r) => (asleep.has(r.id) ? { ...r, sleepDays: asleep.get(r.id) } : r));
  },
  ["arena:board"],
  { revalidate: 180, tags: ["boards", "sync"] },
);

/** One leaderboard, optionally limited to a batch, with sleepers tagged. */
export async function board(id: BoardId, filters: { batch?: number } = {}) {
  const rows = await loadBoard(id);
  return filters.batch ? rows.filter((r) => matches(r, filters)) : rows;
}

/** Members (of `ids`) whose last solve — or join date, if they never solved — is 7+ days ago. */
async function sleepDaysByUser(ids: string[]) {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: users.id, last: users.lastSolvedAt, joined: users.cfVerifiedAt })
    .from(users)
    .where(inArray(users.id, ids));
  const now = Date.now();
  for (const r of rows) {
    const days = daysAsleep(r.last, r.joined, now);
    if (days != null && days >= SLEEP_AFTER_DAYS) out.set(r.id, days);
  }
  return out;
}

function matches(r: Row, filters: { batch?: number }) {
  return !filters.batch || r.batch === filters.batch;
}

const loadRankMoves = cached(
  async (id: "gg-week" | "gg-month" | "gg-all", today: string) => {
    const start = id === "gg-week" ? weekStart() : id === "gg-month" ? monthStart() : undefined;
    const since = id === "gg-week" ? ammanMidnight(today) : new Date(Date.now() - 7 * 86400_000);
    if (start && since.getTime() <= start.getTime()) return null;
    return gitGudBoard(start, since);
  },
  ["arena:rank-moves"],
  { revalidate: 300, tags: ["boards", "sync"] },
);

/**
 * Ranks on the points boards as they stood earlier, so the board can show ▲/▼:
 * since midnight (Amman) on the weekly board, since 7 days ago on the monthly
 * and all-time ones. Null when the period started after that point.
 */
export async function rankMoves(id: BoardId, filters: { batch?: number } = {}) {
  if (id !== "gg-week" && id !== "gg-month" && id !== "gg-all") return null;
  const baseRows = await loadRankMoves(id, dayKey(new Date()));
  if (!baseRows) return null;
  const rows = baseRows.filter((r) => matches(r, filters));
  return { ranks: new Map(rows.map((r, i) => [r.id, i + 1])), since: id === "gg-week" ? "this morning" : "a week ago" };
}

const loadArenaMembers = cached(
  async () => db.select(base).from(users).where(visibleMember).orderBy(asc(users.cfHandleLower)),
  ["arena:members"],
  { revalidate: 600, tags: ["boards", "sync"] },
);

/** Everyone visible in the arena (optionally one batch), for "not on this board yet" lists. */
export async function arenaMembers(filters: { batch?: number } = {}) {
  const rows = await loadArenaMembers();
  return filters.batch ? rows.filter((r) => matches({ ...r, value: 0 }, filters)) : rows;
}

/**
 * One semester's board, kept for the archive: GIT GUD points earned, or
 * Codeforces rating gained, between its start and end (now, if current).
 */
export async function semesterBoard(kind: "gp" | "rating", s: { startsAt: Date; endsAt: Date | null }, filters: { batch?: number } = {}) {
  const rows = kind === "gp" ? await gitGudBoard(s.startsAt, s.endsAt ?? undefined) : await improved(s.startsAt, s.endsAt ?? undefined);
  return rows.filter((r) => r.value > 0 && matches(r, filters));
}

/** Rating gained this season per member (the "most improved" numbers), for the rating board. */
export async function seasonGains() {
  return new Map((await loadBoard("improved")).map((r) => [r.id, r.value]));
}

/** Midnight today in Amman: when the daily board started. */
export function todayStart(now = new Date()) {
  return ammanMidnight(dayKey(now));
}

/** When the daily/weekly/monthly board starts over. */
export function resetsAt(id: BoardId) {
  if (id === "gg-day") return ammanMidnight(addDaysKey(dayKey(new Date()), 1));
  if (id === "gg-week") return new Date(weekStart().getTime() + 7 * 86400_000);
  if (id === "gg-month") return nextMonthStart();
  return null;
}

/** Batch years that have visible members, newest first (for the scope picker). */
export const batches = cached(
  async () => {
    const rows = await db
      .selectDistinct({ batch: users.batch })
      .from(users)
      .where(and(visibleMember, isNotNull(users.batch)))
      .orderBy(desc(users.batch));
    return rows.map((r) => r.batch!);
  },
  ["arena:batches"],
  { revalidate: 600, tags: ["boards", "sync"] },
);

const loadRecentSolves = cached(
  async (limit: number) => {
    const rows = await db
      .select({
        handle: sql<string>`${users.cfHandle}`,
        rating: users.cfRating,
        problemKey: solves.problemKey,
        problemName: solves.problemName,
        problemRating: solves.problemRating,
        points: solves.points,
        solvedAt: solves.solvedAt,
      })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(and(visibleMember, eq(solves.private, false), gte(solves.solvedAt, new Date(Date.now() - 14 * 86400_000))))
      .orderBy(desc(solves.solvedAt))
      .limit(limit);
    return rows.map((r) => ({ ...r, solvedAt: r.solvedAt.toISOString() }));
  },
  ["arena:recent-solves"],
  { revalidate: 60, tags: ["boards", "sync"] },
);

/** Latest solves for the CRT ticker. */
export async function recentSolves(limit = 12) {
  const rows = await loadRecentSolves(limit);
  return rows.map((r) => ({ ...r, solvedAt: new Date(r.solvedAt) }));
}

/** Number of visible (verified, not hidden or banned) members. */
export const memberCount = cached(
  async () => {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(visibleMember);
    return n;
  },
  ["arena:member-count"],
  { revalidate: 300, tags: ["boards", "sync"] },
);

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

/** A member's last 5 finished duels, with each opponent's handle and rating. */
async function profileDuels(memberId: string) {
  const duelRows = await db
    .select()
    .from(duels)
    .where(and(eq(duels.status, "finished"), or(eq(duels.challengerId, memberId), eq(duels.opponentId, memberId))))
    .orderBy(desc(duels.finishedAt))
    .limit(5);
  const opponentIds = duelRows.map((d) => (d.challengerId === memberId ? d.opponentId : d.challengerId));
  const opponents = opponentIds.length
    ? await db.select({ id: users.id, handle: users.cfHandle, rating: users.cfRating, hidden: users.hidden }).from(users).where(inArray(users.id, opponentIds))
    : [];
  return duelRows.map((d) => {
    // A hidden opponent stays unnamed on this (public) profile.
    const opp = opponents.find((o) => o.id === (d.challengerId === memberId ? d.opponentId : d.challengerId) && !o.hidden);
    return {
      id: d.id,
      opponent: opp?.handle ?? "?",
      opponentRating: opp?.rating ?? null,
      result: d.winnerId === memberId ? ("win" as const) : d.winnerId ? ("loss" as const) : ("draw" as const),
      delta: d.challengerId === memberId ? d.challengerDelta : d.opponentDelta,
      problemRating: d.problemRating ?? d.targetRating,
      rated: d.rated,
      at: d.finishedAt,
    };
  });
}

/** Everything the profile page /u/<handle> shows. Hidden members are visible only to themselves. */
export async function profile(handle: string, viewerId?: string, opts?: { allowAlias?: boolean }) {
  const lower = handle.trim().toLowerCase();
  if (!lower) return null;
  let [member] = await db
    .select()
    .from(users)
    .where(and(eq(users.cfHandleLower, lower), eq(users.banned, false)));
  if (!member && opts?.allowAlias !== false) {
    const alias = await findMemberByHandleAlias(lower);
    if (alias && !alias.banned && (!alias.hidden || alias.id === viewerId)) {
      [member] = await db
        .select()
        .from(users)
        .where(and(eq(users.id, alias.id), eq(users.banned, false)));
    }
  }
  if (!member || !member.cfHandle) return null;
  if (member.hidden && member.id !== viewerId) return null;

  // Everything below only needs the member: one round trip's wait instead of six.
  const [all, history, recentDuels, weekBoard, [gp]] = await Promise.all([
    db.select().from(solves).where(eq(solves.userId, member.id)).orderBy(desc(solves.solvedAt)),
    db.select().from(ratingChanges).where(eq(ratingChanges.userId, member.id)).orderBy(asc(ratingChanges.at)),
    profileDuels(member.id),
    board("gg-week"),
    db
      .select({
        week: sql<number>`coalesce(sum(${quests.gp}) filter (where ${quests.solvedAt} >= ${weekStart().toISOString()}::timestamptz), 0)::int`,
        month: sql<number>`coalesce(sum(${quests.gp}) filter (where ${quests.solvedAt} >= ${monthStart().toISOString()}::timestamptz), 0)::int`,
        all: sql<number>`coalesce(sum(${quests.gp}), 0)::int`,
        done: sql<number>`count(*)::int`,
      })
      .from(quests)
      .where(and(eq(quests.userId, member.id), eq(quests.status, "solved"))),
  ]);
  const ratingPerDay = buildRatingPerDay(all);
  const perDay = new Map<string, number>();
  for (const [d, info] of ratingPerDay) perDay.set(d, info.count);
  const days = [...ratingPerDay.keys()];

  const tagCount = new Map<string, number>();
  for (const s of all) for (const t of s.tags) if (t !== "*special") tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  const buckets = new Map<number, number>();
  let unrated = 0;
  for (const s of all) {
    if (s.problemRating) buckets.set(s.problemRating, (buckets.get(s.problemRating) ?? 0) + 1);
    else unrated++;
  }
  const weekRank = weekBoard.findIndex((r) => r.id === member.id) + 1 || null;

  return {
    member,
    buckets,
    unrated,
    recentDuels,
    weekRank,
    contests: history.length,
    giantSlayer: all.some((s) => s.points >= 40),
    totalSolved: all.length,
    gymSolved: all.filter((s) => s.contestId >= 100000).length,
    privateSolved: all.filter((s) => s.private).length,
    solvePoints: all.map((s) => [s.solvedAt.getTime(), s.problemRating] as [number, number | null]),
    gp,
    streak: currentStreak(days),
    bestStreak: longestStreak(days),
    hardest: all.reduce<(typeof all)[number] | null>((h, s) => ((s.problemRating ?? 0) > (h?.problemRating ?? 0) ? s : h), null),
    perDay,
    ratingPerDay,
    tags,
    history,
    recent: all.slice(0, 12),
  };
}

/** "Synced with Codeforces 3 min ago." for page footers. */
export async function lastSyncedLabel() {
  const last = await lastSyncAt();
  if (!last) return "Not synced with Codeforces yet.";
  const m = Math.round((Date.now() - last.getTime()) / 60000);
  return `Synced with Codeforces ${m < 1 ? "just now" : `${m} min ago`}.`;
}
