import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { hmac, safeEqual } from "./crypto";
import { STUDENT_DOMAIN } from "./auth";
import { sanitizeNextPath } from "./safe-next";

// "Sign in with Google" (OAuth 2.0 authorization code + PKCE), hand-rolled to
// avoid an auth framework. PSUT student email runs on Google Workspace.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const COOKIE = "arena_oauth";
const TTL_SEC = 10 * 60;

/** True when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. */
export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function redirectUri(base: string) {
  return `${base}/auth/google/callback`;
}

const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Mobi/i;

/** True when the request looks like a mobile browser (Client Hints or User-Agent). */
export function isMobileRequest(headers: Pick<Headers, "get">) {
  if (headers.get("sec-ch-ua-mobile") === "?1") return true;
  return MOBILE_UA.test(headers.get("user-agent") ?? "");
}

/** Store state + PKCE verifier (+ optional safe return path) in a short-lived signed cookie and return Google's sign-in URL. */
export async function startGoogleLogin(base: string, nextPath?: string | null, opts?: { mobile?: boolean }) {
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const expires = Date.now() + TTL_SEC * 1000;
  const safeNext = sanitizeNextPath(nextPath);
  const nextEnc = safeNext ? Buffer.from(safeNext, "utf8").toString("base64url") : "";
  (await cookies()).set(
    COOKIE,
    `${state}.${verifier}.${expires}.${nextEnc}.${hmac(`oauth:${state}:${verifier}:${expires}:${nextEnc}`)}`,
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: TTL_SEC,
      path: "/auth",
    },
  );

  const params: Record<string, string> = {
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(base),
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  };
  // Pre-select the university account on non-mobile browsers. Omit `hd` on
  // mobile: filtering the picker there hides other signed-in accounts and
  // pushes users into "Add account to device". Domain & Workspace ownership
  // are still enforced server-side in finishGoogleLogin() and admit().
  if (!opts?.mobile) {
    params.hd = STUDENT_DOMAIN;
  }

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams(params).toString();
  return url;
}

export type GoogleLoginResult =
  | { ok: true; email: string; name: string; next: string | null }
  | { ok: false; next: string | null };

/** Exchange the callback's code for the signed-in Google identity and return path. */
export async function finishGoogleLogin(base: string, params: URLSearchParams): Promise<GoogleLoginResult> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  jar.delete({ name: COOKIE, path: "/auth" });
  if (!raw) return { ok: false, next: null };
  const parts = raw.split(".");
  if (parts.length !== 5) return { ok: false, next: null };
  const [state, verifier, exp, nextEnc] = parts;
  const expires = Number(exp);
  if (!state || !verifier || !(expires > Date.now())) return { ok: false, next: null };
  if (!safeEqual(raw, `${state}.${verifier}.${expires}.${nextEnc}.${hmac(`oauth:${state}:${verifier}:${expires}:${nextEnc}`)}`)) {
    return { ok: false, next: null };
  }
  const next = nextEnc ? sanitizeNextPath(Buffer.from(nextEnc, "base64url").toString("utf8")) : null;
  const code = params.get("code");
  if (!code || !safeEqual(params.get("state") ?? "", state)) return { ok: false, next };

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(base),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    cache: "no-store",
  });
  if (!res.ok) return { ok: false, next };
  const { id_token } = (await res.json()) as { id_token?: string };
  if (!id_token) return { ok: false, next };

  // The ID token came straight from Google's token endpoint over TLS, so its
  // claims can be read without re-checking the signature (per Google's docs).
  const claims = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString()) as {
    aud?: string;
    email?: string;
    email_verified?: boolean;
    hd?: string;
    name?: string;
  };
  if (claims.aud !== process.env.GOOGLE_CLIENT_ID || !claims.email || claims.email_verified !== true) {
    return { ok: false, next };
  }
  // A student address only counts when Google says the account belongs to PSUT's
  // Workspace (`hd`), not a personal Google account that merely uses that address.
  if (claims.email.toLowerCase().endsWith(`@${STUDENT_DOMAIN}`) && claims.hd !== STUDENT_DOMAIN) {
    return { ok: false, next };
  }
  return { ok: true, email: claims.email, name: claims.name ?? "", next };
}
