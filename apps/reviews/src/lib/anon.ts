import "server-only";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, reviews } from "@/db";
import { cookieOptions } from "./cookie-options";
import { hmac, randomId } from "./crypto";

// A random, meaningless id that lives only in this browser. We store a keyed
// hash of it per lecture, so we can spot duplicates but never link reviews
// across lectures or back to a person.
const ANON_COOKIE = "acm_anon";

/** What is stored in reviews.submission_key: unique per browser and lecture, meaningless on its own. */
export function submissionKey(anonId: string, lectureId: string) {
  return hmac(`${anonId}:${lectureId}`);
}

async function readAnonId() {
  return (await cookies()).get(ANON_COOKIE)?.value;
}

// Only callable from a Server Action / Route Handler (sets a cookie).
export async function getOrCreateAnonId() {
  const existing = await readAnonId();
  if (existing) return existing;
  const id = randomId();
  (await cookies()).set(ANON_COOKIE, id, cookieOptions(60 * 60 * 24 * 365)); // 1 year
  return id;
}

/** Has this browser (or the given anonymous id) already reviewed the lecture? */
export async function hasReviewed(lectureId: string, anonId?: string) {
  const id = anonId ?? (await readAnonId());
  if (!id) return false;
  const [row] = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.lectureId, lectureId), eq(reviews.submissionKey, submissionKey(id, lectureId))));
  return Boolean(row);
}
