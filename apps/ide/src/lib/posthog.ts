// Re-export shared PostHog config and proxy URL helpers from `@pxl/analytics/config`.
export {
  DEFAULT_POSTHOG_HOST,
  isAnalyticsEnabled,
  posthogHosts,
  readPostHogConfig,
  resolvePostHogProxyTarget,
  type PostHogConfig,
  type PostHogHosts,
} from "@pxl/analytics/config";
