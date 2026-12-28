import { NextResponse } from "next/server";
import { currentUser, isTestUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { currentPolicy } from "@/lib/policy";
import {
  isAnalyticsSsoConfigured,
  isValidJudgeSsoState,
  mintAnalyticsSsoToken,
  resolveAnalyticsSsoOrigin,
} from "@/lib/sso";

// GET /api/sso/analytics?state=<csrf-state>&return_to=<optional-origin>
// Mints a 60-second HMAC-signed SSO handoff token (`aud: "analytics"`) for an authorized
// Arena staff member and redirects to `analytics.psutacm.com/api/sso/callback`.
// Keeps `arena_session` strictly host-only and uses a dedicated `PXL_ANALYTICS_SSO_SECRET`.

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const returnOrigin = resolveAnalyticsSsoOrigin(url.searchParams.get("return_to"));

  if (!returnOrigin) {
    return NextResponse.json({ error: "Disallowed return origin" }, { status: 400, headers: NO_STORE });
  }
  if (!isValidJudgeSsoState(state)) {
    return NextResponse.redirect(`${returnOrigin}/login?sso=invalid`, { headers: NO_STORE });
  }
  if (!isAnalyticsSsoConfigured()) {
    return NextResponse.redirect(`${returnOrigin}/login?sso=disabled`, { headers: NO_STORE });
  }

  const user = await currentUser();
  if (!user) {
    const arenaBase = await baseUrl();
    const nextParams = new URLSearchParams({ state, return_to: returnOrigin });
    const next = `/api/sso/analytics?${nextParams}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, arenaBase), { headers: NO_STORE });
  }

  if (isTestUser(user)) {
    return NextResponse.redirect(`${returnOrigin}/login?sso=test_account`, { headers: NO_STORE });
  }

  const policy = await currentPolicy();
  const canViewAnalytics =
    policy.isSuper || policy.roles.some((r) => r.capabilities.includes("*") || r.capabilities.includes("analytics.view"));
  if (!canViewAnalytics) {
    return NextResponse.redirect(`${returnOrigin}/login?sso=not_authorized`, { headers: NO_STORE });
  }

  const token = mintAnalyticsSsoToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    handle: user.cfHandle,
    roles: policy.roles.map((r) => r.slug),
    isSuper: policy.isSuper,
    state,
  });

  if (!token) {
    return NextResponse.redirect(`${returnOrigin}/login?sso=disabled`, { headers: NO_STORE });
  }

  const callback = new URL("/api/sso/callback", returnOrigin);
  callback.searchParams.set("token", token);
  callback.searchParams.set("state", state);
  return NextResponse.redirect(callback, { headers: NO_STORE });
}
