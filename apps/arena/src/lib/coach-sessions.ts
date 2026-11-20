import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { coachAssignments, coachings, coachSessions, coachTopics, db } from "@/db";
import type { Result, Who } from "./coaching";

// Study sessions (SPEC-coach-polish.md, phase 5): the trainee starts one on an
// assigned problem or a TOPICS item and stops it; one runs at a time per pair
// (a unique index). The math (when to ask "still there?", when to stop, totals)
// is pure, in coach-stats.ts.

/** The trainee starts a session on one of their problems or topic items; a running one stops first. */
export async function startSession(trainee: Who, what: "assignment" | "topic", id: string): Promise<Result> {
  return db.transaction(async (tx) => {
    // Locking the pair makes two quick starts take turns instead of tripping the unique index.
    const [pair] = await tx
      .select({ id: coachings.id })
      .from(coachings)
      .where(and(eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)))
      .for("update");
    if (!pair) return { error: "Only the trainee can start their own sessions." };
    const [item] =
      what === "assignment"
        ? await tx.select({ id: coachAssignments.id }).from(coachAssignments).where(and(eq(coachAssignments.id, id), eq(coachAssignments.coachingId, pair.id), isNull(coachAssignments.removedAt)))
        : await tx.select({ id: coachTopics.id }).from(coachTopics).where(and(eq(coachTopics.id, id), eq(coachTopics.coachingId, pair.id)));
    if (!item) return { error: "That isn't in your plan." };
    await tx.update(coachSessions).set({ endedAt: sql`now()` }).where(and(eq(coachSessions.coachingId, pair.id), isNull(coachSessions.endedAt)));
    await tx.insert(coachSessions).values({ coachingId: pair.id, assignmentId: what === "assignment" ? id : null, topicId: what === "topic" ? id : null });
    return { ok: "Session started." };
  });
}

/** The trainee stops their running session. */
export async function stopSession(trainee: Who): Promise<Result> {
  const mine = db.select({ id: coachings.id }).from(coachings).where(and(eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)));
  const done = await db
    .update(coachSessions)
    .set({ endedAt: sql`now()`, checkSentAt: null })
    .where(and(inArray(coachSessions.coachingId, mine), isNull(coachSessions.endedAt)))
    .returning({ id: coachSessions.id });
  return done.length ? { ok: "Session stopped." } : { error: "No session is running." };
}

/** The pair's running session, if any, with what it's on ("1234A · Name" or the topic's title). */
export async function runningSession(pairId: string) {
  const [row] = await db
    .select({
      id: coachSessions.id,
      assignmentId: coachSessions.assignmentId,
      topicId: coachSessions.topicId,
      startedAt: coachSessions.startedAt,
      checkSentAt: coachSessions.checkSentAt,
      problemKey: coachAssignments.problemKey,
      problemName: coachAssignments.name,
      topic: coachTopics.title,
    })
    .from(coachSessions)
    .leftJoin(coachAssignments, eq(coachAssignments.id, coachSessions.assignmentId))
    .leftJoin(coachTopics, eq(coachTopics.id, coachSessions.topicId))
    .where(and(eq(coachSessions.coachingId, pairId), isNull(coachSessions.endedAt)));
  if (!row) return null;
  const { problemKey, problemName, topic, ...s } = row;
  return { ...s, name: problemKey ? `${problemKey.replace("-", "")} · ${problemName}` : (topic ?? "a deleted item") };
}

/** Every session of the pair, newest first (the coach's and managers' totals and lists). */
export async function pairSessions(pairId: string) {
  return db
    .select({ id: coachSessions.id, assignmentId: coachSessions.assignmentId, topicId: coachSessions.topicId, startedAt: coachSessions.startedAt, endedAt: coachSessions.endedAt, autoStopped: coachSessions.autoStopped })
    .from(coachSessions)
    .where(eq(coachSessions.coachingId, pairId))
    .orderBy(desc(coachSessions.startedAt));
}
