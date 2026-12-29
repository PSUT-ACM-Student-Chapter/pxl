import { NextResponse } from "next/server";
import { handlePolicySyncPushRequest } from "@pxl/policy/sync";
import { analyticsPolicyPushAuthToken, applyPushedAnalyticsPolicyToken } from "@/lib/policy";

// POST /api/policy/sync
// Receives an HMAC-signed, versioned PolicySnapshot token (`aud: "analytics"`) pushed from Arena.
// Verifies a domain-separated Authorization Bearer token before reading the body, then
// stream-reads with a strict running byte cap via `@pxl/policy/sync`.

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const result = await handlePolicySyncPushRequest(request, {
    expectedAuthToken: analyticsPolicyPushAuthToken,
    applyToken: applyPushedAnalyticsPolicyToken,
  });
  return NextResponse.json(result.body, { status: result.status, headers: NO_STORE });
}
