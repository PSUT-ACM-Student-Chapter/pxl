import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { after } from "next/server";
import { db, liveEvents, problems, users } from "@/db";
import { getContestFilter } from "./admin";
import * as cf from "./cf";
import { bustTag, cached } from "./cache";
import { isContestHidden } from "./contest-filter";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { recordLiveEvents } from "./sync";
import { visibleMember } from "./filters";

// Live contest mode. While an official Codeforces round runs, /live polls
// members' own submissions (user.status — the only per-member data Codeforces
// still serves during a round) and rebuilds a PSUT-only feed and standings.
// Polling happens only while someone has /live open, a few members per tick.

const LIVE_PHASES = new Set(["CODING", "PENDING_SYSTEM_TEST", "SYSTEM_TEST"]);
const TICK_EVERY_MS = 4000;
const PER_TICK = 3;
const MEMBERS_EVERY_MS = 60_000;
// Members with no submission in the round yet are re-polled at most this often,
// so the ones actually competing get most of the API budget.
const IDLE_REPOLL_MS = 45_000;

export type ContestInfo = { id: number; name: string; phase: string; start: number; durationSec: number };
export type ContestProblem = { index: string; name: string; rating: number | null };
type ContestsState = { checkedAt: number; live: ContestInfo[]; upcoming: ContestInfo[]; recent: ContestInfo[] };

function toInfo(c: cf.CfContest): ContestInfo {
  return { id: c.id, name: c.name, phase: c.phase, start: (c.startTimeSeconds ?? 0) * 1000, durationSec: c.durationSeconds };
}

function contestsMaxAge(state: ContestsState | null, now: number, filter: { maxDurationHours: number | null; ignorePatterns: string[]; allowedIds: string[] }, hidden: Set<number>) {
  if (!state) return 5 * 60_000;
  const visible = (c: ContestInfo) => !hidden.has(c.id) && !isContestHidden({ key: `cf:${c.id}`, name: c.name, durationSec: c.durationSec }, filter);
  const hasLive = state.live.some(visible);
  const soon = state.upcoming.some((c) => visible(c) && c.start - now < 10 * 60_000);
  return hasLive || soon ? 60_000 : 5 * 60_000;
}

/** Unfiltered live / upcoming / recent rounds, cached so pages don't hit Codeforces. */
export async function rawContestsState(opts?: { backgroundRefresh?: boolean }): Promise<ContestsState> {
  const now = Date.now();
  const [filter, hidden] = await Promise.all([getContestFilter(), hiddenRoundIds()]);
  if (opts?.backgroundRefresh) {
    const existing = await loadContestsState();
    if (existing) {
      if (now - existing.checkedAt >= contestsMaxAge(existing, now, filter, hidden)) {
        try {
          after(async () => {
            if (!(await tryLock("live:contests-refresh", 30_000))) return;
            try {
              await rawContestsState();
            } catch (e) {
              console.error("[live] background contest refresh failed", e);
            } finally {
              await unlock("live:contests-refresh");
            }
          });
        } catch {
          // Outside a Next.js request context — serve cached as-is.
        }
      }
      return existing;
    }
  }

  const raw = await getKv("live:contests");
  const existing = raw ? (JSON.parse(raw) as ContestsState) : null;
  if (existing && now - existing.checkedAt < contestsMaxAge(existing, now, filter, hidden)) return existing;

  try {
    const list = await cf.contestList();
    const live = list.filter((c) => LIVE_PHASES.has(c.phase)).map(toInfo);
    const upcoming = list
      .filter((c) => c.phase === "BEFORE" && c.startTimeSeconds && c.startTimeSeconds * 1000 - now < 14 * 86400_000)
      .map(toInfo)
      .sort((a, b) => a.start - b.start)
      .slice(0, 30);
    // Keep the last few finished rounds so filtering on read still finds the latest visible one.
    const recent = list
      .filter((c) => c.phase === "FINISHED" && c.startTimeSeconds)
      .map(toInfo)
      .sort((a, b) => b.start - a.start)
      .slice(0, 10);
    const state = { checkedAt: now, live, upcoming, recent };
    await setKv("live:contests", JSON.stringify(state));
    bustTag("live-contests");
    return state;
  } catch (e) {
    if (existing) return existing;
    throw e;
  }
}

