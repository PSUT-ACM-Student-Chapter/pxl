import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { discordOAuthConfigured, startDiscordConnect } from "@/lib/discord-oauth";
import { recordNotificationEvent, sanitizeNotifySource } from "@/lib/notify";
import { loginHref, sanitizeNextPath } from "@/lib/safe-next";

export async function GET(request: Request) {
  const base = await baseUrl();
  const sp = new URL(request.url).searchParams;
  const src = sanitizeNotifySource(sp.get("src"), "me");
  const next = sanitizeNextPath(sp.get("next"));

  const user = await currentUser();
  if (!user) {
    const returnTo = `/auth/discord?src=${src}${next ? `&next=${encodeURIComponent(next)}` : ""}`;
    return Response.redirect(new URL(loginHref(returnTo), base), 303);
  }

  if (src === "nudge" || src === "bell" || src === "inbox" || src === "email") {
    await recordNotificationEvent(user.id, "discord_nudge_click", src);
  }

  if (!discordOAuthConfigured()) {
    return Response.redirect(new URL("/me?discord=setup#discord", base), 303);
  }
  return Response.redirect(await startDiscordConnect(base, user.id, src, next), 303);
}
