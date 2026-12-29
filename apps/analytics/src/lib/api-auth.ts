import "server-only";
import { NextResponse } from "next/server";
import type { AnalyticsCapability } from "@pxl/policy";
import {
  readJsonObject as readJsonObjectShared,
  verifySameOriginRequest as verifySameOriginShared,
} from "@pxl/server/http";
import { currentAnalyticsUser, type AnalyticsSessionUser } from "./auth";
import { analyticsAppUrl } from "./sso";

const NO_STORE = { "Cache-Control": "no-store" };

/** Safely parse a JSON request body with byte cap and prototype-pollution protection. */
export async function readJsonObject(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  const res = await readJsonObjectShared(request);
  if (!res.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: res.error }, { status: res.status, headers: NO_STORE }),
    };
  }
  return { ok: true, data: res.data };
}

/** Verify same-origin CSRF protection for state-changing JSON API routes. */
export function verifySameOriginRequest(request: Request): NextResponse | null {
  const expectedOrigin = analyticsAppUrl();
  const isProd = process.env.NODE_ENV === "production";
  const allowed = [expectedOrigin];
  if (!isProd) {
    try {
      allowed.push(new URL(request.url).origin);
    } catch {
      // Ignore malformed request URL in tests.
    }
  }
  const check = verifySameOriginShared(request, allowed);
  if (!check.ok) {
    return NextResponse.json({ error: check.reason }, { status: 403, headers: NO_STORE });
  }
  return null;
}

/** Require an authenticated staff session and specific `@pxl/policy` capability on API routes. */
export async function requireApiStaffUser(
  capability: AnalyticsCapability = "analytics.view",
): Promise<{ ok: true; user: AnalyticsSessionUser } | { ok: false; response: NextResponse }> {
  const user = await currentAnalyticsUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE }),
    };
  }
  if (!user.access.isSuper && !user.access.capabilities.has(capability)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Insufficient analytics permissions." }, { status: 403, headers: NO_STORE }),
    };
  }
  return { ok: true, user };
}
