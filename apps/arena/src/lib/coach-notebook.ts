import "server-only";
import { and, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { coachAssignments, coachFeedback, db, solves, traineeNotes } from "@/db";
import { claimOnce, type coachingAccess, dm, doneWhen, strictPairOfCoach, type Result, type Who } from "./coaching";
import { discordConfigured, SITE } from "./discord";
import { dayKey } from "./scoring";

// NOTEBOOK (coaching v2, phase 7): a member's notebook (notes on a
// problem, general notes and one cheat sheet), which only the member writes
// and their current coach and managers read; and the coach's feedback, which
// the trainee reads (unlike the private notes).

export type NoteKind = (typeof traineeNotes.kind.enumValues)[number];

/** The member's notes, last edited first, for someone coachingAccess let in; null for a past coach (and nobody). */
export async function notebook(access: Awaited<ReturnType<typeof coachingAccess>>, traineeId: string) {
  if (!access || access.role === "past") return null;
  return db
    .select()
    .from(traineeNotes)
    .where(and(eq(traineeNotes.userId, traineeId), isNull(traineeNotes.deletedAt)))
    .orderBy(desc(traineeNotes.updatedAt));
}

/**
 * The member adds a note to their own notebook, or with `noteId` edits one
 * (which may gain or lose its problem). Saving the cheat sheet replaces it:
 * there's one per member, and saving it empty clears it.
 */
export async function saveTraineeNote(owner: Who, input: { noteId?: string; kind: NoteKind; problemKey: string | null; body: string }): Promise<Result> {
  if (input.kind === "cheatsheet" && !input.body) {
    await db.delete(traineeNotes).where(and(eq(traineeNotes.userId, owner.id), eq(traineeNotes.kind, "cheatsheet")));
    return { ok: "Cleared." };
  }
  if (!input.body) return { error: "Write something first." };
  if (input.kind === "problem" && !input.problemKey) return { error: "Say which problem (ID or link)." };
  const problemKey = input.kind === "problem" ? input.problemKey : null;
  if (input.noteId && input.kind !== "cheatsheet") {
    const done = await db
      .update(traineeNotes)
      .set({ kind: input.kind, problemKey, body: input.body, updatedAt: sql`now()` })
      .where(and(eq(traineeNotes.id, input.noteId), eq(traineeNotes.userId, owner.id), ne(traineeNotes.kind, "cheatsheet"), isNull(traineeNotes.deletedAt)))
      .returning({ id: traineeNotes.id });
    return done.length ? { ok: "Saved." } : { error: "That note isn't in your notebook." };
  }
  await db
    .insert(traineeNotes)
    .values({ userId: owner.id, kind: input.kind, problemKey, body: input.body })
    .onConflictDoUpdate({
      target: traineeNotes.userId,
      targetWhere: sql`${traineeNotes.kind} = 'cheatsheet'`,
      set: { body: input.body, deletedAt: null, updatedAt: sql`now()` },
    });
  return { ok: "Saved." };
}

/** The member moves a note of their own to Trash (kept for 30 days). */
export async function deleteTraineeNote(owner: Who, noteId: string): Promise<Result> {
  const done = await db
    .update(traineeNotes)
    .set({ deletedAt: new Date() })
    .where(and(eq(traineeNotes.id, noteId), eq(traineeNotes.userId, owner.id), isNull(traineeNotes.deletedAt)))
    .returning({ id: traineeNotes.id });
  return done.length ? { ok: "Moved to Trash." } : { error: "That note isn't in your notebook." };
}

/** The current coach gives feedback on the pair, or on one of its problems or links the trainee finished (`assignmentId`). */
export async function addFeedback(coach: Who, pairId: string, input: { assignmentId: string | null; body: string }): Promise<Result> {
  const pair = await strictPairOfCoach(coach, pairId);
  if (!pair?.traineeId) return { error: "Only their current coach can give feedback." };
  if (!input.body) return { error: "Write something first." };
  if (input.assignmentId) {
    const [done] = await db
      .select({ id: coachAssignments.id })
      .from(coachAssignments)
      .leftJoin(solves, and(eq(solves.problemKey, coachAssignments.problemKey), eq(solves.userId, pair.traineeId)))
      .where(and(eq(coachAssignments.id, input.assignmentId), eq(coachAssignments.coachingId, pairId), isNull(coachAssignments.removedAt), isNotNull(doneWhen)));
    if (!done) return { error: "Feedback goes on something in their set they finished." };
  }
  await db.insert(coachFeedback).values({ coachingId: pairId, assignmentId: input.assignmentId, authorId: coach.id, body: input.body });
  // At most one "new feedback" DM per pair per Amman day (claimed before sending).
  if (discordConfigured() && (await claimOnce(`coaching:feedback-dm:${pairId}:${dayKey(new Date())}`)))
    await dm(pair.traineeId, pair.coachId, (who) => `${who} left you feedback on PXL Arena: ${SITE}/coach`);
  return { ok: "Sent." };
}

/** The current coach deletes feedback on their pair. */
export async function deleteFeedback(coach: Who, feedbackId: string): Promise<Result> {
  const [f] = await db.select({ coachingId: coachFeedback.coachingId }).from(coachFeedback).where(eq(coachFeedback.id, feedbackId));
  if (!f || !(await strictPairOfCoach(coach, f.coachingId))) return { error: "Only their current coach can delete feedback." };
  await db.delete(coachFeedback).where(eq(coachFeedback.id, feedbackId));
  return { ok: "Deleted." };
}

/**
 * A pair's feedback, newest first, with the problem each is on, for someone
 * coachingAccess let in (the trainee too); null for a pair outside
 * `access.pairs` (a past coach only reads the pairs they coached).
 */
export async function feedbackFor(access: Awaited<ReturnType<typeof coachingAccess>>, pairId: string) {
  if (!access?.pairs.some((p) => p.id === pairId)) return null;
  return db
    .select({ id: coachFeedback.id, assignmentId: coachFeedback.assignmentId, problemKey: coachAssignments.problemKey, body: coachFeedback.body, createdAt: coachFeedback.createdAt })
    .from(coachFeedback)
    .leftJoin(coachAssignments, eq(coachAssignments.id, coachFeedback.assignmentId))
    .where(eq(coachFeedback.coachingId, pairId))
    .orderBy(desc(coachFeedback.createdAt));
}
