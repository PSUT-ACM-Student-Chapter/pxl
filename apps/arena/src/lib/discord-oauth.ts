import "server-only";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { hmac, safeEqual } from "./crypto";
import { type NotifyEventSource, sanitizeNotifySource } from "./notify";
import { sanitizeNextPath } from "./safe-next";

// 1-click "Connect Discord" (OAuth2 `identify` scope) so members can link their
// Discord account straight from the Arena without running /link in Discord first.

const AUTH_URL = "https://discord.com/oauth2/authorize";
const TOKEN_URL = "https://discord.com/api/v10/oauth2/token";
const ME_URL = "https://discord.com/api/v10/users/@me";
const COOKIE = "arena_discord_oauth";
const TTL_SEC = 10 * 60;

const clientId = () => process.env.DISCORD_CLIENT_ID?.trim() || "";
const clientSecret = () => process.env.DISCORD_CLIENT_SECRET?.trim() || "";

/** True when DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are set. */
export function discordOAuthConfigured(): boolean {
  return Boolean(clientId() && clientSecret());
}

function redirectUri(base: string) {
  return `${base}/auth/discord/callback`;
}

/**
 * Store signed state + userId + attribution source + safe return path in an HttpOnly
 * cookie and return Discord's OAuth2 authorize URL (`identify` scope only).
 */
export async function startDiscordConnect(base: string, userId: string, sourceRaw?: string | null, nextPath?: string | null) {
  const state = randomBytes(16).toString("base64url");
  const expires = Date.now() + TTL_SEC * 1000;
  const src = sanitizeNotifySource(sourceRaw, "me");
  const safeNext = sanitizeNextPath(nextPath);
  const nextEnc = safeNext ? Buffer.from(safeNext, "utf8").toString("base64url") : "";
  const sig = hmac(`discord-oauth:${userId}:${state}:${expires}:${src}:${nextEnc}`);
  (await cookies()).set(COOKIE, `${state}.${expires}.${src}.${nextEnc}.${sig}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: TTL_SEC,
    path: "/auth",
  });

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(base),
    response_type: "code",
    scope: "identify",
    state,
    prompt: "none",
  }).toString();
  return url;
}

export type DiscordConnectResult =
  | { ok: true; discordId: string; username: string; src: NotifyEventSource; next: string | null }
  | { ok: false; src: NotifyEventSource; next: string | null };

/** Exchange the OAuth2 callback code for the user's Discord ID & username. */
export async function finishDiscordConnect(base: string, userId: string, params: URLSearchParams): Promise<DiscordConnectResult> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  jar.delete({ name: COOKIE, path: "/auth" });
  if (!raw) return { ok: false, src: "me", next: null };

  const parts = raw.split(".");
  if (parts.length !== 5) return { ok: false, src: "me", next: null };
  const [state, exp, srcRaw, nextEnc] = parts;
  const expires = Number(exp);
  const src = sanitizeNotifySource(srcRaw, "me");
  const next = nextEnc ? sanitizeNextPath(Buffer.from(nextEnc, "base64url").toString("utf8")) : null;
  if (!state || !(expires > Date.now())) return { ok: false, src, next };
  const expected = `${state}.${expires}.${src}.${nextEnc}.${hmac(`discord-oauth:${userId}:${state}:${expires}:${src}:${nextEnc}`)}`;
  if (!safeEqual(raw, expected)) return { ok: false, src, next };

  const code = params.get("code");
  if (!code || !safeEqual(params.get("state") ?? "", state)) return { ok: false, src, next };

  try {
    const tokenRes = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId(),
        client_secret: clientSecret(),
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(base),
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!tokenRes.ok) return { ok: false, src, next };
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) return { ok: false, src, next };

    const meRes = await fetch(ME_URL, {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!meRes.ok) return { ok: false, src, next };
    const me = (await meRes.json()) as { id?: string; username?: string };
    if (!me.id || !/^\d{5,25}$/.test(me.id)) return { ok: false, src, next };
    return { ok: true, discordId: me.id, username: me.username ?? "", src, next };
  } catch {
    return { ok: false, src, next };
  }
}
