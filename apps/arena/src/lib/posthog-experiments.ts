import "server-only";
import type { ExperimentConfig, ExperimentDefinition } from "@pxl/experiments";
import {
  getPostHogExperimentSyncConfig,
  listPostHogExperimentsWithConfig,
  syncExperimentToPostHogWithConfig,
  type ExistingPostHogExperiment,
  type PostHogExperimentSyncConfig,
  type PostHogExperimentSyncResult,
} from "./posthog-experiments-payload";

export {
  getPostHogExperimentSyncConfig,
  type ExistingPostHogExperiment,
  type PostHogExperimentSyncConfig,
  type PostHogExperimentSyncResult,
};

/** Fetch existing PostHog experiments once so batch sync avoids repeated list calls. */
export async function listPostHogExperiments(): Promise<
  { ok: true; experiments: ExistingPostHogExperiment[] } | { ok: false; error: string }
> {
  return listPostHogExperimentsWithConfig(getPostHogExperimentSyncConfig());
}

/**
 * Create or update an experiment (and its linked feature flag) in PostHog Cloud/self-hosted.
 * Idempotent: matches by `feature_flag_key` so re-syncing updates splits & lifecycle cleanly.
 */
export async function syncExperimentToPostHog(
  def: ExperimentDefinition,
  expConfig: ExperimentConfig,
  opts: { existingExperiments?: readonly ExistingPostHogExperiment[] } = {},
): Promise<PostHogExperimentSyncResult> {
  return syncExperimentToPostHogWithConfig(getPostHogExperimentSyncConfig(), def, expConfig, opts);
}
