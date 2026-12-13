import "server-only";
import { cache } from "react";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, lectures, reviews, trainers } from "@/db";
import { cached } from "./cache";
import { CRITERIA, type CriterionKey } from "./criteria";

export type Averages = Record<CriterionKey, number | null>;

// avg(clarity), avg(pace)… as SQL columns, rounded to 2 decimals. Postgres
// returns numerics as strings, so toAverages() turns them back into numbers.
const avgColumns = Object.fromEntries(
  CRITERIA.map((c) => [c.key, sql<string | null>`round(avg(${reviews[c.key]}), 2)`]),
) as Record<CriterionKey, ReturnType<typeof sql<string | null>>>;

function toAverages(row: Record<string, unknown>): Averages {
  return Object.fromEntries(
    CRITERIA.map((c) => [c.key, row[c.key] == null ? null : Number(row[c.key])]),
  ) as Averages;
}

async function queryTrainerOverview(semesterId: string, trainerIds: string[]) {
  if (!trainerIds.length) return [];
  const rows = await db
    .select({
      id: trainers.id,
      name: trainers.name,
      active: trainers.active,
      lectures: sql<number>`count(distinct ${lectures.id})`.mapWith(Number),
      reviews: count(reviews.id),
      ...avgColumns,
    })
    .from(trainers)
    .leftJoin(lectures, and(eq(lectures.trainerId, trainers.id), eq(lectures.semesterId, semesterId), isNull(lectures.deletedAt)))
    .leftJoin(reviews, and(eq(reviews.lectureId, lectures.id), isNull(reviews.deletedAt)))
    .where(and(inArray(trainers.id, trainerIds), isNull(trainers.testExpiresAt), isNull(trainers.deletedAt)))
    .groupBy(trainers.id)
    .orderBy(asc(trainers.name));
  return rows.map((r) => ({ ...r, averages: toAverages(r) }));
}

const cachedTrainerOverview = cached(queryTrainerOverview, ["reviews:archive:trainer-overview"], {
  revalidate: 3600,
  tags: ["archive"],
});

/** One row per trainer for the admin dashboard (one semester): lecture and review counts plus average ratings. */
export async function trainerOverview(semesterId: string, trainerIds: string[], { archived = false } = {}) {
  if (!trainerIds.length) return [];
  if (archived) return cachedTrainerOverview(semesterId, [...trainerIds].sort());
  return queryTrainerOverview(semesterId, trainerIds);
}

/**
 * Lectures with suspicious attendance, for the dashboard warning: more
 * reviews than attendees (from before the cap existed), or reviews turned
 * away by the cap (attendance possibly set too low).
 */
export async function flaggedLectures(semesterId: string) {
  return db
    .select({
      id: lectures.id,
      title: lectures.title,
      trainer: trainers.name,
      reviews: lectures.reviewCount,
      attendance: lectures.attendance,
      blocked: lectures.blockedReviews,
    })
    .from(lectures)
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(
      and(
        eq(lectures.semesterId, semesterId),
        isNull(lectures.deletedAt),
        isNull(trainers.deletedAt),
        sql`${lectures.attendance} is not null`,
        isNull(trainers.testExpiresAt),
        sql`(${lectures.reviewCount} > ${lectures.attendance} or ${lectures.blockedReviews} > 0)`,
      ),
    );
}

async function queryLectureStats(trainerId: string, semesterId: string) {
  const rows = await db
    .select({
      id: lectures.id,
      title: lectures.title,
      level: lectures.level,
      heldOn: lectures.heldOn,
      code: lectures.code,
      isOpen: lectures.isOpen,
      closesAt: lectures.closesAt,
      attendance: lectures.attendance,
      reviews: count(reviews.id),
      tooEasy: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_easy')`.mapWith(Number),
      justRight: sql<number>`count(*) filter (where ${reviews.difficulty} = 'just_right')`.mapWith(Number),
      tooHard: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_hard')`.mapWith(Number),
      ...avgColumns,
    })
    .from(lectures)
    .leftJoin(reviews, and(eq(reviews.lectureId, lectures.id), isNull(reviews.deletedAt)))
    .where(and(eq(lectures.trainerId, trainerId), eq(lectures.semesterId, semesterId), isNull(lectures.deletedAt)))
    .groupBy(lectures.id)
    .orderBy(desc(lectures.heldOn));
  return rows.map((r) => ({ ...r, averages: toAverages(r) }));
}

