import { NextResponse } from "next/server";
import { clearAnalyticsSession } from "@/lib/auth";
import { analyticsAppUrl } from "@/lib/sso";

const NO_STORE = { "Cache-Control": "no-store" };

/** POST /api/auth/logout — clears the host-only Analytics session and returns to /login. */
export async function POST(request: Request) {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return NextResponse.json({ error: "Cross-site logout rejected" }, { status: 403, headers: NO_STORE });
  }

  const expectedOrigin = analyticsAppUrl();
  const reqOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");

  let verifiedSameOrigin = secFetchSite === "same-origin";

  if (origin) {
    if (origin !== expectedOrigin && origin !== reqOrigin) {
      return NextResponse.json({ error: "Cross-origin logout rejected" }, { status: 403, headers: NO_STORE });
    }
    verifiedSameOrigin = true;
  } else if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin !== expectedOrigin && refOrigin !== reqOrigin) {
        return NextResponse.json({ error: "Cross-origin logout rejected" }, { status: 403, headers: NO_STORE });
      }
      verifiedSameOrigin = true;
    } catch {
      return NextResponse.json({ error: "Invalid referer" }, { status: 403, headers: NO_STORE });
    }
  }

  if (!verifiedSameOrigin) {
    return NextResponse.json({ error: "Missing origin verification for logout" }, { status: 403, headers: NO_STORE });
  }

  await clearAnalyticsSession();
  return NextResponse.redirect(new URL("/login", expectedOrigin), { status: 303, headers: NO_STORE });
}
