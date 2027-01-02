// Pure helpers for Slim & Secure LAN Arena Profile (`ARENA_PROFILE=lan-contest`)
// and Dual-Mode Dedicated Judge Portal (`ARENA_PROFILE=judge-portal` OR
// `JUDGE_PORTAL_HOSTS=judge.psutacm.com`).
//
// In both restricted modes, Arena exposes ONLY contest/judging-essential routes
// and returns 404 at the edge for all unrelated community/club routes.

import { sanitizeNextPath } from "./safe-next";

export type ArenaRuntimeProfile = "full" | "lan-contest" | "judge-portal";

export function getArenaRuntimeProfile(
  env: Record<string, string | undefined> = process.env,
): ArenaRuntimeProfile {
  const raw = env.ARENA_PROFILE?.trim().toLowerCase();
  if (raw === "lan-contest") return "lan-contest";
  if (raw === "judge-portal") return "judge-portal";
  return "full";
}

export function isLanContestProfile(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getArenaRuntimeProfile(env) === "lan-contest";
}

export function isJudgePortalProfile(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getArenaRuntimeProfile(env) === "judge-portal";
}

/**
 * Whether auth/session cookies should include the `Secure` attribute.
 * Always `true` in production EXCEPT when explicitly running Slim/Portable LAN
 * (`ARENA_PROFILE=lan-contest`) over plain HTTP (`ALLOW_INSECURE_LAN_COOKIES=1`
 * or `NEXT_PUBLIC_SITE_URL` starting with `http://`).
 */
export function shouldUseSecureCookies(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NODE_ENV !== "production") return false;
  if (isLanContestProfile(env)) {
    const allowInsecure = env.ALLOW_INSECURE_LAN_COOKIES?.trim().toLowerCase();
    if (allowInsecure === "1" || allowInsecure === "true") return false;
    const siteUrl = env.NEXT_PUBLIC_SITE_URL?.trim().toLowerCase() ?? "";
    if (siteUrl.startsWith("http://")) return false;
  }
  return true;
}

export function normalizeHostname(rawHost: string | null | undefined): string | null {
  if (!rawHost) return null;
  // Use the rightmost entry if a reverse proxy appended to a header chain (never trust client-prepended values).
  const parts = rawHost.split(",").map((p) => p.trim()).filter(Boolean);
  const last = parts.at(-1)?.toLowerCase();
  if (!last) return null;
  if (last.startsWith("[")) {
    const end = last.indexOf("]");
    return end > 0 ? last.slice(1, end) : null;
  }
  const colonIdx = last.indexOf(":");
  const host = colonIdx >= 0 ? last.slice(0, colonIdx) : last;
  return /^[a-z0-9.-]{1,253}$/.test(host) ? host : null;
}

/**
 * Extract the trusted request host for portal routing:
 * prefers the HTTP `Host` header (set directly by Traefik/Caddy for the matched vhost)
 * and falls back to `X-Forwarded-Host` only when `Host` is missing.
 */
export function resolveRequestHost(headersLike: { get(name: string): string | null }): string | null {
  return headersLike.get("host") ?? headersLike.get("x-forwarded-host");
}

/** Parse comma-separated `JUDGE_PORTAL_HOSTS` (e.g. "judge.psutacm.com"). */
export function parseJudgePortalHosts(
  env: Record<string, string | undefined> = process.env,
): Set<string> {
  const out = new Set<string>();
  const raw = env.JUDGE_PORTAL_HOSTS?.trim();
  if (!raw) return out;
  for (const part of raw.split(",")) {
    const host = normalizeHostname(part);
    if (host) out.add(host);
  }
  return out;
}

/**
 * True when a request should render in dedicated Judge Portal mode:
 * - Always true when `ARENA_PROFILE=judge-portal` (isolated container deployment)
 * - True on matching Host header when `JUDGE_PORTAL_HOSTS` is configured (0 MB extra RAM colocated mode)
 */
export function isJudgePortalRequest(
  hostHeader: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (isJudgePortalProfile(env)) return true;
  if (isLanContestProfile(env)) return false;
  const host = normalizeHostname(hostHeader);
  if (!host) return false;
  return parseJudgePortalHosts(env).has(host);
}

export function getLanContestSlug(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env.LAN_CONTEST_SLUG?.trim();
  if (!raw || !/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(raw)) return null;
  return raw;
}

// Every prefix MUST end with `/` so prefix matching never accidentally matches sibling paths.
const ALWAYS_ALLOWED_PREFIXES = [
  "/_next/",
  "/api/cas/",
  "/api/judge-workers/",
  "/api/cluster/",
  "/api/ide/contest/",
  "/api/judge-auth/",
  "/api/j/",
];

const ALWAYS_ALLOWED_EXACT = new Set([
  "/favicon.ico",
  "/icon.svg",
  "/apple-icon.png",
  "/manifest.webmanifest",
  "/robots.txt",
  "/login",
  "/auth/logout",
  "/j",
  "/judge",
  "/api/health",
  "/api/health/icpc",
  "/api/ide/launch",
  "/api/ide/public-run",
]);

