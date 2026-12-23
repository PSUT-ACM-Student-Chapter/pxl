// Pure helpers for Slim & Secure LAN Arena Profile (`ARENA_PROFILE=lan-contest`).
// When enabled, Arena exposes ONLY contest-essential routes (contest hub, scoreboard,
// judge console, runner views, IDE cockpit APIs, CAS/worker/cluster sync, and QR/team login)
// and returns 404 for all unrelated community/club routes.

export type ArenaRuntimeProfile = "full" | "lan-contest";

export function getArenaRuntimeProfile(
  env: Record<string, string | undefined> = process.env,
): ArenaRuntimeProfile {
  return env.ARENA_PROFILE?.trim().toLowerCase() === "lan-contest" ? "lan-contest" : "full";
}

export function isLanContestProfile(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getArenaRuntimeProfile(env) === "lan-contest";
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

function decodeURIComponentSafe(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
