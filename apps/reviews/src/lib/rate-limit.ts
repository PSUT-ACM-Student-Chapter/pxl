import "server-only";
import { randomInt } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { after } from "next/server";
import { db, rateLimits } from "@/db";
import { hmac } from "./crypto";

// Note: a whole classroom on university Wi-Fi usually shares ONE public IP,
// so per-network limits must be generous enough for a full room.
const LIMITS = {
  review: { limit: Number(process.env.RATE_LIMIT_REVIEWS ?? 120), windowSec: 10 * 60 },
  join: { limit: Number(process.env.RATE_LIMIT_BAD_CODES ?? 40), windowSec: 10 * 60 },
  login: { limit: Number(process.env.RATE_LIMIT_BAD_LOGINS ?? 10), windowSec: 15 * 60 },
} as const;

type Scope = keyof typeof LIMITS;

// The visitor's IP as reported by Cloudflare/Traefik. Only ever used inside the
// HMAC below, never stored.
async function network() {
  const h = await headers();
  return (
    h.get("cf-connecting-ip")?.trim() ||
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
    "local"
  );
}

async function bucket(scope: Scope) {
  const { windowSec } = LIMITS[scope];
  const window = Math.floor(Date.now() / 1000 / windowSec);
  return {
    key: hmac(`rl:${scope}:${await network()}:${window}`),
    expiresAt: new Date((window + 1) * windowSec * 1000),
  };
}

/** True if this network has already used up its allowance for `scope`. */
export async function isLimited(scope: Scope) {
  const { key } = await bucket(scope);
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(sql`${rateLimits.bucket} = ${key}`);
  return (row?.count ?? 0) >= LIMITS[scope].limit;
}

/** Count one attempt for `scope` and say whether the network is now over the limit. */
export async function hit(scope: Scope) {
  const { key, expiresAt } = await bucket(scope);
  const [row] = await db
    .insert(rateLimits)
    .values({ bucket: key, count: 1, expiresAt })
    .onConflictDoUpdate({ target: rateLimits.bucket, set: { count: sql`${rateLimits.count} + 1` } })
    .returning({ count: rateLimits.count });
  // Opportunistic cleanup of expired windows after the response is sent.
  if (randomInt(20) === 0) {
    try {
      after(async () => {
        await db.delete(rateLimits).where(lt(rateLimits.expiresAt, new Date())).catch(() => {});
      });
    } catch {
      // Outside a Next.js request context; skip background cleanup.
    }
  }
  return row.count > LIMITS[scope].limit;
}
