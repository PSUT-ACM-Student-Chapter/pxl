import { NextResponse } from "next/server";
import { requireApiStaffUser, verifySameOriginRequest } from "@/lib/api-auth";
import { sendTestDashboardDigest } from "@/lib/digests";

const NO_STORE = { "Cache-Control": "no-store" };

/** POST /api/dashboards/[slug]/digest/test — send an immediate test digest to the saved Discord webhook. */
export async function POST(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const csrf = verifySameOriginRequest(request);
  if (csrf) return csrf;

  const auth = await requireApiStaffUser("analytics.dashboards");
  if (!auth.ok) return auth.response;

  if (!auth.user.access.featuresEnabled["analytics.digests"]) {
    return NextResponse.json(
      { error: "Weekly Discord digests are currently disabled by chapter policy." },
      { status: 403, headers: NO_STORE },
    );
  }

  const { slug } = await ctx.params;
  const res = await sendTestDashboardDigest(slug, auth.user);
  if (!res.ok) {
    return NextResponse.json(
      { error: res.error },
      {
        status: res.status,
        headers: res.retryAfterSec ? { ...NO_STORE, "Retry-After": String(res.retryAfterSec) } : NO_STORE,
      },
    );
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
