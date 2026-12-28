"use client";

import { capturePxlEvent, identifyPxlUser, PxlPostHogClient } from "@pxl/analytics/react";

type Props = {
  apiKey: string;
  uiHost: string;
};

const loadPostHog = () => import("posthog-js").then((m) => m.default);

/** Fire a named IDE interaction event (no-op when analytics is not configured). */
export function captureIdeEvent(event: string, properties?: Record<string, string | number | boolean>) {
  capturePxlEvent(event, properties);
}

/** Sync the signed-in Arena opaque user UUID so Arena -> IDE funnels connect without any PII. */
export function identifyIdeUser(userId: string | null | undefined) {
  identifyPxlUser(userId);
}

/**
 * Privacy-preserving PostHog analytics for PXL IDE powered by `@pxl/analytics/react`:
 * Waits for initial Arena auth resolution before firing `$pageview` so shared lab PCs never merge profiles,
 * and scrubs `#hash` fragments so shared source code is never captured.
 */
export function PostHogAnalytics({ apiKey, uiHost }: Props) {
  return (
    <PxlPostHogClient
      app="ide"
      apiKey={apiKey}
      uiHost={uiHost}
      loadPostHog={loadPostHog}
      urlSanitization="strip_hash"
      enableSessionRecording={true}
      disableFeatureFlags={true}
      disableSurveys={true}
      waitForIdentity={true}
    />
  );
}
