import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, semesterHeads, semesters, solves, trackItems, trackStudents, trackTrainers, tracks, users } from "@/db";
import { currentUser, type User } from "./auth";
import { SITE } from "./discord";
import { type TrackKind } from "./track-input";

// Training tracks (Beginner, Intermediate, Skillful): what members read on
// /training, what trainers edit in their panel (/training/<track>/manage) and
// what admins assign under /admin → TRAINING. Everything here is for one
// semester (see semesters.ts): past semesters are the archive. Every member
// reads everything; a track's trainers change it during their semester, the
// semester's head(s) of training change any track, admins change anything.

export type Track = typeof tracks.$inferSelect;
export type TrackItem = typeof trackItems.$inferSelect;

async function viewerTestGroup() {
  try {
    const me = await currentUser();
    return me?.testExpiresAt ? (me.testGroupId ?? me.id) : null;
  } catch {
    return null;
  }
}

const itemVisible = (groupId: string | null) =>
  groupId ? or(isNull(trackItems.testGroupId), eq(trackItems.testGroupId, groupId)) : isNull(trackItems.testGroupId);

const memberVisible = (groupId: string | null) =>
  groupId ? or(isNull(users.testExpiresAt), eq(users.testGroupId, groupId)) : isNull(users.testExpiresAt);

export async function allTracks() {
  return db.select().from(tracks).orderBy(asc(tracks.position), asc(tracks.name));
}

export async function getTrack(slug: string) {
  const [t] = await db.select().from(tracks).where(eq(tracks.slug, slug));
  return t ?? null;
}

type Editor = Pick<User, "id" | "isAdmin">;
type Sem = { id: string; isCurrent: boolean };

/** Head of training in this semester? */
async function headIn(userId: string, semesterId: string) {
  const [row] = await db
    .select({ u: semesterHeads.userId })
    .from(semesterHeads)
    .where(and(eq(semesterHeads.semesterId, semesterId), eq(semesterHeads.userId, userId)));
  return Boolean(row);
}

/**
 * Track slugs this user may edit in a semester: every track for admins and
 * that semester's heads, else the ones they train in it. Trainers and heads
 * edit only while their semester is current; the archive is admins-only.
 */
export async function manageableTracks(user: Editor, semester: Sem) {
  if (user.isAdmin || (semester.isCurrent && (await headIn(user.id, semester.id)))) return (await allTracks()).map((t) => t.slug);
  if (!semester.isCurrent) return [];
  const rows = await db
    .select({ slug: trackTrainers.trackSlug })
    .from(trackTrainers)
    .where(and(eq(trackTrainers.userId, user.id), eq(trackTrainers.semesterId, semester.id)));
  return rows.map((r) => r.slug);
}

export async function canManage(user: Editor, slug: string, semester: Sem) {
  return (await manageableTracks(user, semester)).includes(slug);
}

/** Tracks the member is a student in this semester. */
export async function myTrackSlugs(userId: string, semesterId: string) {
  const rows = await db
    .select({ slug: trackStudents.trackSlug })
    .from(trackStudents)
    .where(and(eq(trackStudents.userId, userId), eq(trackStudents.semesterId, semesterId)));
  return rows.map((r) => r.slug);
}

