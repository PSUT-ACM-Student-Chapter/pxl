"use server";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { db, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { bustTag } from "@/lib/cache";
import { grantArenaRole } from "@/lib/discord";
import { readLinkToken } from "@/lib/discord-bot";
import { recordNotificationEvent } from "@/lib/notify";
import { trackServer } from "@/lib/posthog-server";
import { claimTleFor } from "@/lib/tle-legacy";
import { onMemberWrappedProfileChanged } from "@/lib/wrapped";

/** Connect the Discord account in the token to the signed-in Arena member. */
export async function linkDiscord(form: FormData) {
  const me = await requireUser();
  if (me.testExpiresAt) redirect("/me?discord=error#discord");
  const link = readLinkToken(String(form.get("t") ?? ""));
  if (!link) redirect("/link/discord?error=expired");
  await db.transaction(async (tx) => {
    // A Discord account belongs to one Arena account: move it if it was linked elsewhere.
    await tx.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.discordId, link.discordId));
    await tx.update(users).set({ discordId: link.discordId, discordLinkedAt: new Date() }).where(eq(users.id, me.id));
  });
  // Points from the old TLE bot, if this Discord account had any.
  await claimTleFor(me.id).catch((e) => console.error("tle claim failed", e));
  await recordNotificationEvent(me.id, "discord_linked", "bot");
  trackServer(me.id, "discord_linked", { source: "bot" }, { $set: { has_discord: true } });
  bustTag("analytics");
  after(async () => {
    await grantArenaRole(link.discordId);
    try {
      await onMemberWrappedProfileChanged(me.id);
    } catch (e) {
      console.error("[link-discord] wrapped refresh failed", e);
    }
  });
  redirect("/me?discord=linked#discord");
}

export async function unlinkDiscord() {
  const me = await requireUser();
  await db.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.id, me.id));
  after(async () => {
    try {
      await onMemberWrappedProfileChanged(me.id);
    } catch (e) {
      console.error("[unlink-discord] wrapped refresh failed", e);
    }
  });
  redirect("/me?discord=unlinked");
}
