import crypto from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(crypto.scrypt);
const SCRYPT_KEYLEN = 32;

/** 12-char URL-safe random room ID (72 bits of entropy). */
export function generateRoomId() {
  return crypto.randomBytes(9).toString("base64url");
}

/** 256-bit random secret token for owner/member identity. */
export function generateToken() {
  return crypto.randomBytes(32).toString("base64url");
}

/** Fast deterministic hash for high-entropy random tokens. */
export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

/** Async salted scrypt hash for user-chosen room passcodes (never blocks event loop). */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  return `${salt}:${Buffer.from(derived).toString("hex")}`;
}

/** Constant-time async passcode verification against a stored scrypt hash. */
export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = Buffer.from(await scryptAsync(password, salt, SCRYPT_KEYLEN));
  return crypto.timingSafeEqual(actual, expected);
}
