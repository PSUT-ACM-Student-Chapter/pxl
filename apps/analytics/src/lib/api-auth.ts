import "server-only";
import { NextResponse } from "next/server";
import type { AnalyticsCapability } from "@pxl/policy";
import { currentAnalyticsUser, type AnalyticsSessionUser } from "./auth";
import { analyticsAppUrl } from "./sso";

const NO_STORE = { "Cache-Control": "no-store" };

/** Safely parse a JSON request body and verify it is a non-null plain object. */
export async function readJsonObject(
  request: Request,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Expected a JSON object body." }, { status: 400, headers: NO_STORE }),
      };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE }),
    };
  }
}

/** Verify same-origin CSRF protection for state-changing JSON API routes. */
export function verifySameOriginRequest(request: Request): NextResponse | null {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return NextResponse.json({ error: "Cross-site request rejected." }, { status: 403, headers: NO_STORE });
  }

  const expectedOrigin = analyticsAppUrl();
  const isProd = process.env.NODE_ENV === "production";
  const reqOrigin = new URL(request.url).origin;
  const isAllowedOrigin = (candidate: string) =>
    candidate === expectedOrigin || (!isProd && candidate === reqOrigin);

  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");

  let verified = secFetchSite === "same-origin";

  if (origin) {
    if (!isAllowedOrigin(origin)) {
      return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
    }
    verified = true;
  } else if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!isAllowedOrigin(refOrigin)) {
        return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403, headers: NO_STORE });
      }
      verified = true;
    } catch {
      return NextResponse.json({ error: "Invalid referer header." }, { status: 403, headers: NO_STORE });
    }
  }

  if (!verified) {
    return NextResponse.json({ error: "Missing same-origin verification." }, { status: 403, headers: NO_STORE });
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
