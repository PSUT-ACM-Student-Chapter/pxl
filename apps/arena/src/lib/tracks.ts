import "server-only";
import { cache } from "react";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { currentSemester } from "./semesters";
import {
  db,
  problemRatings,
  problems,
  problemTries,
  semesterHeads,
  semesters,
  solves,
  trackItems,
  trackLectureDone,
  trackProblemChecks,
  trackProblems,
  trackStudents,
  trackTemplates,
  trackTrainers,
  tracks,
  users,
} from "@/db";
import { currentUser, type User } from "./auth";
import { cached } from "./cache";
import { SITE } from "./discord";
import { visibleMember } from "./filters";
import { hasCapabilityByUserId } from "./policy";
import { lectureXp, trackRank, type TrackKind } from "./track-input";

// Training tracks (Beginner, Intermediate, Skillful): what members read on
// /training, what trainers edit in their panel (/training/<track>/manage) and
// what admins assign under /admin → TRAINING. Everything here is for one
// semester (see semesters.ts): past semesters are the archive. Every member
// reads published content; a track's trainers change it during their semester,
// the semester's head(s) of training change any track, admins change anything.

export type Track = typeof tracks.$inferSelect;
export type TrackItem = typeof trackItems.$inferSelect;
export type TrackProblem = typeof trackProblems.$inferSelect;

export type ProblemStatus = {
  status: "solved" | "tried" | "todo";
  source: "cf" | "manual" | null;
  wrong: number;
  solvedAt: Date | null;
};

async function viewerTestGroup() {
  try {
    const me = await currentUser();
    return me?.testExpiresAt ? (me.testGroupId ?? me.id) : null;
  } catch {
    return null;
  }
}

const itemVisible = (groupId: string | null) =>
  and(
    isNull(trackItems.deletedAt),
    groupId ? or(isNull(trackItems.testGroupId), eq(trackItems.testGroupId, groupId)) : isNull(trackItems.testGroupId),
  );

const memberVisible = (groupId: string | null) =>
  groupId ? or(isNull(users.testExpiresAt), eq(users.testGroupId, groupId)) : isNull(users.testExpiresAt);

const loadAllTracks = cached(
  async () => {
    const rows = await db.select().from(tracks).orderBy(asc(tracks.position), asc(tracks.name));
    return rows.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() }));
  },
  ["arena:tracks"],
  { revalidate: 600, tags: ["tracks"] },
);

export async function allTracks() {
  const rows = await loadAllTracks();
  return rows.map((t) => ({ ...t, createdAt: new Date(t.createdAt) }));
}

export const getTrack = cache(async (slug: string) => {
  const list = await allTracks();
  return list.find((t) => t.slug === slug) ?? null;
});

type Editor = Pick<User, "id" | "isAdmin">;
type Sem = { id: string; isCurrent: boolean };

/**
 * Track slugs this user may edit in a semester: every track for admins and
 * that semester's heads, else the ones they train in it. Trainers and heads
 * edit only while their semester is current; the archive is admins-only.
 */
