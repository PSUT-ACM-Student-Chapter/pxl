import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { contests, db, minidivEvents, minidivPlayers, minidivProblems, minidivs, problems, solves, users } from "@/db";
import * as cf from "./cf";
import { hasCapabilityByUserId } from "./policy";
import { isFreeVerdict, PENALTY_SEC, UNRATED_BASE } from "./scoring";
import { NEWEST_POOL, normalProblem, pickRandom, shuffle } from "./filters";
import { DIVISIONS } from "./gitgud";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue } from "./contests-unified-rules";

// Mini Div: the TLE bot's ;mashup turned into a real timed contest. A host
// schedules it, members join in the lobby, and at the start PXL picks problems
// around the players' average rating (within ±300 of avg + offset, like TLE)
// that no player has solved. Standings use ICPC rules: solved, then penalty
// (minutes to accepted + 20 per rejected try before it).

export const COUNTS = [4, 5, 6] as const;
export const DURATIONS = [60, 90, 120, 150] as const;
const POLL_EVERY_MS = 5000;
const PER_TICK = 3;
const GRACE_MS = 5 * 60_000;

/**
 * The "by letter" mode, kept in the `tag` column: "@letters:div2" takes A
 * from a Div. 2 round, B from another Div. 2 round, and so on; plain
 * "@letters" picks a random Div. 1–4 for each letter. Rating and topic don't
 * apply. A pick with an easy and a hard version (C1/C2) brings all of them.
 */
export const LETTERS_MODE = "@letters";
export const LETTER_DIVS = DIVISIONS.filter((d) => d.id !== "edu");
export type LetterDiv = (typeof LETTER_DIVS)[number]["id"];

/** The divisions a by-letter tag draws from (null if it isn't one). */
export function lettersDivs(tag: string | null) {
  if (tag === LETTERS_MODE) return [...LETTER_DIVS];
  const m = tag?.match(/^@letters:(div[1-4])$/);
  return m ? LETTER_DIVS.filter((d) => d.id === m[1]) : null;
}

