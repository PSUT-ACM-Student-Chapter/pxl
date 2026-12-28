"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { sanitizePostHogEventProperties, type AnalyticsApp } from "./config";

const IDENTIFIED_UID_KEY_PREFIX = "pxl:ph:uid:";
const MAX_QUEUED_EVENTS = 25;

/** Minimal structural subset of `posthog-js` used by `PxlPostHogClient` (keeps `@pxl/analytics` zero-dep). */
export type PostHogJsLike = {
  init: (apiKey: string, config: Record<string, unknown>) => unknown;
  register: (properties: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => unknown;
  identify: (distinctId: string, properties?: Record<string, unknown>) => void;
  reset: () => void;
};

type QueuedEvent = {
  event: string;
  properties?: Record<string, unknown>;
};

type IdentityProps = Record<string, string | number | boolean | string[] | null>;
type PendingIdentity = {
  userId: string | null;
  properties?: IdentityProps;
};

let clientPromise: Promise<PostHogJsLike | null> | null = null;
let loadedClient: PostHogJsLike | null = null;
let activeApp: AnalyticsApp | null = null;
let analyticsMounted = false;
let lastIdentifiedUid: string | null = null;
let identityResolved = false;
let pendingIdentity: PendingIdentity | null = null;
const identityListeners = new Set<() => void>();
const pendingQueue: QueuedEvent[] = [];

export type PxlPostHogClientProps = {
  app: AnalyticsApp;
  apiKey: string;
  uiHost: string;
  /** Host-app dynamic loader for `posthog-js` so Next.js/Turbopack resolves from the app's own `node_modules`. */
  loadPostHog: () => Promise<PostHogJsLike>;
  /** Strip `#hash` (default) or full query+hash (`"strip_query_and_hash"`) from captured URLs. */
  urlSanitization?: "strip_hash" | "strip_query_and_hash";
  /** Enable PostHog session recordings with all inputs + `[data-ph-mask]` masked (default true). */
  enableSessionRecording?: boolean;
  /** Disable client-side feature flag polling (`/ingest/flags/`) on apps that don't use client flags. */
  disableFeatureFlags?: boolean;
  /** Disable PostHog surveys script fetching (default true). */
  disableSurveys?: boolean;
  /** Delay initial `$pageview` capture until the first `identifyPxlUser(...)` call resolves (prevents shared-PC profile merging). */
  waitForIdentity?: boolean;
};

function readStoredUid(storageKey: string): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function writeStoredUid(storageKey: string, value: string | null): void {
  try {
    if (value) window.localStorage.setItem(storageKey, value);
    else window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore restricted storage errors — never block `ph.identify()` / `ph.reset()`.
  }
}

function applyIdentityToClient(ph: PostHogJsLike, app: AnalyticsApp, next: PendingIdentity) {
  if (typeof window === "undefined") return;
  const storageKey = `${IDENTIFIED_UID_KEY_PREFIX}${app}`;
  const prevUid = readStoredUid(storageKey);
  if (next.userId) {
    if (prevUid && prevUid !== next.userId) {
      ph.reset();
      ph.register({ app });
      lastIdentifiedUid = null;
    }
    if (lastIdentifiedUid !== next.userId) {
      ph.identify(next.userId, next.properties);
      lastIdentifiedUid = next.userId;
    }
    writeStoredUid(storageKey, next.userId);
  } else if (prevUid || lastIdentifiedUid) {
    // Reset on logout/unauthenticated session so shared lab PCs never merge student profiles.
    ph.reset();
    ph.register({ app });
    lastIdentifiedUid = null;
    writeStoredUid(storageKey, null);
  }
}

function getClient(props: PxlPostHogClientProps): Promise<PostHogJsLike | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const {
    app,
    apiKey,
    uiHost,
    loadPostHog,
    urlSanitization = "strip_hash",
    enableSessionRecording = true,
    disableFeatureFlags = false,
    disableSurveys = true,
  } = props;
  activeApp = app;
  analyticsMounted = true;
  if (!clientPromise) {
    clientPromise = loadPostHog()
      .then((posthog) => {
        posthog.init(apiKey, {
          api_host: "/ingest",
          ui_host: uiHost,
          autocapture: true,
          capture_pageview: false,
          capture_pageleave: true,
          capture_dead_clicks: true,
          capture_heatmaps: true,
          disable_capture_url_hashes: true,
          disable_session_recording: !enableSessionRecording,
          disable_surveys: disableSurveys,
          ...(disableFeatureFlags ? { advanced_disable_feature_flags: true } : {}),
          persistence: "localStorage",
          person_profiles: "identified_only",
          property_denylist: ["$ip"],
          ...(enableSessionRecording
            ? {
                session_recording: {
                  maskAllInputs: true,
                  maskTextSelector: "[data-ph-mask], .ph-mask",
                },
              }
            : {}),
          before_send: (event: { properties?: Record<string, unknown> } | null) => {
            if (event?.properties) {
              sanitizePostHogEventProperties(event.properties, urlSanitization);
            }
            return event;
          },
        });
        posthog.register({ app });
        if (pendingIdentity) {
          const toApply = pendingIdentity;
          pendingIdentity = null;
          applyIdentityToClient(posthog, app, toApply);
        }
        loadedClient = posthog;
        while (pendingQueue.length > 0) {
          const queued = pendingQueue.shift();
          if (queued) posthog.capture(queued.event, queued.properties);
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

/** Fire a named PXL interaction event (no-op when analytics is not configured). */
export function capturePxlEvent(
  event: string,
  properties?: Record<string, string | number | boolean | null | undefined>,
) {
  if (typeof window === "undefined") return;
  if (loadedClient) {
    loadedClient.capture(event, properties);
    return;
  }
  if (analyticsMounted && pendingQueue.length < MAX_QUEUED_EVENTS) {
    pendingQueue.push({ event, properties });
  }
}

/**
 * Sync a non-PII opaque PXL user UUID (e.g. Arena user ID in IDE) so cross-app funnels
 * join on the same `distinct_id`, resetting cleanly on logout or account switch for shared lab PCs.
 * Safely buffers calls made before `PxlPostHogClient` finishes lazy-loading `posthog-js`.
 */
export function identifyPxlUser(
  userId: string | null | undefined,
  properties?: IdentityProps,
) {
  if (typeof window === "undefined") return;
  const next: PendingIdentity = { userId: userId ?? null, properties };
  const firstResolution = !identityResolved;
  identityResolved = true;

  if (loadedClient && activeApp) {
    pendingIdentity = null;
    applyIdentityToClient(loadedClient, activeApp, next);
  } else {
    pendingIdentity = next;
    if (clientPromise) {
      void clientPromise.then((ph) => {
        if (!ph || !activeApp || !pendingIdentity) return;
        const toApply = pendingIdentity;
        pendingIdentity = null;
        applyIdentityToClient(ph, activeApp, toApply);
      });
    }
  }

  if (firstResolution) {
    for (const listener of identityListeners) listener();
    identityListeners.clear();
  }
}

function PageviewTracker(props: PxlPostHogClientProps) {
  const {
    app,
    apiKey,
    uiHost,
    loadPostHog,
    urlSanitization = "strip_hash",
    enableSessionRecording = true,
    disableFeatureFlags = false,
    disableSurveys = true,
    waitForIdentity = false,
  } = props;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = urlSanitization === "strip_query_and_hash" ? "" : searchParams.toString();
  const lastUrl = useRef<string | null>(null);
  const loadPostHogRef = useRef(loadPostHog);
  loadPostHogRef.current = loadPostHog;
  const [identityReady, setIdentityReady] = useState(!waitForIdentity || identityResolved);

  useEffect(() => {
    if (!waitForIdentity || identityReady) return;
    if (identityResolved) {
      setIdentityReady(true);
      return;
    }
    const onResolved = () => setIdentityReady(true);
    identityListeners.add(onResolved);
    return () => {
      identityListeners.delete(onResolved);
    };
  }, [waitForIdentity, identityReady]);

  useEffect(() => {
    if (!pathname || !identityReady) return;
    let cancelled = false;
    void getClient({
      app,
      apiKey,
      uiHost,
      loadPostHog: loadPostHogRef.current,
      urlSanitization,
      enableSessionRecording,
      disableFeatureFlags,
      disableSurveys,
    }).then((ph) => {
      if (cancelled || !ph) return;
      const url = `${window.location.origin}${pathname}${search ? `?${search}` : ""}`;
      if (lastUrl.current === url) return;
      lastUrl.current = url;
      ph.capture("$pageview", { $current_url: url });
    });
    return () => {
      cancelled = true;
    };
  }, [
    app,
    apiKey,
    uiHost,
    urlSanitization,
    enableSessionRecording,
    disableFeatureFlags,
    disableSurveys,
    pathname,
    search,
    identityReady,
  ]);

  return null;
}

/**
 * Shared client-side PostHog bootstrap for PXL apps (IDE, Site, staff-only portals).
 * Routes strictly through same-origin `/ingest`, strips `#hash` (and optionally query strings),
 * denies `$ip`, and masks all inputs/sensitive regions in session replays.
 */
export function PxlPostHogClient(props: PxlPostHogClientProps) {
  if (!props.apiKey) return null;
  return (
    <Suspense fallback={null}>
      <PageviewTracker {...props} />
    </Suspense>
  );
}
