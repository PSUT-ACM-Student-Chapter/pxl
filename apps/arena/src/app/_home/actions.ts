"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, users } from "@/db";
import { getGlobalHomeLayout, saveGlobalHomeLayoutAsAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { type HomeLayoutConfig, parseHomeLayout } from "@/lib/home-blocks";
import { requireCapability } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { recordTestReaction } from "@/lib/test-accounts";

export type HomeLayoutResult = { ok: true; layout: HomeLayoutConfig } | { ok: false; error: string };

/** Save the signed-in member's own home-page block order and visibility. */
export async function saveMyHomeLayout(layout: unknown): Promise<HomeLayoutResult> {
  const user = await requireUser();
  const parsed = parseHomeLayout(layout);
  if (!parsed) return { ok: false, error: "Invalid home layout." };
  await db.update(users).set({ homeLayout: parsed }).where(eq(users.id, user.id));
  trackServer(
    user.id,
    "home_blocks_customized",
    { action: "save", hidden_count: parsed.hidden.length },
    { isTestAccount: Boolean(user.testExpiresAt) },
  );
  revalidatePath("/");
  return { ok: true, layout: parsed };
}

/** Clear the signed-in member's custom layout and follow the committee's global default. */
export async function resetMyHomeLayout(): Promise<HomeLayoutResult> {
  const user = await requireUser();
  await db.update(users).set({ homeLayout: null }).where(eq(users.id, user.id));
  trackServer(user.id, "home_blocks_customized", { action: "reset" }, { isTestAccount: Boolean(user.testExpiresAt) });
  const layout = await getGlobalHomeLayout();
  revalidatePath("/");
  return { ok: true, layout };
}

/** Set the global default home-page block order & visibility (requires club.home_layout). */
export async function setGlobalHomeLayout(layout: unknown): Promise<HomeLayoutResult> {
  const { user: admin } = await requireCapability("club.home_layout");
  const parsed = parseHomeLayout(layout);
  if (!parsed) return { ok: false, error: "Invalid home layout." };
  if (isTestUser(admin)) {
    await recordTestReaction(admin, "admin", "home.layout", "Set global home layout", parsed);
    return { ok: false, error: "[TEST MODE] Simulated global layout save (test accounts don't change the live default)." };
  }
  await saveGlobalHomeLayoutAsAdmin(admin, parsed);
  // Follow the global default we just saved instead of keeping a stale personal override.
  await db.update(users).set({ homeLayout: null }).where(eq(users.id, admin.id));
  revalidatePath("/");
  revalidatePath("/admin");
  return { ok: true, layout: parsed };
}
