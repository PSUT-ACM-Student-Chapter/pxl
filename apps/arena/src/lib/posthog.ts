// Arena PostHog configuration and domain-specific helpers.
// Core PostHog host, proxy, and URL sanitization helpers live in `@pxl/analytics/config`.

import { sanitizePostHogPath } from "@pxl/analytics/config";

export {
  DEFAULT_POSTHOG_HOST,
  isAnalyticsEnabled,
  posthogHosts,
  readPostHogConfig,
  resolvePostHogProxyTarget,
  sanitizePostHogPath,
  sanitizePostHogUrl,
  type PostHogConfig,
  type PostHogHosts,
} from "@pxl/analytics/config";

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
