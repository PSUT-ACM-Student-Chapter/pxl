import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, solves, trackItems, trackStudents, trackTrainers, tracks, users } from "@/db";
import type { User } from "./auth";
import { SITE } from "./discord";
import { type TrackKind } from "./track-input";

// Training tracks (Beginner, Intermediate, Skillful): what members read on
// /training, what trainers edit in their panel (/training/<track>/manage) and
// what admins assign under /admin → TRAINING. Every member reads every track;
// only that track's trainers, the head of training and admins change it.

export type Track = typeof tracks.$inferSelect;
export type TrackItem = typeof trackItems.$inferSelect;

export async function allTracks() {
  return db.select().from(tracks).orderBy(asc(tracks.position), asc(tracks.name));
}

export async function getTrack(slug: string) {
  const [t] = await db.select().from(tracks).where(eq(tracks.slug, slug));
  return t ?? null;
}

type Editor = Pick<User, "id" | "isAdmin" | "headOfTraining">;

/** Admins and the head of training can edit every track. */
const editsAll = (user: Editor) => user.isAdmin || user.headOfTraining;

/** Track slugs this user may edit: all of them for admins and the head of training, else the ones they train. */
export async function manageableTracks(user: Editor) {
  if (editsAll(user)) return (await allTracks()).map((t) => t.slug);
  const rows = await db.select({ slug: trackTrainers.trackSlug }).from(trackTrainers).where(eq(trackTrainers.userId, user.id));
  return rows.map((r) => r.slug);
}

export async function canManage(user: Editor, slug: string) {
  if (editsAll(user)) return true;
  const [row] = await db
    .select({ slug: trackTrainers.trackSlug })
    .from(trackTrainers)
    .where(and(eq(trackTrainers.userId, user.id), eq(trackTrainers.trackSlug, slug)));
  return Boolean(row);
}

/** Tracks the member is a student in. */
export async function myTrackSlugs(userId: string) {
  const rows = await db.select({ slug: trackStudents.trackSlug }).from(trackStudents).where(eq(trackStudents.userId, userId));
  return rows.map((r) => r.slug);
}

/** For /training: every track with its trainers and how much is in it. */
export async function trackOverview() {
  const [list, trainers, counts, students] = await Promise.all([
    allTracks(),
    trainersOf(),
    db
      .select({ slug: trackItems.trackSlug, kind: trackItems.kind, n: sql<number>`count(*)::int`, last: sql<Date | null>`max(${trackItems.createdAt})` })
      .from(trackItems)
      .groupBy(trackItems.trackSlug, trackItems.kind),
    db.select({ slug: trackStudents.trackSlug, n: sql<number>`count(*)::int` }).from(trackStudents).groupBy(trackStudents.trackSlug),
  ]);
  return list.map((t) => ({
    ...t,
    trainers: trainers.filter((r) => r.trackSlug === t.slug),
    lectures: counts.find((c) => c.slug === t.slug && c.kind === "lecture")?.n ?? 0,
    resources: counts.find((c) => c.slug === t.slug && c.kind === "resource")?.n ?? 0,
    students: students.find((s) => s.slug === t.slug)?.n ?? 0,
    lastPost: counts.filter((c) => c.slug === t.slug && c.last).map((c) => new Date(c.last!)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
  }));
}

/** The head(s) of training, for /training and the admin panel. */
export async function headsOfTraining() {
  return db
    .select({ userId: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, email: users.email })
    .from(users)
    .where(eq(users.headOfTraining, true))
    .orderBy(asc(users.cfHandleLower));
}

/** Trainers with their handles (one track, or all). */
export async function trainersOf(slug?: string) {
  return db
    .select({ trackSlug: trackTrainers.trackSlug, userId: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, email: users.email })
    .from(trackTrainers)
    .innerJoin(users, eq(users.id, trackTrainers.userId))
    .where(slug ? eq(trackTrainers.trackSlug, slug) : undefined)
    .orderBy(asc(users.cfHandleLower));
}

/** A track's lectures (newest first), resources (pinned first) and announcements (newest first). */
export async function trackContent(slug: string) {
  const items = await db
    .select({ item: trackItems, author: users.cfHandle })
    .from(trackItems)
    .leftJoin(users, eq(users.id, trackItems.authorId))
    .where(eq(trackItems.trackSlug, slug))
    .orderBy(desc(trackItems.pinned), desc(sql`coalesce(${trackItems.happensAt}, ${trackItems.createdAt})`));
  const of = (kind: TrackKind) => items.filter((i) => i.item.kind === kind).map((i) => ({ ...i.item, author: i.author }));
  return { lectures: of("lecture"), resources: of("resource"), announcements: of("announcement") };
}

export async function getItem(id: string) {
  const [item] = await db.select().from(trackItems).where(eq(trackItems.id, id));
  return item ?? null;
}

/**
 * A trainer's students with how they're doing: rating, solves in the last 7
 * and 30 days, total solves and their last solve.
 */
export async function roster(slug: string) {
  const students = await db
    .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, addedAt: trackStudents.addedAt })
    .from(trackStudents)
    .innerJoin(users, eq(users.id, trackStudents.userId))
    .where(eq(trackStudents.trackSlug, slug))
    .orderBy(asc(users.cfHandleLower));
  if (!students.length) return [];
  // ISO strings: raw sql`` can't take Date parameters with this driver.
  const since = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();
  const stats = await db
    .select({
      userId: solves.userId,
      total: sql<number>`count(*)::int`,
      week: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${since(7)}::timestamptz)::int`,
      month: sql<number>`count(*) filter (where ${solves.solvedAt} >= ${since(30)}::timestamptz)::int`,
      last: sql<Date | null>`max(${solves.solvedAt})`,
    })
    .from(solves)
    .where(inArray(solves.userId, students.map((s) => s.id)))
    .groupBy(solves.userId);
  const by = new Map(stats.map((s) => [s.userId, s]));
  return students.map((s) => {
    const st = by.get(s.id);
    return { ...s, total: st?.total ?? 0, week: st?.week ?? 0, month: st?.month ?? 0, last: st?.last ? new Date(st.last) : null };
  });
}

/** Members (by Codeforces handle) for adding students or trainers; reports handles that matched nobody. */
export async function membersByHandles(handles: string[]) {
  if (!handles.length) return { found: [], missing: [] };
  const lower = sql<string>`lower(${users.cfHandle})`;
  const found = await db.select({ id: users.id, handle: users.cfHandle, lower }).from(users).where(inArray(lower, handles));
  const got = new Set(found.map((f) => f.lower));
  return { found, missing: handles.filter((h) => !got.has(h)) };
}

/** Where a lecture lives on the Arena. */
export function itemUrl(slug: string, id: string) {
  return `${SITE}/training/${slug}#item-${id}`;
}