export async function manageableTracks(user: Editor, semester: Sem) {
  if (user.isAdmin || (semester.isCurrent && (await hasCapabilityByUserId(user, "training.manage_all")))) return (await allTracks()).map((t) => t.slug);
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

/** Sort lectures in teaching order (#1 first), respecting the track's sortMode ("manual" or "date"). */
export function sortLectures<T extends { position: number | null; happensAt: Date | null; createdAt: Date }>(
  list: T[],
  mode: "manual" | "date" = "manual",
): T[] {
  return [...list].sort((a, b) => {
    if (mode === "manual") {
      if (a.position !== null && b.position !== null && a.position !== b.position) return a.position - b.position;
      if (a.position !== null && b.position === null) return -1;
      if (a.position === null && b.position !== null) return 1;
    }
    return (a.happensAt ?? a.createdAt).getTime() - (b.happensAt ?? b.createdAt).getTime();
  });
}

/** Sort resources: pinned first, then manual position or newest date. */
export function sortResources<T extends { pinned: boolean; position: number | null; createdAt: Date }>(
  list: T[],
  mode: "manual" | "date" = "manual",
): T[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (mode === "manual") {
      if (a.position !== null && b.position !== null && a.position !== b.position) return a.position - b.position;
      if (a.position !== null && b.position === null) return -1;
      if (a.position === null && b.position !== null) return 1;
    }
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}

/** Lecture IDs this member has marked as finished. */
export async function finishedLectureIds(userId: string, lectureIds: string[]): Promise<Set<string>> {
  if (!lectureIds.length) return new Set();
  const rows = await db
    .select({ id: trackLectureDone.itemId })
    .from(trackLectureDone)
    .where(and(eq(trackLectureDone.userId, userId), inArray(trackLectureDone.itemId, lectureIds)));
  return new Set(rows.map((r) => r.id));
}

/** For /training: every track with its trainers, live lecture, and published counts in one semester. */
export async function trackOverview(semesterId: string) {
  const groupId = await viewerTestGroup();
  const [list, trainers, counts, evergreenResources, students, liveRows] = await Promise.all([
    allTracks(),
    trainersOf(semesterId),
    db
      .select({
        slug: trackItems.trackSlug,
        kind: trackItems.kind,
        n: sql<number>`count(*)::int`,
        last: sql<Date | null>`max(${trackItems.createdAt})`,
      })
      .from(trackItems)
      .where(and(eq(trackItems.semesterId, semesterId), ne(trackItems.status, "draft"), itemVisible(groupId)))
      .groupBy(trackItems.trackSlug, trackItems.kind),
    db
      .select({ slug: trackItems.trackSlug, n: sql<number>`count(*)::int` })
      .from(trackItems)
      .where(and(eq(trackItems.kind, "resource"), eq(trackItems.evergreen, true), ne(trackItems.semesterId, semesterId), ne(trackItems.status, "draft"), itemVisible(groupId)))
      .groupBy(trackItems.trackSlug),
    db
      .select({ slug: trackStudents.trackSlug, n: sql<number>`count(*)::int` })
      .from(trackStudents)
      .innerJoin(users, eq(users.id, trackStudents.userId))
      .where(and(eq(trackStudents.semesterId, semesterId), memberVisible(groupId)))
      .groupBy(trackStudents.trackSlug),
    db
      .select({ id: trackItems.id, slug: trackItems.trackSlug, title: trackItems.title })
      .from(trackItems)
      .where(and(eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), eq(trackItems.status, "live"), itemVisible(groupId)))
      .orderBy(desc(trackItems.updatedAt)),
  ]);
  const liveByTrack = new Map<string, { id: string; title: string }>();
  for (const r of liveRows) if (!liveByTrack.has(r.slug)) liveByTrack.set(r.slug, { id: r.id, title: r.title });

  return list.map((t) => ({
    ...t,
    trainers: trainers.filter((r) => r.trackSlug === t.slug),
    lectures: counts.find((c) => c.slug === t.slug && c.kind === "lecture")?.n ?? 0,
    resources:
      (counts.find((c) => c.slug === t.slug && c.kind === "resource")?.n ?? 0) +
      (evergreenResources.find((c) => c.slug === t.slug)?.n ?? 0),
    students: students.find((s) => s.slug === t.slug)?.n ?? 0,
    lastPost: counts.filter((c) => c.slug === t.slug && c.last).map((c) => new Date(c.last!)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
    liveLecture: liveByTrack.get(t.slug) ?? null,
  }));
}

/** Published lectures & resources across all tracks in one semester (for global search on /training). */
export async function globalSearchItems(semesterId: string) {
  const [trackList, rows] = await Promise.all([
    allTracks(),
    db
      .select({
        id: trackItems.id,
        kind: trackItems.kind,
        trackSlug: trackItems.trackSlug,
        title: trackItems.title,
        topics: trackItems.topics,
        category: trackItems.category,
      })
      .from(trackItems)
      .where(
        and(
          ne(trackItems.status, "draft"),
          isNull(trackItems.deletedAt),
          inArray(trackItems.kind, ["lecture", "resource"]),
          or(eq(trackItems.semesterId, semesterId), and(eq(trackItems.kind, "resource"), eq(trackItems.evergreen, true))),
        ),
      )
      .orderBy(desc(trackItems.createdAt)),
  ]);
  const nameBySlug = new Map(trackList.map((t) => [t.slug, t.name]));
  return rows.map((r) => {
    const trackName = nameBySlug.get(r.trackSlug) ?? r.trackSlug;
    return {
      id: r.id,
      kind: r.kind as "lecture" | "resource",
      trackSlug: r.trackSlug,
      trackName,
      title: r.title,
      topics: r.topics,
      href: r.kind === "lecture" ? `/training/${r.trackSlug}/lecture/${r.id}` : `/training/${r.trackSlug}?tab=resources#item-${r.id}`,
      searchText: [r.title, trackName, r.kind, r.category ?? "", ...r.topics].join(" ").toLowerCase(),
    };
  });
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

/**
 * A track's lectures, resources (including evergreen resources from other
 * semesters) and announcements in one semester. Drafts are hidden unless
 * `includeDrafts` is true (trainer panel).
 */
export async function trackContent(slug: string, semesterId: string, opts?: { includeDrafts?: boolean }) {
  const groupId = await viewerTestGroup();
  const includeDrafts = opts?.includeDrafts ?? false;
  const statusFilter = includeDrafts ? undefined : ne(trackItems.status, "draft");

  const [semesterItems, evergreenItems] = await Promise.all([
    db
      .select({ item: trackItems, author: users.cfHandle })
      .from(trackItems)
      .leftJoin(users, eq(users.id, trackItems.authorId))
      .where(and(eq(trackItems.trackSlug, slug), eq(trackItems.semesterId, semesterId), statusFilter, itemVisible(groupId)))
      .orderBy(desc(trackItems.pinned), desc(sql`coalesce(${trackItems.happensAt}, ${trackItems.createdAt})`)),
    db
      .select({ item: trackItems, author: users.cfHandle })
      .from(trackItems)
      .leftJoin(users, eq(users.id, trackItems.authorId))
      .where(
        and(
          eq(trackItems.trackSlug, slug),
          eq(trackItems.kind, "resource"),
          eq(trackItems.evergreen, true),
          ne(trackItems.semesterId, semesterId),
          ne(trackItems.status, "draft"),
          itemVisible(groupId),
        ),
      )
      .orderBy(desc(trackItems.pinned), desc(trackItems.createdAt)),
  ]);

  const of = (kind: TrackKind) => semesterItems.filter((i) => i.item.kind === kind).map((i) => ({ ...i.item, author: i.author }));
  const resources = [...of("resource"), ...evergreenItems.map((i) => ({ ...i.item, author: i.author }))];
  return { lectures: of("lecture"), resources, announcements: of("announcement") };
}

export async function getItem(id: string) {
  const groupId = await viewerTestGroup();
  const [item] = await db.select().from(trackItems).where(and(eq(trackItems.id, id), itemVisible(groupId)));
  return item ?? null;
}

/** All problems attached to one or more lecture items, in display order. */
export async function problemsForItems(itemIds: string[]) {
  if (!itemIds.length) return [];
  return db
    .select()
    .from(trackProblems)
    .where(inArray(trackProblems.itemId, itemIds))
    .orderBy(asc(trackProblems.position), asc(trackProblems.createdAt));
}

/** Resolve problem names/ratings from the cached CF problemset + shared coach ratings for Gym/Group problems. */
export async function lookupCfProblems(keys: string[]) {
  if (!keys.length) return new Map<string, { name: string | null; rating: number | null; estimated: boolean }>();
  const [cfRows, coachRows] = await Promise.all([
    db.select({ key: problems.key, name: problems.name, rating: problems.rating }).from(problems).where(inArray(problems.key, keys)),
    db.select({ key: problemRatings.problemKey, rating: problemRatings.rating }).from(problemRatings).where(inArray(problemRatings.problemKey, keys)),
  ]);
  const out = new Map<string, { name: string | null; rating: number | null; estimated: boolean }>();
  for (const c of coachRows) out.set(c.key, { name: null, rating: c.rating, estimated: true });
  for (const r of cfRows) {
    const existing = out.get(r.key);
    out.set(r.key, {
      name: r.name,
      rating: r.rating ?? existing?.rating ?? null,
      estimated: r.rating === null && Boolean(existing?.rating),
    });
  }
  return out;
}

/** Save a shared coach-estimated rating for a Gym or Private Group problem so every track/HIIT reuses it. */
export async function saveSharedProblemRating(problemKey: string, rating: number, userId: string) {
  await db
    .insert(problemRatings)
    .values({ problemKey, rating, setBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: problemRatings.problemKey,
      set: { rating, setBy: userId, updatedAt: new Date() },
    });
}

/** Solved / tried / todo status for a user on a set of lecture problems (CF sync + manual checks). */
export async function studentProblemStatuses(userId: string, list: TrackProblem[]): Promise<Map<string, ProblemStatus>> {
  const out = new Map<string, ProblemStatus>();
  if (!list.length) return out;
  const keys = [...new Set(list.map((p) => p.problemKey).filter((k): k is string => Boolean(k)))];
  const ids = list.map((p) => p.id);

  const [solvedRows, tryRows, checkRows] = await Promise.all([
    keys.length
      ? db
          .select({ key: solves.problemKey, at: solves.solvedAt })
          .from(solves)
          .where(and(eq(solves.userId, userId), inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    keys.length
      ? db
          .select({ key: problemTries.problemKey, wrong: problemTries.wrong })
          .from(problemTries)
          .where(and(eq(problemTries.userId, userId), inArray(problemTries.problemKey, keys)))
      : Promise.resolve([]),
    db
      .select({ id: trackProblemChecks.trackProblemId, at: trackProblemChecks.checkedAt })
      .from(trackProblemChecks)
      .where(and(eq(trackProblemChecks.userId, userId), inArray(trackProblemChecks.trackProblemId, ids))),
  ]);

  const solvedByKey = new Map(solvedRows.map((r) => [r.key, r.at]));
  const triesByKey = new Map(tryRows.map((r) => [r.key, r.wrong]));
  const checkedById = new Map(checkRows.map((r) => [r.id, r.at]));

  for (const p of list) {
    const cfAt = p.problemKey ? solvedByKey.get(p.problemKey) ?? null : null;
    if (cfAt) {
      out.set(p.id, { status: "solved", source: "cf", wrong: triesByKey.get(p.problemKey!) ?? 0, solvedAt: cfAt });
      continue;
    }
    const manualAt = checkedById.get(p.id) ?? null;
    if (manualAt) {
      out.set(p.id, { status: "solved", source: "manual", wrong: 0, solvedAt: manualAt });
      continue;
    }
    const wrong = p.problemKey ? triesByKey.get(p.problemKey) ?? 0 : 0;
    out.set(p.id, { status: wrong > 0 ? "tried" : "todo", source: null, wrong, solvedAt: null });
  }
  return out;
}

/** Per-lecture and total problem-set progress + gamified XP for one member on a track. */
export async function trackProgress(userId: string, slug: string, semesterId: string) {
  const lectureIds = (
    await db
      .select({ id: trackItems.id })
      .from(trackItems)
      .where(and(eq(trackItems.trackSlug, slug), eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), ne(trackItems.status, "draft"), isNull(trackItems.deletedAt)))
  ).map((r) => r.id);

  const probs = await problemsForItems(lectureIds);
  const statuses = await studentProblemStatuses(userId, probs);
  const byLecture = new Map<string, { solved: number; total: number; xpEarned: number; xpPossible: number; cleared: boolean }>();
  const probsByLecture = new Map<string, TrackProblem[]>();
  for (const p of probs) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }

  let solved = 0;
  let xpEarned = 0;
  let xpPossible = 0;
  let lecturesCleared = 0;
  for (const [lid, list] of probsByLecture) {
    const items = list.map((p) => ({ role: p.role, solved: statuses.get(p.id)?.status === "solved" }));
    const s = items.filter((i) => i.solved).length;
    const xp = lectureXp(items);
    solved += s;
    xpEarned += xp.earned;
    xpPossible += xp.possible;
    if (xp.cleared) lecturesCleared++;
    byLecture.set(lid, { solved: s, total: list.length, xpEarned: xp.earned, xpPossible: xp.possible, cleared: xp.cleared });
  }
  return { solved, total: probs.length, xpEarned, xpPossible, lecturesCleared, totalLecturesWithProblems: probsByLecture.size, byLecture };
}

/** Resources attached directly to a specific lecture. */
export async function resourcesForLecture(lectureId: string) {
  const rows = await db
    .select({ item: trackItems, author: users.cfHandle })
    .from(trackItems)
    .leftJoin(users, eq(users.id, trackItems.authorId))
    .where(and(eq(trackItems.lectureId, lectureId), eq(trackItems.kind, "resource"), ne(trackItems.status, "draft"), isNull(trackItems.deletedAt)))
    .orderBy(desc(trackItems.pinned), asc(trackItems.createdAt));
  return rows.map((r) => ({ ...r.item, author: r.author }));
}

export type TrackLeader = {
  userId: string;
  handle: string;
  rating: number | null;
  solved: number;
  cleared: number;
  xp: number;
  rank: { label: string; color: string };
};

/** Gamified training leaderboard for a track in one semester (XP, solved problems, lectures cleared). */
export async function trackTrainingBoard(slug: string, semesterId: string, limit = 15): Promise<{ leaders: TrackLeader[]; totalProblems: number }> {
  const lectureRows = await db
    .select({ id: trackItems.id })
    .from(trackItems)
    .where(and(eq(trackItems.trackSlug, slug), eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), ne(trackItems.status, "draft"), isNull(trackItems.deletedAt)));
  const probs = await problemsForItems(lectureRows.map((l) => l.id));
  if (!probs.length) return { leaders: [], totalProblems: 0 };

  const keys = [...new Set(probs.map((p) => p.problemKey).filter((k): k is string => Boolean(k)))];
  const probIds = probs.map((p) => p.id);
  const [cfRows, checkRows] = await Promise.all([
    keys.length
      ? db
          .select({ userId: solves.userId, handle: users.cfHandle, rating: users.cfRating, key: solves.problemKey })
          .from(solves)
          .innerJoin(users, eq(users.id, solves.userId))
          .where(and(visibleMember, inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    db
      .select({ userId: trackProblemChecks.userId, handle: users.cfHandle, rating: users.cfRating, probId: trackProblemChecks.trackProblemId })
      .from(trackProblemChecks)
      .innerJoin(users, eq(users.id, trackProblemChecks.userId))
      .where(and(visibleMember, inArray(trackProblemChecks.trackProblemId, probIds))),
  ]);

  const byUser = new Map<string, { handle: string; rating: number | null; cf: Set<string>; man: Set<string> }>();
  const touch = (uid: string, handle: string | null, rating: number | null) => {
    let u = byUser.get(uid);
    if (!u) {
      u = { handle: handle ?? "member", rating, cf: new Set(), man: new Set() };
      byUser.set(uid, u);
    }
    return u;
  };
  for (const r of cfRows) if (r.handle) touch(r.userId, r.handle, r.rating).cf.add(r.key);
  for (const r of checkRows) if (r.handle) touch(r.userId, r.handle, r.rating).man.add(r.probId);

  const probsByLecture = new Map<string, TrackProblem[]>();
  for (const p of probs) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }

  const leaders: TrackLeader[] = [];
  for (const [uid, u] of byUser) {
    let solved = 0;
    let xp = 0;
    let cleared = 0;
    for (const list of probsByLecture.values()) {
      const items = list.map((p) => ({
        role: p.role,
        solved: Boolean((p.problemKey && u.cf.has(p.problemKey)) || u.man.has(p.id)),
      }));
      const s = items.filter((i) => i.solved).length;
      const lxp = lectureXp(items);
      solved += s;
      xp += lxp.earned;
      if (lxp.cleared) cleared++;
    }
    if (solved > 0) {
      leaders.push({
        userId: uid,
        handle: u.handle,
        rating: u.rating,
        solved,
        cleared,
        xp,
        rank: trackRank(solved, probs.length),
      });
    }
  }

  leaders.sort((a, b) => b.xp - a.xp || b.solved - a.solved || b.cleared - a.cleared);
  return { leaders: leaders.slice(0, limit), totalProblems: probs.length };
}

/** Problem-set progress for one member across every track in a semester (for /training hub). */
export async function allTracksProgress(userId: string, semesterId: string) {
  const lectures = await db
    .select({ id: trackItems.id, slug: trackItems.trackSlug })
    .from(trackItems)
    .where(and(eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), ne(trackItems.status, "draft"), isNull(trackItems.deletedAt)));
  const slugByLecture = new Map(lectures.map((l) => [l.id, l.slug]));
  const probs = await problemsForItems(lectures.map((l) => l.id));
  const statuses = await studentProblemStatuses(userId, probs);
  const out = new Map<string, { solved: number; total: number }>();
  for (const p of probs) {
    const slug = slugByLecture.get(p.itemId);
    if (!slug) continue;
    const cur = out.get(slug) ?? { solved: 0, total: 0 };
    cur.total++;
    if (statuses.get(p.id)?.status === "solved") cur.solved++;
    out.set(slug, cur);
  }
  return out;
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

/** Homework completion matrix for the Trainer Panel (students × lectures with problem sets). */
export async function homeworkMatrix(slug: string, semesterId: string, studentIds: string[]) {
  const lectureRows = sortLectures(
    await db
      .select()
      .from(trackItems)
      .where(and(eq(trackItems.trackSlug, slug), eq(trackItems.semesterId, semesterId), eq(trackItems.kind, "lecture"), isNull(trackItems.deletedAt))),
  );
  const probs = await problemsForItems(lectureRows.map((l) => l.id));
  const probsByLecture = new Map<string, TrackProblem[]>();
  for (const p of probs) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }
  const lecturesWithProblems = lectureRows
    .map((l, idx) => ({ id: l.id, number: idx + 1, title: l.title, problems: probsByLecture.get(l.id) ?? [] }))
    .filter((l) => l.problems.length > 0);

  const solvedByStudent = new Map<string, Record<string, number>>();
  if (!studentIds.length || !probs.length) {
    return { lectures: lecturesWithProblems.map((l) => ({ id: l.id, number: l.number, title: l.title, total: l.problems.length })), totalProblems: probs.length, solvedByStudent };
  }

  const keys = [...new Set(probs.map((p) => p.problemKey).filter((k): k is string => Boolean(k)))];
  const probIds = probs.map((p) => p.id);
  const [cfSolves, manualChecks] = await Promise.all([
    keys.length
      ? db
          .select({ userId: solves.userId, key: solves.problemKey })
          .from(solves)
          .where(and(inArray(solves.userId, studentIds), inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    db
      .select({ userId: trackProblemChecks.userId, probId: trackProblemChecks.trackProblemId })
      .from(trackProblemChecks)
      .where(and(inArray(trackProblemChecks.userId, studentIds), inArray(trackProblemChecks.trackProblemId, probIds))),
  ]);

  const cfSet = new Map<string, Set<string>>();
  for (const r of cfSolves) {
    const s = cfSet.get(r.userId) ?? new Set<string>();
    s.add(r.key);
    cfSet.set(r.userId, s);
  }
  const manualSet = new Map<string, Set<string>>();
  for (const r of manualChecks) {
    const s = manualSet.get(r.userId) ?? new Set<string>();
    s.add(r.probId);
    manualSet.set(r.userId, s);
  }

  for (const uid of studentIds) {
    const cf = cfSet.get(uid);
    const man = manualSet.get(uid);
    const rec: Record<string, number> = {};
    for (const l of lecturesWithProblems) {
      let count = 0;
      for (const p of l.problems) {
        if ((p.problemKey && cf?.has(p.problemKey)) || man?.has(p.id)) count++;
      }
      rec[l.id] = count;
    }
    solvedByStudent.set(uid, rec);
  }

  return {
    lectures: lecturesWithProblems.map((l) => ({ id: l.id, number: l.number, title: l.title, total: l.problems.length })),
    totalProblems: probs.length,
    solvedByStudent,
  };
}

/** At-a-glance teacher dashboard metrics for a track: finished counts, per-lecture solve rates, hardest problem, and review averages. */
export async function trackDashboardStats(
  orderedLectures: TrackItem[],
  allProblems: TrackProblem[],
  studentIds: string[],
) {
  const lectureIds = orderedLectures.map((l) => l.id);
  const keys = [...new Set(allProblems.map((p) => p.problemKey).filter((k): k is string => Boolean(k)))];
  const probIds = allProblems.map((p) => p.id);

  const [doneRows, cfRows, checkRows] = await Promise.all([
    lectureIds.length && studentIds.length
      ? db
          .select({ itemId: trackLectureDone.itemId, userId: trackLectureDone.userId })
          .from(trackLectureDone)
          .where(and(inArray(trackLectureDone.itemId, lectureIds), inArray(trackLectureDone.userId, studentIds)))
      : Promise.resolve([]),
    keys.length && studentIds.length
      ? db
          .select({ userId: solves.userId, key: solves.problemKey })
          .from(solves)
          .where(and(inArray(solves.userId, studentIds), inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    probIds.length && studentIds.length
      ? db
          .select({ userId: trackProblemChecks.userId, probId: trackProblemChecks.trackProblemId })
          .from(trackProblemChecks)
          .where(and(inArray(trackProblemChecks.userId, studentIds), inArray(trackProblemChecks.trackProblemId, probIds)))
      : Promise.resolve([]),
  ]);

  const doneByLecture = new Map<string, number>();
  for (const r of doneRows) doneByLecture.set(r.itemId, (doneByLecture.get(r.itemId) ?? 0) + 1);

  const solversByKey = new Map<string, Set<string>>();
  for (const r of cfRows) {
    const s = solversByKey.get(r.key) ?? new Set<string>();
    s.add(r.userId);
    solversByKey.set(r.key, s);
  }
  const solversByProbId = new Map<string, Set<string>>();
  for (const r of checkRows) {
    const s = solversByProbId.get(r.probId) ?? new Set<string>();
    s.add(r.userId);
    solversByProbId.set(r.probId, s);
  }

  const probsByLecture = new Map<string, TrackProblem[]>();
  for (const p of allProblems) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }

  const studentCount = studentIds.length;
  let totalSolvedPairs = 0;
  let totalPossiblePairs = 0;
  const reviewScores: number[] = [];

  const lectures = orderedLectures.map((l, idx) => {
    const probs = probsByLecture.get(l.id) ?? [];
    const finishedCount = doneByLecture.get(l.id) ?? 0;
    let sumSolves = 0;
    let hardest: { title: string; solved: number } | null = null;

    for (const p of probs) {
      const merged = new Set<string>();
      if (p.problemKey) for (const uid of solversByKey.get(p.problemKey) ?? []) merged.add(uid);
      for (const uid of solversByProbId.get(p.id) ?? []) merged.add(uid);
      const count = merged.size;
      sumSolves += count;
      if (!hardest || count < hardest.solved) hardest = { title: p.title, solved: count };
    }

    const possible = probs.length * studentCount;
    totalSolvedPairs += sumSolves;
    totalPossiblePairs += possible;
    if (l.reviewSummary?.overall != null) reviewScores.push(l.reviewSummary.overall);

    return {
      id: l.id,
      number: idx + 1,
      title: l.title,
      status: l.status,
      problemCount: probs.length,
      finishedCount,
      solvePct: possible > 0 ? Math.round((sumSolves / possible) * 100) : null,
      hardest: studentCount > 0 && probs.length > 0 ? hardest : null,
      reviewOverall: l.reviewSummary?.overall ?? null,
      reviewResponses: l.reviewSummary?.responses ?? 0,
    };
  });

  const publishedLectures = lectures.filter((l) => l.status !== "draft");
  const totalFinished = publishedLectures.reduce((n, l) => n + l.finishedCount, 0);
  const possibleFinished = publishedLectures.length * studentCount;
  const avgFinishPct = possibleFinished > 0 ? Math.round((totalFinished / possibleFinished) * 100) : 0;
  const avgSolvePct = totalPossiblePairs > 0 ? Math.round((totalSolvedPairs / totalPossiblePairs) * 100) : 0;
  const avgReview = reviewScores.length
    ? Math.round((reviewScores.reduce((a, b) => a + b, 0) / reviewScores.length) * 100) / 100
    : null;

  return {
    studentCount,
    avgFinishPct,
    avgSolvePct,
    avgReview,
    reviewedCount: reviewScores.length,
    lectures,
  };
}

/** Personalized next lecture, next unsolved problem, and suggested resource for a member's chosen track. */
export async function trackRecommendations(userId: string, slug: string, semesterId: string) {
  const [track, content] = await Promise.all([getTrack(slug), trackContent(slug, semesterId)]);
  if (!track) return null;
  const nowMs = Date.now();
  const orderedLectures = sortLectures(content.lectures, track.sortMode).filter(
    (l) => l.status === "live" || (l.status === "published" && (!l.happensAt || l.happensAt.getTime() <= nowMs)),
  );
  const orderedResources = sortResources(content.resources, track.sortMode);

  const [doneSet, allProbs] = await Promise.all([
    finishedLectureIds(userId, orderedLectures.map((l) => l.id)),
    problemsForItems(orderedLectures.map((l) => l.id)),
  ]);
  const statuses = await studentProblemStatuses(userId, allProbs);

  const liveLecture = orderedLectures.find((l) => l.status === "live") ?? null;
  const nextLecture =
    liveLecture ??
    orderedLectures.find((l) => !doneSet.has(l.id)) ??
    orderedLectures.at(-1) ??
    null;

  // Pick the first unsolved problem in teaching order (preferring the next lecture's problems first).
  const probsByLecture = new Map<string, TrackProblem[]>();
  for (const p of allProbs) {
    const arr = probsByLecture.get(p.itemId) ?? [];
    arr.push(p);
    probsByLecture.set(p.itemId, arr);
  }
  let nextProblem: { id: string; title: string; url: string; rating: number | null; lectureId: string; lectureTitle: string } | null = null;
  for (const l of orderedLectures) {
    const probs = probsByLecture.get(l.id) ?? [];
    const unsolved = probs.find((p) => statuses.get(p.id)?.status !== "solved");
    if (unsolved) {
      nextProblem = {
        id: unsolved.id,
        title: unsolved.title,
        url: unsolved.url,
        rating: unsolved.rating,
        lectureId: l.id,
        lectureTitle: l.title,
      };
      break;
    }
  }

  const featuredResource = orderedResources[0]
    ? { id: orderedResources[0].id, title: orderedResources[0].title, category: orderedResources[0].category }
    : null;

  return {
    trackSlug: track.slug,
    trackName: track.name,
    nextLecture: nextLecture ? { id: nextLecture.id, title: nextLecture.title, isLive: nextLecture.status === "live" } : null,
    nextProblem,
    featuredResource,
  };
}

/** Past semesters that have lectures on this track (for cloning into the current semester). */
export async function pastTrackSemesters(slug: string, excludeSemesterId: string) {
  return db
    .select({
      id: semesters.id,
      slug: semesters.slug,
      name: semesters.name,
      lectures: sql<number>`count(${trackItems.id})::int`,
    })
    .from(semesters)
    .innerJoin(trackItems, and(eq(trackItems.semesterId, semesters.id), eq(trackItems.trackSlug, slug), eq(trackItems.kind, "lecture"), isNull(trackItems.deletedAt)))
    .where(ne(semesters.id, excludeSemesterId))
    .groupBy(semesters.id)
    .orderBy(desc(semesters.startsAt));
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
export const trainingRoles = cache(async (userId: string, semesterId: string) => {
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
});

/** The next upcoming (non-draft) lecture of each track with a future date & time (for /training and the home page). */
export async function nextLectures(semesterId: string, now: number) {
  const groupId = await viewerTestGroup();
  const rows = await db
    .select({ id: trackItems.id, slug: trackItems.trackSlug, title: trackItems.title, at: trackItems.happensAt })
    .from(trackItems)
    .where(
      and(
        eq(trackItems.semesterId, semesterId),
        eq(trackItems.kind, "lecture"),
        ne(trackItems.status, "draft"),
        itemVisible(groupId),
        sql`${trackItems.happensAt} > ${new Date(now).toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(trackItems.happensAt));
  const next = new Map<string, { id: string; title: string; at: Date }>();
  for (const r of rows) if (r.at && !next.has(r.slug)) next.set(r.slug, { id: r.id, title: r.title, at: r.at });
  return next;
}

export type SavedTemplate = {
  id: string;
  name: string;
  kind: "lecture" | "resource";
  body: string;
  shared: boolean;
  authorLabel: string;
  canDelete: boolean;
};

/** Personal + shared trainer note templates available to this trainer/admin. */
export async function templatesForTrainer(userId: string, isAdmin: boolean): Promise<SavedTemplate[]> {
  const rows = await db
    .select({
      id: trackTemplates.id,
      name: trackTemplates.name,
      kind: trackTemplates.kind,
      body: trackTemplates.body,
      shared: trackTemplates.shared,
      createdBy: trackTemplates.createdBy,
      handle: users.cfHandle,
      userName: users.name,
    })
    .from(trackTemplates)
    .leftJoin(users, eq(users.id, trackTemplates.createdBy))
    .where(
      isAdmin
        ? isNull(trackTemplates.deletedAt)
        : and(isNull(trackTemplates.deletedAt), or(eq(trackTemplates.shared, true), eq(trackTemplates.createdBy, userId))),
    )
    .orderBy(desc(trackTemplates.createdAt));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    body: r.body,
    shared: r.shared,
    authorLabel: r.createdBy === userId ? "you" : r.handle ?? r.userName ?? "trainer",
    canDelete: isAdmin || r.createdBy === userId,
  }));
}

/** The header's training menu for a member: their tracks and panels this semester, and whether they're head of training. */
export const trainingMenu = cache(async function trainingMenu(userId: string) {
  const semester = await currentSemester().catch(() => null);
  if (!semester) return null;
  return { semester: semester.name, ...(await trainingRoles(userId, semester.id)) };
});
