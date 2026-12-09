import "server-only";
import { cache } from "react";
import { and, between, desc, eq, gte, inArray, lt, notInArray, sql } from "drizzle-orm";
import { contests, db, problems, quests, solves, users } from "@/db";
import * as cf from "./cf";
import { ABANDON_COOLDOWN_SEC, isDoubleWeek, QUEST_EXPIRY_DAYS, questGp, weekStart } from "./scoring";
import { atRandomPosition, NEWEST_POOL, normalProblem, pickRandom } from "./filters";
import { nextVersionAfter, parsePositions, positionsLabel, ratingLabel } from "./gitgud";

// GIT GUD quests. Roll a random unsolved problem, solve it on Codeforces, get
// Gud Points (GP). One active quest at a time; finishing quests in a row builds
// a combo; abandoning or letting one expire breaks it.

export type Quest = typeof quests.$inferSelect;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Random problem rated `from` to `to` (optionally with `tag`) the member has never solved. */
export async function pickProblem(userId: string, from: number, to: number, tag: string | null, skip: string[] = []) {
  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, userId));
  const newest = await db
    .select()
    .from(problems)
    .where(
      and(
        between(problems.rating, from, to),
        notInArray(problems.key, solved),
        skip.length ? notInArray(problems.key, skip) : undefined,
        tag ? sql`${tag} = any(${problems.tags})` : undefined,
        // Interactive / joke problems make poor practice picks.
        normalProblem,
      ),
    )
    // Newer problems first: a random one of the newest matches.
    .orderBy(desc(problems.contestId))
    .limit(NEWEST_POOL);
  return pickRandom(newest);
}

/**
 * BY LETTER: a random unsolved problem at one of the picked division + letter
 * pairs ("@div2:C,div3:E"), newest rounds first. Only rated problems, since GP
 * comes from the rating.
 */
export async function pickByPosition(userId: string, tag: string, skip: string[] = []) {
  const picks = parsePositions(tag);
  if (!picks) return null;
  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, userId));
  return atRandomPosition(picks, async (at) => {
    const newest = await db
      .select({ problem: problems })
      .from(problems)
      .innerJoin(contests, eq(contests.id, problems.contestId))
      .where(
        and(
          at,
          sql`${problems.rating} is not null`,
          notInArray(problems.key, solved),
          skip.length ? notInArray(problems.key, skip) : undefined,
          normalProblem,
        ),
      )
      .orderBy(desc(contests.startsAt))
      .limit(NEWEST_POOL);
    return pickRandom(newest)?.problem ?? null;
  });
}

/** The member's active quest, expiring it first if it's older than 7 days. */
export async function activeQuest(userId: string) {
  const [q] = await db.select().from(quests).where(and(eq(quests.userId, userId), eq(quests.status, "active")));
  if (!q) return null;
  if (Date.now() - q.rolledAt.getTime() > QUEST_EXPIRY_DAYS * 86400_000) {
    await endQuest(q, "expired");
    return null;
  }
  return q;
}

async function endQuest(q: Quest, status: "abandoned" | "expired" | "void") {
  await db.transaction(async (tx) => {
    const ended = await tx
      .update(quests)
      .set({ status, endedAt: new Date() })
      .where(and(eq(quests.id, q.id), eq(quests.status, "active")))
      .returning();
    // Giving up breaks the combo; a void quest (already solved before) doesn't.
    if (ended.length && status !== "void") await tx.update(users).set({ questCombo: 0 }).where(eq(users.id, q.userId));
  });
}

/**
 * Start a quest: a random unsolved problem at `rating` (up to `ratingTo` for a
 * range, and with `tag`), a specific one, or (when `tag` is a position like
 * "@div2:D", from BY LETTER) one at that division and letter, whatever its rating.
 */
