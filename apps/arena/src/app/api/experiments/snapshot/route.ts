import { NextResponse } from "next/server";
import { isExperimentApp } from "@pxl/experiments";
import { buildPublicExperimentsSnapshot } from "@/lib/experiments";
import { etagMatches, resolveAllowedCrossAppOrigin } from "@/lib/experiments-helpers";
import { isAllowedIdeOrigin } from "@/lib/ide-cors";

// GET /api/experiments/snapshot?app=arena|ide|reviews|site
// Zero-PII, ETag-ed experiment configuration snapshot for cross-app consumption
// (IDE, Reviews, Site) with optional HMAC signature (`token`) when PXL_SSO_SECRET is set.

const CACHE_CONTROL = "private, no-cache";
const NO_STORE = { "Cache-Control": "private, no-store" };

function checkOrigin(origin: string): string | null {
  return resolveAllowedCrossAppOrigin(origin, {
    ideAllowed: isAllowedIdeOrigin(origin),
  });
}

function crossAppCorsHeaders(allowedOrigin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "If-None-Match",
    "Access-Control-Expose-Headers": "ETag",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function OPTIONS(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) {
    return new NextResponse(null, { status: 204, headers: { Vary: "Origin" } });
  }
  const allowed = checkOrigin(origin);
  if (!allowed) {
    return new NextResponse(null, { status: 403, headers: { Vary: "Origin", ...NO_STORE } });
  }
  return new NextResponse(null, { status: 204, headers: crossAppCorsHeaders(allowed) });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const app = url.searchParams.get("app")?.trim().toLowerCase() ?? "";
  if (!isExperimentApp(app)) {
    return NextResponse.json({ error: "Unsupported experiments app." }, { status: 400, headers: NO_STORE });
  }

  const origin = request.headers.get("origin");
  let corsHeaders: Record<string, string> = { Vary: "Origin" };
  if (origin !== null) {
    const allowed = checkOrigin(origin);
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403, headers: { Vary: "Origin", ...NO_STORE } });
    }
    corsHeaders = crossAppCorsHeaders(allowed);
  }

  const { payload, etag, token } = await buildPublicExperimentsSnapshot(app);
  const headers: Record<string, string> = {
    ...corsHeaders,
    "Cache-Control": CACHE_CONTROL,
    ETag: etag,
  };

  if (etagMatches(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(
    {
      v: payload.v,
      aud: payload.aud,
      version: payload.version,
      issuedAt: payload.issuedAt,
      etag,
      experiments: payload.experiments,
      ...(token ? { token } : {}),
    },
    { status: 200, headers },
  );
}
