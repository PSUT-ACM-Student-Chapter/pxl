import { eq } from "drizzle-orm";
import { revalidateTag } from "next/cache";
import { db, users } from "@/db";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { finishDiscordConnect } from "@/lib/discord-oauth";
import { setKv } from "@/lib/kv";
import { recordNotificationEvent } from "@/lib/notify";
import { loginHref } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const user = await currentUser();
  if (!user) return Response.redirect(new URL(loginHref("/me"), base), 303);

  const result = await finishDiscordConnect(base, user.id, new URL(request.url).searchParams);
  if (!result.ok) {
    return Response.redirect(new URL("/me?discord=error#discord", base), 303);
  }

  await db.transaction(async (tx) => {
    // A Discord account belongs to one Arena account: move it if it was linked elsewhere.
    await tx.update(users).set({ discordId: null, discordLinkedAt: null }).where(eq(users.discordId, result.discordId));
    await tx.update(users).set({ discordId: result.discordId, discordLinkedAt: new Date() }).where(eq(users.id, user.id));
  });

  if (result.username) {
    await setKv(`discord:name:${result.discordId}`, JSON.stringify({ name: result.username, at: Date.now() })).catch(() => {});
  }
  await recordNotificationEvent(user.id, "discord_linked", result.src);
  revalidateTag("analytics", "max");

  const dest = result.next ? new URL(result.next, base) : new URL("/me#notifications", base);
  dest.searchParams.set("discord", "linked");
  return Response.redirect(dest, 303);
}
