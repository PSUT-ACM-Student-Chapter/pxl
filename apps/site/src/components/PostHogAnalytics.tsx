"use client";

import { PxlPostHogClient } from "@pxl/analytics/react";

type Props = {
  apiKey: string;
  uiHost: string;
};

const loadPostHog = () => import("posthog-js").then((m) => m.default);

/**
 * Privacy-first PostHog analytics for psutacm.com powered by `@pxl/analytics/react`.
 * Disables session recording, feature-flag polling, and surveys so static marketing visits stay lightweight.
 */
export function PostHogAnalytics({ apiKey, uiHost }: Props) {
  return (
    <PxlPostHogClient
      app="site"
      apiKey={apiKey}
      uiHost={uiHost}
      loadPostHog={loadPostHog}
      urlSanitization="strip_query_and_hash"
      enableSessionRecording={false}
      disableFeatureFlags={true}
      disableSurveys={true}
    />
  );
}
