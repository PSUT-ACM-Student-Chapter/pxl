"use server";

import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, lectures, reviews } from "@/db";
import { hmac, randomId } from "@/lib/crypto";

const ANON_COOKIE = "acm_anon";

export async function goToLecture(formData: FormData) {
  const code = String(formData.get("code") ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  redirect(code ? `/r/${code}` : "/");
}

const rating = z.coerce.number().int().min(1).max(5);
const text = z
  .string()
  .trim()
  .max(1000)
  .transform((s) => (s.length ? s : null));

// Keep in sync with CRITERIA in lib/criteria.ts.
const ReviewInput = z.object({
  code: z.string().min(4).max(12),
  clarity: rating,
  pace: rating,
  problems: rating,
  engagement: rating,
  preparation: rating,
  overall: rating,
  difficulty: z.enum(["too_easy", "just_right", "too_hard"]),
  liked: text,
  improve: text,
});

export type ReviewState = { error?: string };

export async function submitReview(_prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const parsed = ReviewInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please rate every category before submitting." };
  const input = parsed.data;

  const [lecture] = await db.select().from(lectures).where(eq(lectures.code, input.code.toUpperCase()));
  if (!lecture) return { error: "That lecture code doesn't exist." };
  if (!lecture.isOpen) return { error: "Reviews for this lecture are closed." };

  // A random, meaningless id that lives only in this browser. We store a keyed
  // hash of it per lecture, so we can spot duplicates but never link reviews
  // across lectures or back to a person.
  const jar = await cookies();
  let anon = jar.get(ANON_COOKIE)?.value;
  if (!anon) {
    anon = randomId();
    jar.set(ANON_COOKIE, anon, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 365,
      path: "/",
    });
  }
  const submissionKey = hmac(`${anon}:${lecture.id}`);

  const [dupe] = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lecture.id), eq(reviews.submissionKey, submissionKey)));
  if (dupe) return { error: "You've already reviewed this lecture. Thanks!" };

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  try {
    await db.insert(reviews).values({
      lectureId: lecture.id,
      clarity: input.clarity,
      pace: input.pace,
      problems: input.problems,
      engagement: input.engagement,
      preparation: input.preparation,
      overall: input.overall,
      difficulty: input.difficulty,
      liked: input.liked,
      improve: input.improve,
      submissionKey,
      createdOn: today,
    });
  } catch {
    // Unique index race: two tabs submitting at once.
    return { error: "You've already reviewed this lecture. Thanks!" };
  }

  redirect("/thanks");
}
