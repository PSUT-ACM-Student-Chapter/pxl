import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, lectures, reviews, semesters, trainers } from "@/db";
import { CRITERIA, DIFFICULTY, LEVEL_LABELS } from "./criteria";
import { toCsv } from "./csv";

const DIFFICULTY_LABEL = Object.fromEntries(DIFFICULTY.map((d) => [d.key, d.label]));

/**
 * One row per review. Nothing that could identify a student is included:
 * no ids, no submission keys, day-only dates, and rows are shuffled within
 * each lecture so their order says nothing about who submitted when.
 */
export async function reviewsCsv(opts: { trainerId?: string; lectureId?: string; semesterId?: string; includeHidden: boolean }) {
  const rows = await db
    .select({
      semester: semesters.name,
      trainer: trainers.name,
      lecture: lectures.title,
      level: lectures.level,
      heldOn: lectures.heldOn,
      attendance: lectures.attendance,
      clarity: reviews.clarity,
      pace: reviews.pace,
      interactivity: reviews.interactivity,
      overall: reviews.overall,
      difficulty: reviews.difficulty,
      liked: reviews.liked,
      improve: reviews.improve,
      status: reviews.commentStatus,
    })
    .from(reviews)
    .innerJoin(lectures, eq(lectures.id, reviews.lectureId))
    .innerJoin(trainers, eq(trainers.id, lectures.trainerId))
    .innerJoin(semesters, eq(semesters.id, lectures.semesterId))
    .where(
      and(
        isNull(reviews.deletedAt),
        isNull(lectures.deletedAt),
        isNull(trainers.deletedAt),
        opts.trainerId ? eq(lectures.trainerId, opts.trainerId) : isNull(trainers.testExpiresAt),
        opts.lectureId ? eq(lectures.id, opts.lectureId) : undefined,
        opts.semesterId ? eq(lectures.semesterId, opts.semesterId) : undefined,
      ),
    )
    .orderBy(desc(lectures.heldOn), lectures.id, sql`random()`);

  const comment = (text: string | null, status: "visible" | "held" | "hidden") => {
    if (status === "visible" || !text) return text;
    if (opts.includeHidden) return `[${status === "held" ? "awaiting review" : "hidden from trainer"}] ${text}`;
    return status === "held" ? "(under committee review)" : "(hidden by admin)";
  };

  return toCsv([
    [
      "Semester",
      "Trainer",
      "Lecture date",
      "Lecture",
      "Level",
      "Attendance",
      ...CRITERIA.map((c) => `${c.label} (1-5)`),
      "Difficulty",
      "What went well",
      "What could be better",
    ],
    ...rows.map((r) => [
      r.semester,
      r.trainer,
      r.heldOn.toISOString().slice(0, 10),
      r.lecture,
      LEVEL_LABELS[r.level],
      r.attendance,
      ...CRITERIA.map((c) => r[c.key]),
      DIFFICULTY_LABEL[r.difficulty],
      comment(r.liked, r.status),
      comment(r.improve, r.status),
    ]),
  ]);
}