export async function rollQuest(
  user: { id: string; cfRating: number | null; questCombo: number },
  rating: number,
  tag: string | null,
  opts: {
    /** A specific problem (from Gimme / Upsolve / the TLE sheet) instead of a random one. */
    fixedKey?: string;
    /** The top of a rating range ("1400 to 1700"). With `fixedKey`, the range it was picked from (its rating stays hidden). */
    ratingTo?: number;
  } = {},
): Promise<Result> {
  const { fixedKey } = opts;
  if (await activeQuest(user.id)) return { ok: false, error: "Finish or abandon your current gitgud first." };
  let problem: typeof problems.$inferSelect | null;
  let ratingTo: number | null = null;
  if (fixedKey) {
    [problem] = await db.select().from(problems).where(eq(problems.key, fixedKey));
    if (!problem?.rating) return { ok: false, error: "That problem has no rating yet, so it can't be a gitgud." };
    const [already] = await db.select().from(solves).where(and(eq(solves.userId, user.id), eq(solves.problemKey, fixedKey)));
    if (already) return { ok: false, error: "You've already solved that one." };
    // Picked from a range it really is in: store the range, so the rating stays hidden like a range gitgud's.
    if (opts.ratingTo && opts.ratingTo > rating && problem.rating >= rating && problem.rating <= opts.ratingTo) ratingTo = opts.ratingTo;
    else rating = problem.rating;
  } else if (parsePositions(tag)) {
    problem = await pickByPosition(user.id, tag!);
    if (!problem) return { ok: false, error: `No unsolved ${positionsLabel(parsePositions(tag)!)} problems left. Try other letters or divisions!` };
    rating = problem.rating!;
  } else {
    // Only a real range is stored: a "1400 to 1400" gitgud is a plain 1400 one.
    if (opts.ratingTo && opts.ratingTo > rating) ratingTo = opts.ratingTo;
    problem = await pickProblem(user.id, rating, ratingTo ?? rating, tag);
  }
  const ratings = ratingLabel(rating, ratingTo);
  if (!problem) return { ok: false, error: tag ? `No unsolved ${ratings} "${tag}" problems left. Try another rating or topic!` : `You've solved every ${ratings} problem. Legend.` };
  try {
    await db.insert(quests).values({
      userId: user.id,
      chosenRating: rating,
      chosenRatingTo: ratingTo,
      chosenTag: tag,
      problemKey: problem.key,
      problemName: problem.name,
      problemRating: problem.rating ?? rating,
      tags: problem.tags,
      ratingAtRoll: user.cfRating,
      comboBefore: user.questCombo,
    });
  } catch {
    return { ok: false, error: "You already have an active gitgud." };
  }
  return { ok: true };
}

/** Swap the active quest's problem for another with the same rating (or range) and topic. */
export async function rerollQuest(userId: string): Promise<Result> {
  const q = await activeQuest(userId);
  if (!q) return { ok: false, error: "No active gitgud to reroll." };
  const position = parsePositions(q.chosenTag);
  // BY LETTER skips every version of the current problem: after a switch to C2, C1 would otherwise come right back.
  const problem = position ? await pickByPosition(userId, q.chosenTag!, [q.problemKey, ...(await versionsOf(q.problemKey)).map((v) => v.key)]) : await pickProblem(userId, q.chosenRating, q.chosenRatingTo ?? q.chosenRating, q.chosenTag, [q.problemKey]);
  if (!problem) return { ok: false, error: position ? `No other unsolved ${positionsLabel(position)} problem.` : `No other unsolved ${ratingLabel(q.chosenRating, q.chosenRatingTo)}${q.chosenTag ? ` "${q.chosenTag}"` : ""} problem.` };
  await db
    .update(quests)
    .set({
      problemKey: problem.key,
      problemName: problem.name,
      problemRating: problem.rating ?? q.chosenRating,
      tags: problem.tags,
      rolledAt: new Date(),
      rerolls: q.rerolls + 1,
    })
    .where(and(eq(quests.id, q.id), eq(quests.status, "active")));
  return { ok: true };
}

/** A split problem's versions (C1, C2, C3…), easiest first, rated ones only; [] for a plain problem like "C". */
export async function versionsOf(problemKey: string) {
  const [contestId, index] = problemKey.split("-");
  if (!/^[A-Z]\d$/.test(index ?? "")) return [];
  const rows = await db
    .select({ key: problems.key, index: problems.index, name: problems.name, rating: problems.rating, tags: problems.tags })
    .from(problems)
    .where(and(eq(problems.contestId, Number(contestId)), sql`${problems.index} ~ ${`^${index[0]}[0-9]$`}`))
    .orderBy(problems.index);
  return rows.flatMap((r) => (r.rating ? [{ ...r, rating: r.rating }] : []));
}

