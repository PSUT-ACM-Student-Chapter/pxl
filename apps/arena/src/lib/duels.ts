import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, lt, notInArray, or, sql } from "drizzle-orm";
import { after } from "next/server";
import { db, duelEvents, duels, problems, tournamentMatches, users } from "@/db";
import { getContestFilter } from "./admin";
import * as cf from "./cf";
import { evaluateBadges } from "./badges";
import { isContestHidden } from "./contest-filter";
import { decideDuel, elo, isFreeVerdict, PENALTY_SEC } from "./scoring";
import { memberAuth, syncProblems } from "./sync";
import { normalProblem } from "./filters";
import { hiddenRoundIds } from "./live";
import { notifyUser } from "./notify";

/** Run non-critical notification delivery after the response so duel actions/countdowns never stall. */
function defer(fn: () => Promise<unknown>) {
  try {
    after(fn);
  } catch {
    void fn();
  }
}

export const DURATIONS = [30, 45, 60, 90] as const;
export const PENDING_MINUTES = 15;
export const COUNTDOWN_SEC = 20;
// After time is up, keep waiting this long for submissions still being judged.
export const JUDGING_GRACE_MIN = 10;
const POLL_EVERY_MS = 6000;
const RATED_PER_PAIR_PER_WEEK = 3;

export type Duel = typeof duels.$inferSelect;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function involves(userId: string) {
  return or(eq(duels.challengerId, userId), eq(duels.opponentId, userId));
}

/** Mark challenges nobody answered as expired. */
export async function expireStale() {
  await db
    .update(duels)
    .set({ status: "expired" })
    .where(and(eq(duels.status, "pending"), lt(duels.createdAt, new Date(Date.now() - PENDING_MINUTES * 60_000))));
}

async function activeDuelOf(userId: string) {
  const [d] = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, "active"), involves(userId)))
    .limit(1);
  return d?.id ?? null;
}

/** Challenge another member. Rated duels fall back to unrated past the weekly per-pair limit. */
export async function createChallenge(
  challengerId: string,
  input: {
    opponentHandle: string;
    targetRating: number;
    durationMin: number;
    rated: boolean;
    problemKey?: string;
    ideContestMode?: boolean;
    ideStrictMode?: boolean;
  },
): Promise<Result<{ id: string; note?: string }>> {
  // "Duel a friend on this": a fixed problem the challenger has already seen, so never rated.
  let fixed: typeof problems.$inferSelect | undefined;
  if (input.problemKey) {
    [fixed] = await db.select().from(problems).where(eq(problems.key, input.problemKey));
    if (!fixed?.rating) return { ok: false, error: "That problem isn't available for duels." };
    input = { ...input, targetRating: fixed.rating, rated: false };
  }
  const [opponent] = await db
    .select()
    .from(users)
    .where(eq(users.cfHandleLower, input.opponentHandle.trim().toLowerCase()));
  if (!opponent || opponent.banned) return { ok: false, error: "No Arena member with that handle." };
  if (opponent.id === challengerId) return { ok: false, error: "You can't duel yourself (nice try)." };
  if (await activeDuelOf(challengerId)) return { ok: false, error: "Finish your current duel first." };

  await expireStale();
  const [{ n: outgoing }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(and(eq(duels.status, "pending"), eq(duels.challengerId, challengerId)));
  if (outgoing >= 3) return { ok: false, error: "You already have 3 open challenges. Wait for answers or cancel one." };

  // Anti-farming: only a few rated duels between the same two people per week.
  let rated = input.rated;
  let note: string | undefined;
  if (rated) {
    const [{ n: recent }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(duels)
      .where(
        and(
          eq(duels.rated, true),
          inArray(duels.status, ["active", "finished"]),
          gte(duels.createdAt, new Date(Date.now() - 7 * 86400_000)),
          or(
            and(eq(duels.challengerId, challengerId), eq(duels.opponentId, opponent.id)),
            and(eq(duels.challengerId, opponent.id), eq(duels.opponentId, challengerId)),
          ),
        ),
      );
    if (recent >= RATED_PER_PAIR_PER_WEEK) {
      rated = false;
      note = `You've had ${RATED_PER_PAIR_PER_WEEK} rated duels with them this week, so this one is unrated.`;
    }
  }

  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);

  const [duel] = await db
    .insert(duels)
    .values({
      challengerId,
      opponentId: opponent.id,
      targetRating: input.targetRating,
      durationMin: input.durationMin,
      rated,
      ideContestMode,
      ideStrictMode,
      problemKey: fixed?.key,
      problemName: fixed?.name,
      problemRating: fixed?.rating,
    })
    .returning({ id: duels.id });

  const bucket = Math.floor(Date.now() / 600_000);
  defer(async () => {
    const [challenger] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, challengerId));
    const who = challenger?.handle ?? challenger?.name ?? "Someone";
    await notifyUser(opponent.id, {
      category: "duels",
      title: `${who} challenged you to a ${rated ? "rated" : "unrated"} duel!`,
      body: `Target rating: ${input.targetRating} · Duration: ${input.durationMin} min. You have ${PENDING_MINUTES} minutes to accept.`,
      url: `/duels/${duel.id}`,
      actorId: challengerId,
      // At most one challenge notification per challenger→opponent pair per 10 minutes (prevents create/cancel spam).
      dedupeKey: `duel:challenge:${challengerId}:${opponent.id}:${bucket}`,
    });
  });

  return { ok: true, id: duel.id, note };
}

