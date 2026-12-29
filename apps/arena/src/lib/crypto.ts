import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { hmacSha256Base64Url, safeEqual } from "@pxl/server/session";

function secret() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error("APP_SECRET must be set (32+ chars)");
  return s;
}

/** HMAC-SHA256 of `value` keyed with APP_SECRET (signs session and OAuth cookies). */
export function hmac(value: string) {
  return hmacSha256Base64Url(secret(), value, { minSecretLength: 32 });
}

/** Constant-time string comparison, so signature checks don't leak timing. */
export { safeEqual };

// AES-256-GCM for small secrets at rest (members' Codeforces API keys).
// The key is derived from APP_SECRET, so a database dump alone can't read them.
function aesKey() {
  return createHash("sha256").update(`pxl-arena:secrets:${secret()}`).digest();
}

/** Encrypt to "iv.tag.ciphertext" (base64url parts). */
export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", aesKey(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

/** Reverse of encrypt(); throws if the box was tampered with or APP_SECRET changed. */
export function decrypt(box: string) {
  const [iv, tag, data] = box.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", aesKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}
