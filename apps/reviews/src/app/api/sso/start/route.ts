import { NextResponse } from "next/server";
import { SSO_PAUSE_COOKIE } from "@pxl/auth/server";
import { baseUrl } from "@/lib/base-url";
import {
  arenaSsoUrl,
  generateSsoState,
  isArenaSsoV2Ready,
  isSsoEnabled,
  resolveReviewsOrigin,
  REVIEWS_SSO_STATE_COOKIE,
  ssoNoStoreHeaders,
  type SsoPortal,
} from "@/lib/sso";

export const dynamic = "force-dynamic";

const NO_STORE = ssoNoStoreHeaders();

/**
 * GET /api/sso/start?portal=admin|trainer&prompt=none?
 * Initiates a CSRF-bound Arena -> Reviews SSO handoff.
 * Sets a 10-minute HttpOnly SameSite=Lax state cookie scoped to `/api/sso/callback`,
 * clears `pxl_sso_paused` on interactive sign-in, and redirects to Arena's `/api/sso/reviews`.
 * Never called on anonymous student `/r/[code]` routes.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const portal: SsoPortal = url.searchParams.get("portal") === "trainer" ? "trainer" : "admin";
  const silent = url.searchParams.get("prompt") === "none";
  const loginBase = portal === "trainer" ? "/trainer/login" : "/admin/login";
  const origin = resolveReviewsOrigin(await baseUrl());

  if (!isSsoEnabled() || !(await isArenaSsoV2Ready())) {
    return NextResponse.redirect(new URL(`${loginBase}?sso=${silent ? "none" : "disabled"}`, origin), {
      headers: NO_STORE,
    });
  }

  const state = generateSsoState();
  const target = arenaSsoUrl(portal, {
    returnOrigin: origin,
    state,
    prompt: silent ? "none" : undefined,
  });

  const response = NextResponse.redirect(target, { headers: NO_STORE });
  response.cookies.set(REVIEWS_SSO_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/sso/callback",
  });
  if (!silent) {
    response.cookies.delete({ name: SSO_PAUSE_COOKIE, path: "/" });
  }
  return response;
}
