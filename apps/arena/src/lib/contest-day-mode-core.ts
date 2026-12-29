// Pure client- & server-safe types and route classifiers for unified Contest Day Mode (#730).

export type ContestDayModeConfig = {
  enabled: boolean;
  /** Soft-pause heavy non-ICPC community routes (/duels, /minidiv, /tournaments, /wrapped, /training, /shop, /leaderboard). */
  pauseNonIcpcRoutes: boolean;
  /** Pause /api/cron/sync and non-ICPC parts of /api/cron/reminders. */
  pauseCrons: boolean;
  /** Return 204 No Content on /ingest/* and disable client PostHog capture. */
  pausePostHog: boolean;
  /** Hide non-essential Arena top nav, sidebar, search, footer, and toys on /icpc/* & /c/* for contestants. */
  minimalContestChrome: boolean;
  updatedAt?: string;
  updatedBy?: string;
};

export const DEFAULT_CONTEST_DAY_MODE: ContestDayModeConfig = {
  enabled: false,
  pauseNonIcpcRoutes: true,
  pauseCrons: true,
  pausePostHog: true,
  minimalContestChrome: true,
};

export function normalizeContestDayMode(raw: unknown): ContestDayModeConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_CONTEST_DAY_MODE };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = obj.enabled === true;
  return {
    enabled,
    pauseNonIcpcRoutes: typeof obj.pauseNonIcpcRoutes === "boolean" ? obj.pauseNonIcpcRoutes : true,
    pauseCrons: typeof obj.pauseCrons === "boolean" ? obj.pauseCrons : true,
    pausePostHog: typeof obj.pausePostHog === "boolean" ? obj.pausePostHog : true,
    minimalContestChrome:
      typeof obj.minimalContestChrome === "boolean" ? obj.minimalContestChrome : true,
    ...(typeof obj.updatedAt === "string" && obj.updatedAt ? { updatedAt: obj.updatedAt } : {}),
    ...(typeof obj.updatedBy === "string" && obj.updatedBy
      ? { updatedBy: obj.updatedBy.slice(0, 80) }
      : {}),
  };
}

const SOFT_PAUSED_PREFIXES = [
  "/duels",
  "/minidiv",
  "/tournaments",
  "/wrapped",
  "/training",
  "/shop",
  "/hiit",
  "/coach",
  "/leaderboard",
] as const;

const PROTECTED_CONTEST_PREFIXES = [
  "/icpc",
  "/c",
  "/admin",
  "/login",
  "/api/icpc",
  "/api/ide",
  "/api/judge-workers",
  "/api/cas",
  "/api/health",
  "/api/auth",
  "/api/sso",
  "/api/policy",
] as const;

function matchesSegmentPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Returns true when `pathname` is a non-ICPC community route that should shed load
 * during Contest Day Mode (never matches /icpc/*, /c/*, /admin/*, /login, or contest APIs).
 */
export function isPathSoftPausedInContestDayMode(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  for (const p of PROTECTED_CONTEST_PREFIXES) {
    if (matchesSegmentPrefix(normalized, p)) return false;
  }
  for (const p of SOFT_PAUSED_PREFIXES) {
    if (matchesSegmentPrefix(normalized, p)) return true;
  }
  return false;
}

/**
 * Returns true for contestant-facing ICPC routes (/icpc/* and /c/*) that should switch
 * to minimal focus chrome when Contest Day Mode minimal chrome or Contest Lockdown is active.
 */
export function isContestFocusPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  return matchesSegmentPrefix(normalized, "/icpc") || matchesSegmentPrefix(normalized, "/c");
}
