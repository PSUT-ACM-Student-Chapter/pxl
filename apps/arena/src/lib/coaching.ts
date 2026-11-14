import "server-only";
import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { coaches, coachings, coachOffers, coachPool, coachStars, db, solves, users } from "@/db";
import type { User } from "./auth";
import { weakTopics, wouldCycle } from "./coach-stats";
import { visibleMember } from "./filters";
import { isCurrentHead } from "./semesters";

// Coaching (see SPEC.md and the coaching tables in schema.ts): members coach
// each other in a tree. This module holds every rule and permission check;
// server actions are public endpoints, so each write checks who's asking.

type Who = Pick<User, "id" | "isAdmin">;
type Result = { error: string } | { ok: string };

/** The most trainees a coach picks for themselves; a manager can go up to MAX_MANAGER_CAPACITY. */
export const MAX_CAPACITY = 5;
export const MAX_MANAGER_CAPACITY = 10;

/** Admins and the current head(s) of training run coaching. */
export async function isManager(user: Who) {
  return user.isAdmin || (await isCurrentHead(user.id));
}

/** Members without a verified handle, hidden or banned, can't take part. */
export const canTakePart = (u: Pick<User, "cfHandle" | "hidden" | "banned">) => Boolean(u.cfHandle) && !u.hidden && !u.banned;

/** The member's coach row (also while waiting for approval, or after leaving). */
export async function coachRow(userId: string) {
  const [row] = await db.select().from(coaches).where(eq(coaches.userId, userId));
  return row ?? null;
}

export const isActiveCoach = (row: typeof coaches.$inferSelect | null) => Boolean(row?.approvedAt && !row.leftAt);

// ---------------------------------------------------------------------------
// The roster: volunteering, approval, caps, leaving
// ---------------------------------------------------------------------------

/** Volunteer to coach, or update your cap and bio. New (and returning) coaches wait for a manager. */
export async function volunteer(user: User, input: { capacity: number; bio: string }): Promise<Result> {
  if (!canTakePart(user)) return { error: "Link your Codeforces handle (and don't hide your profile) to coach." };
  const existing = await coachRow(user.id);
  const active = existing && !existing.leftAt;
  // Above MAX_CAPACITY only if a manager already set it that high.
  if (input.capacity > Math.max(MAX_CAPACITY, active ? existing.capacity : 0)) return { error: `Pick ${MAX_CAPACITY} or fewer (the head of training can raise it).` };
  const bio = input.bio || null;
  if (active) {
    // Approval is of the member, not the bio: edits go live without a new review (SPEC.md, Roster).
    await db.update(coaches).set({ capacity: input.capacity, bio }).where(eq(coaches.userId, user.id));
    return { ok: "Saved." };
  }
  // New, or back after leaving or being removed: approval starts over.
  await db
    .insert(coaches)
    .values({ userId: user.id, capacity: input.capacity, bio })
    .onConflictDoUpdate({ target: coaches.userId, set: { capacity: input.capacity, bio, approvedAt: null, approvedBy: null, leftAt: null, createdAt: new Date() } });
  return { ok: "Thanks! The head of training will approve you soon." };
}

/** Stop coaching (yourself, or a manager removing you). Pairs and offers are wound down here once matching exists. */
export async function stopCoaching(userId: string) {
  await db.update(coaches).set({ leftAt: new Date() }).where(and(eq(coaches.userId, userId), isNull(coaches.leftAt)));
}

/** A manager approves a volunteer who's waiting. */
export async function approveCoach(manager: Who, userId: string) {
  await db
    .update(coaches)
    .set({ approvedAt: new Date(), approvedBy: manager.id })
    .where(and(eq(coaches.userId, userId), isNull(coaches.approvedAt), isNull(coaches.leftAt)));
}

/** A manager sets a coach's cap (1–MAX_MANAGER_CAPACITY, checked by the action). */
export async function setCapacity(userId: string, capacity: number) {
  await db.update(coaches).set({ capacity }).where(and(eq(coaches.userId, userId), isNull(coaches.leftAt)));
}

/** Everyone who volunteered and hasn't left: waiting ones and approved ones, by handle. Members hidden or banned since then drop off. */
export async function coachList() {
  return db
    .select({
      id: users.id,
      handle: users.cfHandle,
      name: users.name,
      rating: users.cfRating,
      capacity: coaches.capacity,
      bio: coaches.bio,
      approvedAt: coaches.approvedAt,
      createdAt: coaches.createdAt,
    })
    .from(coaches)
    .innerJoin(users, eq(users.id, coaches.userId))
    .where(and(isNull(coaches.leftAt), visibleMember))
    .orderBy(asc(users.cfHandleLower));
}

