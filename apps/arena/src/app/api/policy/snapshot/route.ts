import { NextResponse } from "next/server";
import { safeCompare } from "@pxl/policy/tokens";
import { buildSignedReviewsPolicySnapshot, reviewsPolicyPullAuthToken } from "@/lib/policy-sync";

// GET /api/policy/snapshot?app=reviews
// Server-to-server authenticated endpoint serving an ETag-ed, HMAC-signed,
// monotonically versioned PolicySnapshot for subscriber apps.
// Authenticated with a domain-separated derived pull token (never the raw HMAC
// signing secret) so staff principals are never exposed to unauthenticated callers.

const NO_STORE = { "Cache-Control": "private, no-store" };

function parseBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const app = url.searchParams.get("app")?.trim().toLowerCase();

  if (app !== "reviews") {
    return NextResponse.json({ error: "Unsupported policy app." }, { status: 400, headers: NO_STORE });
  }

  const expectedAuth = reviewsPolicyPullAuthToken();
  if (!expectedAuth) {
    return NextResponse.json({ error: "Policy sync is not configured." }, { status: 503, headers: NO_STORE });
  }

  const provided = parseBearerToken(request.headers.get("authorization"));
  if (!provided || !safeCompare(provided, expectedAuth)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }

  const signed = await buildSignedReviewsPolicySnapshot();
  if (!signed) {
    return NextResponse.json({ error: "Unable to sign policy snapshot." }, { status: 500, headers: NO_STORE });
  }

  const ifNoneMatch = request.headers.get("if-none-match")?.trim();
  if (ifNoneMatch && (ifNoneMatch === signed.etag || ifNoneMatch === `W/${signed.etag}`)) {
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
