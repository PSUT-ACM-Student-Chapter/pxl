import "server-only";
import { and, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, lectures, type Lecture } from "@/db";
import { hmac, safeEqual } from "./crypto";

// The code on the projector changes every ROTATE_SECONDS. We also accept the
// previous code so someone typing as it flips isn't rejected.
export const ROTATE_SECONDS = Number(process.env.CODE_ROTATE_SECONDS ?? 30);
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 6;

// After entering a valid live code, the browser gets a pass for that lecture,
// long enough to fill the form at a relaxed pace.
const PASS_COOKIE = "acm_pass";
const PASS_SECONDS = 45 * 60;

function windowAt(ms: number) {
  return Math.floor(ms / 1000 / ROTATE_SECONDS);
}

function tokenFor(lectureId: string, window: number) {
  const digest = Buffer.from(hmac(`live:${lectureId}:${window}`), "base64url");
  return Array.from(digest.subarray(0, LENGTH), (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function currentLiveCode(lectureId: string, now = Date.now()) {
  const w = windowAt(now);
  const nextAt = (w + 1) * ROTATE_SECONDS * 1000;
  return { code: tokenFor(lectureId, w), secondsLeft: Math.ceil((nextAt - now) / 1000) };
}

export function normalizeCode(raw: unknown) {
  return String(raw ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Finds the open lecture whose live code is `code` right now (or a moment ago). */
export async function lectureForLiveCode(code: string): Promise<Lecture | null> {
  if (code.length !== LENGTH) return null;
  const now = new Date();
  const open = await db
    .select()
    .from(lectures)
    // No attendance count = no cap = the code doesn't work yet.
    .where(and(eq(lectures.isOpen, true), isNotNull(lectures.attendance), or(isNull(lectures.closesAt), gt(lectures.closesAt, now))));
  const w = windowAt(now.getTime());
  return open.find((l) => safeEqual(tokenFor(l.id, w), code) || safeEqual(tokenFor(l.id, w - 1), code)) ?? null;
}

function signPass(lectureId: string, expires: number) {
  return `${lectureId}.${expires}.${hmac(`pass:${lectureId}:${expires}`)}`;
}

// Only callable from a Server Action / Route Handler (sets a cookie).
export async function grantPass(lectureId: string) {
  const expires = Date.now() + PASS_SECONDS * 1000;
  (await cookies()).set(PASS_COOKIE, signPass(lectureId, expires), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: PASS_SECONDS,
    path: "/",
  });
}

export async function hasPass(lectureId: string) {
  const value = (await cookies()).get(PASS_COOKIE)?.value;
  if (!value) return false;
  const [id, exp] = value.split(".");
  const expires = Number(exp);
  if (id !== lectureId || !Number.isFinite(expires) || expires < Date.now()) return false;
  return safeEqual(value, signPass(lectureId, expires));
}