/** Live / upcoming / just-finished rounds with admin contest filters and overrides applied. */
export async function contestsState(opts?: { backgroundRefresh?: boolean }): Promise<ContestsState> {
  const [state, filter, hidden] = await Promise.all([rawContestsState(opts), getContestFilter(), hiddenRoundIds()]);
  const visible = (c: ContestInfo) => !hidden.has(c.id) && !isContestHidden({ key: `cf:${c.id}`, name: c.name, durationSec: c.durationSec }, filter);
  const finished = state.recent.filter(visible);
  // The most recent finished round(s) — Div. 1 and Div. 2 often share a start time.
  const lastStart = Math.max(0, ...finished.map((c) => c.start));
  return {
    checkedAt: state.checkedAt,
    live: state.live.filter(visible),
    upcoming: state.upcoming.filter(visible).slice(0, 12),
    recent: finished.filter((c) => c.start === lastStart),
  };
}

// Rounds an admin hid from the Live tab (an unrated round the name check missed, e.g. a 7-day one).
export type HiddenRound = { id: number; name: string };

async function readHiddenRoundsUncached(): Promise<HiddenRound[]> {
  return JSON.parse((await getKv("live:hidden")) ?? "[]") as HiddenRound[];
}

const loadHiddenRounds = cached(
  readHiddenRoundsUncached,
  ["arena:live-hidden"],
  { revalidate: 300, tags: ["live-contests"] },
);

export async function hiddenRounds(): Promise<HiddenRound[]> {
  return loadHiddenRounds();
}

export async function hiddenRoundIds() {
  return new Set((await hiddenRounds()).map((r) => r.id));
}

/** Hide a round everywhere (like an unrated one), or show it again. */
export async function setRoundHidden(round: HiddenRound, hide: boolean) {
  const rest = (await readHiddenRoundsUncached()).filter((r) => r.id !== round.id);
  await setKv("live:hidden", JSON.stringify(hide ? [...rest, round] : rest));
  bustTag("live-contests");
}

const loadContestsState = cached(
  async (): Promise<ContestsState | null> => {
    const raw = await getKv("live:contests");
    return raw ? (JSON.parse(raw) as ContestsState) : null;
  },
  ["arena:live-contests"],
  { revalidate: 60, tags: ["live-contests"] },
);

/** Cheap check for the nav/home banner: uses only the cached state. */
export async function cachedLiveContests() {
  const [state, filter, hidden] = await Promise.all([loadContestsState(), getContestFilter(), hiddenRoundIds()]);
  if (!state) return [];
  const now = Date.now();
  const running = (c: ContestInfo) =>
    !hidden.has(c.id) &&
    !isContestHidden({ key: `cf:${c.id}`, name: c.name, durationSec: c.durationSec }, filter) &&
    c.start <= now &&
    now < c.start + c.durationSec * 1000 + 3 * 3600_000;
  // Also count "upcoming" rounds whose start time has passed since the cache was written.
  return [...state.live, ...state.upcoming].filter(running);
}

type Member = { id: string; handle: string };

/**
 * Every visible member, plus which ones already submitted in the round(s).
 * (Codeforces' last-online time can't be used to narrow this: it lags by hours
 * for members who stay logged in, which once hid half of PSUT from /live.)
 */
async function candidates(live: ContestInfo[]): Promise<{ members: Member[]; active: string[] }> {
  const raw = await getKv("live:candidates");
  const cached = raw ? (JSON.parse(raw) as { at: number; members: Member[]; active: string[] }) : null;
  if (cached?.active && Date.now() - cached.at < MEMBERS_EVERY_MS) return cached;

  const all = await db
    .select({ id: users.id, handle: users.cfHandle })
    .from(users)
    .where(visibleMember);
  const members = all.map((m) => ({ id: m.id, handle: m.handle! }));
  const active = (
    await db
      .selectDistinct({ userId: liveEvents.userId })
      .from(liveEvents)
      .where(inArray(liveEvents.contestId, live.map((c) => c.id)))
  ).map((r) => r.userId);
  const result = { members, active };
  await setKv("live:candidates", JSON.stringify({ at: Date.now(), ...result }));
  return result;
}

/** One polling step: a few members' latest submissions, least recently checked first. */
export async function liveTick() {
  const { live } = await contestsState();
  if (!live.length) return;
  const last = Number((await getKv("live:tick")) ?? 0);
  if (Date.now() - last < TICK_EVERY_MS) return;
  if (!(await tryLock("live", 30_000))) return;
  try {
    await setKv("live:tick", String(Date.now()));
    const { members, active } = await candidates(live);
    if (!members.length) return;
    const polled = JSON.parse((await getKv("live:polled")) ?? "{}") as Record<string, number>;
    const competing = new Set(active);
    const due = (m: Member) => (polled[m.id] ?? 0) + (competing.has(m.id) ? 0 : IDLE_REPOLL_MS);
    const batch = [...members].sort((a, b) => due(a) - due(b)).slice(0, PER_TICK);
    const liveIds = new Set(live.map((c) => c.id));

    for (const m of batch) {
      polled[m.id] = Date.now();
      try {
        await recordLiveEvents(m.id, await cf.userStatus(m.handle, 1, 30), liveIds);
      } catch {
        // Codeforces hiccup: this member is retried on a later tick
      }
    }
    await setKv("live:polled", JSON.stringify(polled));
  } finally {
    await unlock("live");
  }
}

