import { NextResponse } from "next/server";
import { ssoNoStoreHeaders } from "@pxl/auth/server";
import { currentUser, isTestUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getActiveLockedIcpcContest } from "@/lib/icpc";
import { isSafeJudgeReturnPath } from "@/lib/lan-profile";
import { currentPolicy } from "@/lib/policy";
import {
  isJudgeSsoConfigured,
  isValidJudgeSsoState,
  mintJudgeSsoToken,
  resolveJudgeSsoOrigin,
} from "@/lib/sso";

export const dynamic = "force-dynamic";

// GET /api/sso/judge?return_to=<judge-origin>&next=<safe-relative-path>&state=<csrf-state>&prompt=none?
// Mints a 60-second one-time HMAC-signed SSO handoff token for authenticated
// Arena staff/judges/admins and redirects to Judge Portal's /api/sso/judge/callback.
// Keeps `arena_session` strictly host-only on arena.psutacm.com.

const NO_STORE = ssoNoStoreHeaders();

export async function GET(request: Request) {
  const url = new URL(request.url);
  const returnOrigin = resolveJudgeSsoOrigin(url.searchParams.get("return_to"));
  const nextPath = isSafeJudgeReturnPath(url.searchParams.get("next"));
  const state = url.searchParams.get("state");
  const silent = url.searchParams.get("prompt") === "none";

  if (!returnOrigin) {
    return NextResponse.json({ error: "Disallowed return origin" }, { status: 400, headers: NO_STORE });
  }
  const loginUrlWithError = (code: string) => {
    const dest = new URL("/login", returnOrigin);
    dest.searchParams.set("e", code);
    if (nextPath !== "/judge") dest.searchParams.set("next", nextPath);
    return dest;
  };
  const failRedirect = (code: string) =>
    NextResponse.redirect(loginUrlWithError(silent ? "sso_none" : code), { headers: NO_STORE });

  if (!isValidJudgeSsoState(state)) {
    return failRedirect("sso_csrf");
  }
  if (!isJudgeSsoConfigured()) {
    return failRedirect("sso_disabled");
  }

  const user = await currentUser();
  if (!user) {
    if (silent) {
      return NextResponse.redirect(loginUrlWithError("sso_none"), { headers: NO_STORE });
    }
    const arenaBase = await baseUrl();
    const nextParams = new URLSearchParams({ return_to: returnOrigin, next: nextPath, state });
    const next = `/api/sso/judge?${nextParams}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, arenaBase), { headers: NO_STORE });
  }

  if (isTestUser(user)) {
    return failRedirect("sso_test_account");
  }

  // Block contestants locked inside an active ICPC contest from using Arena SSO.
  const locked = await getActiveLockedIcpcContest(user).catch(() => null);
  if (locked) {
    return failRedirect("icpc_locked");
  }

  const policy = await currentPolicy();
  const eligible =
    policy.isSuper ||
    policy.can("icpc.manage") ||
    policy.can("icpc.judge") ||
    policy.can("icpc.problems.edit") ||
    policy.can("icpc.balloons.run") ||
    policy.can("icpc.balloons.manage") ||
    policy.can("judge.access") ||
    policy.can("policy.manage");
  if (!eligible) {
    return failRedirect("sso_forbidden");
  }

  const token = mintJudgeSsoToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    handle: user.cfHandle,
    roles: policy.roles.map((r) => r.slug),
    isSuper: policy.isSuper,
    state,
  });

  if (!token) {
    return failRedirect("sso_disabled");
  }

  const callback = new URL("/api/sso/judge/callback", returnOrigin);
  callback.searchParams.set("token", token);
  callback.searchParams.set("next", nextPath);
  if (silent) callback.searchParams.set("prompt", "none");
  return NextResponse.redirect(callback, { headers: NO_STORE });
}
