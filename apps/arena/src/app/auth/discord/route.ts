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
  const alreadyLogged = sp.get("logged") === "1";

  const user = await currentUser();
  if (!user) {
    // /auth/* paths are rejected by sanitizeNextPath; return to /me#discord preserving src.
    return Response.redirect(new URL(loginHref(`/me?src=${src}#discord`), base), 303);
  }
  if (user.testExpiresAt) {
    return Response.redirect(new URL("/me?discord=error#discord", base), 303);
  }
  if (!discordOAuthConfigured()) {
    return Response.redirect(new URL("/me?discord=setup#discord", base), 303);
  }

  if (!alreadyLogged && !user.discordId && (src === "nudge" || src === "bell" || src === "inbox" || src === "email")) {
    await recordNotificationEvent(user.id, "discord_nudge_click", src);
  }

  return Response.redirect(await startDiscordConnect(base, user.id, src, next), 303);
}