/**
 * Once a round is over, fetch every member's submissions one time so nobody is
 * missing from its results, even if no one had /live open. Run from the cron;
 * stops at the time budget and resumes on the next run.
 */
export async function sweepFinishedRounds(budgetMs = 15_000) {
  const started = Date.now();
  const { live, recent } = await contestsState();
  // By end of coding, not phase: Educational/Div. 3 rounds go FINISHED → hacking
  // → SYSTEM_TEST → FINISHED over ~12 h, and the results matter the whole time.
  const ended = (c: ContestInfo) => c.start + c.durationSec * 1000;
  const due = [...live, ...recent].filter((c) => ended(c) < started && started - ended(c) < 48 * 3600_000);
  if (!due.length || !(await tryLock("live-sweep", 60_000))) return;
  try {
    const done = new Map<number, Set<string>>();
    for (const c of due) done.set(c.id, new Set(JSON.parse((await getKv(`live:swept:${c.id}`)) ?? "[]") as string[]));
    const ids = new Set(due.map((c) => c.id));
    const members = await db
      .select({ id: users.id, handle: users.cfHandle })
      .from(users)
      .where(and(isNotNull(users.cfHandle), eq(users.banned, false)));
    for (const m of members) {
      if (due.every((c) => done.get(c.id)!.has(m.id))) continue;
      if (Date.now() - started > budgetMs) break;
      try {
        await recordLiveEvents(m.id, await cf.userStatus(m.handle!, 1, 100), ids);
        for (const c of due) done.get(c.id)!.add(m.id);
      } catch {
        // retried next run
      }
    }
    for (const c of due) await setKv(`live:swept:${c.id}`, JSON.stringify([...done.get(c.id)!]));
  } finally {
    await unlock("live-sweep");
  }
}

// ---------------------------------------------------------------------------
// What /live shows
// ---------------------------------------------------------------------------

