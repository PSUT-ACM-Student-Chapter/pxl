import "server-only";
import { eq } from "drizzle-orm";
import { db, kv } from "@/db";
import { bustTag, cached } from "./cache";
import { getKv, setKv } from "./kv";
import {
  type AdminLink,
  DEFAULT_ADMIN_LINKS,
  normalizeAdminLinks,
  parseAdminLinks,
} from "./admin-links-model";

const ADMIN_LINKS_KV_KEY = "admin:links";
const ADMIN_LINKS_TAG = "admin-links";

const readAdminLinksCached = cached(
  async (): Promise<AdminLink[]> => parseAdminLinks(await getKv(ADMIN_LINKS_KV_KEY)),
  ["admin-links"],
  { tags: [ADMIN_LINKS_TAG], revalidate: 300 },
);

/** Load the configured admin dashboard & tool links (cached; falls back to defaults). */
export async function getAdminLinks(): Promise<AdminLink[]> {
  return readAdminLinksCached();
}

/**
 * Atomically read the latest links directly from `kv` (bypassing cache), apply `updater`,
 * and persist the normalized result in a single transaction.
 */
export async function mutateAdminLinks<T>(
  updater: (current: AdminLink[]) => { next: readonly AdminLink[]; result: T } | { abort: true; result: T },
): Promise<T> {
  let committed = false;
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(kv).where(eq(kv.key, ADMIN_LINKS_KV_KEY)).for("update");
    const current = parseAdminLinks(row?.value ?? null);
    const step = updater(current);
    if ("abort" in step) return step.result;
    const clean = normalizeAdminLinks(step.next);
    await tx
      .insert(kv)
      .values({ key: ADMIN_LINKS_KV_KEY, value: JSON.stringify(clean) })
      .onConflictDoUpdate({ target: kv.key, set: { value: JSON.stringify(clean), updatedAt: new Date() } });
    committed = true;
    return step.result;
  });
  if (committed) bustTag(ADMIN_LINKS_TAG);
  return out;
}

/** Restore the starter list of admin links. */
export async function resetAdminLinks(): Promise<AdminLink[]> {
  const clean = normalizeAdminLinks(DEFAULT_ADMIN_LINKS);
  await setKv(ADMIN_LINKS_KV_KEY, JSON.stringify(clean));
  bustTag(ADMIN_LINKS_TAG);
  return clean;
}
