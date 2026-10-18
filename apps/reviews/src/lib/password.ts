import "server-only";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

/** Rules for a new admin or trainer password (invite links and first-time setup). */
export const NewPassword = z.string().min(8, "Use at least 8 characters.").max(200);

/** Stored as `scrypt$<salt>$<hash>` (base64url), so the scheme can change later. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string | null) {
  if (!stored) return false;
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(password, Buffer.from(salt, "base64url"), expected.length);
  return timingSafeEqual(actual, expected);
}

// Compared against when the email is unknown (or has no password yet).
const DUMMY_HASH = hashPassword("not-a-real-password");

/**
 * Password check for the login forms. Always runs a full scrypt, even for an
 * unknown email, so response time doesn't reveal which emails have accounts.
 */
export async function verifyLogin(password: string, stored: string | null | undefined) {
  return verifyPassword(password, stored ?? (await DUMMY_HASH));
}