const cachedLectureStats = cached(queryLectureStats, ["reviews:archive:lecture-stats"], {
  revalidate: 3600,
  tags: ["archive"],
});

/** Every lecture of one trainer in one semester, newest first, with review counts, difficulty split and averages. */
export async function lectureStats(trainerId: string, semesterId: string, { archived = false } = {}) {
  if (!archived) return queryLectureStats(trainerId, semesterId);
  const rows = await cachedLectureStats(trainerId, semesterId);
  return rows.map((r) => ({
    ...r,
    heldOn: new Date(r.heldOn),
    closesAt: r.closesAt ? new Date(r.closesAt) : null,
  }));
}

/** Stats for a single lecture by ID (avoids aggregating the trainer's entire semester). */
export async function singleLectureStats(lectureId: string) {
  const [row] = await db
    .select({
      id: lectures.id,
      title: lectures.title,
      level: lectures.level,
      heldOn: lectures.heldOn,
      code: lectures.code,
      isOpen: lectures.isOpen,
      closesAt: lectures.closesAt,
      attendance: lectures.attendance,
      reviews: count(reviews.id),
      tooEasy: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_easy')`.mapWith(Number),
      justRight: sql<number>`count(*) filter (where ${reviews.difficulty} = 'just_right')`.mapWith(Number),
      tooHard: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_hard')`.mapWith(Number),
      ...avgColumns,
    })
    .from(lectures)
    .leftJoin(reviews, and(eq(reviews.lectureId, lectures.id), isNull(reviews.deletedAt)))
    .where(and(eq(lectures.id, lectureId), isNull(lectures.deletedAt)))
    .groupBy(lectures.id);
  return row ? { ...row, averages: toAverages(row) } : null;
}

// Reviews with at least one written comment (ratings-only reviews have nothing to moderate).
const hasComment = sql`(${reviews.liked} is not null or ${reviews.improve} is not null)`;

/** Admins see every comment with its status; trainers only see visible ones. */
export async function lectureComments(lectureId: string, { includeHidden }: { includeHidden: boolean }) {
  return db
    .select({
      id: reviews.id,
      liked: reviews.liked,
      improve: reviews.improve,
      overall: reviews.overall,
      status: reviews.commentStatus,
      flag: reviews.commentFlag,
    })
    .from(reviews)
    .where(
      and(
        eq(reviews.lectureId, lectureId),
        isNull(reviews.deletedAt),
        hasComment,
        includeHidden ? undefined : eq(reviews.commentStatus, "visible"),
      ),
    )
    // Random order so comment position can't be matched to submission order.
    .orderBy(sql`random()`);
}

/** Comments waiting for a trainer-facing decision, for the trainer's notice. */
export async function heldCommentCount(lectureId: string) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lectureId), isNull(reviews.deletedAt), hasComment, eq(reviews.commentStatus, "held")));
  return n;
}

/** The admin moderation inbox: every held comment, oldest lecture first. */
export async function moderationQueue() {
  return db
    .select({
      id: reviews.id,
      liked: reviews.liked,
      improve: reviews.improve,
      overall: reviews.overall,
      flag: reviews.commentFlag,
      lectureId: lectures.id,
      lecture: lectures.title,
      heldOn: lectures.heldOn,
      trainer: trainers.name,
    })
    .from(reviews)
    .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(
      and(
        hasComment,
        eq(reviews.commentStatus, "held"),
        isNull(reviews.deletedAt),
        isNull(lectures.deletedAt),
        isNull(trainers.deletedAt),
        isNull(trainers.testExpiresAt),
      ),
    )
    .orderBy(lectures.heldOn, sql`random()`);
}

