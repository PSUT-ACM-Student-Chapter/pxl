import "server-only";
import { PostHog } from "posthog-node";
import { createPostHogServerClient } from "@pxl/analytics/server";
import { isDevSite } from "./env";
import { isLanContestProfile } from "./lan-profile";

const arenaPostHogServer = createPostHogServerClient({
  app: "arena",
  createClient: (apiKey, opts) => new PostHog(apiKey, opts),
  isDevEnvironment: () => process.env.NODE_ENV !== "production" || isDevSite(),
  isDisabled: () => isLanContestProfile(),
});

export const {
  isServerAnalyticsEnabled,
  isPostHogLocalEvalConfigured,
  evaluatePostHogFlagsLocally,
  trackServer,
} = arenaPostHogServer;
