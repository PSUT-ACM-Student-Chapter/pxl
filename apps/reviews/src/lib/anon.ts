import "server-only";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, reviews } from "@/db";
import { hmac, randomId } from "./crypto";

// A random, meaningless id that lives only in this browser. We store a keyed
// hash of it per lecture, so we can spot duplicates but never link reviews
// across lectures or back to a person.
const ANON_COOKIE = "acm_anon";

export function submissionKey(anonId: string, lectureId: string) {
  return hmac(`${anonId}:${lectureId}`);
}

export async function readAnonId() {
  return (await cookies()).get(ANON_COOKIE)?.value;
}

// Only callable from a Server Action / Route Handler (sets a cookie).
export async function getOrCreateAnonId() {
  const existing = await readAnonId();
  if (existing) return existing;
  const id = randomId();
  (await cookies()).set(ANON_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return id;
}

export async function hasReviewed(lectureId: string, anonId?: string) {
  const id = anonId ?? (await readAnonId());
  if (!id) return false;
  const [row] = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lectureId), eq(reviews.submissionKey, submissionKey(id, lectureId))));
  return Boolean(row);
}