/**
 * BY LETTER: switch the active gitgud to another version of its problem (C1 ⇄ C2), up or down.
 * Not a reroll: the roll time, rerolls and combo stay, and GP comes from the version solved.
 */
export async function switchVersion(userId: string, key: string): Promise<Result> {
  const q = await activeQuest(userId);
  if (!q) return { ok: false, error: "No active gitgud." };
  if (!parsePositions(q.chosenTag)) return { ok: false, error: "Only BY LETTER gitguds can switch versions." };
  const v = (await versionsOf(q.problemKey)).find((x) => x.key === key && x.key !== q.problemKey);
  if (!v) return { ok: false, error: "That isn't another version of this problem." };
  const [solved] = await db.select().from(solves).where(and(eq(solves.userId, userId), eq(solves.problemKey, key)));
  if (solved) return { ok: false, error: `You've already solved ${v.index}.` };
  await db
    .update(quests)
    .set({ problemKey: v.key, problemName: v.name, problemRating: v.rating, tags: v.tags })
    .where(and(eq(quests.id, q.id), eq(quests.status, "active")));
  return { ok: true };
}

/**
 * After a BY LETTER gitgud is solved: the next harder version of it the member hasn't solved
 * (C1 → C2, or C3 if C2 is solved), and the ones skipped. Null if the last gitgud wasn't a solved split problem.
 */
export async function harderVersion(userId: string) {
  const [last] = await recentQuests(userId, 1);
  if (last?.status !== "solved" || !parsePositions(last.chosenTag)) return null;
  const versions = await versionsOf(last.problemKey);
  if (!versions.length) return null;
  const solved = await db
    .select({ k: solves.problemKey })
    .from(solves)
    .where(and(eq(solves.userId, userId), inArray(solves.problemKey, versions.map((v) => v.key))));
  return { tag: last.chosenTag!, ...nextVersionAfter(versions, last.problemKey.split("-")[1], new Set(solved.map((s) => s.k))) };
}

/** "Harder version": start the next version up as a new gitgud (scored like any gitgud), keeping the BY LETTER pick. */
export async function rollHarderVersion(user: { id: string; cfRating: number | null; questCombo: number }): Promise<Result<{ message: string }>> {
  const h = await harderVersion(user.id);
  if (!h) return { ok: false, error: "Your last gitgud has no harder version." };
  const already = h.skipped.length ? `You've already solved ${h.skipped.join(" and ")}` : "";
  if (!h.next) return { ok: false, error: already ? `${already}: nothing harder left. Roll a new one!` : "That was the hardest version. Roll a new one!" };
  const r = await rollQuest(user, 800, h.tag, { fixedKey: h.next.key });
  if (!r.ok) return r;
  return { ok: true, message: already ? `${already}, so here's ${h.next.index}.` : `Here's ${h.next.index}.` };
}

