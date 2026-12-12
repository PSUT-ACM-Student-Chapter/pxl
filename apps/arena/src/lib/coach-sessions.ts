import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { coachAssignments, coachings, coachSessions, coachTopics, db, solves, users } from "@/db";
import { claimOnce, doneWhen, type Result, type Who } from "./coaching";
import { isLink, sessionCheck, SESSION_CHECK_MS } from "./coach-stats";
import { discordConfigured, md, sendDm } from "./discord";

// Study sessions (coaching polish, phase 5): the trainee starts one on an
// assigned problem or a TOPICS item and stops it; one runs at a time per pair
// (a unique index). The math (when to ask "still there?", when to stop, totals)
// is pure, in coach-stats.ts.

/** What a session is on, for the Arena and the DM: "1234A · Name", a plain link's name or the topic item's title. */
const sessionName = (s: { problemKey: string | null; problemName: string | null; topic: string | null }) =>
  s.problemKey ? (isLink(s.problemKey) ? s.problemName! : `${s.problemKey.replace("-", "")} · ${s.problemName}`) : (s.topic ?? "a deleted item");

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
        : await tx.select({ id: coachTopics.id }).from(coachTopics).where(and(eq(coachTopics.id, id), eq(coachTopics.coachingId, pair.id), isNull(coachTopics.deletedAt)));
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
  return { ...row, name: sessionName(row) };
}

/** Every session of the pair, newest first (the coach's and managers' totals and lists). */
export async function pairSessions(pairId: string) {
  return db
    .select({ id: coachSessions.id, assignmentId: coachSessions.assignmentId, topicId: coachSessions.topicId, startedAt: coachSessions.startedAt, endedAt: coachSessions.endedAt, autoStopped: coachSessions.autoStopped })
    .from(coachSessions)
    .where(eq(coachSessions.coachingId, pairId))
    .orderBy(desc(coachSessions.startedAt));
}

/** The trainee answers "still there?" (the DM's button or the Arena clock): the session keeps going. */
export async function answerStillHere(trainee: Who, sessionId: string): Promise<Result> {
  const mine = db.select({ id: coachings.id }).from(coachings).where(and(eq(coachings.traineeId, trainee.id), isNull(coachings.endedAt)));
  const done = await db
    .update(coachSessions)
    .set({ checkSentAt: null })
    .where(and(eq(coachSessions.id, sessionId), inArray(coachSessions.coachingId, mine), isNull(coachSessions.endedAt), isNotNull(coachSessions.checkSentAt)))
    .returning({ id: coachSessions.id });
  return done.length ? { ok: "Got it: your session keeps going." } : { error: "That session already ended." };
}

/**
 * From the cron: every running session gets sessionCheck's verdict. A solve
 * (or marking its link done) stops it then; 4 hours in, the trainee gets one "still there?" DM
 * per 4-hour round (claimed in kv, an approved DM),
 * and no answer in an hour stops it when the DM went out. No Discord, or a
 * DM that fails, stops it at the 4-hour mark. A pair that ended (or lost its
 * trainee) stops its session when it ended.
 */
export async function sessionChecks() {
  const list = await db
    .select({
      id: coachSessions.id,
      startedAt: coachSessions.startedAt,
      checkSentAt: coachSessions.checkSentAt,
      pairEndedAt: coachings.endedAt,
      discordId: users.discordId,
      solvedAt: doneWhen,
      problemKey: coachAssignments.problemKey,
      problemName: coachAssignments.name,
      topic: coachTopics.title,
    })
    .from(coachSessions)
    .innerJoin(coachings, eq(coachings.id, coachSessions.coachingId))
    .leftJoin(users, eq(users.id, coachings.traineeId))
    .leftJoin(coachAssignments, eq(coachAssignments.id, coachSessions.assignmentId))
    .leftJoin(solves, and(eq(solves.userId, coachings.traineeId), eq(solves.problemKey, coachAssignments.problemKey)))
    .leftJoin(coachTopics, eq(coachTopics.id, coachSessions.topicId))
    .where(and(isNull(coachSessions.endedAt), isNull(users.testExpiresAt)));
  const now = new Date();
  const stop = (id: string, at: Date, auto: boolean) =>
    db.update(coachSessions).set({ endedAt: at, autoStopped: auto, checkSentAt: null }).where(and(eq(coachSessions.id, id), isNull(coachSessions.endedAt)));
  for (const s of list) {
    if (s.pairEndedAt) {
      await stop(s.id, new Date(Math.max(s.startedAt.getTime(), s.pairEndedAt.getTime())), false);
      continue;
    }
    const check = sessionCheck(s, now, { discord: Boolean(s.discordId && discordConfigured()), solvedAt: s.solvedAt });
    if (check.kind === "stop") await stop(s.id, check.at, check.auto);
    if (check.kind !== "dm" || !(await claimOnce(`coach:session-check:${s.id}:${check.round}`))) continue;
    const sent = await sendDm(s.discordId!, `Your study session on **${md(sessionName(s))}** has been running for ${check.round * 4} hours. Still on it? If you don't answer within an hour, it stops at the time of this message.`, [
      { type: 1, components: [{ type: 2, style: 3, label: "I'M STILL HERE", custom_id: `session:here:${s.id}` }] },
    ]);
    if (sent) await db.update(coachSessions).set({ checkSentAt: sql`now()` }).where(and(eq(coachSessions.id, s.id), isNull(coachSessions.endedAt)));
    else await stop(s.id, new Date(s.startedAt.getTime() + check.round * SESSION_CHECK_MS), true);
  }
}