// ---------------------------------------------------------------------------
// Matching: the pool and stars
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Every write that links two members takes this one lock, so caps and the no-loop rule can't race. */
const lockCoaching = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('coaching'))`);

/** Each coached member's active coach (the tree's edges). */
async function coachOfMap(tx: Tx | typeof db = db) {
  const rows = await tx.select({ coachId: coachings.coachId, traineeId: coachings.traineeId }).from(coachings).where(and(isNull(coachings.endedAt), isNotNull(coachings.coachId), isNotNull(coachings.traineeId)));
  return new Map(rows.map((r) => [r.traineeId!, r.coachId!]));
}

/** An approved coach who hasn't left and is still public (hidden or banned coaches drop out of matching). */
async function activeCoach(tx: Tx | typeof db, userId: string) {
  const [row] = await tx
    .select({ capacity: coaches.capacity })
    .from(coaches)
    .innerJoin(users, eq(users.id, coaches.userId))
    .where(and(eq(coaches.userId, userId), isNotNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember));
  return row ?? null;
}

/** The member's active pair as a trainee (their coach), if any. */
export async function myCoach(userId: string) {
  const [row] = await db
    .select({ id: coachings.id, coachId: coachings.coachId, handle: users.cfHandle, rating: users.cfRating, startedAt: coachings.startedAt })
    .from(coachings)
    .leftJoin(users, eq(users.id, coachings.coachId))
    .where(and(eq(coachings.traineeId, userId), isNull(coachings.endedAt)));
  return row ?? null;
}

export async function poolEntry(userId: string) {
  const [row] = await db.select().from(coachPool).where(eq(coachPool.userId, userId));
  return row ?? null;
}

/** Join the pool (or change your note). Coaches can join too; members who already have a coach can't. */
export async function joinPool(user: User, note: string): Promise<Result> {
  if (!canTakePart(user)) return { error: "Link your Codeforces handle (and don't hide your profile) to get a coach." };
  if (await myCoach(user.id)) return { error: "You already have a coach." };
  const existing = await poolEntry(user.id);
  await db
    .insert(coachPool)
    .values({ userId: user.id, note: note || null })
    .onConflictDoUpdate({ target: coachPool.userId, set: { note: note || null } });
  return { ok: existing ? "Saved." : "You're in the pool. Star the coaches you'd like!" };
}

/** Leave the pool: your stars go and open offers to you are declined. */
export async function leavePool(userId: string) {
  await db.transaction(async (tx) => {
    await tx.delete(coachPool).where(eq(coachPool.userId, userId));
    await tx.delete(coachStars).where(eq(coachStars.traineeId, userId));
    await tx
      .update(coachOffers)
      .set({ status: "declined", decidedAt: new Date() })
      .where(and(eq(coachOffers.traineeId, userId), eq(coachOffers.status, "pending")));
  });
}

/** Each coach's number of active trainees. */
async function loads(tx: Tx | typeof db = db) {
  const rows = await tx.select({ coachId: coachings.coachId, n: count() }).from(coachings).where(isNull(coachings.endedAt)).groupBy(coachings.coachId);
  return new Map(rows.map((r) => [r.coachId, r.n]));
}

/**
 * Approved coaches with a free slot that `userId` could have: not themselves
 * and nobody below them in the tree. `starred` marks the ones they starred.
 */
export async function openCoaches(userId: string) {
  const [rows, coachOf, load, stars] = await Promise.all([
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, capacity: coaches.capacity, bio: coaches.bio })
      .from(coaches)
      .innerJoin(users, eq(users.id, coaches.userId))
      .where(and(isNotNull(coaches.approvedAt), isNull(coaches.leftAt), visibleMember))
      .orderBy(asc(users.cfHandleLower)),
    coachOfMap(),
    loads(),
    db.select({ coachId: coachStars.coachId }).from(coachStars).where(eq(coachStars.traineeId, userId)),
  ]);
  const starred = new Set(stars.map((s) => s.coachId));
  return rows
    .map((c) => ({ ...c, handle: c.handle!, trainees: load.get(c.id) ?? 0, starred: starred.has(c.id) }))
    .filter((c) => c.trainees < c.capacity && !wouldCycle(coachOf, c.id, userId));
}

/** Star a coach you'd like (you must be in the pool; never someone below you in the tree). */
export async function star(userId: string, coachId: string): Promise<Result> {
  return db.transaction(async (tx) => {
    await lockCoaching(tx);
    const [pool] = await tx.select().from(coachPool).where(eq(coachPool.userId, userId));
    if (!pool) return { error: "Join the pool first." };
    if (!(await activeCoach(tx, coachId))) return { error: "That coach isn't taking trainees." };
    if (wouldCycle(await coachOfMap(tx), coachId, userId)) return { error: "They can't coach you: you're above them in the coaching tree." };
    await tx.insert(coachStars).values({ traineeId: userId, coachId }).onConflictDoNothing();
    return { ok: "Starred." };
  });
}

export async function unstar(userId: string, coachId: string) {
  await db.delete(coachStars).where(and(eq(coachStars.traineeId, userId), eq(coachStars.coachId, coachId)));
}

const MONTH_MS = 30 * 86400_000;

/**
 * The pool as `coachId` sees it: members who starred them first, then by
 * when they joined. Leaves out the coach and everyone above them (they can't
 * coach those), and members hidden or banned.
 */
export async function poolFor(coachId: string) {
  const [rows, coachOf, stars] = await Promise.all([
    db
      .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, note: coachPool.note, joinedAt: coachPool.joinedAt })
      .from(coachPool)
      .innerJoin(users, eq(users.id, coachPool.userId))
      .where(visibleMember)
      .orderBy(asc(coachPool.joinedAt)),
    coachOfMap(),
    db.select({ traineeId: coachStars.traineeId }).from(coachStars).where(eq(coachStars.coachId, coachId)),
  ]);
  const members = rows.filter((m) => !wouldCycle(coachOf, coachId, m.id));
  if (!members.length) return [];
  const starredMe = new Set(stars.map((s) => s.traineeId));
  const solved = await db
    .select({ userId: solves.userId, rating: solves.problemRating, tags: solves.tags, help: solves.help, solvedAt: solves.solvedAt })
    .from(solves)
    .where(inArray(solves.userId, members.map((m) => m.id)));
  const since = Date.now() - MONTH_MS;
  return members
    .map((m) => {
      const mine = solved.filter((s) => s.userId === m.id);
      return {
        ...m,
        handle: m.handle!,
        starredMe: starredMe.has(m.id),
        recent: mine.filter((s) => s.solvedAt.getTime() >= since).length,
        weak: weakTopics(mine.filter((s) => s.rating !== null).map((s) => ({ ...s, rating: s.rating! }))),
      };
    })
    .sort((a, b) => Number(b.starredMe) - Number(a.starredMe));
}
