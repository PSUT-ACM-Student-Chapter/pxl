import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, lectures, reviews, trainers } from "@/db";
import { CRITERIA, DIFFICULTY, LEVEL_LABELS } from "./criteria";
import { toCsv } from "./csv";

const DIFFICULTY_LABEL = Object.fromEntries(DIFFICULTY.map((d) => [d.key, d.label]));

/**
 * One row per review. Nothing that could identify a student is included:
 * no ids, no submission keys, day-only dates, and rows are shuffled within
 * each lecture so their order says nothing about who submitted when.
 */
export async function reviewsCsv(opts: { trainerId?: string; lectureId?: string; includeHidden: boolean }) {
  const rows = await db
    .select({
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
    .where(
      and(
        opts.trainerId ? eq(lectures.trainerId, opts.trainerId) : undefined,
        opts.lectureId ? eq(lectures.id, opts.lectureId) : undefined,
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
