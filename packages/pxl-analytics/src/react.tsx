"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  sanitizePostHogEventProperties,
  sanitizePostHogPath,
  type AnalyticsApp,
} from "./config";

const IDENTIFIED_UID_KEY_PREFIX = "pxl:ph:uid:";
const REGISTERED_FEATURES_KEY_PREFIX = "pxl:ph:reg-features:";
const EXPOSURE_SESSION_PREFIX = "pxl:ph:exp:";
const MAX_QUEUED_EVENTS = 25;

/** Minimal structural subset of `posthog-js` used by `PxlPostHogClient` (keeps `@pxl/analytics` zero-dep). */
export type PostHogJsLike = {
  init: (apiKey: string, config: Record<string, unknown>) => unknown;
  register: (properties: Record<string, unknown>) => void;
  unregister?: (property: string) => void;
  capture: (event: string, properties?: Record<string, unknown>) => unknown;
  identify: (distinctId: string, properties?: Record<string, unknown>) => void;
  reset: () => void;
  opt_out_capturing?: () => void;
  opt_in_capturing?: () => void;
  has_opted_out_capturing?: () => boolean;
  startSessionRecording?: () => void;
  stopSessionRecording?: () => void;
  featureFlags?: {
    overrideFeatureFlags?: (
      flags: false | { flags: Record<string, string | boolean> },
    ) => void;
  };
};

export type PxlExperimentExposure = {
  experimentKey: string;
  flagKey: string;
  variant: string;
  source: "arena" | "posthog";
};

export type PxlSuperProperties = Record<string, string | number | boolean | null>;
export type PxlEventProperties = Record<string, unknown>;

