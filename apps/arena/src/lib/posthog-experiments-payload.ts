// Re-export pure PostHog Experiment sync helpers from @pxl/analytics so Arena callers and unit tests share one source of truth.
export {
  MAX_POSTHOG_RESPONSE_BYTES,
  readBoundedResponseText,
  type BoundedBodyReadResult,
} from "@pxl/analytics/config";

export {
  buildPostHogExperimentPayload,
  buildPostHogVariants,
  findMatchingPostHogExperiment,
  getPostHogExperimentSyncConfig,
  listPostHogExperimentsWithConfig,
  postHogExperimentUrl,
  syncExperimentToPostHogWithConfig,
  type ExistingPostHogExperiment,
  type PostHogExperimentPayload,
  type PostHogExperimentSyncConfig,
  type PostHogExperimentSyncResult,
  type PostHogVariantSpec,
} from "@pxl/analytics/experiments-sync";
