import { NextResponse } from "next/server";
import { generateSsoState, SSO_PAUSE_COOKIE, ssoNoStoreHeaders } from "@pxl/auth/server";
import {
  isJudgePortalRequest,
  isSafeJudgeReturnPath,
  resolveRequestHost,
} from "@/lib/lan-profile";
import { isJudgeSsoConfigured, resolveArenaPublicOrigin, resolveTrustedJudgeOrigin } from "@/lib/sso";

export const dynamic = "force-dynamic";

export const JUDGE_SSO_STATE_COOKIE = "pxl_judge_sso_state";
const NO_STORE = ssoNoStoreHeaders();

/**
 * GET /api/sso/judge/start?next=/judge&prompt=none?
 * Initiates a CSRF-bound Arena -> Judge Portal SSO handoff from `judge.psutacm.com`.
 * Sets a 10-minute HttpOnly SameSite=Lax state cookie on Judge Portal before
 * redirecting the browser to `arena.psutacm.com/api/sso/judge`.
 */
export async function GET(request: Request) {
  const hostHeader = resolveRequestHost(request.headers);
  if (!isJudgePortalRequest(hostHeader)) {
    return new NextResponse("Not Found", { status: 404, headers: NO_STORE });
  }

  const judgeOrigin = resolveTrustedJudgeOrigin(request.headers);
  if (!judgeOrigin) {
    return new NextResponse("Misconfigured Judge Portal origin", { status: 500, headers: NO_STORE });
  }

  const url = new URL(request.url);
  const nextPath = isSafeJudgeReturnPath(url.searchParams.get("next"));
  const silent = url.searchParams.get("prompt") === "none";

  if (!isJudgeSsoConfigured()) {
    const loginUrl = new URL("/login", judgeOrigin);
    loginUrl.searchParams.set("e", silent ? "sso_none" : "sso_disabled");
    if (nextPath !== "/judge") loginUrl.searchParams.set("next", nextPath);
    return NextResponse.redirect(loginUrl, { headers: NO_STORE });
  }

  const state = generateSsoState();
  const arenaOrigin = resolveArenaPublicOrigin(judgeOrigin);
  const target = new URL("/api/sso/judge", arenaOrigin);
  target.searchParams.set("return_to", judgeOrigin);
  target.searchParams.set("next", nextPath);
  target.searchParams.set("state", state);
  if (silent) target.searchParams.set("prompt", "none");

  const response = NextResponse.redirect(target, { headers: NO_STORE });
  response.cookies.set(JUDGE_SSO_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/sso/judge/callback",
  });
  if (!silent) {
    response.cookies.delete({ name: SSO_PAUSE_COOKIE, path: "/" });
  }
  return response;
}
