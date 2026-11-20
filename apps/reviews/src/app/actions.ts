"use server";

import { count, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures, reviews } from "@/db";
import { getOrCreateAnonId, hasReviewed, submissionKey } from "@/lib/anon";
import { acceptingReviews, COMMENT_MAX, COMMENT_MIN } from "@/lib/criteria";
import { isUniqueViolation } from "@/lib/db-errors";
import { grantPass, hasPass, lectureForLiveCode, normalizeCode } from "@/lib/live-code";
import { isOffensive } from "@/lib/moderation";
import { hit, isLimited } from "@/lib/rate-limit";

export type JoinState = { error?: string };

export async function joinLecture(_prev: JoinState, formData: FormData): Promise<JoinState> {
  if (await isLimited("join")) return { error: "Too many wrong codes from this network. Wait a few minutes." };
  const lecture = await lectureForLiveCode(normalizeCode(formData.get("code")));
  if (!lecture) {
    await hit("join");
    return { error: "That code isn't valid. Codes change every 30 seconds — type the one on screen now." };
  }
  await grantPass(lecture.id);
  redirect(`/r/${lecture.code}`);
}

const rating = z.coerce.number().int().min(1).max(5);
// Both written answers are required (a short sentence at least).
const comment = z
  .string()
  .trim()
  .min(COMMENT_MIN)
  .max(COMMENT_MAX);

// Keep in sync with CRITERIA in lib/criteria.ts.
const ReviewInput = z.object({
  code: z.string().min(4).max(12),
  clarity: rating,
  pace: rating,
  interactivity: rating,
  overall: rating,
  difficulty: z.enum(["too_easy", "just_right", "too_hard"]),
  liked: comment,
  improve: comment,
});

export type ReviewState = { error?: string; duplicate?: boolean; needsCode?: boolean };

const DUPLICATE: ReviewState = { duplicate: true };

export async function submitReview(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const parsed = ReviewInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "liked" || field === "improve")
      return { error: `Write what was nice and what could be better (at least ${COMMENT_MIN} characters each) before submitting.` };
    return { error: "Please rate every category before submitting." };
  }
  const input = parsed.data;

  const [lecture] = await db.select().from(lectures).where(eq(lectures.code, input.code.toUpperCase()));
  if (!lecture) return { error: "That lecture code doesn't exist." };
  if (!acceptingReviews(lecture)) return { error: "Reviews for this lecture are closed." };
  if (!(await hasPass(lecture.id))) {
    return { error: "Your session expired. Enter the code currently on screen to continue.", needsCode: true };
  }
  if (await hit("review")) return { error: "Too many reviews from this network right now. Try again in a few minutes." };

  const anonId = await getOrCreateAnonId();
  if (await hasReviewed(lecture.id, anonId)) return DUPLICATE;

  // Offensive comments are held for an admin instead of reaching the trainer.
  // The student isn't told, and their ratings still count.
  const held = isOffensive(input.liked, input.improve);

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  // Hard cap: never more reviews than students in the room. The lecture row is
  // locked for the check, so two simultaneous submits can't both take the last
  // seat. Turned-away reviews are counted so admins can spot a fake-low count.
  let outcome: "ok" | "full";
  try {
    outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ attendance: lectures.attendance })
        .from(lectures)
        .where(eq(lectures.id, lecture.id))
        .for("update");
      if (row?.attendance != null) {
        const [{ n }] = await tx.select({ n: count() }).from(reviews).where(eq(reviews.lectureId, lecture.id));
        if (n >= row.attendance) {
          await tx
            .update(lectures)
            .set({ blockedReviews: sql`${lectures.blockedReviews} + 1` })
            .where(eq(lectures.id, lecture.id));
          return "full";
        }
      }
      await tx.insert(reviews).values({
        lectureId: lecture.id,
        clarity: input.clarity,
        pace: input.pace,
        interactivity: input.interactivity,
        overall: input.overall,
        difficulty: input.difficulty,
        liked: input.liked,
        improve: input.improve,
        commentStatus: held ? "held" : "visible",
        commentFlag: held ? "filter" : null,
        submissionKey: submissionKey(anonId, lecture.id),
        createdOn: today,
      });
      return "ok";
    });
  } catch (e) {
    // Unique index race: two tabs submitting at once. Anything else is a real failure, never "already reviewed".
    if (isUniqueViolation(e, "reviews_submission_idx")) return DUPLICATE;
    console.error("[review] saving failed", e);
    return { error: "Your review couldn't be saved. Press submit again in a moment." };
  }

  if (outcome === "full") {
    return {
      error:
        "This lecture already has as many reviews as there were students present, so no more can be added. If you attended and couldn't review, tell the committee.",
    };
  }

  redirect("/thanks");
}
