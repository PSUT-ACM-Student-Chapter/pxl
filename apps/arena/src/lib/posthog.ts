// Pure PostHog configuration and reverse-proxy URL helpers.
// Kept free of `posthog-js` so route handlers and unit tests can import it directly.

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const ALLOWED_PROXY_SEGMENTS = new Set([
  "array",
  "batch",
  "capture",
  "decide",
  "e",
  "engage",
  "flags",
  "i",
  "s",
  "static",
]);

export type PostHogHosts = {
  /** Ingestion endpoint (e.g. https://us.i.posthog.com). */
  apiHost: string;
  /** Static JS bundle host (e.g. https://us-assets.i.posthog.com). */
  assetsHost: string;
  /** PostHog web app origin for toolbar/heatmap links (e.g. https://us.posthog.com). */
  uiHost: string;
};

export type PostHogConfig = {
  apiKey: string;
  hosts: PostHogHosts;
};

/** Normalize a configured PostHog host into its ingestion, static-asset, and UI origins. */
export function posthogHosts(rawHost?: string | null): PostHogHosts {
  const trimmed = rawHost?.trim();
  let origin = DEFAULT_POSTHOG_HOST;
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        origin = parsed.origin;
      }
    } catch {
      // Fall back to the default US Cloud host if the env var is malformed.
    }
  }

  const cloud = origin.match(/^(https?:\/\/)(us|eu)\.i\.posthog\.com$/i);
  if (cloud) {
    const [, proto, region] = cloud;
    const r = region.toLowerCase();
    return {
      apiHost: `${proto}${r}.i.posthog.com`,
      assetsHost: `${proto}${r}-assets.i.posthog.com`,
      uiHost: `${proto}${r}.posthog.com`,
    };
  }

  return { apiHost: origin, assetsHost: origin, uiHost: origin };
}

/** True only when a non-empty PostHog project key is configured. */
export function isAnalyticsEnabled(key?: string | null): boolean {
  return Boolean(key && key.trim().length > 0);
}

/** Read runtime PostHog config from environment variables (returns null when unset). */
export function readPostHogConfig(env: Record<string, string | undefined> = process.env): PostHogConfig | null {
  const apiKey = (env.POSTHOG_KEY ?? env.NEXT_PUBLIC_POSTHOG_KEY ?? "").trim();
  if (!isAnalyticsEnabled(apiKey)) return null;
  const hosts = posthogHosts(env.POSTHOG_HOST ?? env.NEXT_PUBLIC_POSTHOG_HOST);
  return { apiKey, hosts };
}

/**
 * Resolve an incoming `/ingest/...` request path to its upstream PostHog URL.
 * Returns null if the path is not an allowed PostHog SDK prefix or attempts to
 * escape the upstream origin.
 */
export function resolvePostHogProxyTarget(pathname: string, search: string, hosts: PostHogHosts): string | null {
  if (!pathname.startsWith("/ingest/")) return null;
  const suffix = pathname.slice("/ingest".length);
  if (!suffix || suffix.includes("..") || suffix.startsWith("//") || suffix.includes("\\")) {
    return null;
  }

  const firstSegment = suffix.split("/")[1]?.toLowerCase() ?? "";
  if (!ALLOWED_PROXY_SEGMENTS.has(firstSegment)) return null;

  const base = firstSegment === "static" || firstSegment === "array" ? hosts.assetsHost : hosts.apiHost;
  try {
    const target = new URL(`${suffix}${search}`, base);
    if (target.origin !== base) return null;
    return target.toString();
  } catch {
    return null;
  }
}

export type RatingTier = "unrated" | "newbie" | "pupil" | "specialist" | "expert" | "cm+";

/** Bucket a Codeforces rating into a coarse tier for person/event properties. */
export function ratingTier(rating: number | null | undefined): RatingTier {
  if (rating == null || !Number.isFinite(rating) || rating <= 0) return "unrated";
  if (rating < 1200) return "newbie";
  if (rating < 1400) return "pupil";
  if (rating < 1600) return "specialist";
  if (rating < 1900) return "expert";
  return "cm+";
}

/** Strip origin, query params, and hash from a path so tokens/PII are never captured in analytics. */
export function sanitizePostHogPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      return u.pathname || "/";
    }
  } catch {
    return null;
  }
  const qIdx = trimmed.search(/[?#]/);
  const path = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  return path.startsWith("/") ? path : `/${path}`;
}

/** Strip query string and hash from a full URL while preserving its origin + pathname. */
export function sanitizePostHogUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return sanitizePostHogPath(raw);
  }
}

const POST_ONBOARDING_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["/gitgud", "gitgud_viewed"],
  ["/daily", "daily_viewed"],
  ["/hiit", "hiit_viewed"],
  ["/duels", "duels_viewed"],
  ["/minidiv", "minidiv_viewed"],
  ["/tournaments", "tournaments_viewed"],
  ["/training", "training_viewed"],
  ["/coach", "coach_viewed"],
  ["/leaderboard", "leaderboard_viewed"],
  ["/contests", "contests_viewed"],
  ["/live", "live_viewed"],
  ["/ratings", "ratings_viewed"],
  ["/wrapup", "wrapup_viewed"],
  ["/wrapped", "wrapped_viewed"],
  ["/forms", "forms_viewed"],
  ["/todo", "todo_viewed"],
  ["/shop", "shop_viewed"],
  ["/stalk", "stalk_viewed"],
  ["/gifts", "gifts_viewed"],
  ["/contest-mode", "contest_mode_viewed"],
  ["/notifications", "notifications_viewed"],
  ["/help", "help_viewed"],
  ["/u", "profile_viewed"],
];

/**
 * Map a newly verified user's navigation path to a canonical "first post-onboarding action" name.
 * Returns null for onboarding/utility routes (`/`, `/me`, `/login`, `/auth/*`, `/invite/*`, `/link/*`, `/privacy`).
 */
export function classifyPostOnboardingPath(pathname: string): string | null {
  const clean = sanitizePostHogPath(pathname);
  if (!clean || clean === "/") return null;
  for (const [prefix, action] of POST_ONBOARDING_PREFIXES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) return action;
  }
  return null;
}
