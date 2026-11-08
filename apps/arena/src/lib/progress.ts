import "server-only";
import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { db, problemTries, solves } from "@/db";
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
  return rows.map((r) => ({
    key: r.key,
    name: r.name,
    rating: r.rating!,
    help: r.help,
    solvedAt: r.solvedAt,
    wrong: r.wrong ?? 0,
    struggle: struggled(r.firstAt ? { wrong: r.wrong ?? 0, firstAt: r.firstAt } : null, r.solvedAt),
  }));
}

/** Mark one of your solves: true = needed help, false = solo, null = unmarked. */
export async function markHelp(userId: string, problemKey: string, help: boolean | null) {
  await db.update(solves).set({ help }).where(and(eq(solves.userId, userId), eq(solves.problemKey, problemKey)));
}