/** Size of the moderation inbox, for the red badge in the admin nav. */
export const moderationCount = cache(async function moderationCount() {
  const [{ n }] = await db
    .select({ n: count() })
    .from(reviews)
    .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .where(
      and(
        hasComment,
        eq(reviews.commentStatus, "held"),
        isNull(reviews.deletedAt),
        isNull(lectures.deletedAt),
        isNull(trainers.deletedAt),
        isNull(trainers.testExpiresAt),
      ),
    );
  return n;
});

/** More reviews than people in the room means someone is stuffing the ballot. */
export function overAttendance(l: { reviews: number; attendance: number | null }) {
  return l.attendance != null && l.reviews > l.attendance;
}

/** Reviews as a share of attendance, e.g. "80%". */
export function responseRate(l: { reviews: number; attendance: number | null }) {
  return l.attendance ? `${Math.round((l.reviews / l.attendance) * 100)}%` : "—";
}

/** An average for display: 2 decimals, or "—" when there are no reviews. */
export function fmt(n: number | null | undefined) {
  return n == null ? "—" : n.toFixed(2);
}

async function queryOverallByLecture(semesterId: string) {
  const rows = await db
    .select({
      trainerId: lectures.trainerId,
      reviews: count(reviews.id),
      overall: sql<string>`round(avg(${reviews.overall}), 2)`.mapWith(Number),
    })
    .from(lectures)
    .innerJoin(reviews, and(eq(reviews.lectureId, lectures.id), isNull(reviews.deletedAt)))
    .where(and(eq(lectures.semesterId, semesterId), isNull(lectures.deletedAt)))
    .groupBy(lectures.id)
    .orderBy(asc(lectures.heldOn));
  const byTrainer = new Map<string, { reviews: number; value: number }[]>();
  for (const r of rows) {
    const list = byTrainer.get(r.trainerId) ?? [];
    list.push({ reviews: r.reviews, value: r.overall });
    byTrainer.set(r.trainerId, list);
  }
  return [...byTrainer.entries()];
}

const cachedOverallByLecture = cached(queryOverallByLecture, ["reviews:archive:overall-by-lecture"], {
  revalidate: 3600,
  tags: ["archive"],
});

/** Every trainer's overall average per reviewed lecture in one semester, oldest first, for the dashboard sparklines. */
export async function overallByLecture(semesterId: string, { archived = false } = {}) {
  const entries = archived ? await cachedOverallByLecture(semesterId) : await queryOverallByLecture(semesterId);
  return new Map(entries);
}

async function queryAttendanceByWeek(semesterId: string) {
  return db
    .select({
      week: sql<string>`to_char(date_trunc('week', (${lectures.heldOn} at time zone 'Asia/Amman')::date + 1) - interval '1 day', 'YYYY-MM-DD')`,
      level: lectures.level,
      attendance: sql<number>`coalesce(sum(${lectures.attendance}), 0)`.mapWith(Number),
      lectures: count(),
    })
    .from(lectures)
    .where(and(eq(lectures.semesterId, semesterId), isNull(lectures.deletedAt)))
    .groupBy(sql`1`, lectures.level)
    .orderBy(sql`1`);
}

const cachedAttendanceByWeek = cached(queryAttendanceByWeek, ["reviews:archive:attendance-by-week"], {
  revalidate: 3600,
  tags: ["archive"],
});

/**
 * Students in the room per week of one semester, split by level (the head
 * counts trainers enter for each lecture). Weeks start on Sunday, Amman time.
 */
export async function attendanceByWeek(semesterId: string, { archived = false } = {}) {
  return archived ? cachedAttendanceByWeek(semesterId) : queryAttendanceByWeek(semesterId);
}
