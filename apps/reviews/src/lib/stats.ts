import "server-only";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { db, lectures, reviews, trainers } from "@/db";
import { CRITERIA, type CriterionKey } from "./criteria";

export type Averages = Record<CriterionKey, number | null>;

const avgColumns = Object.fromEntries(
  CRITERIA.map((c) => [c.key, sql<string | null>`round(avg(${reviews[c.key]}), 2)`]),
) as Record<CriterionKey, ReturnType<typeof sql<string | null>>>;

function toAverages(row: Record<string, unknown>): Averages {
  return Object.fromEntries(
    CRITERIA.map((c) => [c.key, row[c.key] == null ? null : Number(row[c.key])]),
  ) as Averages;
}

export async function trainerOverview() {
  const rows = await db
    .select({
      id: trainers.id,
      name: trainers.name,
      active: trainers.active,
      driveFolderId: trainers.driveFolderId,
      lectures: sql<number>`count(distinct ${lectures.id})`.mapWith(Number),
      reviews: count(reviews.id),
      ...avgColumns,
    })
    .from(trainers)
    .leftJoin(lectures, eq(lectures.trainerId, trainers.id))
    .leftJoin(reviews, eq(reviews.lectureId, lectures.id))
    .groupBy(trainers.id)
    .orderBy(asc(trainers.name));
  return rows.map((r) => ({ ...r, averages: toAverages(r) }));
}

/** Lectures with more reviews than attendees, for the dashboard warning. */
export async function flaggedLectures() {
  return db
    .select({ id: lectures.id, title: lectures.title, trainer: trainers.name, reviews: count(reviews.id), attendance: lectures.attendance })
    .from(lectures)
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .leftJoin(reviews, eq(reviews.lectureId, lectures.id))
    .where(sql`${lectures.attendance} is not null`)
    .groupBy(lectures.id, trainers.name)
    .having(sql`count(${reviews.id}) > ${lectures.attendance}`);
}

export async function lectureStats(trainerId: string) {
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
      driveSyncedAt: lectures.driveSyncedAt,
      reviews: count(reviews.id),
      tooEasy: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_easy')`.mapWith(Number),
      justRight: sql<number>`count(*) filter (where ${reviews.difficulty} = 'just_right')`.mapWith(Number),
      tooHard: sql<number>`count(*) filter (where ${reviews.difficulty} = 'too_hard')`.mapWith(Number),
      ...avgColumns,
    })
    .from(lectures)
    .leftJoin(reviews, eq(reviews.lectureId, lectures.id))
    .where(eq(lectures.trainerId, trainerId))
    .groupBy(lectures.id)
    .orderBy(desc(lectures.heldOn));
  return rows.map((r) => ({ ...r, averages: toAverages(r) }));
}

/** Admins see hidden comments (to unhide them); trainers never do. */
export async function lectureComments(lectureId: string, { includeHidden }: { includeHidden: boolean }) {
  return db
    .select({ id: reviews.id, liked: reviews.liked, improve: reviews.improve, overall: reviews.overall, hidden: reviews.commentHidden })
    .from(reviews)
    .where(
      and(
        eq(reviews.lectureId, lectureId),
        sql`(${reviews.liked} is not null or ${reviews.improve} is not null)`,
        includeHidden ? undefined : eq(reviews.commentHidden, false),
      ),
    )
    // Random order so comment position can't be matched to submission order.
    .orderBy(sql`random()`);
}

/** More reviews than people in the room means someone is stuffing the ballot. */
export function overAttendance(l: { reviews: number; attendance: number | null }) {
  return l.attendance != null && l.reviews > l.attendance;
}

export function responseRate(l: { reviews: number; attendance: number | null }) {
  return l.attendance ? `${Math.round((l.reviews / l.attendance) * 100)}%` : "—";
}

export function fmt(n: number | null | undefined) {
  return n == null ? "—" : n.toFixed(2);
}
