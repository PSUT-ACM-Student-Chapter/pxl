import "server-only";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, traineeNotes } from "@/db";
import type { coachingAccess, Result, Who } from "./coaching";

// A member's notebook on NOTEBOOK (SPEC-coaching-v2.md, phase 7): notes on a
// problem, general notes and one cheat sheet. Only the member writes; their
// current coach and managers read it.

export const NOTE_KINDS = traineeNotes.kind.enumValues;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** The member's notes, last edited first, for someone coachingAccess let in; null for a past coach (and nobody). */
export async function notebook(access: Awaited<ReturnType<typeof coachingAccess>>, traineeId: string) {
  if (!access || access.role === "past") return null;
  return db.select().from(traineeNotes).where(eq(traineeNotes.userId, traineeId)).orderBy(desc(traineeNotes.updatedAt));
}

/**
 * The member adds a note to their own notebook, or with `noteId` edits one
 * (which may gain or lose its problem). Saving the cheat sheet replaces it:
 * there's one per member.
 */
export async function saveTraineeNote(owner: Who, input: { noteId?: string; kind: NoteKind; problemKey: string | null; body: string }): Promise<Result> {
  if (!input.body) return { error: "Write something first." };
  if (input.kind === "problem" && !input.problemKey) return { error: "Say which problem (ID or link)." };
  const problemKey = input.kind === "problem" ? input.problemKey : null;
  if (input.noteId && input.kind !== "cheatsheet") {
    const done = await db
      .update(traineeNotes)
      .set({ kind: input.kind, problemKey, body: input.body, updatedAt: sql`now()` })
      .where(and(eq(traineeNotes.id, input.noteId), eq(traineeNotes.userId, owner.id), ne(traineeNotes.kind, "cheatsheet")))
      .returning({ id: traineeNotes.id });
    return done.length ? { ok: "Saved." } : { error: "That note isn't in your notebook." };
  }
  await db
    .insert(traineeNotes)
    .values({ userId: owner.id, kind: input.kind, problemKey, body: input.body })
    .onConflictDoUpdate({ target: traineeNotes.userId, targetWhere: sql`${traineeNotes.kind} = 'cheatsheet'`, set: { body: input.body, updatedAt: sql`now()` } });
  return { ok: "Saved." };
}

/** The member deletes a note of their own. */
export async function deleteTraineeNote(owner: Who, noteId: string): Promise<Result> {
  const done = await db.delete(traineeNotes).where(and(eq(traineeNotes.id, noteId), eq(traineeNotes.userId, owner.id))).returning({ id: traineeNotes.id });
  return done.length ? { ok: "Deleted." } : { error: "That note isn't in your notebook." };
}
