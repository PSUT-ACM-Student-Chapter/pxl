import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, kv } from "@/db";

// The small `kv` table: settings, caches, "posted once" markers and locks,
// shared by many modules.

const LOCK_MS = 4 * 60 * 1000;

/** Read a value from the small `kv` table (null if unset). */
export async function getKv(key: string) {
  const [row] = await db.select().from(kv).where(eq(kv.key, key));
  return row?.value ?? null;
}

/** Write a value to the `kv` table (insert or overwrite). */
export async function setKv(key: string, value: string) {
  await db
    .insert(kv)
    .values({ key, value })
    .onConflictDoUpdate({ target: kv.key, set: { value, updatedAt: new Date() } });
}

/** Take a short-lived named lock; false if someone else holds it. */
export async function tryLock(name: string, ms = LOCK_MS) {
  const until = String(Date.now() + ms);
  const rows = await db
    .insert(kv)
    .values({ key: `lock:${name}`, value: until })
    .onConflictDoUpdate({
      target: kv.key,
      set: { value: until, updatedAt: new Date() },
      setWhere: sql`${kv.value}::bigint < ${Date.now()}`,
    })
    .returning();
  return rows.length > 0;
}

/** Release a lock taken with tryLock (it also expires on its own). */
export async function unlock(name: string) {
  await db.update(kv).set({ value: "0" }).where(eq(kv.key, `lock:${name}`));
}
