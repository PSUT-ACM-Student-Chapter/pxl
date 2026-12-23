import { type NextRequest, NextResponse } from "next/server";
import {
  getLanContestSlug,
  isJudgePortalRequest,
  isLanContestProfile,
  isPathAllowedInJudgePortal,
  isPathAllowedInLanProfile,
  resolveRequestHost,
} from "@/lib/lan-profile";

// Content-Security-Policy with a fresh nonce per page view: only scripts Next.js
// itself renders (which carry the nonce) can run, so injected markup can't
// execute anything. Every page is rendered per request already (the layout
// reads the session cookie), which nonces require.
//
// style-src keeps 'unsafe-inline' because React `style={…}` attributes can't
// carry a nonce; inline styles can't run code.
export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Slim & Secure LAN Arena Profile (`ARENA_PROFILE=lan-contest`):
  // Deny every non-contest UI and API route with 404 before rendering or touching Postgres.
  if (isLanContestProfile()) {
    const lockedSlug = getLanContestSlug();
    if (!isPathAllowedInLanProfile(pathname, lockedSlug)) {
      return new NextResponse("Not Found", { status: 404 });
    }
    if (pathname === "/") {
      const target = lockedSlug ? `/icpc/${encodeURIComponent(lockedSlug)}` : "/icpc";
      return NextResponse.redirect(new URL(target, request.url));
    }
  }

  // Dual-Mode Dedicated Judge Portal (`ARENA_PROFILE=judge-portal` OR `JUDGE_PORTAL_HOSTS=judge.psutacm.com`):
  // Deny community routes with 404 and rewrite `/` cleanly to `/portal` while keeping the URL at `/`.
  const hostHeader = resolveRequestHost(request.headers);
  const judgePortal = isJudgePortalRequest(hostHeader);
  if (judgePortal && !isPathAllowedInJudgePortal(pathname)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  // Always strip client-supplied `x-pxl-portal` before setting our authoritative value.
  const baseHeaders = new Headers(request.headers);
  baseHeaders.delete("x-pxl-portal");
  if (judgePortal) {
    baseHeaders.set("x-pxl-portal", "judge");
  }

  // API and analytics ingest routes do not render HTML pages and skip per-request CSP nonces.
  if (pathname.startsWith("/api/") || pathname === "/api" || pathname.startsWith("/ingest/")) {
    return NextResponse.next({ request: { headers: baseHeaders } });
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self' https://cloudflareinsights.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    // Sign-in leaves for Google from a link, not a form; forms only post here.
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  baseHeaders.set("x-nonce", nonce);
  baseHeaders.set("x-pathname", pathname);
  baseHeaders.set("Content-Security-Policy", csp);

  const response =
    judgePortal && pathname === "/"
      ? NextResponse.rewrite(new URL("/portal", request.url), { request: { headers: baseHeaders } })
      : NextResponse.next({ request: { headers: baseHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|icon\\.png|apple-icon\\.png|sw\\.js|manifest\\.webmanifest|robots\\.txt).*)",
  ],
};
