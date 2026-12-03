import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";

// GET /api/auth/session — lightweight, strictly origin-whitelisted CORS check
// so psutacm.com (static site) can display a "Signed in as @handle" pill
// without needing its own database or sharing cookies across subdomains.

const ALLOWED_ORIGINS = new Set<string>([
  "https://psutacm.com",
  "https://www.psutacm.com",
  "https://ide.psutacm.com",
]);

function allowedOrigin(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (ALLOWED_ORIGINS.has(parsed.origin)) return parsed.origin;
    const extraSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
    if (extraSite && new URL(extraSite).origin === parsed.origin) return parsed.origin;
    if (process.env.NODE_ENV !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function corsHeaders(origin: string | null): HeadersInit {
  const base: Record<string, string> = {
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  if (origin) {
    base["Access-Control-Allow-Origin"] = origin;
    base["Access-Control-Allow-Credentials"] = "true";
    base["Access-Control-Allow-Methods"] = "GET, OPTIONS";
  }
  return base;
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
