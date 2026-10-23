"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { readLinkToken } from "@/lib/discord-bot";
import { syncStoreRoles } from "@/lib/store";

/** Connect the Discord account in the token to the signed-in Arena member. */
export async function linkDiscord(form: FormData) {
  const me = await requireUser();
  const link = readLinkToken(String(form.get("t") ?? ""));
  if (!link) redirect("/link/discord?error=expired");
  await db.transaction(async (tx) => {
    // A Discord account belongs to one Arena account: move it if it was linked elsewhere.
    await tx.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.discordId, link.discordId));
    await tx.update(users).set({ discordId: link.discordId, discordLinkedAt: new Date() }).where(eq(users.id, me.id));
  });
  // Roles bought in the store (e.g. Gold Gitgudder) before linking.
  await syncStoreRoles(me.id).catch(() => {});
  redirect("/me?discord=linked");
}

export async function unlinkDiscord() {
  const me = await requireUser();
  await db.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.id, me.id));
  redirect("/me?discord=unlinked");
}
