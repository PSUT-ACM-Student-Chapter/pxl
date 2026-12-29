import { NextResponse } from "next/server";
import {
  buildCorsHeaders,
  PXL_SESSION_PROBE_ORIGINS,
  resolveAllowedCorsOrigin,
} from "@pxl/auth/server";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";

// GET /api/auth/session — lightweight, strictly origin-whitelisted CORS check
// so psutacm.com (static site) can display a "Signed in as @handle" pill
// without needing its own database or sharing cookies across subdomains.

function allowedOrigin(raw: string | null): string | null {
  return resolveAllowedCorsOrigin(raw, {
    allowedOrigins: PXL_SESSION_PROBE_ORIGINS,
    extraUrls: [process.env.NEXT_PUBLIC_SITE_URL],
  });
}

function corsHeaders(origin: string | null): HeadersInit {
  return buildCorsHeaders(origin, {
    methods: "GET, OPTIONS",
    credentials: true,
    cacheControl: "no-store",
  });
}

export async function OPTIONS(request: Request) {
  const origin = allowedOrigin(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin) });
}

export async function GET(request: Request) {
  const origin = allowedOrigin(request.headers.get("origin"));
  const headers = corsHeaders(origin);
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ signedIn: false }, { headers });
  }
  const arenaBase = await baseUrl();
  return NextResponse.json(
    {
      signedIn: true,
      name: user.name,
      handle: user.cfHandle,
      profileUrl: user.cfHandle ? `${arenaBase}/u/${encodeURIComponent(user.cfHandle)}` : `${arenaBase}/me`,
    },
    { headers },
  );
}
