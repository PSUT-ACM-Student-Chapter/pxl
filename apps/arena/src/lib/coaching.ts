import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { coaches, db, users } from "@/db";
import type { User } from "./auth";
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
