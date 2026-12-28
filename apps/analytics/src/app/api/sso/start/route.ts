import { NextResponse } from "next/server";
import {
  SSO_STATE_COOKIE,
  analyticsAppUrl,
  arenaPublicUrl,
  generateSsoState,
  isAnalyticsSsoConfigured,
} from "@/lib/sso";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/**
 * GET /api/sso/start
 * Generates a fresh CSRF state cookie and redirects the browser to PXL Arena's
 * `/api/sso/analytics` endpoint for authenticated staff handoff.
 */
export function GET() {
  const appBase = analyticsAppUrl();
  if (!isAnalyticsSsoConfigured()) {
    return NextResponse.redirect(new URL("/login?sso=disabled", appBase), { headers: NO_STORE });
  }

  const state = generateSsoState();
  const target = new URL("/api/sso/analytics", arenaPublicUrl());
  target.searchParams.set("state", state);
  target.searchParams.set("return_to", appBase);

  const response = NextResponse.redirect(target, { headers: NO_STORE });
  response.cookies.set(SSO_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 300, // 5 minutes for the SSO round-trip
  });
  return response;
}
