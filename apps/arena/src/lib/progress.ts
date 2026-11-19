import "server-only";
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { coachAssignments, coachHints, coachings, db, problemTries, solves } from "@/db";
import { progress, struggled } from "./progress-rules";

/** A member's PROGRESS: solo rate per rating and per topic, from their synced solves. */
export async function memberProgress(userId: string) {
  const rows = await db
    .select({ rating: solves.problemRating, tags: solves.tags, help: solves.help, solvedAt: solves.solvedAt })
    .from(solves)
    .where(and(eq(solves.userId, userId), isNotNull(solves.problemRating)));
  return progress(rows.map((r) => ({ ...r, rating: r.rating! })));
}

/**
 * The member's recent rated solves, for marking "needed help" (newest
 * first). `struggle`: it took 3+ rejected tries or 2+ days, so PXL asks.
 */
export async function recentForMarking(userId: string, limit = 10) {
  const rows = await db
    .select({ key: solves.problemKey, name: solves.problemName, rating: solves.problemRating, help: solves.help, solvedAt: solves.solvedAt, wrong: problemTries.wrong, firstAt: problemTries.firstAt })
    .from(solves)
    .leftJoin(problemTries, and(eq(problemTries.userId, solves.userId), eq(problemTries.problemKey, solves.problemKey)))
    .where(and(eq(solves.userId, userId), isNotNull(solves.problemRating), gte(solves.solvedAt, new Date(Date.now() - 60 * 86400_000))))
    .orderBy(desc(solves.solvedAt))
    .limit(limit);
  const opened = await hintsOpened(userId);
  return rows.map((r) => ({
    hinted: helpedByHint(opened.get(r.key), r.solvedAt),
    key: r.key,
    name: r.name,
    rating: r.rating!,
    help: r.help,
    solvedAt: r.solvedAt,
    wrong: r.wrong ?? 0,
    struggle: struggled(r.firstAt ? { wrong: r.wrong ?? 0, firstAt: r.firstAt } : null, r.solvedAt),
  }));
}

/**
 * Mark one of your solves: true = needed help, false = solo, null = unmarked.
 * A solve after opening a coach's hint on it stays "needed help".
 */
export async function markHelp(userId: string, problemKey: string, help: boolean | null) {
  if (help !== true) {
    const [s] = await db.select({ solvedAt: solves.solvedAt }).from(solves).where(and(eq(solves.userId, userId), eq(solves.problemKey, problemKey)));
    if (s && helpedByHint((await hintsOpened(userId)).get(problemKey), s.solvedAt)) return;
  }
  await db.update(solves).set({ help }).where(and(eq(solves.userId, userId), eq(solves.problemKey, problemKey)));
}

/** When the member first opened a coach's hint on each problem (any pair they were coached in; a few dozen at most). */
export async function hintsOpened(userId: string) {
  const rows = await db
    .select({ key: coachAssignments.problemKey, at: sql<Date>`min(${coachHints.openedAt})`.mapWith(coachHints.openedAt) })
    .from(coachHints)
    .innerJoin(coachAssignments, eq(coachAssignments.id, coachHints.assignmentId))
    .innerJoin(coachings, eq(coachings.id, coachAssignments.coachingId))
    .where(and(eq(coachings.traineeId, userId), isNotNull(coachHints.openedAt)))
    .groupBy(coachAssignments.problemKey);
  return new Map(rows.map((r) => [r.key, r.at]));
}

/** A hint opened before the first AC means the solve needed help; one opened after changes nothing. */
export const helpedByHint = (openedAt: Date | undefined, solvedAt: Date) => Boolean(openedAt && openedAt < solvedAt);
