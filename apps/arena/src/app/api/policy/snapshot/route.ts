import { NextResponse } from "next/server";
import { safeCompare } from "@pxl/policy/tokens";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import {
  analyticsPolicyPullAuthToken,
  buildPublicIdePolicySnapshot,
  buildSignedAnalyticsPolicySnapshot,
  buildSignedReviewsPolicySnapshot,
  reviewsPolicyPullAuthToken,
} from "@/lib/policy-sync";

// GET /api/policy/snapshot?app=reviews|analytics|ide
// - app=reviews / app=analytics: server-to-server authenticated endpoint using a
//   domain-separated derived pull token (`Authorization: Bearer ...`) so staff
//   principals are never exposed to unauthenticated callers.
// - app=ide: public-safe, ETag-ed endpoint returning ONLY `ide.*` feature policies
//   (`roles: []`, zero principals, zero PII) with optional HMAC signature for
//   `apps/ide/server.mjs` and CORS for allowed PXL IDE origins.

const NO_STORE = { "Cache-Control": "private, no-store" };
const IDE_CACHE = "private, no-cache";

function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((part) => part.trim())
    .some((tag) => tag === etag || tag === `W/${etag}`);
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const app = url.searchParams.get("app")?.trim().toLowerCase();

  if (app === "ide") {
    const origin = request.headers.get("origin");
    if (origin !== null && !isAllowedIdeOrigin(origin)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: { Vary: "Origin", ...NO_STORE } });
    }
    const baseHeaders: Record<string, string> = origin
      ? { ...ideCorsHeaders(origin, "GET, OPTIONS"), "Access-Control-Expose-Headers": "ETag" }
      : { Vary: "Origin" };

    const result = await buildPublicIdePolicySnapshot();
    const headers: Record<string, string> = {
      ...baseHeaders,
      "Cache-Control": IDE_CACHE,
      ETag: result.etag,
    };

    if (etagMatches(request.headers.get("if-none-match"), result.etag)) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(
      {
        v: 1,
        aud: result.aud,
        version: result.version,
        issuedAt: result.issuedAt,
        etag: result.etag,
        snapshot: result.snapshot,
        ...(result.token ? { token: result.token } : {}),
      },
      { status: 200, headers },
    );
  }

  if (app !== "reviews" && app !== "analytics") {
    return NextResponse.json({ error: "Unsupported policy app." }, { status: 400, headers: NO_STORE });
  }

  const expectedAuth = app === "analytics" ? analyticsPolicyPullAuthToken() : reviewsPolicyPullAuthToken();
  if (!expectedAuth) {
    return NextResponse.json({ error: "Policy sync is not configured." }, { status: 503, headers: NO_STORE });
  }

  const provided = parseBearerToken(request.headers.get("authorization"));
  if (!provided || !safeCompare(provided, expectedAuth)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }

  const signed =
    app === "analytics"
      ? await buildSignedAnalyticsPolicySnapshot()
      : await buildSignedReviewsPolicySnapshot();
  if (!signed) {
    return NextResponse.json({ error: "Unable to sign policy snapshot." }, { status: 500, headers: NO_STORE });
  }

  if (etagMatches(request.headers.get("if-none-match"), signed.etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ...NO_STORE,
        ETag: signed.etag,
      },
    });
  }

  return NextResponse.json(
    {
      v: 1,
      aud: signed.payload.aud,
      version: signed.payload.version,
      issuedAt: signed.payload.issuedAt,
      etag: signed.etag,
      token: signed.token,
    },
    {
      status: 200,
      headers: {
        ...NO_STORE,
        ETag: signed.etag,
      },
    },
  );
}
