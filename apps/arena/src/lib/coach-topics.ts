import "server-only";
import { and, asc, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import { coachAssignments, coachings, coachTopics, db, solves, users } from "@/db";
import { inPair, inPlan, lockCoaching, pairOfCoach, type Result, type Who } from "./coaching";

// The pair's learning plan on PLAN (coaching v2, phase 6b): items
// the current coach writes, whose status the trainee and the coach set. Split
// from coaching.ts, whose permission helpers it uses.

export const TOPIC_STATUSES = coachTopics.status.enumValues;
export type TopicStatus = (typeof TOPIC_STATUSES)[number];

// An item's problems still in the set; `done` adds "and the trainee solved it or marked its link done" (any time, as in problemSet).
const tied = (done: boolean) =>
  sql<number>`(select count(*)::int from ${coachAssignments} join ${coachings} on ${coachings.id} = ${coachAssignments.coachingId}
    where ${coachAssignments.topicId} = ${coachTopics.id} and ${coachAssignments.removedAt} is null
    ${done ? sql`and (${coachAssignments.doneAt} is not null or exists (select 1 from ${solves} where ${solves.userId} = ${coachings.traineeId} and ${solves.problemKey} = ${coachAssignments.problemKey}))` : sql``})`;

/** A pair's plan in the coach's order, with the handle of whoever set each status last and its problems done/total. */
export async function topics(pairId: string) {
  return db
    .select({ ...getTableColumns(coachTopics), statusBy: users.cfHandle, done: tied(true), total: tied(false) })
    .from(coachTopics)
    .leftJoin(users, eq(users.id, coachTopics.statusBy))
    .where(and(eq(coachTopics.coachingId, pairId), isNull(coachTopics.deletedAt)))
    .orderBy(asc(coachTopics.position), asc(coachTopics.createdAt));
}

/** The item and its pair, if `user` is that pair's current coach. */
async function topicOfCoach(user: Who, topicId: string) {
  const [t] = await db.select().from(coachTopics).where(and(eq(coachTopics.id, topicId), isNull(coachTopics.deletedAt)));
  return t && (await pairOfCoach(user, t.coachingId)) ? t : null;
}

/** The current coach adds an item at the end of the plan, or with `topicId` edits one. Links are http(s) only. */
export async function saveTopic(coach: Who, pairId: string, input: { topicId?: string; title: string; link: string; note: string; blockId?: string | null }): Promise<Result> {
  if (!(await pairOfCoach(coach, pairId))) return { error: "Only their current coach can plan topics." };
  if (!input.title) return { error: "Name the topic." };
  if (input.link && !/^https?:\/\/[^\s]+$/i.test(input.link)) return { error: "Links start with http:// or https://." };
  if (!(await inPair(pairId, input.blockId))) return { error: "That block isn't in their plan." };
  const values = {
    title: input.title,
    link: input.link || null,
    note: input.note || null,
    ...(input.blockId !== undefined ? { blockId: input.blockId } : {}),
  };
  if (input.topicId) {
    return db.transaction(async (tx) => {
      const done = await tx
        .update(coachTopics)
        .set(values)
        .where(and(eq(coachTopics.id, input.topicId!), eq(coachTopics.coachingId, pairId), isNull(coachTopics.deletedAt)))
        .returning({ id: coachTopics.id });
      if (!done.length) return { error: "That topic isn't in their plan." };
      // Keep problems linked to this topic aligned with its block so NEXT, BlockPlan, and PLAN agree.
      if (input.blockId !== undefined) {
        await tx
          .update(coachAssignments)
          .set({ blockId: input.blockId })
          .where(and(eq(coachAssignments.coachingId, pairId), eq(coachAssignments.topicId, input.topicId!), isNull(coachAssignments.removedAt)));
      }
      return { ok: "Saved." };
    });
  }
  const last = sql<number>`coalesce((select max(${coachTopics.position}) from ${coachTopics} where ${coachTopics.coachingId} = ${pairId} and ${coachTopics.deletedAt} is null), 0) + 1`;
  await db.insert(coachTopics).values({ coachingId: pairId, ...values, position: last });
  return { ok: "Topic added." };
}

/** The current coach moves an item one place up (-1) or down (1) within its block; at either end it stays. */
export async function moveTopic(coach: Who, topicId: string, by: -1 | 1): Promise<Result> {
  const t = await topicOfCoach(coach, topicId);
  if (!t) return { error: "Only their current coach can reorder topics." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const sameBlock = t.blockId ? eq(coachTopics.blockId, t.blockId) : isNull(coachTopics.blockId);
    const list = await tx
      .select({ id: coachTopics.id })
      .from(coachTopics)
      .where(and(eq(coachTopics.coachingId, t.coachingId), sameBlock, isNull(coachTopics.deletedAt)))
      .orderBy(asc(coachTopics.position), asc(coachTopics.createdAt));
    const i = list.findIndex((x) => x.id === topicId);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return { ok: "Moved." };
    [list[i], list[j]] = [list[j], list[i]];
    for (const [n, x] of list.entries()) await tx.update(coachTopics).set({ position: n + 1 }).where(eq(coachTopics.id, x.id));
    return { ok: "Moved." };
  });
}

