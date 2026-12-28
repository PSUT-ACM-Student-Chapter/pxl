import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { safeCompare } from "@pxl/policy/tokens";
import { isDatabaseConfigured } from "@/db";
import { startAnalyticsSession } from "@/lib/auth";
import { resolveAnalyticsAccess } from "@/lib/policy";
import {
  SSO_STATE_COOKIE,
  analyticsAppUrl,
  isValidSsoState,
  verifyAnalyticsSsoToken,
} from "@/lib/sso";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const NONCE_TTL_MS = 120_000; // > 60s token expiry
const MAX_TRACKED_NONCES = 500;

const globalForNonces = globalThis as unknown as {
  analyticsSsoUsedNonces?: Map<string, number>;
};

/** Claim a one-time SSO nonce so a 60-second signed handoff token cannot be replayed. */
function claimSsoNonce(nonce: string): boolean {
  const now = Date.now();
  const seen = (globalForNonces.analyticsSsoUsedNonces ??= new Map<string, number>());
  for (const [k, exp] of seen) {
    if (exp <= now) seen.delete(k);
  }
  if (seen.has(nonce)) return false;
  if (seen.size >= MAX_TRACKED_NONCES) {
    const oldest = seen.keys().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  seen.set(nonce, now + NONCE_TTL_MS);
  return true;
}

function redirectWithClearedState(path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, analyticsAppUrl()), { headers: NO_STORE });
  res.cookies.delete(SSO_STATE_COOKIE);
  return res;
}

/**
 * GET /api/sso/callback?token=<signed>&state=<csrf>
 * Verifies CSRF state + HMAC SSO token (`aud: "analytics"`), burns the one-time nonce,
 * validates current `@pxl/policy` authorization, and mints a host-only `pxl_analytics_session`.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const queryState = url.searchParams.get("state");

  const cookieStore = await cookies();
  const cookieState = cookieStore.get(SSO_STATE_COOKIE)?.value;

  if (!isValidSsoState(queryState) || !isValidSsoState(cookieState) || !safeCompare(queryState, cookieState)) {
    return redirectWithClearedState("/login?sso=invalid");
  }

  const payload = verifyAnalyticsSsoToken(token);
  if (!payload || !safeCompare(payload.state, cookieState) || !claimSsoNonce(payload.nonce)) {
    return redirectWithClearedState("/login?sso=invalid");
  }

  if (!isDatabaseConfigured()) {
    return redirectWithClearedState("/login?sso=disabled");
  }

  const access = await resolveAnalyticsAccess(payload.email, payload.isSuper, { forceRefresh: true });
  if (!access.allowed) {
    return redirectWithClearedState("/login?sso=not_authorized");
  }

  await startAnalyticsSession({
    userId: payload.sub,
    email: payload.email,
    name: payload.name,
    handle: payload.handle,
    isSuper: access.isSuper,
  });

  return redirectWithClearedState("/");
}
