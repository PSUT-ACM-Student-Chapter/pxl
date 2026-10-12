import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, liveEvents, users } from "@/db";
import * as cf from "./cf";
import { getKv, setKv, tryLock, unlock } from "./sync";

// Live contest mode. While an official Codeforces round runs, /live polls
// members' own submissions (user.status — the only per-member data Codeforces
// still serves during a round) and rebuilds a PSUT-only feed and standings.
// Polling happens only while someone has /live open, a few members per tick.

const LIVE_PHASES = new Set(["CODING", "PENDING_SYSTEM_TEST", "SYSTEM_TEST"]);
const COUNTED = new Set(["CONTESTANT", "OUT_OF_COMPETITION"]);
const TICK_EVERY_MS = 4000;
const PER_TICK = 3;
const ONLINE_EVERY_MS = 60_000;

export type ContestInfo = { id: number; name: string; phase: string; start: number; durationSec: number };
type ContestsState = { checkedAt: number; live: ContestInfo[]; upcoming: ContestInfo[]; recent: ContestInfo[] };

function toInfo(c: cf.CfContest): ContestInfo {
  return { id: c.id, name: c.name, phase: c.phase, start: (c.startTimeSeconds ?? 0) * 1000, durationSec: c.durationSeconds };
}

/** Live / upcoming / just-finished rounds, cached so pages don't hit Codeforces. */
export async function contestsState(): Promise<ContestsState> {
  const raw = await getKv("live:contests");
  const cached = raw ? (JSON.parse(raw) as ContestsState) : null;
  const now = Date.now();
  const soon = cached?.upcoming.some((c) => c.start - now < 10 * 60_000) ?? false;
  const maxAge = cached && (cached.live.length || soon) ? 60_000 : 5 * 60_000;
  if (cached && now - cached.checkedAt < maxAge) return cached;

  try {
    const list = await cf.contestList();
    const live = list.filter((c) => LIVE_PHASES.has(c.phase)).map(toInfo);
    const upcoming = list
      .filter((c) => c.phase === "BEFORE" && c.startTimeSeconds && c.startTimeSeconds * 1000 - now < 14 * 86400_000)
      .map(toInfo)
      .sort((a, b) => a.start - b.start)
      .slice(0, 12);
    // The most recent finished round(s) — Div. 1 and Div. 2 often share a start time.
    const finished = list.filter((c) => c.phase === "FINISHED" && c.startTimeSeconds).map(toInfo);
    const lastStart = Math.max(0, ...finished.map((c) => c.start));
    const recent = finished.filter((c) => c.start === lastStart);
    const state = { checkedAt: now, live, upcoming, recent };
    await setKv("live:contests", JSON.stringify(state));
    return state;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

/** Cheap check for the nav/home banner: uses only the cached state. */
export async function cachedLiveContests() {
  const raw = await getKv("live:contests");
  if (!raw) return [];
  const state = JSON.parse(raw) as ContestsState;
  const now = Date.now();
  const running = (c: ContestInfo) => c.start <= now && now < c.start + c.durationSec * 1000 + 3 * 3600_000;
  // Also count "upcoming" rounds whose start time has passed since the cache was written.
  return [...state.live, ...state.upcoming].filter(running);
}

type Member = { id: string; handle: string };

/** Members who were online on Codeforces since the round(s) started, refreshed each minute (one API call). */
async function candidates(live: ContestInfo[]): Promise<Member[]> {
  const raw = await getKv("live:candidates");
  const cached = raw ? (JSON.parse(raw) as { at: number; members: Member[] }) : null;
  if (cached && Date.now() - cached.at < ONLINE_EVERY_MS) return cached.members;

  const all = await db
    .select({ id: users.id, handle: users.cfHandle })
    .from(users)
    .where(and(isNotNull(users.cfHandle), eq(users.hidden, false), eq(users.banned, false)));
  const since = Math.min(...live.map((c) => c.start)) - 30 * 60_000;
  const infos = all.length ? await cf.userInfo(all.map((m) => m.handle!)).catch(() => null) : [];
  const online = new Set(
    (infos ?? []).filter((i) => i.lastOnlineTimeSeconds * 1000 >= since).map((i) => i.handle.toLowerCase()),
  );
  // Anyone who already submitted in the round stays on the list.
  const ids = live.map((c) => c.id);
  const active = new Set(
    (await db.selectDistinct({ userId: liveEvents.userId }).from(liveEvents).where(inArray(liveEvents.contestId, ids))).map(
      (r) => r.userId,
    ),
  );
  const members = all
    .filter((m) => (infos ? online.has(m.handle!.toLowerCase()) : true) || active.has(m.id))
    .map((m) => ({ id: m.id, handle: m.handle! }));
  await setKv("live:candidates", JSON.stringify({ at: Date.now(), members }));
  return members;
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
    const members = await candidates(live);
    if (!members.length) return;
    const polled = JSON.parse((await getKv("live:polled")) ?? "{}") as Record<string, number>;
    const batch = [...members].sort((a, b) => (polled[a.id] ?? 0) - (polled[b.id] ?? 0)).slice(0, PER_TICK);
    const liveIds = new Set(live.map((c) => c.id));

    for (const m of batch) {
      polled[m.id] = Date.now();
      let subs: cf.CfSubmission[];
      try {
        subs = await cf.userStatus(m.handle, 1, 30);
      } catch {
        continue;
      }
      for (const s of subs) {
        if (!s.contestId || !liveIds.has(s.contestId) || !COUNTED.has(s.author.participantType)) continue;
        const verdict = s.verdict ?? "TESTING";
        await db
          .insert(liveEvents)
          .values({
            submissionId: s.id,
            contestId: s.contestId,
            userId: m.id,
            problemIndex: s.problem.index,
            problemName: s.problem.name.slice(0, 200),
            verdict,
            passedTests: s.passedTestCount,
            relativeSec: Math.max(0, s.relativeTimeSeconds),
            at: new Date(s.creationTimeSeconds * 1000),
          })
          .onConflictDoUpdate({ target: liveEvents.submissionId, set: { verdict, passedTests: s.passedTestCount } });
      }
    }
    await setKv("live:polled", JSON.stringify(polled));
  } finally {
    await unlock("live");
  }
}

// ---------------------------------------------------------------------------
// What /live shows
// ---------------------------------------------------------------------------

export type LiveView = Awaited<ReturnType<typeof liveView>>;

export async function liveView() {
  const state = await contestsState();
  const focus = state.live.length ? state.live : state.recent;
  const ids = focus.map((c) => c.id);
  const rows = ids.length
    ? await db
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
        .where(and(inArray(liveEvents.contestId, ids), eq(users.hidden, false)))
        .orderBy(desc(liveEvents.at))
    : [];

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
    isLive: state.live.length > 0,
    contests: focus,
    upcoming: state.upcoming,
    feed: rows.slice(0, 120).map((r) => ({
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