// Judge Portal relies on Arena SSO (`/api/sso/judge/start` -> Arena `/api/sso/judge` -> `/api/sso/judge/callback`)
// and contest QR/room codes (never exposes the Arena-side minter `/api/sso/judge` or Google OAuth callback).
const JUDGE_PORTAL_EXTRA_EXACT = new Set([
  "/portal",
  "/api/sso/judge/start",
  "/api/sso/judge/callback",
  "/api/cron/reminders",
]);

/**
 * Reject path traversal, double slashes, backslashes, NUL bytes, or percent-encoded dot/slash
 * smuggling before evaluating any allowlist rule.
 */
function hasUnsafePathSequence(pathname: string): boolean {
  if (!pathname.startsWith("/")) return true;
  if (pathname.includes("\0") || pathname.includes("\\") || pathname.includes("//")) return true;
  if (/%(?:2e|2f|5c|00)/i.test(pathname)) return true;
  const segments = pathname.split("/");
  for (const seg of segments) {
    if (seg === "." || seg === "..") return true;
    const decoded = decodeURIComponentSafe(seg);
    if (decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) {
      return true;
    }
  }
  return false;
}

/**
 * Determine whether a request pathname is permitted under `ARENA_PROFILE=lan-contest`.
 * When `lockedSlug` (`LAN_CONTEST_SLUG`) is set, `/icpc/<slug>` and `/api/icpc/<slug>`
 * routes are additionally locked strictly to that single contest slug.
 */
export function isPathAllowedInLanProfile(
  pathname: string,
  lockedSlug?: string | null,
): boolean {
  const cleanPath = pathname.split("?")[0] || "/";
  if (hasUnsafePathSequence(cleanPath)) return false;

  if (cleanPath === "/") return true; // Root redirects cleanly to locked contest or /icpc
  if (ALWAYS_ALLOWED_EXACT.has(cleanPath)) return true;

  for (const prefix of ALWAYS_ALLOWED_PREFIXES) {
    if (cleanPath.startsWith(prefix)) {
      return true;
    }
  }

  // Short-link / QR team & judge login routes (`/c/<shortCode>`, `/c/<shortCode>/judge`)
  if (/^\/c\/[A-Za-z0-9_-]{1,64}(\/judge)?\/?$/.test(cleanPath)) {
    return true;
  }

  // Auditorium Stage Mode route & live polling API (`/contests/<uuid>/stage`, `/api/contests/<uuid>/stage`)
  if (/^\/(?:api\/)?contests\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/stage$/i.test(cleanPath)) {
    return true;
  }

  // Contest index `/icpc` is allowed only when not locked to a single contest slug.
  if (cleanPath === "/icpc") {
    return !lockedSlug;
  }

  // Contest UI routes (`/icpc/<slug>...`)
  const icpcMatch = cleanPath.match(/^\/icpc\/([^/]+)(\/.*)?$/);
  if (icpcMatch) {
    const segment = decodeURIComponentSafe(icpcMatch[1]!);
    if (segment === "seat-maps") return !lockedSlug;
    if (lockedSlug && segment.toLowerCase() !== lockedSlug.toLowerCase()) {
      return false;
    }
    return true;
  }

  // Contest API routes (`/api/icpc/<slug>...` plus `/api/icpc/pc2/*` when unlocked)
  const apiIcpcMatch = cleanPath.match(/^\/api\/icpc\/([^/]+)(\/.*)?$/);
  if (apiIcpcMatch) {
    const segment = decodeURIComponentSafe(apiIcpcMatch[1]!);
    if (segment === "pc2") return !lockedSlug;
    if (lockedSlug && segment.toLowerCase() !== lockedSlug.toLowerCase()) {
      return false;
    }
    return true;
  }

  return false;
}

/**
 * Determine whether a request pathname is permitted on the dedicated Judge Portal
 * (`ARENA_PROFILE=judge-portal` or matching `JUDGE_PORTAL_HOSTS`).
 */
export function isPathAllowedInJudgePortal(
  pathname: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  const cleanPath = pathname.split("?")[0] || "/";
  if (hasUnsafePathSequence(cleanPath)) return false;
  if (cleanPath === "/auth/dev") return nodeEnv !== "production";
  if (JUDGE_PORTAL_EXTRA_EXACT.has(cleanPath)) return true;
  return isPathAllowedInLanProfile(cleanPath, null);
}

/** Validate a relative post-SSO redirect path inside Judge Portal (reuses sanitizeNextPath). */
export function isSafeJudgeReturnPath(rawPath: string | null | undefined): string {
  const sanitized = sanitizeNextPath(rawPath?.trim());
  if (!sanitized) return "/judge";
  const pathOnly = sanitized.split("?")[0]?.split("#")[0] || "/";
  if (!isPathAllowedInJudgePortal(pathOnly)) return "/judge";
  if (pathOnly.startsWith("/api/")) return "/judge";
  return sanitized;
}

function decodeURIComponentSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
