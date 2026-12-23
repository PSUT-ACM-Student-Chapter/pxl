import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  isJudgePortalRequest,
  isSafeJudgeReturnPath,
  resolveRequestHost,
} from "@/lib/lan-profile";
import { isJudgeSsoConfigured, resolveTrustedJudgeOrigin } from "@/lib/sso";

export const dynamic = "force-dynamic";

export const JUDGE_SSO_STATE_COOKIE = "pxl_judge_sso_state";
const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/**
 * GET /api/sso/judge/start?next=/judge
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

  if (!isJudgeSsoConfigured()) {
    return NextResponse.redirect(new URL("/login?e=sso_disabled", judgeOrigin), { headers: NO_STORE });
  }

  const url = new URL(request.url);
  const nextPath = isSafeJudgeReturnPath(url.searchParams.get("next"));
  const state = randomBytes(18).toString("base64url");

  const arenaOrigin = (process.env["ARENA_URL"] || process.env["NEXT_PUBLIC_APP_URL"] || "https://arena.psutacm.com")
    .trim()
    .replace(/\/+$/, "");
  const target = new URL("/api/sso/judge", arenaOrigin);
  target.searchParams.set("return_to", judgeOrigin);
  target.searchParams.set("next", nextPath);
  target.searchParams.set("state", state);

  const response = NextResponse.redirect(target, { headers: NO_STORE });
  response.cookies.set(JUDGE_SSO_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/sso/judge/callback",
  });
  return response;
}