/** The current coach sets the exact order of items in the learning plan. */
export async function reorderTopics(coach: Who, pairId: string, orderedIds: string[]): Promise<{ ok: boolean; error?: string }> {
  if (!(await pairOfCoach(coach, pairId))) return { ok: false, error: "Only their current coach can reorder topics." };
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const current = await tx
      .select({ id: coachTopics.id })
      .from(coachTopics)
      .where(and(eq(coachTopics.coachingId, pairId), isNull(coachTopics.deletedAt)))
      .orderBy(asc(coachTopics.position), asc(coachTopics.createdAt));
    const valid = new Set(current.map((x) => x.id));
    const seen = new Set<string>();
    const next: string[] = [];
    for (const id of orderedIds) {
      if (valid.has(id) && !seen.has(id)) {
        seen.add(id);
        next.push(id);
      }
    }
    for (const x of current) {
      if (!seen.has(x.id)) next.push(x.id);
    }
    for (const [n, id] of next.entries()) {
      await tx.update(coachTopics).set({ position: n + 1 }).where(eq(coachTopics.id, id));
    }
    return { ok: true };
  });
}

/** The current coach moves an item to Trash (kept for 30 days). */
export async function deleteTopic(coach: Who, topicId: string): Promise<Result> {
  if (!(await topicOfCoach(coach, topicId))) return { error: "Only their current coach can delete topics." };
  await db.update(coachTopics).set({ deletedAt: new Date() }).where(and(eq(coachTopics.id, topicId), isNull(coachTopics.deletedAt)));
  return { ok: "Moved to Trash." };
}

/** The trainee or their current coach sets an item's status (any way, e.g. LEARNING back to TO LEARN). */
export async function setTopicStatus(user: Who, topicId: string, status: TopicStatus): Promise<Result> {
  const mine = db.select({ id: coachings.id }).from(coachings).where(and(isNull(coachings.endedAt), or(eq(coachings.traineeId, user.id), eq(coachings.coachId, user.id))));
  const done = await db
    .update(coachTopics)
    .set({ status, statusBy: user.id, statusAt: sql`now()` })
    .where(and(eq(coachTopics.id, topicId), inArray(coachTopics.coachingId, mine), isNull(coachTopics.deletedAt)))
    .returning({ id: coachTopics.id });
  return done.length ? { ok: "Saved." } : { error: "Only the trainee and their current coach can change it." };
}

/** The current coach ties a problem in the set to an item of the plan, or to none (`topicId` null). */
export async function moveToTopic(coach: Who, assignmentId: string, topicId: string | null): Promise<Result> {
  const [a] = await db
    .select({ coachingId: coachAssignments.coachingId, blockId: coachAssignments.blockId })
    .from(coachAssignments)
    .where(and(eq(coachAssignments.id, assignmentId), isNull(coachAssignments.removedAt)));
  if (!a || !(await pairOfCoach(coach, a.coachingId))) return { error: "Only their current coach can move it." };
  if (!(await inPlan(a.coachingId, topicId))) return { error: "That topic isn't in this learning plan." };
  if (topicId) {
    const [t] = await db
      .select({ blockId: coachTopics.blockId })
      .from(coachTopics)
      .where(and(eq(coachTopics.id, topicId), isNull(coachTopics.deletedAt)));
    const nextBlockId = t?.blockId ?? null;
    await db
      .update(coachAssignments)
      .set({ topicId, blockId: nextBlockId, ...(nextBlockId !== a.blockId ? { position: null } : {}) })
      .where(eq(coachAssignments.id, assignmentId));
  } else {
    await db.update(coachAssignments).set({ topicId: null }).where(eq(coachAssignments.id, assignmentId));
  }
  return { ok: "Moved." };
}
