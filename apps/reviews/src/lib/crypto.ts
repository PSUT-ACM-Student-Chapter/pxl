import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

function secret() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error("APP_SECRET must be set (32+ chars)");
  return s;
}

/**
 * Keyed SHA-256 of `value` with APP_SECRET. Used to sign cookies and to store
 * tokens and browser ids without keeping the original value. Always prefix the
 * input with what it is for (`"invite:"`, `"pass:"`…) so one kind of hash can
 * never be passed off as another.
 */
export function hmac(value: string) {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

/** Constant-time string comparison, so response timing doesn't leak how much of a signature matched. */
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Letters used for lecture and live codes. No 0/O/1/I so codes are easy to read off a projector. */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A random permanent lecture code (the one in /r/<code> links). */
export function lectureCode(length = 6) {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** A random, unguessable id for invite links and the anonymous browser cookie. */
export function randomId() {
  return randomBytes(24).toString("base64url");
}