type QueuedEvent = {
  event: string;
  properties?: PxlEventProperties;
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
let capturingPaused = false;
let optedOutByPause = false;
let activeRedactPath: ((pathname: string) => string) | undefined;
let lastIdentifiedUid: string | null = null;
let lastIdentifySig: string | null = null;
let identityResolved = false;
let pendingIdentity: PendingIdentity | null = null;
let latestBaseSuperProps: PxlSuperProperties = {};
let latestExperimentSuperProps: Record<string, string> = {};
let latestBootstrappedFlags: Record<string, string> = {};
const dynamicSuperProps: PxlSuperProperties = {};
const memoryExposureDedup = new Map<string, string>();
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
  /** Optional path redactor applied to `$current_url`, `$pathname`, and `pathname` (e.g. `/r/[room]`). */
  redactPath?: (pathname: string) => string;
  /** Enable PostHog session recordings with all inputs + `[data-ph-mask]` masked (default true). */
  enableSessionRecording?: boolean;
  /** Mask all text nodes in autocapture & session replays (`mask_all_text: true`, `maskTextSelector: "*"`). */
  maskAllText?: boolean;
  /** Honor browser Do Not Track (`respect_dnt: true`). */
  respectDnt?: boolean;
  /** Defer initial `posthog-js` bundle load until browser idle (`requestIdleCallback` / 400ms fallback). */
  idleBoot?: boolean;
  /** Pause capturing & session recording (e.g. test accounts or sensitive admin/proctor routes). */
  paused?: boolean;
  /** Disable client-side feature flag polling (`/ingest/flags/`) on apps that don't use client flags. */
  disableFeatureFlags?: boolean;
  /** Disable PostHog surveys script fetching (default true). */
  disableSurveys?: boolean;
  /** Delay initial `$pageview` capture until the first `identifyPxlUser(...)` call resolves (prevents shared-PC profile merging). */
  waitForIdentity?: boolean;
  /** App-level super-properties registered on every event (e.g. `signed_in`, `is_verified`). */
  superProperties?: PxlSuperProperties;
  /** SSR-resolved experiment variants passed to `posthog.init({ bootstrap })` and synced across navigations. */
  bootstrappedFlags?: Record<string, string>;
  /** `$feature/<flagKey>: variant` super-properties tracked and cleaned up when flags change. */
  experimentSuperProperties?: Record<string, string>;
  /** Active enrolled experiment exposures recorded once per session via `$feature_flag_called`. */
  experimentExposures?: PxlExperimentExposure[];
  /** Optional opaque viewer ID used to scope per-session experiment exposure dedup. */
  exposureScopeId?: string | null;
  /** Optional callback fired on each active pageview with the sanitized pathname. */
  onPageview?: (cleanPath: string) => void;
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

function readStoredFeatureKeys(app: AnalyticsApp): string[] {
  try {
    const raw = window.localStorage.getItem(`${REGISTERED_FEATURES_KEY_PREFIX}${app}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function writeStoredFeatureKeys(app: AnalyticsApp, keys: string[]): void {
  try {
    const storageKey = `${REGISTERED_FEATURES_KEY_PREFIX}${app}`;
    if (keys.length === 0) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify(keys));
  } catch {
    // Ignore restricted storage errors.
  }
}

function syncSuperPropertiesAndFlags(ph: PostHogJsLike, app: AnalyticsApp): void {
  const prevKeys = readStoredFeatureKeys(app);
  const nextKeys = Object.keys(latestExperimentSuperProps);
  const nextKeySet = new Set(nextKeys);
  for (const prevKey of prevKeys) {
    if (!nextKeySet.has(prevKey)) {
      ph.unregister?.(prevKey);
    }
  }
  ph.register({
    app,
    ...dynamicSuperProps,
    ...latestBaseSuperProps,
    ...latestExperimentSuperProps,
  });
  writeStoredFeatureKeys(app, nextKeys);

  try {
    if (Object.keys(latestBootstrappedFlags).length > 0) {
      ph.featureFlags?.overrideFeatureFlags?.({ flags: latestBootstrappedFlags });
    } else if (prevKeys.length > 0) {
      ph.featureFlags?.overrideFeatureFlags?.(false);
    }
  } catch {
    // Ignore if featureFlags API is unavailable in a stubbed client.
  }
}

function emitExperimentExposures(
  ph: PostHogJsLike,
  exposures: PxlExperimentExposure[] | undefined,
  scopeId: string | null | undefined,
): void {
  if (!exposures || exposures.length === 0 || capturingPaused || ph.has_opted_out_capturing?.()) return;
  const scope = scopeId ?? lastIdentifiedUid ?? "anon";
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

function applyIdentityToClient(ph: PostHogJsLike, app: AnalyticsApp, next: PendingIdentity): void {
  if (typeof window === "undefined") return;
  const storageKey = `${IDENTIFIED_UID_KEY_PREFIX}${app}`;
  const prevUid = readStoredUid(storageKey);
  if (next.userId) {
    if (prevUid && prevUid !== next.userId) {
      ph.reset();
      lastIdentifiedUid = null;
      lastIdentifySig = null;
      syncSuperPropertiesAndFlags(ph, app);
    }
    const sig = JSON.stringify([next.userId, next.properties ?? null]);
    if (lastIdentifiedUid !== next.userId || lastIdentifySig !== sig) {
      ph.identify(next.userId, next.properties);
      lastIdentifiedUid = next.userId;
      lastIdentifySig = sig;
    }
    writeStoredUid(storageKey, next.userId);
  } else if (prevUid || lastIdentifiedUid) {
    // Reset on logout/unauthenticated session so shared lab PCs never merge student profiles.
    ph.reset();
    lastIdentifiedUid = null;
    lastIdentifySig = null;
    syncSuperPropertiesAndFlags(ph, app);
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
    maskAllText = false,
    respectDnt = false,
    disableFeatureFlags = false,
    disableSurveys = true,
  } = props;
  activeApp = app;
  analyticsMounted = true;
  if (!clientPromise) {
    const initialBootstrapped = { ...latestBootstrappedFlags };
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
          ...(maskAllText ? { mask_all_text: true } : {}),
          ...(respectDnt ? { respect_dnt: true } : {}),
          disable_session_recording: !enableSessionRecording,
          disable_surveys: disableSurveys,
          ...(disableFeatureFlags ? { advanced_disable_feature_flags: true } : {}),
          ...(Object.keys(initialBootstrapped).length > 0
            ? { bootstrap: { featureFlags: initialBootstrapped } }
            : {}),
          persistence: "localStorage",
          person_profiles: "identified_only",
          property_denylist: ["$ip"],
          ...(enableSessionRecording
            ? {
                session_recording: {
                  maskAllInputs: true,
                  maskTextSelector: maskAllText ? "*" : "[data-ph-mask], .ph-mask",
                },
              }
            : {}),
          before_send: (event: { properties?: Record<string, unknown> } | null) => {
            if (!event) return null;
            if (event.properties) {
              sanitizePostHogEventProperties(event.properties, urlSanitization, activeRedactPath);
            }
            return event;
          },
        });
        loadedClient = posthog;
        if (capturingPaused) {
          if (!posthog.has_opted_out_capturing?.()) {
            optedOutByPause = true;
            posthog.opt_out_capturing?.();
          }
          posthog.stopSessionRecording?.();
          pendingQueue.length = 0;
          return posthog;
        }
        // Apply identity before registering super-properties & draining pendingQueue so
        // ph.reset() on account switch never clears super-properties.
        if (pendingIdentity) {
          const toApply = pendingIdentity;
          pendingIdentity = null;
          applyIdentityToClient(posthog, app, toApply);
        }
        syncSuperPropertiesAndFlags(posthog, app);
        if (posthog.has_opted_out_capturing?.()) {
          // Respect browser DNT / explicit opt-out — drop buffered events instead of capturing.
          pendingQueue.length = 0;
        } else {
          while (pendingQueue.length > 0) {
            const queued = pendingQueue.shift();
            if (queued) posthog.capture(queued.event, queued.properties);
          }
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

/**
 * Register privacy-safe super-properties (e.g. `theme_preference`, `resolved_theme`,
 * `viewport_bucket`, `reduced_motion`, `active_look`, `ide_theme`, `vim_mode`).
 * Safely buffers calls made before `posthog-js` finishes lazy-loading — zero extra network calls.
 */
export function registerPxlSuperProperties(properties: PxlSuperProperties): void {
  if (typeof window === "undefined") return;
  let changed = false;
  for (const [key, value] of Object.entries(properties)) {
    if (dynamicSuperProps[key] !== value) {
      dynamicSuperProps[key] = value;
      changed = true;
    }
  }
  if (!changed) return;
  if (loadedClient && !capturingPaused) {
    loadedClient.register(properties);
  }
}

/** Fire a named PXL interaction event (queues briefly during idle boot; no-op when paused or unconfigured). */
export function capturePxlEvent(
  event: string,
  properties?: PxlEventProperties,
): void {
  if (typeof window === "undefined" || capturingPaused) return;
  if (loadedClient) {
    if (!loadedClient.has_opted_out_capturing?.()) {
      loadedClient.capture(event, properties);
    }
    return;
  }
  if (analyticsMounted && pendingQueue.length < MAX_QUEUED_EVENTS) {
    pendingQueue.push({ event, properties });
  }
}

/**
 * Sync a non-PII opaque PXL user UUID so cross-app funnels join on the same `distinct_id`,
 * resetting cleanly on logout or account switch for shared lab PCs.
 * Safely buffers calls made before `PxlPostHogClient` finishes lazy-loading `posthog-js`.
 */
export function identifyPxlUser(
  userId: string | null | undefined,
  properties?: IdentityProps,
): void {
  if (typeof window === "undefined") return;
  const next: PendingIdentity = { userId: userId ?? null, properties };
  const firstResolution = !identityResolved;
  identityResolved = true;

  if (loadedClient && activeApp) {
    pendingIdentity = null;
    if (!capturingPaused) {
      applyIdentityToClient(loadedClient, activeApp, next);
    } else {
      pendingIdentity = next;
    }
  } else {
    pendingIdentity = next;
    if (clientPromise && !capturingPaused) {
      void clientPromise.then((ph) => {
        if (!ph || !activeApp || !pendingIdentity || capturingPaused) return;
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
    redactPath,
    enableSessionRecording = true,
    maskAllText = false,
    respectDnt = false,
    idleBoot = false,
    paused = false,
    disableFeatureFlags = false,
    disableSurveys = true,
    waitForIdentity = false,
    superProperties,
    bootstrappedFlags,
    experimentSuperProperties,
    experimentExposures,
    exposureScopeId,
    onPageview,
  } = props;
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = urlSanitization === "strip_query_and_hash" ? "" : searchParams.toString();
  const lastUrl = useRef<string | null>(null);
  const loadPostHogRef = useRef(loadPostHog);
  loadPostHogRef.current = loadPostHog;
  const onPageviewRef = useRef(onPageview);
  onPageviewRef.current = onPageview;
  const redactPathRef = useRef(redactPath);
  redactPathRef.current = redactPath;
  const [identityReady, setIdentityReady] = useState(!waitForIdentity || identityResolved);

  const superSig = JSON.stringify([
    superProperties ?? null,
    bootstrappedFlags ?? null,
    experimentSuperProperties ?? null,
    experimentExposures ?? null,
    exposureScopeId ?? null,
  ]);

  useEffect(() => {
    analyticsMounted = true;
    return () => {
      analyticsMounted = false;
    };
  }, []);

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

  // Lifecycle, pause/resume, super-properties & experiment exposure sync
  useEffect(() => {
    activeApp = app;
    analyticsMounted = true;
    capturingPaused = paused;
    activeRedactPath = redactPathRef.current;
    latestBaseSuperProps = superProperties ?? {};
    latestExperimentSuperProps = experimentSuperProperties ?? {};
    latestBootstrappedFlags = bootstrappedFlags ?? {};

    if (paused) {
      lastUrl.current = null;
      pendingQueue.length = 0;
      if (loadedClient) {
        if (!loadedClient.has_opted_out_capturing?.()) {
          optedOutByPause = true;
          loadedClient.opt_out_capturing?.();
        }
        loadedClient.stopSessionRecording?.();
      }
      return;
    }

    const syncLoadedClient = (ph: PostHogJsLike) => {
      if (optedOutByPause) {
        optedOutByPause = false;
        ph.opt_in_capturing?.();
        if (enableSessionRecording) ph.startSessionRecording?.();
      }
      if (pendingIdentity) {
        const toApply = pendingIdentity;
        pendingIdentity = null;
        applyIdentityToClient(ph, app, toApply);
      }
      syncSuperPropertiesAndFlags(ph, app);
      emitExperimentExposures(ph, experimentExposures, exposureScopeId);
    };

    // Resume synchronously when PostHog is already loaded so same-commit pageview / mount
    // effects are never dropped after navigating away from `/admin` or `/contest-mode`.
    if (loadedClient) {
      syncLoadedClient(loadedClient);
      return;
    }

    let cancelled = false;
    const boot = () => {
      if (cancelled || capturingPaused) return;
      void getClient({
        app,
        apiKey,
        uiHost,
        loadPostHog: loadPostHogRef.current,
        urlSanitization,
        enableSessionRecording,
        maskAllText,
        respectDnt,
        disableFeatureFlags,
        disableSurveys,
      }).then((ph) => {
        if (cancelled || !ph || capturingPaused) return;
        syncLoadedClient(ph);
      });
    };

    if (!idleBoot) {
      boot();
      return () => {
        cancelled = true;
      };
    }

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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `superSig` stably tracks serialized super/experiment props
  }, [
    app,
    apiKey,
    uiHost,
    urlSanitization,
    enableSessionRecording,
    maskAllText,
    respectDnt,
    idleBoot,
    paused,
    disableFeatureFlags,
    disableSurveys,
    superSig,
  ]);

  // Pageview tracking
  useEffect(() => {
    if (paused || !pathname || !identityReady) return;
    const basePath =
      urlSanitization === "strip_query_and_hash"
        ? (sanitizePostHogPath(pathname) ?? "/")
        : pathname;
    const cleanPath = redactPathRef.current ? redactPathRef.current(basePath) : basePath;
    const url = `${window.location.origin}${cleanPath}${search ? `?${search}` : ""}`;
    if (lastUrl.current !== url) {
      lastUrl.current = url;
      capturePxlEvent("$pageview", { $current_url: url, pathname: cleanPath });
    }
    onPageviewRef.current?.(cleanPath);
  }, [paused, pathname, search, urlSanitization, identityReady]);

  return null;
}

/**
 * Shared client-side PostHog bootstrap for PXL apps (Arena, IDE, Site, staff-only portals).
 * Routes strictly through same-origin `/ingest`, scrubs URLs/`$set`/`$set_once`, denies `$ip`,
 * and masks all inputs/sensitive regions in session replays.
 */
export function PxlPostHogClient(props: PxlPostHogClientProps) {
  if (!props.apiKey) return null;
  return (
    <Suspense fallback={null}>
      <PageviewTracker {...props} />
    </Suspense>
  );
}
