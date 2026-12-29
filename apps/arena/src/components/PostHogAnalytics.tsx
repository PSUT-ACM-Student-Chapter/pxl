"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo } from "react";
import {
  normalizeThemePreference,
  resolveThemeMode,
  sanitizePostHogPath,
  viewportBucketForWidth,
} from "@pxl/analytics/config";
import {
  capturePxlEvent,
  identifyPxlUser,
  PxlPostHogClient,
  registerPxlSuperProperties,
  type PxlExperimentExposure,
  type PxlSuperProperties,
} from "@pxl/analytics/react";
import { classifyPostOnboardingPath } from "@/lib/posthog";

const FIRST_ACTION_PREFIX = "pxl:ph:first-action:";

const loadPostHog = () => import("posthog-js").then((m) => m.default);

export type PostHogViewer = {
  id: string;
  kind: string;
  batch: number | null;
  isVerified: boolean;
  hasDiscord: boolean;
  cfRatingTier: string;
  roles: string[];
  verifiedAtMs: number | null;
};

export type PostHogExperimentExposure = PxlExperimentExposure;

type Props = {
  apiKey: string;
  uiHost: string;
  signedIn: boolean;
  viewer?: PostHogViewer | null;
  /** SSR-resolved experiment variants passed to `posthog.init({ bootstrap })` for zero flicker. */
  bootstrappedFlags?: Record<string, string>;
  /** `$feature/<flagKey>: variant` super-properties registered on all PostHog events. */
  experimentSuperProperties?: Record<string, string>;
  /** Active enrolled experiment exposures to record once per session via `$feature_flag_called`. */
  experimentExposures?: PostHogExperimentExposure[];
  /** Skip tracking for committee QA / test accounts / preview overrides so they don't skew metrics. */
  disabled?: boolean;
};

function isSensitiveRoute(pathname: string | null): boolean {
  return Boolean(pathname && (pathname.startsWith("/admin") || pathname.startsWith("/contest-mode")));
}

function readArenaUiContext(): PxlSuperProperties {
  const root = document.documentElement;
  const pref = normalizeThemePreference(root.dataset.theme);
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  const resolved = resolveThemeMode(pref, prefersDark);
  const activeLook = root.dataset.look || "default";
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  return {
    theme_preference: pref,
    resolved_theme: resolved,
    active_look: activeLook,
    viewport_bucket: viewportBucketForWidth(window.innerWidth),
    reduced_motion: reducedMotion,
  };
}

/** Fire a named Arena interaction event (queues briefly during idle boot; no-op when paused/disabled). */
export function captureArenaEvent(event: string, properties?: Record<string, unknown>) {
  capturePxlEvent(event, properties);
}

function maybeTrackFirstPostOnboardingAction(viewer: PostHogViewer, cleanPath: string) {
  if (!viewer.isVerified || !viewer.verifiedAtMs) return;
  const action = classifyPostOnboardingPath(cleanPath);
  if (!action) return;
  const elapsedMs = Date.now() - viewer.verifiedAtMs;
  if (elapsedMs < 0 || elapsedMs > 30 * 86_400_000) return;

  const storageKey = `${FIRST_ACTION_PREFIX}${viewer.id}`;
  try {
    if (window.localStorage.getItem(storageKey)) return;
    window.localStorage.setItem(storageKey, action);
  } catch {
    return;
  }

  const elapsedSec = Math.max(0, Math.round(elapsedMs / 1000));
  captureArenaEvent("first_post_onboarding_action", {
    action,
    target_path: cleanPath,
    minutes_since_verified: Math.round(elapsedSec / 60),
    $set_once: {
      first_post_onboarding_action: action,
      first_post_onboarding_path: cleanPath,
      time_to_first_action_sec: elapsedSec,
    },
  });
}

/**
 * Privacy-safe PostHog analytics for PXL Arena backed by `@pxl/analytics/react`:
 * click/scroll heatmaps, dead clicks, navigation funnels, light/dark UI context,
 * opaque user-ID onboarding/retention tracking, and fully masked session replays.
 * Routed through `/ingest` so CSP stays tight and no session cookies leave the server.
 */
export function PostHogAnalytics({
  apiKey,
  uiHost,
  signedIn,
  viewer = null,
  bootstrappedFlags,
  experimentSuperProperties,
  experimentExposures,
  disabled = false,
}: Props) {
  const pathname = usePathname();
  const paused = disabled || isSensitiveRoute(pathname);

  // Sync opaque user identity + privacy-safe UI context into PostHog person properties.
  // Kept active on sensitive paused routes (`!disabled`) because `@pxl/analytics/react`
  // buffers identity & dynamic super-properties without sending anything while paused,
  // ensuring the very first resumed `$pageview` after leaving `/admin` has fresh state.
  useEffect(() => {
    if (!apiKey || disabled) return;
    const ui = readArenaUiContext();
    registerPxlSuperProperties(ui);
    if (viewer) {
      identifyPxlUser(viewer.id, {
        kind: viewer.kind,
        batch: viewer.batch,
        is_verified: viewer.isVerified,
        has_discord: viewer.hasDiscord,
        cf_rating_tier: viewer.cfRatingTier,
        roles: viewer.roles,
        theme_preference: ui.theme_preference,
        resolved_theme: ui.resolved_theme,
        active_look: ui.active_look,
        viewport_bucket: ui.viewport_bucket,
        reduced_motion: ui.reduced_motion,
      });
    } else {
      identifyPxlUser(null);
    }
  }, [apiKey, disabled, viewer]);

  // Keep UI super-properties fresh when theme, seasonal look, color-scheme, motion, or viewport changes.
  useEffect(() => {
    if (!apiKey || disabled) return;
    let resizeTimer: number | null = null;
    const syncUi = () => {
      registerPxlSuperProperties(readArenaUiContext());
    };
    const onResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(syncUi, 250);
    };
    const darkMq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const motionMq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    document.addEventListener("pxl:theme", syncUi);
    window.addEventListener("pxl:fx", syncUi);
    window.addEventListener("resize", onResize, { passive: true });
    darkMq?.addEventListener("change", syncUi);
    motionMq?.addEventListener("change", syncUi);
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      document.removeEventListener("pxl:theme", syncUi);
      window.removeEventListener("pxl:fx", syncUi);
      window.removeEventListener("resize", onResize);
      darkMq?.removeEventListener("change", syncUi);
      motionMq?.removeEventListener("change", syncUi);
    };
  }, [apiKey, disabled]);

  const superProperties = useMemo<PxlSuperProperties>(
    () => ({
      signed_in: signedIn,
      is_verified: Boolean(viewer?.isVerified),
    }),
    [signedIn, viewer?.isVerified],
  );

  const handlePageview = useCallback(
    (cleanPath: string) => {
      if (viewer?.isVerified) {
        maybeTrackFirstPostOnboardingAction(viewer, sanitizePostHogPath(cleanPath) ?? "/");
      }
    },
    [viewer],
  );

  if (!apiKey) return null;

  return (
    <PxlPostHogClient
      app="arena"
      apiKey={apiKey}
      uiHost={uiHost}
      loadPostHog={loadPostHog}
      urlSanitization="strip_query_and_hash"
      enableSessionRecording={true}
      maskAllText={true}
      respectDnt={true}
      idleBoot={true}
      paused={paused}
      superProperties={superProperties}
      bootstrappedFlags={bootstrappedFlags}
      experimentSuperProperties={experimentSuperProperties}
      experimentExposures={experimentExposures}
      exposureScopeId={viewer?.id ?? null}
      onPageview={handlePageview}
    />
  );
}