function compareProblemIndex(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

type CachedProblems = { checkedAt: number; problems: ContestProblem[]; source?: "cf" | "fallback" };

/**
 * Full official problem list for a contest, cached in KV.
 * Uses Codeforces contest.standings (from=1&count=1&showUnofficial=true) so it works
 * both during live rounds and right after they end, falling back to the local problems
 * table only temporarily (60s TTL) so a partial DB fallback never gets stuck for 7 days.
 */
async function contestProblems(contestId: number, isLive: boolean): Promise<ContestProblem[]> {
  const key = `live:problems:${contestId}`;
  const raw = await getKv(key);
  const cached = raw ? (JSON.parse(raw) as CachedProblems) : null;
  const now = Date.now();
  const authoritative = cached?.source === "cf" && cached.problems.length > 0;
  const ttl = authoritative ? (isLive ? 10 * 60_000 : 7 * 86400_000) : 60_000;
  if (cached && now - cached.checkedAt < ttl) return cached.problems;

  const lockKey = `live:problems-lock:${contestId}`;
  if (!(await tryLock(lockKey, 30_000))) {
    if (cached?.problems.length) return cached.problems;
    const dbRows = await db
      .select({ index: problems.index, name: problems.name, rating: problems.rating })
      .from(problems)
      .where(eq(problems.contestId, contestId));
    return dbRows.sort((a, b) => compareProblemIndex(a.index, b.index));
  }

  try {
    let list: ContestProblem[] = [];
    let fromCf = false;
    try {
      const res = await cf.contestStandings(contestId, { from: 1, count: 1, showUnofficial: true });
      list = res.problems.map((p) => ({ index: p.index, name: p.name, rating: p.rating ?? null }));
      fromCf = list.length > 0;
    } catch {
      // Codeforces unavailable: fall through to stale authoritative cache or local DB.
    }

    if (fromCf) {
      await setKv(key, JSON.stringify({ checkedAt: now, problems: list, source: "cf" } satisfies CachedProblems));
      return list;
    }

    // Never downgrade an already-authoritative CF problem list to a partial DB fallback.
    if (authoritative && cached) {
      await setKv(
        key,
        JSON.stringify({ checkedAt: now - ttl + 60_000, problems: cached.problems, source: "cf" } satisfies CachedProblems),
      );
      return cached.problems;
    }

    const dbRows = await db
      .select({ index: problems.index, name: problems.name, rating: problems.rating })
      .from(problems)
      .where(eq(problems.contestId, contestId));
    list = dbRows.sort((a, b) => compareProblemIndex(a.index, b.index));

    // Cache fallback with short TTL (60s) so the next request retries CF for the full problem list.
    await setKv(key, JSON.stringify({ checkedAt: now, problems: list, source: "fallback" } satisfies CachedProblems));
    return list;
  } finally {
    await unlock(lockKey);
  }
}

export type LiveView = Awaited<ReturnType<typeof liveView>>;

export async function liveView() {
  const state = await contestsState();
  const isLive = state.live.length > 0;
  const focus = isLive ? state.live : state.recent;
  const ids = focus.map((c) => c.id);
  const [rows, officialLists] = await Promise.all([
    ids.length
      ? db
          .select({
            id: liveEvents.submissionId,
            contestId: liveEvents.contestId,
            userId: liveEvents.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            index: liveEvents.problemIndex,
            name: liveEvents.problemName,
            verdict: liveEvents.verdict,
            passedTests: liveEvents.passedTests,
            sec: liveEvents.relativeSec,
            at: liveEvents.at,
          })
          .from(liveEvents)
          .innerJoin(users, eq(users.id, liveEvents.userId))
          .where(and(inArray(liveEvents.contestId, ids), visibleMember))
          .orderBy(desc(liveEvents.at))
      : Promise.resolve([]),
    Promise.all(focus.map((c) => contestProblems(c.id, isLive))),
  ]);

  // Ensure every problem seen in liveEvents is present even if CF + DB missed it.
  const contests = focus.map((c, i) => {
    const list = [...officialLists[i]];
    const seen = new Set(list.map((p) => p.index));
    const extras: ContestProblem[] = [];
    for (const r of rows) {
      if (r.contestId === c.id && !seen.has(r.index)) {
        seen.add(r.index);
        extras.push({ index: r.index, name: r.name, rating: null });
      }
    }
    if (extras.length) {
      list.push(...extras);
      list.sort((a, b) => compareProblemIndex(a.index, b.index));
    }
    return { ...c, problems: list };
  });

  // First PSUT accepted submission on each problem.
  const firstBlood = new Map<string, number>();
  for (const r of [...rows].reverse()) {
    const key = `${r.contestId}-${r.index}`;
    if (r.verdict === "OK" && !firstBlood.has(key)) firstBlood.set(key, r.id);
  }

  // Unofficial PSUT standings: solved count, then total minutes + 10 per rejected try before AC.
  type Cell = { acSec: number | null; wrong: number; pending: boolean };
  const table = new Map<string, { handle: string; rating: number | null; contestId: number; cells: Map<string, Cell> }>();
  for (const r of [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const key = `${r.userId}:${r.contestId}`;
    if (!table.has(key)) table.set(key, { handle: r.handle!, rating: r.rating, contestId: r.contestId, cells: new Map() });
    const cells = table.get(key)!.cells;
    const cell = cells.get(r.index) ?? { acSec: null, wrong: 0, pending: false };
    if (cell.acSec == null) {
      if (r.verdict === "OK") cell.acSec = r.sec;
      else if (r.verdict === "TESTING") cell.pending = true;
      else if (r.verdict !== "COMPILATION_ERROR" && r.verdict !== "SKIPPED") cell.wrong++;
    }
    cells.set(r.index, cell);
  }
  const standings = [...table.values()]
    .map((t) => {
      const solved = [...t.cells.values()].filter((c) => c.acSec != null);
      return {
        handle: t.handle,
        rating: t.rating,
        contestId: t.contestId,
        solved: solved.length,
        penalty: solved.reduce((n, c) => n + Math.floor(c.acSec! / 60) + 10 * c.wrong, 0),
        cells: Object.fromEntries(t.cells),
      };
    })
    .sort((a, b) => b.solved - a.solved || a.penalty - b.penalty);

  return {
    serverNow: Date.now(),
    isLive,
    contests,
    upcoming: state.upcoming,
    feed: rows.slice(0, 500).map((r) => ({
      id: r.id,
      contestId: r.contestId,
      handle: r.handle!,
      rating: r.rating,
      index: r.index,
      name: r.name,
      verdict: r.verdict,
      passedTests: r.passedTests,
      sec: r.sec,
      firstBlood: firstBlood.get(`${r.contestId}-${r.index}`) === r.id,
    })),
    standings,
  };
}