/** The opponent declines, or the challenger cancels, a challenge that is still pending. */
export async function respond(duelId: string, userId: string, action: "decline" | "cancel") {
  const isDecline = action === "decline";
  const updated = await db
    .update(duels)
    .set({ status: isDecline ? "declined" : "cancelled" })
    .where(
      and(
        eq(duels.id, duelId),
        eq(duels.status, "pending"),
        isDecline ? eq(duels.opponentId, userId) : eq(duels.challengerId, userId),
      ),
    )
    .returning({ challengerId: duels.challengerId });

  if (isDecline && updated.length) {
    const targetId = updated[0].challengerId;
    defer(async () => {
      const [opp] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, userId));
      const who = opp?.handle ?? opp?.name ?? "Your opponent";
      await notifyUser(targetId, {
        category: "duels",
        title: `${who} declined your duel challenge`,
        body: "You can challenge someone else on the Duels page.",
        url: "/duels",
        actorId: userId,
        dedupeKey: `duel:declined:${duelId}`,
      });
    });
  }
  return updated.length > 0;
}

/** Problem keys either handle has ever submitted to. */
async function attempted(handles: string[]) {
  const keys = new Set<string>();
  for (const h of handles) {
    for (const s of await cf.userStatus(h)) keys.add(cf.problemKey(s.problem));
  }
  return keys;
}

/**
 * The opponent accepts: refuse while an official round is running (slow judge),
 * pick a problem neither player has ever submitted to, and start the countdown.
 */