/** Give up (TLE's ;nogud): only after thinking for 2 hours. Breaks the combo. */
export async function abandonQuest(userId: string): Promise<Result> {
  const q = await activeQuest(userId);
  if (!q) return { ok: false, error: "No active gitgud." };
  const wait = ABANDON_COOLDOWN_SEC - (Date.now() - q.rolledAt.getTime()) / 1000;
  if (wait > 0) {
    // Round up to whole minutes first, so it never says "1h 60m".
    const mins = Math.ceil(wait / 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return { ok: false, error: `Think more. You can abandon in ${h ? `${h}h ` : ""}${m}m (or reroll now).` };
  }
  await endQuest(q, "abandoned");
  return { ok: true };
}

/** Pay out a quest whose problem was accepted at `solvedAt`. Returns the GP, or null if not paid. */
async function completeQuest(q: Quest, solvedAt: Date, submissionId: number | null) {
  // Accepted before the roll: the member had already solved it (we just hadn't synced yet).
  if (solvedAt.getTime() < q.rolledAt.getTime() - 60_000) {
    await endQuest(q, "void");
    return null;
  }
  const gp = questGp({
    problemRating: q.problemRating,
    ratingAtRoll: q.ratingAtRoll,
    elapsedSec: Math.max(0, (solvedAt.getTime() - q.rolledAt.getTime()) / 1000),
    rerolls: q.rerolls,
    comboBefore: q.comboBefore,
    doubleWeek: isDoubleWeek(solvedAt),
  }).total;
  return db.transaction(async (tx) => {
    const done = await tx
      .update(quests)
      .set({ status: "solved", solvedAt, submissionId, gp, endedAt: new Date() })
      .where(and(eq(quests.id, q.id), eq(quests.status, "active")))
      .returning();
    if (!done.length) return null;
    await tx.update(users).set({ questCombo: sql`${users.questCombo} + 1` }).where(eq(users.id, q.userId));
    return gp;
  });
}

export type CheckResult = { ok: true; gp: number } | { ok: false; error: string; void?: boolean };

/** "I SOLVED IT": look at the member's latest Codeforces submissions right now. */
export async function checkQuest(user: { id: string; cfHandle: string }): Promise<CheckResult> {
  const q = await activeQuest(user.id);
  if (!q) return { ok: false, error: "No active gitgud." };
  let subs: cf.CfSubmission[];
  try {
    subs = await cf.userStatus(user.cfHandle, 1, 30);
  } catch {
    return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
  }
  const onProblem = subs.filter((s) => cf.problemKey(s.problem) === q.problemKey);
  const ac = onProblem.filter((s) => s.verdict === "OK").sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)[0];
  if (!ac) {
    if (onProblem.some((s) => !s.verdict || s.verdict === "TESTING")) return { ok: false, error: "Still being judged. Check again in a few seconds." };
    return { ok: false, error: onProblem.length ? "No accepted submission yet. Keep going!" : "No submission on this problem yet." };
  }
  const gp = await completeQuest(q, new Date(ac.creationTimeSeconds * 1000), ac.id);
  if (gp == null) return { ok: false, void: true, error: "You'd already solved this before rolling it, so no GP. Your combo is safe; roll a new one!" };
  return { ok: true, gp };
}

/** Called after syncs: finish active quests whose problem now shows up in `solves`. */
export async function completeQuestsFromSolves(userIds: string[]) {
  if (!userIds.length) return;
  const rows = await db
    .select({ quest: quests, solvedAt: solves.solvedAt, submissionId: solves.submissionId })
    .from(quests)
    .leftJoin(solves, and(eq(solves.userId, quests.userId), eq(solves.problemKey, quests.problemKey)))
    .where(and(eq(quests.status, "active"), inArray(quests.userId, userIds)));
  for (const { quest: q, solvedAt, submissionId } of rows) {
    if (solvedAt) await completeQuest(q, solvedAt, submissionId);
    else if (Date.now() - q.rolledAt.getTime() > QUEST_EXPIRY_DAYS * 86400_000) await endQuest(q, "expired");
  }
}

/** Expire abandoned-by-neglect quests for everyone (daily). */
export async function expireOldQuests() {
  const old = await db
    .select()
    .from(quests)
    .where(and(eq(quests.status, "active"), lt(quests.rolledAt, new Date(Date.now() - QUEST_EXPIRY_DAYS * 86400_000))));
  for (const q of old) await endQuest(q, "expired");
}

/** A member's last finished quests, newest first. */
export async function recentQuests(userId: string, limit = 5) {
  return db
    .select()
    .from(quests)
    .where(and(eq(quests.userId, userId), sql`${quests.status} <> 'active'`))
    .orderBy(desc(quests.endedAt))
    .limit(limit);
}

/** GP and quests solved this week (Amman), for the quest card. */
/** All-time GIT GUD points (what levels and the all-time board count). Deduplicated per request. */
export const allTimeGp = cache(async (userId: string) => {
  const [r] = await db
    .select({ gp: sql<number>`coalesce(sum(${quests.gp}), 0)::int` })
    .from(quests)
    .where(and(eq(quests.userId, userId), eq(quests.status, "solved")));
  return r.gp;
});

export async function weekGp(userId: string) {
  const [r] = await db
    .select({ gp: sql<number>`coalesce(sum(${quests.gp}), 0)::int`, n: sql<number>`count(*)::int` })
    .from(quests)
    .where(and(eq(quests.userId, userId), eq(quests.status, "solved"), gte(quests.solvedAt, weekStart())));
  return r;
}
