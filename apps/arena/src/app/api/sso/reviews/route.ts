import { NextResponse } from "next/server";
import { currentUser, isTestUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { currentPolicy } from "@/lib/policy";
import { isSsoConfigured, mintSsoToken, resolveReviewsSsoOrigin, type SsoPortal } from "@/lib/sso";

// GET /api/sso/reviews?portal=admin|trainer&return_to=<optional-origin>
// Mints a 60-second HMAC-signed SSO handoff token for the signed-in Arena user
// and redirects to Reviews' /api/sso/callback. Keeps arena_session host-only
// so anonymous student reviews on reviews.psutacm.com never see Arena cookies.

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const portalRaw = url.searchParams.get("portal");
  const portal: SsoPortal = portalRaw === "trainer" ? "trainer" : "admin";
  const returnOrigin = resolveReviewsSsoOrigin(url.searchParams.get("return_to"));
  const loginBase = portal === "trainer" ? "/trainer/login" : "/admin/login";

  if (!returnOrigin) {
    return NextResponse.json({ error: "Disallowed return origin" }, { status: 400, headers: NO_STORE });
  }
  if (!isSsoConfigured()) {
    return NextResponse.redirect(`${returnOrigin}${loginBase}?sso=disabled`, { headers: NO_STORE });
  }

  const user = await currentUser();
  if (!user) {
    const arenaBase = await baseUrl();
    const nextParams = new URLSearchParams({ portal, return_to: returnOrigin });
    const next = `/api/sso/reviews?${nextParams}`;
    return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(next)}`, arenaBase), { headers: NO_STORE });
  }

  if (isTestUser(user)) {
    return NextResponse.redirect(`${returnOrigin}${loginBase}?sso=test_account`, { headers: NO_STORE });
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
  });

  if (!token) {
    return NextResponse.redirect(`${returnOrigin}${loginBase}?sso=disabled`, { headers: NO_STORE });
  }

  const callback = new URL("/api/sso/callback", returnOrigin);
  callback.searchParams.set("token", token);
  return NextResponse.redirect(callback, { headers: NO_STORE });
}