export async function accept(duelId: string, userId: string): Promise<Result> {
  await expireStale();
  const [duel] = await db.select().from(duels).where(eq(duels.id, duelId));
  if (!duel || duel.opponentId !== userId) return { ok: false, error: "Challenge not found." };
  if (duel.status !== "pending") return { ok: false, error: "This challenge is no longer open." };
  if ((await activeDuelOf(duel.challengerId)) || (await activeDuelOf(duel.opponentId))) {
    return { ok: false, error: "One of you is already in a duel." };
  }

  const both = await db.select().from(users).where(inArray(users.id, [duel.challengerId, duel.opponentId]));
  const handles = both.map((u) => u.cfHandle).filter((h): h is string => Boolean(h));
  if (handles.length !== 2) return { ok: false, error: "Both players need a linked Codeforces handle." };

  let contests: cf.CfContest[];
  let tried: Set<string>;
  try {
    // The judge queue is slow during official rounds, which would decide duels unfairly.
    const [list, hidden, filter] = await Promise.all([cf.contestList(), hiddenRoundIds(), getContestFilter()]);
    contests = list;
    const live = contests.find(
      (c) => c.phase === "CODING" && !hidden.has(c.id) && !isContestHidden({ key: `cf:${c.id}`, name: c.name, durationSec: c.durationSeconds }, filter),
    );
    if (live) return { ok: false, error: `"${live.name}" is running on Codeforces right now. Duel after it ends!` };
    tried = await attempted(handles);
  } catch {
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(problems);
  if (!n) await syncProblems();
  // Recent problems may still be part of a contest's practice/upsolving rush; any finished one is fair.
  const notFinished = contests.filter((c) => c.phase !== "FINISHED").map((c) => c.id);
  const candidates = await db
    .select()
    .from(problems)
    .where(
      and(
        eq(problems.rating, duel.targetRating),
        notFinished.length ? notInArray(problems.contestId, notFinished) : undefined,
        // Interactive / special problems make poor duels.
        normalProblem,
      ),
    )
    .orderBy(sql`random()`)
    .limit(200);
  let problem = candidates.find((p) => !tried.has(p.key));
  if (duel.problemKey) {
    // Fixed problem from a GIT GUD quest: only if neither player has submitted to it yet.
    if (tried.has(duel.problemKey)) return { ok: false, error: "One of you has already submitted to this problem, so it can't be a fair duel. Ask for a new challenge." };
    problem = { key: duel.problemKey, name: duel.problemName ?? duel.problemKey, rating: duel.problemRating, contestId: 0, index: "", tags: [] };
  }
  if (!problem) return { ok: false, error: "No fresh problem at that rating for both of you. Try another rating." };

  const startsAt = new Date(Date.now() + COUNTDOWN_SEC * 1000);
  const endsAt = new Date(startsAt.getTime() + duel.durationMin * 60_000);
  const picked = problem;
  const res = await db.transaction(async (tx) => {
    // The check above was seconds ago (Codeforces calls): lock both players, in a fixed order, and check again, so
    // two challenges accepted at once can't both start.
    for (const id of [duel.challengerId, duel.opponentId].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`duel:${id}`}))`);
    const [busy] = await tx
      .select({ id: duels.id })
      .from(duels)
      .where(and(eq(duels.status, "active"), or(involves(duel.challengerId), involves(duel.opponentId))))
      .limit(1);
    if (busy) return { ok: false as const, error: "One of you is already in a duel." };
    const updated = await tx
      .update(duels)
      .set({
        status: "active",
        problemKey: picked.key,
        problemName: picked.name,
        problemRating: picked.rating,
        startsAt,
        endsAt,
      })
      .where(and(eq(duels.id, duelId), eq(duels.status, "pending")))
      .returning({ id: duels.id });
    if (!updated.length) return { ok: false as const, error: "This challenge is no longer open." };
    return { ok: true as const };
  });

  if (res.ok) {
    const opp = both.find((u) => u.id === duel.opponentId);
    const chal = both.find((u) => u.id === duel.challengerId);
    const who = opp?.cfHandle ?? opp?.name ?? "Your opponent";
    if (duel.ideContestMode) {
      const { createContestSession } = await import("./ide-contest");
      await createContestSession({
        title: `Duel: ${chal?.cfHandle ?? "P1"} vs ${opp?.cfHandle ?? "P2"}`,
        createdById: duel.challengerId,
        scope: "duel",
        targetDuelId: duelId,
        strictMode: duel.ideStrictMode,
        startsAt,
        durationMinutes: duel.durationMin + JUDGING_GRACE_MIN,
      }).catch((e) => console.error("[duel] contest mode creation failed", e));
    }
    defer(async () => {
      await notifyUser(duel.challengerId, {
        category: "duels",
        title: `${who} accepted your duel!`,
        body: `The ${COUNTDOWN_SEC}s countdown has started — jump into the duel room now.`,
        url: `/duels/${duelId}`,
        actorId: duel.opponentId,
        dedupeKey: `duel:accepted:${duelId}`,
      });
    });
  }
  return res;
}

/**
 * Directly spawn an active Arena duel for a scheduled tournament match.
 * Supports Codeforces problemset, public Gym, and private CF Group / Polygon mashup problems.
 */
export async function spawnTournamentDuel(input: {
  playerAId: string;
  playerBId: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  problemUrl: string;
  targetRating: number;
  durationMin: number;
  rated: boolean;
  countdownSec?: number;
  ideContestMode?: boolean;
  ideStrictMode?: boolean;
  createdById?: string;
  contestTitle?: string;
}): Promise<Result<{ id: string }>> {
  const startsAt = new Date(Date.now() + (input.countdownSec ?? COUNTDOWN_SEC) * 1000);
  const endsAt = new Date(startsAt.getTime() + input.durationMin * 60_000);
  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);
  const [duel] = await db
    .insert(duels)
    .values({
      challengerId: input.playerAId,
      opponentId: input.playerBId,
      status: "active",
      targetRating: input.targetRating,
      durationMin: input.durationMin,
      rated: input.rated,
      ideContestMode,
      ideStrictMode,
      problemKey: input.problemKey,
      problemName: input.problemName,
      problemRating: input.problemRating,
      problemUrl: input.problemUrl,
      startsAt,
      endsAt,
    })
    .returning({ id: duels.id });

  if (ideContestMode) {
    const { createContestSession } = await import("./ide-contest");
    await createContestSession({
      title: input.contestTitle ?? `Tournament Match: ${input.problemKey}`,
      createdById: input.createdById ?? input.playerAId,
      scope: "duel",
      targetDuelId: duel.id,
      strictMode: ideStrictMode,
      startsAt,
      durationMinutes: input.durationMin + JUDGING_GRACE_MIN,
    }).catch((e) => console.error("[tournament-duel] contest mode creation failed", e));
  }
  return { ok: true as const, id: duel.id };
}

// ---------------------------------------------------------------------------
// Live polling and finishing
// ---------------------------------------------------------------------------

/** Atomically claim the right to poll Codeforces for this duel now. */
async function claimPoll(duelId: string) {
  const now = new Date();
  const rows = await db
    .update(duels)
    .set({ polledAt: now })
    .where(
      and(
        eq(duels.id, duelId),
        eq(duels.status, "active"),
        or(sql`${duels.polledAt} is null`, lt(duels.polledAt, new Date(now.getTime() - POLL_EVERY_MS))),
      ),
    )
    .returning();
  return rows[0] ?? null;
}

type SideState = { solvedAt: Date | null; wrong: number; judging: boolean };

function sideFrom(events: { verdict: string; at: Date }[], allowSolve = true): SideState {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  let wrong = 0;
  let judging = false;
  for (const e of sorted) {
    if (e.verdict === "OK") {
      if (allowSolve) return { solvedAt: e.at, wrong, judging };
      continue;
    }
    if (e.verdict === "TESTING") judging = true;
    else if (!isFreeVerdict(e.verdict)) wrong++;
  }
  return { solvedAt: null, wrong, judging };
}

/** Pull new submissions for an active duel and finish it if it's decided. */
export async function pollDuel(duelId: string) {
  const duel = await claimPoll(duelId);
  if (!duel || !duel.startsAt || !duel.endsAt || !duel.problemKey) return;
  const now = new Date();
  if (now < duel.startsAt) return;

  const players = await db
    .select({ id: users.id, handle: users.cfHandle, cfApiKeyEnc: users.cfApiKeyEnc })
    .from(users)
    .where(inArray(users.id, [duel.challengerId, duel.opponentId]));
  const [contestId, index] = duel.problemKey.split("-");
  const from = duel.startsAt.getTime() / 1000;
  const to = duel.endsAt.getTime() / 1000;
  const isPrivateGroup = Boolean(duel.problemUrl?.includes("/group/"));
  const clubAuth = cf.clubCfAuth();

  for (const p of players) {
    if (!p.handle) continue;
    let subs: cf.CfSubmission[];
    try {
      const auth = clubAuth ?? memberAuth(p);
      subs = isPrivateGroup
        ? await cf.contestStatus(Number(contestId), { handle: p.handle, from: 1, count: 20 }, auth)
        : await cf.userStatus(p.handle, 1, 20, memberAuth(p));
    } catch {
      return; // try again on the next poll
    }
    const relevant = subs.filter(
      (s) =>
        String(s.problem.contestId ?? s.contestId ?? "") === contestId &&
        s.problem.index === index &&
        s.creationTimeSeconds >= from &&
        s.creationTimeSeconds <= to,
    );
    for (const s of relevant) {
      const verdict = s.verdict ?? "TESTING";
      await db
        .insert(duelEvents)
        .values({
          submissionId: s.id,
          duelId,
          userId: p.id,
          verdict,
          passedTests: s.passedTestCount,
          at: new Date(s.creationTimeSeconds * 1000),
        })
        .onConflictDoUpdate({ target: duelEvents.submissionId, set: { verdict, passedTests: s.passedTestCount } });
    }
  }

  const events = await db.select().from(duelEvents).where(eq(duelEvents.duelId, duelId));
  let allowA = true;
  let allowB = true;
  if (duel.ideStrictMode) {
    const { getStrictModeContext } = await import("./ide-contest");
    const strictCtx = await getStrictModeContext({ duelId });
    if (strictCtx.strictMode) {
      allowA = strictCtx.verifiedUserIds.has(duel.challengerId);
      allowB = strictCtx.verifiedUserIds.has(duel.opponentId);
    }
  }
  const a = sideFrom(
    events.filter((e) => e.userId === duel.challengerId),
    allowA,
  );
  const b = sideFrom(
    events.filter((e) => e.userId === duel.opponentId),
    allowB,
  );
  await db
    .update(duels)
    .set({ challengerSolvedAt: a.solvedAt, challengerWrong: a.wrong, opponentSolvedAt: b.solvedAt, opponentWrong: b.wrong })
    .where(eq(duels.id, duelId));

  const graceOver = now.getTime() > duel.endsAt.getTime() + JUDGING_GRACE_MIN * 60_000;
  // A submission still being judged could change the result: wait for it.
  if ((a.judging || b.judging) && !graceOver) return;
  const outcome = decideDuel(a, b, duel.startsAt, duel.endsAt, now);
  if (outcome.decided) {
    const winnerId = outcome.winner === "a" ? duel.challengerId : outcome.winner === "b" ? duel.opponentId : null;
    await finish(duelId, winnerId, null);
    await duelBadges(duelId);
    await notifyTournamentHook(duelId);
  }
}

/** Notify the tournament engine if this duel belongs to a tournament match (never throws). */
async function notifyTournamentHook(duelId: string) {
  try {
    const { onTournamentDuelFinished } = await import("./tournaments");
    await onTournamentDuelFinished(duelId);
  } catch (e) {
    console.error("[duels] tournament hook failed", duelId, e);
  }
}

/** Finish an active duel exactly once, applying Elo if it was rated. */
async function finish(duelId: string, winnerId: string | null, resignedBy: string | null) {
  await db.transaction(async (tx) => {
    const [duel] = await tx
      .update(duels)
      .set({ status: "finished", winnerId, resignedBy, finishedAt: new Date() })
      .where(and(eq(duels.id, duelId), eq(duels.status, "active")))
      .returning();
    if (!duel) return;

    const [ca] = await tx.select().from(users).where(eq(users.id, duel.challengerId));
    const [cb] = await tx.select().from(users).where(eq(users.id, duel.opponentId));
    const score = winnerId === duel.challengerId ? 1 : winnerId === duel.opponentId ? 0 : 0.5;
    const delta = duel.rated ? elo(ca.duelRating, cb.duelRating, score) : { a: 0, b: 0 };
    const tally = (s: number) => ({
      duelWins: sql`${users.duelWins} + ${s === 1 ? 1 : 0}`,
      duelLosses: sql`${users.duelLosses} + ${s === 0 ? 1 : 0}`,
      duelDraws: sql`${users.duelDraws} + ${s === 0.5 ? 1 : 0}`,
    });
    await tx
      .update(users)
      .set({ duelRating: sql`${users.duelRating} + ${delta.a}`, ...tally(score) })
      .where(eq(users.id, ca.id));
    await tx
      .update(users)
      .set({ duelRating: sql`${users.duelRating} + ${delta.b}`, ...tally(1 - score) })
      .where(eq(users.id, cb.id));
    await tx.update(duels).set({ challengerDelta: delta.a, opponentDelta: delta.b }).where(eq(duels.id, duelId));
  });
  const { endContestSessionForTarget } = await import("./ide-contest");
  await endContestSessionForTarget({ duelId }).catch(() => {});
}

/** New duel badges for both players (never blocks the duel itself). */
async function duelBadges(duelId: string) {
  const [d] = await db.select({ a: duels.challengerId, b: duels.opponentId }).from(duels).where(eq(duels.id, duelId));
  if (!d) return;
  await evaluateBadges([d.a, d.b]).catch((e) => console.error("[duels] badges failed", e));
}

/** Give up: the other player wins (or the duel is cancelled if the problem isn't revealed yet, except tournament matches). */
export async function resign(duelId: string, userId: string): Promise<"cancelled" | "resigned" | null> {
  const [duel] = await db.select().from(duels).where(and(eq(duels.id, duelId), eq(duels.status, "active")));
  if (!duel || (duel.challengerId !== userId && duel.opponentId !== userId)) return null;
  // Before the problem is revealed, backing out cancels casual duels — but tournament matches count as a forfeit.
  if (duel.startsAt && duel.startsAt > new Date()) {
    const [tm] = await db
      .select({ id: tournamentMatches.id })
      .from(tournamentMatches)
      .where(eq(tournamentMatches.duelId, duelId))
      .limit(1);
    if (!tm) {
      const updated = await db
        .update(duels)
        .set({ status: "cancelled" })
        .where(and(eq(duels.id, duelId), eq(duels.status, "active")))
        .returning({ id: duels.id });
      return updated.length > 0 ? "cancelled" : null;
    }
  }
  await finish(duelId, userId === duel.challengerId ? duel.opponentId : duel.challengerId, userId);
  await duelBadges(duelId);
  await notifyTournamentHook(duelId);
  return "resigned";
}

/** Poll every active duel whose page nobody is watching (called by the sync job). */
export async function pollAbandoned() {
  const active = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, "active"), isNotNull(duels.startsAt), lt(duels.startsAt, new Date())));
  for (const d of active) {
    try {
      await pollDuel(d.id);
    } catch (e) {
      console.error("[duels] poll failed", d.id, e);
    }
  }
}

/** A member's latest duels (any status), newest first. */
export async function duelsFor(userId: string, limit = 20) {
  return db.select().from(duels).where(involves(userId)).orderBy(desc(duels.createdAt)).limit(limit);
}

// ---------------------------------------------------------------------------
// What the duel page shows (also served as JSON to the live view).
// ---------------------------------------------------------------------------

export type DuelView = NonNullable<Awaited<ReturnType<typeof duelView>>>;

/** Everything the duel page shows; the problem stays hidden until the countdown ends. */
export async function duelView(duelId: string) {
  const [duel] = await db.select().from(duels).where(eq(duels.id, duelId));
  if (!duel) return null;
  const players = await db
    .select({
      id: users.id,
      handle: users.cfHandle,
      name: users.name,
      rating: users.cfRating,
      avatar: users.cfAvatar,
      duelRating: users.duelRating,
    })
    .from(users)
    .where(inArray(users.id, [duel.challengerId, duel.opponentId]));
  const a = players.find((p) => p.id === duel.challengerId)!;
  const b = players.find((p) => p.id === duel.opponentId)!;
  const events = await db.select().from(duelEvents).where(eq(duelEvents.duelId, duelId)).orderBy(desc(duelEvents.at));
  const now = new Date();
  const revealed = duel.startsAt != null && duel.startsAt <= now && duel.status !== "pending";
  const sec = (d: Date | null) => (d && duel.startsAt ? Math.floor((d.getTime() - duel.startsAt.getTime()) / 1000) : null);
  const score = (solvedAt: Date | null, wrong: number) => {
    const s = sec(solvedAt);
    return s == null ? null : s + wrong * PENALTY_SEC;
  };
  // Shown as expired right away, even before expireStale() has updated the row.
  const expired = duel.status === "pending" && duel.createdAt.getTime() + PENDING_MINUTES * 60_000 < now.getTime();

  return {
    id: duel.id,
    status: expired ? ("expired" as const) : duel.status,
    rated: duel.rated,
    targetRating: duel.targetRating,
    durationMin: duel.durationMin,
    serverNow: now.getTime(),
    startsAt: duel.startsAt?.getTime() ?? null,
    endsAt: duel.endsAt?.getTime() ?? null,
    problem:
      revealed && duel.problemKey
        ? { key: duel.problemKey, name: duel.problemName, rating: duel.problemRating, url: duel.problemUrl ?? cf.problemUrl(duel.problemKey) }
        : null,
    winner: duel.winnerId === a.id ? ("a" as const) : duel.winnerId === b.id ? ("b" as const) : null,
    resigned: duel.resignedBy === a.id ? ("a" as const) : duel.resignedBy === b.id ? ("b" as const) : null,
    sides: {
      a: {
        ...a,
        solvedSec: sec(duel.challengerSolvedAt),
        wrong: duel.challengerWrong,
        score: score(duel.challengerSolvedAt, duel.challengerWrong),
        delta: duel.challengerDelta,
      },
      b: {
        ...b,
        solvedSec: sec(duel.opponentSolvedAt),
        wrong: duel.opponentWrong,
        score: score(duel.opponentSolvedAt, duel.opponentWrong),
        delta: duel.opponentDelta,
      },
    },
    events: events.map((e) => ({
      id: e.submissionId,
      side: e.userId === a.id ? ("a" as const) : ("b" as const),
      verdict: e.verdict,
      passedTests: e.passedTests,
      sec: sec(e.at) ?? 0,
    })),
  };
}

/** Recent finished duels across the Arena, for the duels page feed. */
export async function recentDuels(limit = 10) {
  const rows = await db
    .select()
    .from(duels)
    .where(eq(duels.status, "finished"))
    .orderBy(desc(duels.finishedAt))
    .limit(limit);
  const ids = [...new Set(rows.flatMap((d) => [d.challengerId, d.opponentId]))];
  const people = ids.length
    ? await db.select({ id: users.id, handle: users.cfHandle, rating: users.cfRating, hidden: users.hidden }).from(users).where(inArray(users.id, ids))
    : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  return rows
    .map((d) => ({ duel: d, a: byId.get(d.challengerId), b: byId.get(d.opponentId) }))
    .filter((r) => r.a?.handle && r.b?.handle && !r.a.hidden && !r.b.hidden);
}