/** "Div. 2" / "random Div. 1–4", for a by-letter tag. */
export function lettersLabel(tag: string | null) {
  const divs = lettersDivs(tag);
  if (!divs) return null;
  return divs.length === 1 ? `by letter · ${divs[0].label}` : "by letter · random Div. 1–4";
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
export type Minidiv = typeof minidivs.$inferSelect;

/** Schedule a Mini Div; the host joins automatically. At most 2 open rounds per host. */
export async function createMinidiv(
  hostId: string,
  input: {
    title: string;
    problemCount: number;
    durationMin: number;
    ratingOffset: number;
    tag: string | null;
    startsAt: Date;
    deliveryMode?: "online" | "onsite" | "hybrid";
    venue?: string | null;
    problemSource?: "polygon" | "codeforces" | "links" | "mixed";
  },
): Promise<Result<{ id: string }>> {
  const open = await db
    .select({ id: minidivs.id })
    .from(minidivs)
    .where(and(eq(minidivs.hostId, hostId), inArray(minidivs.status, ["lobby", "running"])));
  if (open.length >= 2) return { ok: false, error: "You're already hosting 2 Mini Divs. Let one finish first." };
  const deliveryMode = normalizeDeliveryMode(input.deliveryMode, "online");
  const [md] = await db
    .insert(minidivs)
    .values({
      hostId,
      title: input.title,
      problemCount: input.problemCount,
      durationMin: input.durationMin,
      ratingOffset: input.ratingOffset,
      tag: input.tag,
      startsAt: input.startsAt,
      deliveryMode,
      venue: normalizeVenue(input.venue, deliveryMode),
      problemSource: normalizeProblemSource(input.problemSource, "codeforces"),
    })
    .returning({ id: minidivs.id });
  await db.insert(minidivPlayers).values({ minidivId: md.id, userId: hostId });
  return { ok: true, id: md.id };
}

/** Join a lobby (no player limit). */
export async function joinMinidiv(id: string, userId: string): Promise<Result> {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby") return { ok: false, error: "This Mini Div isn't taking players anymore." };
  await db.insert(minidivPlayers).values({ minidivId: id, userId }).onConflictDoNothing();
  return { ok: true };
}

/** Leave a lobby (the host can't leave; they cancel instead). */
export async function leaveMinidiv(id: string, userId: string) {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby" || md.hostId === userId) return;
  await db.delete(minidivPlayers).where(and(eq(minidivPlayers.minidivId, id), eq(minidivPlayers.userId, userId)));
}

/** The host cancels before the start. */
export async function cancelMinidiv(id: string, userId: string) {
  const cancelled = await db
    .update(minidivs)
    .set({ status: "cancelled" })
    .where(and(eq(minidivs.id, id), eq(minidivs.hostId, userId), eq(minidivs.status, "lobby")))
    .returning({ id: minidivs.id });
  if (cancelled.length) {
    const { endContestSessionForTarget } = await import("./ide-contest");
    await endContestSessionForTarget({ minidivId: id }).catch(() => {});
  }
}

/**
 * Start a lobby now instead of at its start time: for the host or an admin.
 * One player is enough: a solo Mini Div is a timed practice round.
 */
export async function forceStartMinidiv(id: string, by: { id: string; isAdmin: boolean }): Promise<Result> {
  const [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md || md.status !== "lobby") return { ok: false, error: "This Mini Div isn't in the lobby anymore." };
  if (md.hostId !== by.id && !(await hasCapabilityByUserId(by, "club.games"))) {
    return { ok: false, error: "Only the host or a game moderator can start it early." };
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(minidivPlayers).where(eq(minidivPlayers.minidivId, id));
  if (n < 1) return { ok: false, error: "Nobody is in the lobby." };
  const now = new Date();
  const [moved] = await db
    .update(minidivs)
    .set({ startsAt: now })
    .where(and(eq(minidivs.id, id), eq(minidivs.status, "lobby")))
    .returning();
  if (!moved) return { ok: false, error: "This Mini Div isn't in the lobby anymore." };
  const started = await startIfDue(moved);
  if (started.status === "cancelled") {
    const { endContestSessionForTarget } = await import("./ide-contest");
    await endContestSessionForTarget({ minidivId: id }).catch(() => {});
    return { ok: false, error: "Couldn't find enough problems none of you solved, so it was cancelled." };
  }
  const { syncContestWindowForTarget } = await import("./ide-contest");
  await syncContestWindowForTarget({ minidivId: id }, now, md.durationMin).catch(() => {});
  return { ok: true };
}

/** At the start time: pick the problems and open the round (exactly once). */
async function startIfDue(md: Minidiv) {
  if (md.status !== "lobby" || !md.startsAt || md.startsAt > new Date()) return md;
  const players = await db
    .select({ id: users.id, rating: users.cfRating })
    .from(minidivPlayers)
    .innerJoin(users, eq(users.id, minidivPlayers.userId))
    .where(eq(minidivPlayers.minidivId, md.id));
  // One player is enough (a solo timed round); only an empty lobby is cancelled.
  if (players.length < 1) {
    await db.update(minidivs).set({ status: "cancelled" }).where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")));
    return { ...md, status: "cancelled" as const };
  }

  const divs = lettersDivs(md.tag);
  const picked = divs ? await pickByLetter(md.problemCount, divs, players.map((p) => p.id)) : await pickByRating(md, players);
  if (!picked) {
    await db.update(minidivs).set({ status: "cancelled" }).where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")));
    return { ...md, status: "cancelled" as const };
  }

  return db.transaction(async (tx) => {
    const started = await tx
      .update(minidivs)
      .set({ status: "running", endsAt: new Date(md.startsAt!.getTime() + md.durationMin * 60_000), playerCount: players.length })
      .where(and(eq(minidivs.id, md.id), eq(minidivs.status, "lobby")))
      .returning();
    if (!started.length) return (await tx.select().from(minidivs).where(eq(minidivs.id, md.id)))[0];
    await tx.insert(minidivProblems).values(picked.map((p) => ({ minidivId: md.id, ...p })));
    return started[0];
  });
}

type Pick = { letter: string; problemKey: string; problemName: string; problemRating: number };

/** Around the players' average rating: a spread from easy to hard, lettered A, B, C… (null if there aren't enough). */
async function pickByRating(md: Minidiv, players: { id: string; rating: number | null }[]): Promise<Pick[] | null> {
  const avg = players.reduce((s, p) => s + Math.max(p.rating ?? 0, UNRATED_BASE), 0) / players.length;
  const center = Math.min(3500, Math.max(800, Math.round((avg + md.ratingOffset) / 100) * 100));
  const solvedByAny = db.selectDistinct({ k: solves.problemKey }).from(solves).where(inArray(solves.userId, players.map((p) => p.id)));
  const pool = await db
    .select()
    .from(problems)
    .where(
      and(
        gte(problems.rating, Math.max(800, center - 300)),
        lte(problems.rating, Math.min(3500, center + 300)),
        notInArray(problems.key, solvedByAny),
        md.tag ? sql`${md.tag} = any(${problems.tags})` : undefined,
        normalProblem,
      ),
    )
    .orderBy(sql`random()`)
    .limit(200);
  // A spread from easy to hard: sort by rating and take evenly spaced picks.
  pool.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  const picks: typeof pool = [];
  for (let i = 0; i < md.problemCount && pool.length; i++) {
    const idx = Math.min(pool.length - 1, Math.floor(((i + 0.5) / md.problemCount) * pool.length));
    const [p] = pool.splice(idx, 1);
    picks.push(p);
  }
  picks.sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  if (picks.length < md.problemCount) return null;
  return picks.map((p, i) => ({ letter: String.fromCharCode(65 + i), problemKey: p.key, problemName: p.name, problemRating: p.rating ?? center }));
}

/**
 * By letter: each letter from a round of one of `divs` (a random one per
 * letter, trying the others if it has nothing left), unsolved by every player, among the
 * newest rounds. Combined "Div. 1 + Div. 2" rounds count as neither. When
 * the pick is one version of a problem (C1), every version comes along,
 * lettered C1, C2… (null if a letter has nothing anywhere).
 */
async function pickByLetter(count: number, divs: typeof LETTER_DIVS, playerIds: string[]): Promise<Pick[] | null> {
  const solvedByAny = db.selectDistinct({ k: solves.problemKey }).from(solves).where(inArray(solves.userId, playerIds));
  const out: Pick[] = [];
  for (let i = 0; i < count; i++) {
    const letter = String.fromCharCode(65 + i);
    let pick: typeof problems.$inferSelect | null = null;
    for (const div of shuffle(divs)) {
      const newest = await db
        .select({ problem: problems })
        .from(problems)
        .innerJoin(contests, eq(contests.id, problems.contestId))
        .where(
          and(
            sql`${contests.name} ~ ${div.re}`,
            div.id === "div1" || div.id === "div2" ? sql`${contests.name} !~ ${"Div\\. ?1 ?\\+ ?Div\\. ?2"}` : undefined,
            sql`${problems.index} ~ ${`^${letter}[0-9]?$`}`,
            sql`${problems.rating} is not null`,
            notInArray(problems.key, solvedByAny),
            normalProblem,
          ),
        )
        .orderBy(desc(contests.startsAt))
        .limit(NEWEST_POOL);
      pick = pickRandom(newest)?.problem ?? null;
      if (pick) break;
    }
    if (!pick) return null;
    if (pick.index === letter) {
      out.push({ letter, problemKey: pick.key, problemName: pick.name, problemRating: pick.rating ?? 0 });
      continue;
    }
    const versions = await db
      .select()
      .from(problems)
      .where(and(eq(problems.contestId, pick.contestId), sql`${problems.index} ~ ${`^${letter}[0-9]$`}`))
      .orderBy(asc(problems.index));
    for (const v of versions) out.push({ letter: v.index, problemKey: v.key, problemName: v.name, problemRating: v.rating ?? pick.rating ?? 0 });
  }
  return out;
}

/** One polling step for a running Mini Div: a few players' latest submissions. */
export async function pollMinidiv(id: string) {
  let [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md) return;
  md = await startIfDue(md);
  if (md.status !== "running" || !md.startsAt || !md.endsAt) return;
  const now = Date.now();

  const claimed = await db
    .update(minidivs)
    .set({ polledAt: new Date() })
    .where(and(eq(minidivs.id, id), or(sql`${minidivs.polledAt} is null`, lt(minidivs.polledAt, new Date(now - POLL_EVERY_MS)))))
    .returning({ id: minidivs.id });
  if (!claimed.length) return;

  const probs = await db.select().from(minidivProblems).where(eq(minidivProblems.minidivId, id));
  const byKey = new Map(probs.map((p) => [p.problemKey, p.letter]));
  const batch = await db
    .select({ userId: minidivPlayers.userId, handle: users.cfHandle })
    .from(minidivPlayers)
    .innerJoin(users, eq(users.id, minidivPlayers.userId))
    .where(eq(minidivPlayers.minidivId, id))
    .orderBy(sql`${minidivPlayers.polledAt} asc nulls first`)
    .limit(PER_TICK);
  const from = md.startsAt.getTime() / 1000;
  const to = md.endsAt.getTime() / 1000;

  for (const p of batch) {
    await db
      .update(minidivPlayers)
      .set({ polledAt: new Date() })
      .where(and(eq(minidivPlayers.minidivId, id), eq(minidivPlayers.userId, p.userId)));
    if (!p.handle) continue;
    let subs: cf.CfSubmission[];
    try {
      subs = await cf.userStatus(p.handle, 1, 30);
    } catch {
      continue;
    }
    for (const s of subs) {
      const letter = byKey.get(cf.problemKey(s.problem));
      if (!letter || s.creationTimeSeconds < from || s.creationTimeSeconds > to) continue;
      const verdict = s.verdict ?? "TESTING";
      await db
        .insert(minidivEvents)
        .values({ submissionId: s.id, minidivId: id, userId: p.userId, letter, verdict, passedTests: s.passedTestCount, at: new Date(s.creationTimeSeconds * 1000) })
        .onConflictDoUpdate({ target: minidivEvents.submissionId, set: { verdict, passedTests: s.passedTestCount } });
    }
  }

  if (now > md.endsAt.getTime() + GRACE_MS) {
    const { standings } = await standingsOf(md);
    const done = await db
      .update(minidivs)
      .set({ status: "finished", winnerId: standings[0]?.solved ? standings[0].userId : null })
      .where(and(eq(minidivs.id, id), eq(minidivs.status, "running")))
      .returning({ id: minidivs.id });
    if (done.length) {
      const { evaluateBadges } = await import("./badges");
      await evaluateBadges(standings.map((s) => s.userId)).catch((e) => console.error("[minidiv] badges failed", e));
    }
  }
}

type Cell = { acSec: number | null; wrong: number; pending: boolean };

async function standingsOf(md: Minidiv) {
  const [players, events, strictCtx] = await Promise.all([
    db
      .select({ userId: users.id, handle: users.cfHandle, rating: users.cfRating, equipped: users.equipped })
      .from(minidivPlayers)
      .innerJoin(users, eq(users.id, minidivPlayers.userId))
      .where(eq(minidivPlayers.minidivId, md.id)),
    db.select().from(minidivEvents).where(eq(minidivEvents.minidivId, md.id)).orderBy(asc(minidivEvents.at)),
    (await import("./ide-contest")).getStrictModeContext({ minidivId: md.id }),
  ]);
  const start = md.startsAt?.getTime() ?? 0;
  const table = players.map((p) => {
    const cells: Record<string, Cell> = {};
    const verifiedInIde = !strictCtx.strictMode || strictCtx.verifiedUserIds.has(p.userId);
    for (const e of events.filter((x) => x.userId === p.userId)) {
      const c = (cells[e.letter] ??= { acSec: null, wrong: 0, pending: false });
      if (c.acSec != null) continue;
      if (e.verdict === "OK") {
        // In Strict Mode, a solve only counts if the player wrote a real contest file in PXL IDE.
        if (verifiedInIde) c.acSec = Math.floor((e.at.getTime() - start) / 1000);
      } else if (e.verdict === "TESTING") c.pending = true;
      else if (!isFreeVerdict(e.verdict)) c.wrong++;
    }
    const solvedCells = Object.values(cells).filter((c) => c.acSec != null);
    return {
      userId: p.userId,
      handle: p.handle ?? "?",
      rating: p.rating,
      equipped: p.equipped,
      cells,
      solved: solvedCells.length,
      penalty: solvedCells.reduce((s, c) => s + c.acSec! + c.wrong * PENALTY_SEC, 0),
      last: Math.max(0, ...solvedCells.map((c) => c.acSec!)),
      strictUnverified: strictCtx.strictMode && !verifiedInIde,
    };
  });
  table.sort((a, b) => b.solved - a.solved || a.penalty - b.penalty || a.last - b.last);
  return { standings: table, events };
}

export type MinidivView = NonNullable<Awaited<ReturnType<typeof minidivView>>>;

/** Everything the Mini Div page shows; problems and submissions stay hidden until the start. */
export async function minidivView(id: string, viewerId?: string) {
  let [md] = await db.select().from(minidivs).where(eq(minidivs.id, id));
  if (!md) return null;
  md = await startIfDue(md);
  const [host] = await db.select({ handle: users.cfHandle }).from(users).where(eq(users.id, md.hostId));
  const revealed = md.status === "running" || md.status === "finished";
  const probs = revealed ? await db.select().from(minidivProblems).where(eq(minidivProblems.minidivId, id)).orderBy(asc(minidivProblems.letter)) : [];
  const { standings, events } = await standingsOf(md);
  const handleOf = new Map(standings.map((s) => [s.userId, s.handle]));
  return {
    serverNow: Date.now(),
    id: md.id,
    title: md.title,
    status: md.status,
    host: host?.handle ?? "?",
    isHost: viewerId === md.hostId,
    joined: Boolean(viewerId && standings.some((s) => s.userId === viewerId)),
    problemCount: md.problemCount,
    durationMin: md.durationMin,
    ratingOffset: md.ratingOffset,
    tag: md.tag,
    letters: lettersLabel(md.tag),
    startsAt: md.startsAt?.getTime() ?? null,
    endsAt: md.endsAt?.getTime() ?? null,
    problems: probs.map((p) => ({ letter: p.letter, key: p.problemKey, name: p.problemName, rating: p.problemRating })),
    standings: standings.map((s) => ({ ...s, cells: revealed ? s.cells : {} })),
    feed: revealed
      ? [...events]
          .reverse()
          .slice(0, 40)
          .map((e) => ({ id: e.submissionId, handle: handleOf.get(e.userId) ?? "?", letter: e.letter, verdict: e.verdict, passedTests: e.passedTests, sec: Math.floor((e.at.getTime() - (md.startsAt?.getTime() ?? 0)) / 1000) }))
      : [],
  };
}

/** The 30 most recent Mini Divs with host, player count and winner. */
export async function listMinidivs() {
  const rows = await db.select().from(minidivs).orderBy(desc(minidivs.createdAt)).limit(30);
  const counts = await db
    .select({ id: minidivPlayers.minidivId, n: sql<number>`count(*)::int` })
    .from(minidivPlayers)
    .groupBy(minidivPlayers.minidivId);
  const hosts = rows.length
    ? await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, rows.map((r) => r.hostId)))
    : [];
  const winners = rows.some((r) => r.winnerId)
    ? await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, rows.filter((r) => r.winnerId).map((r) => r.winnerId!)))
    : [];
  return rows.map((r) => ({
    ...r,
    players: counts.find((c) => c.id === r.id)?.n ?? 0,
    host: hosts.find((h) => h.id === r.hostId)?.handle ?? "?",
    winner: winners.find((w) => w.id === r.winnerId)?.handle ?? null,
  }));
}

/** Rounds nobody is watching still need to start and finish (called by the sync job). */
export async function pollStaleMinidivs() {
  const due = await db
    .select({ id: minidivs.id })
    .from(minidivs)
    .where(or(and(eq(minidivs.status, "lobby"), lte(minidivs.startsAt, new Date())), eq(minidivs.status, "running")));
  for (const d of due) await pollMinidiv(d.id).catch((e) => console.error("[minidiv] poll failed", d.id, e));
}