/** For /training: every track with its trainers and how much is in it, in one semester. */
export async function trackOverview(semesterId: string) {
  const groupId = await viewerTestGroup();
  const [list, trainers, counts, students] = await Promise.all([
    allTracks(),
    trainersOf(semesterId),
    db
      .select({ slug: trackItems.trackSlug, kind: trackItems.kind, n: sql<number>`count(*)::int`, last: sql<Date | null>`max(${trackItems.createdAt})` })
      .from(trackItems)
      .where(and(eq(trackItems.semesterId, semesterId), itemVisible(groupId)))
      .groupBy(trackItems.trackSlug, trackItems.kind),
    db
      .select({ slug: trackStudents.trackSlug, n: sql<number>`count(*)::int` })
      .from(trackStudents)
      .innerJoin(users, eq(users.id, trackStudents.userId))
      .where(and(eq(trackStudents.semesterId, semesterId), memberVisible(groupId)))
      .groupBy(trackStudents.trackSlug),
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

/** A semester's trainers with their handles (one track, or all). */
export async function trainersOf(semesterId: string, slug?: string) {
  const groupId = await viewerTestGroup();
  return db
    .select({ trackSlug: trackTrainers.trackSlug, userId: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, email: users.email })
    .from(trackTrainers)
    .innerJoin(users, eq(users.id, trackTrainers.userId))
    .where(and(eq(trackTrainers.semesterId, semesterId), slug ? eq(trackTrainers.trackSlug, slug) : undefined, memberVisible(groupId)))
    .orderBy(asc(users.cfHandleLower));
}

/** A track's lectures (newest first), resources (pinned first) and announcements (newest first) in one semester. */
export async function trackContent(slug: string, semesterId: string) {
  const groupId = await viewerTestGroup();
  const items = await db
    .select({ item: trackItems, author: users.cfHandle })
    .from(trackItems)
    .leftJoin(users, eq(users.id, trackItems.authorId))
    .where(and(eq(trackItems.trackSlug, slug), eq(trackItems.semesterId, semesterId), itemVisible(groupId)))
    .orderBy(desc(trackItems.pinned), desc(sql`coalesce(${trackItems.happensAt}, ${trackItems.createdAt})`));
  const of = (kind: TrackKind) => items.filter((i) => i.item.kind === kind).map((i) => ({ ...i.item, author: i.author }));
  return { lectures: of("lecture"), resources: of("resource"), announcements: of("announcement") };
}

export async function getItem(id: string) {
  const groupId = await viewerTestGroup();
  const [item] = await db.select().from(trackItems).where(and(eq(trackItems.id, id), itemVisible(groupId)));
  return item ?? null;
}

/**
 * A trainer's students with how they're doing: rating, solves in the last 7
 * and 30 days, total solves and their last solve.
 */
export async function roster(slug: string, semesterId: string) {
  const groupId = await viewerTestGroup();
  const students = await db
    .select({ id: users.id, handle: users.cfHandle, name: users.name, rating: users.cfRating, addedAt: trackStudents.addedAt })
    .from(trackStudents)
    .innerJoin(users, eq(users.id, trackStudents.userId))
    .where(and(eq(trackStudents.trackSlug, slug), eq(trackStudents.semesterId, semesterId), memberVisible(groupId)))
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

/** A lecture's own page on the Arena (the Discord post links there). */
export function itemUrl(slug: string, id: string) {
  return `${SITE}/training/${slug}/lecture/${id}`;
}

/**
 * A member's training roles this semester, for their profile: head of
 * training, the tracks they train, the tracks they're a student in.
 */
export async function trainingRoles(userId: string, semesterId: string) {
  const [head, trains, studies] = await Promise.all([
    db
      .select({ u: semesterHeads.userId })
      .from(semesterHeads)
      .where(and(eq(semesterHeads.semesterId, semesterId), eq(semesterHeads.userId, userId))),
    db
      .select({ slug: tracks.slug, name: tracks.name })
      .from(trackTrainers)
      .innerJoin(tracks, eq(tracks.slug, trackTrainers.trackSlug))
      .where(and(eq(trackTrainers.semesterId, semesterId), eq(trackTrainers.userId, userId)))
      .orderBy(asc(tracks.position)),
    db
      .select({ slug: tracks.slug, name: tracks.name })
      .from(trackStudents)
      .innerJoin(tracks, eq(tracks.slug, trackStudents.trackSlug))
      .where(and(eq(trackStudents.semesterId, semesterId), eq(trackStudents.userId, userId)))
      .orderBy(asc(tracks.position)),
  ]);
  return { head: head.length > 0, trains, studies };
}

/** The next upcoming lecture of each track this semester (for /training and the home page). */
export async function nextLectures(semesterId: string, now: number) {
  const groupId = await viewerTestGroup();
  const rows = await db
    .select({ id: trackItems.id, slug: trackItems.trackSlug, title: trackItems.title, at: trackItems.happensAt })
    .from(trackItems)
    .where(and(eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), itemVisible(groupId), sql`${trackItems.happensAt} > ${new Date(now).toISOString()}::timestamptz`))
    .orderBy(asc(trackItems.happensAt));
  const next = new Map<string, { id: string; title: string; at: Date }>();
  for (const r of rows) if (!next.has(r.slug)) next.set(r.slug, { id: r.id, title: r.title, at: r.at! });
  return next;
}

/** The header's training menu for a member: their tracks and panels this semester, and whether they're head of training. */
export async function trainingMenu(userId: string) {
  const [semester] = await db.select({ id: semesters.id, name: semesters.name }).from(semesters).where(eq(semesters.isCurrent, true));
  if (!semester) return null;
  return { semester: semester.name, ...(await trainingRoles(userId, semester.id)) };
}

