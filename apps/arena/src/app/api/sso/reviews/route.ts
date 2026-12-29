import { NextResponse } from "next/server";
import { ssoNoStoreHeaders } from "@pxl/auth/server";
import { currentUser, isTestUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { currentPolicy } from "@/lib/policy";
import {
  isSsoConfigured,
  isValidSsoState,
  mintSsoToken,
  resolveReviewsSsoOrigin,
  type SsoPortal,
} from "@/lib/sso";

export const dynamic = "force-dynamic";

// GET /api/sso/reviews?portal=admin|trainer&return_to=<optional-origin>&state=<csrf-state>&prompt=none?
// Mints a 60-second HMAC-signed, CSRF-bound SSO handoff token for the signed-in Arena user
// and redirects to Reviews' /api/sso/callback. Keeps arena_session host-only
// so anonymous student reviews on reviews.psutacm.com never see Arena cookies.

const NO_STORE = ssoNoStoreHeaders();

export async function GET(request: Request) {
  const url = new URL(request.url);
  const portalRaw = url.searchParams.get("portal");
  const portal: SsoPortal = portalRaw === "trainer" ? "trainer" : "admin";
  const returnOrigin = resolveReviewsSsoOrigin(url.searchParams.get("return_to"));
  const state = url.searchParams.get("state");
  const silent = url.searchParams.get("prompt") === "none";
  const loginBase = portal === "trainer" ? "/trainer/login" : "/admin/login";

  if (!returnOrigin) {
    return NextResponse.json({ error: "Disallowed return origin" }, { status: 400, headers: NO_STORE });
  }
  const failRedirect = (code: string) =>
    NextResponse.redirect(`${returnOrigin}${loginBase}?sso=${silent ? "none" : code}`, { headers: NO_STORE });

  if (!isValidSsoState(state)) {
    return failRedirect("csrf");
  }
  if (!isSsoConfigured()) {
    return failRedirect("disabled");
  }

  const user = await currentUser();
  if (!user) {
    if (silent) {
      return NextResponse.redirect(`${returnOrigin}${loginBase}?sso=none`, { headers: NO_STORE });
    }
    const arenaBase = await baseUrl();
    const nextParams = new URLSearchParams({ portal, return_to: returnOrigin, state });
    const next = `/api/sso/reviews?${nextParams}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, arenaBase), { headers: NO_STORE });
  }

  if (isTestUser(user)) {
    return failRedirect("test_account");
  }

  const policy = await currentPolicy();
  const token = mintSsoToken({
    portal,
    sub: user.id,
    email: user.email,
    name: user.name,
    handle: user.cfHandle,
    roles: policy.roles.map((r) => r.slug),
    isSuper: policy.isSuper,
    state,
  });

  if (!token) {
    return failRedirect("disabled");
  }

  const callback = new URL("/api/sso/callback", returnOrigin);
  callback.searchParams.set("token", token);
  callback.searchParams.set("portal", portal);
  if (silent) callback.searchParams.set("prompt", "none");
  return NextResponse.redirect(callback, { headers: NO_STORE });
}
