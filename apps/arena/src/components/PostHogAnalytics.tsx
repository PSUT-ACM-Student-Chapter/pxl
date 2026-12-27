"use client";

import { usePathname } from "next/navigation";
import type { PostHog } from "posthog-js";
import { Suspense, useEffect, useRef } from "react";
import { classifyPostOnboardingPath, sanitizePostHogPath, sanitizePostHogUrl } from "@/lib/posthog";

const IDENTIFIED_UID_KEY = "pxl:ph:uid";
const FIRST_ACTION_PREFIX = "pxl:ph:first-action:";
const EXPOSURE_SESSION_PREFIX = "pxl:ph:exp:";
const REGISTERED_FEATURES_KEY = "pxl:ph:reg-features";
const MAX_QUEUED_EVENTS = 25;

let clientPromise: Promise<PostHog | null> | null = null;
let loadedClient: PostHog | null = null;
let activeFlag = false;
let latestViewer: PostHogViewer | null = null;
let latestSignedIn = false;
let latestSuperProps: Record<string, string> = {};
let latestBootstrappedFlags: Record<string, string> = {};
let lastIdentifySig: string | null = null;
const memoryExposureDedup = new Map<string, string>();
const pendingQueue: Array<{ event: string; properties?: Record<string, unknown> }> = [];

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

export type PostHogExperimentExposure = {
  experimentKey: string;
  flagKey: string;
  variant: string;
  source: "arena" | "posthog";
};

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

function readStoredFeatureKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(REGISTERED_FEATURES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function writeStoredFeatureKeys(keys: string[]) {
  try {
    if (keys.length === 0) {
      window.localStorage.removeItem(REGISTERED_FEATURES_KEY);
    } else {
      window.localStorage.setItem(REGISTERED_FEATURES_KEY, JSON.stringify(keys));
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function syncIdentity(ph: PostHog, viewer: PostHogViewer | null) {
  try {
    const prevUid = window.localStorage.getItem(IDENTIFIED_UID_KEY);
    if (viewer) {
      if (prevUid && prevUid !== viewer.id) {
        ph.reset();
        lastIdentifySig = null;
      }
      const props = {
        kind: viewer.kind,
        batch: viewer.batch,
        is_verified: viewer.isVerified,
        has_discord: viewer.hasDiscord,
        cf_rating_tier: viewer.cfRatingTier,
        roles: viewer.roles,
      };
      const sig = JSON.stringify([viewer.id, props]);
      if (sig !== lastIdentifySig) {
        ph.identify(viewer.id, props);
        lastIdentifySig = sig;
      }
      window.localStorage.setItem(IDENTIFIED_UID_KEY, viewer.id);
    } else if (prevUid) {
      // Reset on logout so shared lab/university browsers never merge student profiles.
      ph.reset();
      lastIdentifySig = null;
      window.localStorage.removeItem(IDENTIFIED_UID_KEY);
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function syncSuperPropertiesAndFlags(
  ph: PostHog,
  signedIn: boolean,
  viewer: PostHogViewer | null,
  superProps: Record<string, string>,
  bootstrappedFlags: Record<string, string>,
) {
  const prevKeys = readStoredFeatureKeys();
  const nextKeys = Object.keys(superProps);
  const nextKeySet = new Set(nextKeys);
  for (const prevKey of prevKeys) {
    if (!nextKeySet.has(prevKey)) {
      ph.unregister(prevKey);
    }
  }
  ph.register({
    app: "arena",
    signed_in: signedIn,
    is_verified: Boolean(viewer?.isVerified),
    ...superProps,
  });
  writeStoredFeatureKeys(nextKeys);

  // Keep PostHog client flags aligned with SSR-resolved Arena/PostHog variants across updates.
  try {
    if (Object.keys(bootstrappedFlags).length > 0) {
      ph.featureFlags?.overrideFeatureFlags({ flags: bootstrappedFlags });
    } else if (prevKeys.length > 0) {
      ph.featureFlags?.overrideFeatureFlags(false);
    }
  } catch {
    // Ignore if featureFlags API is unavailable in a stubbed client.
  }
}

function emitExperimentExposures(
  ph: PostHog,
  exposures: PostHogExperimentExposure[] | undefined,
  viewerId: string | null,
) {
  if (!exposures || exposures.length === 0 || ph.has_opted_out_capturing()) return;
  const scope = viewerId ?? "anon";
  for (const exp of exposures) {
    const storageKey = `${EXPOSURE_SESSION_PREFIX}${scope}:${exp.flagKey}`;
    if (memoryExposureDedup.get(storageKey) === exp.variant) continue;
    let alreadyLogged = false;
    try {
      alreadyLogged = window.sessionStorage.getItem(storageKey) === exp.variant;
      if (!alreadyLogged) window.sessionStorage.setItem(storageKey, exp.variant);
    } catch {
      // In-memory map still prevents duplicate emissions when sessionStorage is blocked.
    }
    memoryExposureDedup.set(storageKey, exp.variant);
    if (alreadyLogged) continue;

    ph.capture("$feature_flag_called", {
      $feature_flag: exp.flagKey,
      $feature_flag_response: exp.variant,
      experiment_key: exp.experimentKey,
      experiment_source: exp.source,
    });
  }
}

function getClient(
  apiKey: string,
  uiHost: string,
  bootstrappedFlags?: Record<string, string>,
): Promise<PostHog | null> {
  if (!clientPromise) {
    clientPromise = import("posthog-js")
      .then(({ default: posthog }) => {
        posthog.init(apiKey, {
          api_host: "/ingest",
          ui_host: uiHost,
          autocapture: true,
          capture_pageview: false,
          capture_pageleave: true,
          capture_dead_clicks: true,
          capture_heatmaps: true,
          mask_all_text: true,
          persistence: "localStorage",
          person_profiles: "identified_only",
          respect_dnt: true,
          property_denylist: ["$ip"],
          ...(bootstrappedFlags && Object.keys(bootstrappedFlags).length > 0
            ? { bootstrap: { featureFlags: bootstrappedFlags } }
            : {}),
          session_recording: {
            maskAllInputs: true,
            maskTextSelector: "*",
          },
          before_send: (event) => {
            if (!event) return null;
            const props = event.properties;
            if (props) {
              if (typeof props.$current_url === "string") {
                props.$current_url = sanitizePostHogUrl(props.$current_url) ?? props.$current_url;
              }
              if (typeof props.$referrer === "string") {
                props.$referrer = sanitizePostHogUrl(props.$referrer) ?? props.$referrer;
              }
              if (typeof props.$pathname === "string") {
                props.$pathname = sanitizePostHogPath(props.$pathname) ?? props.$pathname;
              }
            }
            return event;
          },
        });
        loadedClient = posthog;
        if (!activeFlag) {
          posthog.opt_out_capturing();
          posthog.stopSessionRecording();
          pendingQueue.length = 0;
          return posthog;
        }
        // Always sync identity first (ph.reset() clears super-properties), then register
        // super-properties BEFORE draining pendingQueue so initial $pageview carries `$feature/*`.
        syncIdentity(posthog, latestViewer);
        syncSuperPropertiesAndFlags(
          posthog,
          latestSignedIn,
          latestViewer,
          latestSuperProps,
          latestBootstrappedFlags,
        );
        while (pendingQueue.length > 0) {
          const item = pendingQueue.shift();
          if (item) posthog.capture(item.event, item.properties);
        }
        return posthog;
      })
      .catch(() => {
        clientPromise = null;
        return null;
      });
  }
  return clientPromise;
}

/** Fire a named Arena interaction event (queues briefly during idle boot; no-op when disabled/opted out). */
export function captureArenaEvent(event: string, properties?: Record<string, unknown>) {
  if (typeof window === "undefined" || !activeFlag) return;
  if (loadedClient) {
    if (!loadedClient.has_opted_out_capturing()) loadedClient.capture(event, properties);
    return;
  }
  if (pendingQueue.length < MAX_QUEUED_EVENTS) {
    pendingQueue.push({ event, properties });
  }
}

function maybeTrackFirstPostOnboardingAction(viewer: PostHogViewer, pathname: string) {
  if (!activeFlag || !viewer.isVerified || !viewer.verifiedAtMs) return;
  const action = classifyPostOnboardingPath(pathname);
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

  const cleanPath = sanitizePostHogPath(pathname) ?? "/";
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

function Tracker({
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
  const lastPath = useRef<string | null>(null);
  const paused = disabled || isSensitiveRoute(pathname);
  const expSig = JSON.stringify([bootstrappedFlags ?? null, experimentSuperProperties ?? null, experimentExposures ?? null]);

  useEffect(() => {
    latestViewer = viewer;
    latestSignedIn = signedIn;
    latestSuperProps = experimentSuperProperties ?? {};
    latestBootstrappedFlags = bootstrappedFlags ?? {};
    activeFlag = !paused;
    if (paused) {
      pendingQueue.length = 0;
      if (loadedClient) {
        loadedClient.opt_out_capturing();
        loadedClient.stopSessionRecording();
      }
      return;
    }

    let cancelled = false;
    const boot = () => {
      if (cancelled) return;
      void getClient(apiKey, uiHost, latestBootstrappedFlags).then((ph) => {
        if (cancelled || !ph || !activeFlag) return;
        if (ph.has_opted_out_capturing()) {
          ph.opt_in_capturing();
          ph.startSessionRecording();
        }
        syncIdentity(ph, latestViewer);
        syncSuperPropertiesAndFlags(
          ph,
          latestSignedIn,
          latestViewer,
          latestSuperProps,
          latestBootstrappedFlags,
        );
        emitExperimentExposures(ph, experimentExposures, latestViewer?.id ?? null);
      });
    };

    if (loadedClient) {
      boot();
    } else {
      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof w.requestIdleCallback === "function") {
        const id = w.requestIdleCallback(boot, { timeout: 1500 });
        return () => {
          cancelled = true;
          w.cancelIdleCallback?.(id);
        };
      }
      const timer = window.setTimeout(boot, 400);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `expSig` stably tracks serialized experiment props
  }, [apiKey, uiHost, signedIn, viewer, paused, expSig]);

  useEffect(() => {
    if (paused || !pathname) return;
    const clean = sanitizePostHogPath(pathname) ?? "/";
    if (lastPath.current !== clean) {
      lastPath.current = clean;
      captureArenaEvent("$pageview", { $current_url: `${window.location.origin}${clean}`, pathname: clean });
    }
    if (viewer?.isVerified) {
      maybeTrackFirstPostOnboardingAction(viewer, clean);
    }
  }, [paused, pathname, viewer]);

  return null;
}

/**
 * Privacy-safe PostHog analytics for PXL Arena: click/scroll heatmaps, dead clicks,
 * navigation funnels, opaque user-ID onboarding/retention tracking, and fully masked
 * session replays. Routed through `/ingest` so CSP stays tight and no session cookies leave the server.
 */
export function PostHogAnalytics(props: Props) {
  if (!props.apiKey) return null;
  return (
    <Suspense fallback={null}>
      <Tracker {...props} />
    </Suspense>
  );
}
