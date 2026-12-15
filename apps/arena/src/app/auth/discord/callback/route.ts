import { eq } from "drizzle-orm";
import { after } from "next/server";
import { db, users } from "@/db";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { bustTag } from "@/lib/cache";
import { grantArenaRole } from "@/lib/discord";
import { finishDiscordConnect } from "@/lib/discord-oauth";
import { setKv } from "@/lib/kv";
import { recordNotificationEvent } from "@/lib/notify";
import { recordOnboardingEvent } from "@/lib/onboarding";
import { trackServer } from "@/lib/posthog-server";
import { loginHref } from "@/lib/safe-next";
import { claimTleFor } from "@/lib/tle-legacy";
import { onMemberWrappedProfileChanged } from "@/lib/wrapped";

export async function GET(request: Request) {
  const base = await baseUrl();
  const user = await currentUser();
  if (!user) return Response.redirect(new URL(loginHref("/me#discord"), base), 303);
  if (user.testExpiresAt) return Response.redirect(new URL("/me?discord=error#discord", base), 303);

  const result = await finishDiscordConnect(base, user.id, new URL(request.url).searchParams);
  if (!result.ok) {
    const failDest = result.next?.startsWith("/welcome") ? result.next : "/me#discord";
    const failUrl = new URL(failDest, base);
    failUrl.searchParams.set("discord", "error");
    return Response.redirect(failUrl, 303);
  }

  await db.transaction(async (tx) => {
    // A Discord account belongs to one Arena account: move it if it was linked elsewhere.
    await tx.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.discordId, result.discordId));
    await tx.update(users).set({ discordId: result.discordId, discordLinkedAt: new Date() }).where(eq(users.id, user.id));
  });

  if (result.username) {
    await setKv(`discord:name:${result.discordId}`, JSON.stringify({ name: result.username, at: Date.now() })).catch(() => {});
  }
  // Points from the old TLE bot, if this Discord account had any.
  await claimTleFor(user.id).catch((e) => console.error("tle claim failed", e));
  await recordNotificationEvent(user.id, "discord_linked", result.src);
  if (result.src === "onboarding") {
    await recordOnboardingEvent(user.id, "discord_linked", 1, undefined, { isTestAccount: Boolean(user.testExpiresAt) });
  }
  trackServer(user.id, "discord_linked", { source: result.src || "oauth" }, { $set: { has_discord: true } });
  bustTag("analytics");
  after(async () => {
    await grantArenaRole(result.discordId);
    try {
      await onMemberWrappedProfileChanged(user.id);
    } catch (e) {
      console.error("[discord-oauth] wrapped refresh failed", e);
    }
  });

  const dest = result.next ? new URL(result.next, base) : new URL("/me#discord", base);
  if (dest.pathname === "/me" || dest.pathname === "/notifications" || dest.pathname === "/welcome") {
    dest.searchParams.set("discord", "linked");
  }
  return Response.redirect(dest, 303);
}
