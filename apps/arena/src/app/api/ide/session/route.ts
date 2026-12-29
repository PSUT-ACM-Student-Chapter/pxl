import { createHash } from "node:crypto";
import type { IdeSessionResponse } from "@pxl/ide-protocol/contest";
import { currentUser } from "@/lib/auth";
import { IDE_COOKIE_TOKEN_TTL_MS, mintIdeTokenWithExpiry } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { evaluateIdePolicyForUser } from "@/lib/ide-policy";
import { createWorkspaceRateLimiter } from "@/lib/ide-workspace";

// POST /api/ide/session — silent, credentialed same-site session bootstrap & refresh for PXL IDE.
// Reads the host-only `arena_session` cookie (never exposed to Reviews or non-IDE origins) and
// mints a short-lived (2h) bearer token with evaluated IDE capabilities.

const CORS_OPTS = { credentials: true, noStore: true } as const;
const checkRateLimit = createWorkspaceRateLimiter(4_000);
// Generous per-IP ceiling so an entire university lab behind one NAT IP can open IDE simultaneously,
// paired with a pre-DB per-session-cookie bucket so one client cannot hammer Postgres.
const MAX_SESSION_CALLS_PER_IP_PER_MIN = 600;
const MAX_SESSION_CALLS_PER_SESSION_PER_MIN = 20;

function clientKey(request: Request): string {
  if (process.env.TRUST_CF_HEADERS === "1") {
    const cfIp = request.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return `ip:${cfIp}`;
  }
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return `ip:${last}`;
  }
  return "ip:unknown";
}

function sessionCookieBucket(request: Request): string | null {
  const raw = request.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("arena_session=")) {
      const value = trimmed.slice("arena_session=".length).trim();
      if (!value) return null;
      return `sid:${createHash("sha256").update(value).digest("hex").slice(0, 16)}`;
    }
  }
  return null;
}

function isAllowedFetchSite(request: Request): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (!site) return true;
  return site === "same-site" || site === "same-origin";
}

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "POST, OPTIONS", CORS_OPTS);
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const headers = ideCorsHeaders(origin, "POST, OPTIONS", CORS_OPTS);
  if (!isAllowedIdeOrigin(origin) || !isAllowedFetchSite(request)) {
    return Response.json({ ok: false, error: "Forbidden." } satisfies IdeSessionResponse, { status: 403, headers });
  }

  const ipRl = checkRateLimit(clientKey(request), MAX_SESSION_CALLS_PER_IP_PER_MIN, 60_000);
  if (!ipRl.allowed) {
    return Response.json(
      { ok: false, error: "Too many session requests. Please wait a moment." } satisfies IdeSessionResponse,
      { status: 429, headers: { ...headers, "Retry-After": String(ipRl.retryAfterSeconds) } },
    );
  }

  // Enforce per-session limit in memory BEFORE touching Postgres via currentUser().
  const sidBucket = sessionCookieBucket(request);
  if (sidBucket) {
    const sidRl = checkRateLimit(sidBucket, MAX_SESSION_CALLS_PER_SESSION_PER_MIN, 60_000);
    if (!sidRl.allowed) {
      return Response.json(
        { ok: false, error: "Too many session requests. Please wait a moment." } satisfies IdeSessionResponse,
        { status: 429, headers: { ...headers, "Retry-After": String(sidRl.retryAfterSeconds) } },
      );
    }
  }

  const user = await currentUser();
  if (!user) {
    return Response.json(
      { ok: true, authenticated: false, token: null, expiresAt: null, user: null } satisfies IdeSessionResponse,
      { status: 200, headers },
    );
  }

  const idePolicy = await evaluateIdePolicyForUser(user);
  const { token, expiresAt } = mintIdeTokenWithExpiry(user, {
    caps: idePolicy.caps,
    ttlMs: IDE_COOKIE_TOKEN_TTL_MS,
  });

  return Response.json(
    {
      ok: true,
      authenticated: true,
      token,
      expiresAt,
      user: {
        id: user.id,
        handle: user.cfHandle ?? null,
        name: user.name,
      },
    } satisfies IdeSessionResponse,
    { status: 200, headers },
  );
}
