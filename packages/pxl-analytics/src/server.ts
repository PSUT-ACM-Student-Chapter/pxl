// Shared server-side PostHog capture + local feature-flag evaluation factory (`posthog-node`).
// Host apps inject their `PostHog` constructor so Next.js/Turbopack resolves `posthog-node` from the app's own `node_modules`.

import { readPostHogConfig, type AnalyticsApp } from "./config";

const LOCAL_EVAL_TIMEOUT_MS = 120;
const LOCAL_EVAL_CIRCUIT_COOLDOWN_MS = 30_000;

export type PostHogNodeClientLike = {
  getAllFlags: (
    distinctId: string,
    options?: {
      personProperties?: Record<string, string>;
      onlyEvaluateLocally?: boolean;
      flagKeys?: string[];
    },
  ) => Promise<Record<string, string | boolean>>;
  capture: (message: {
    distinctId: string;
    event: string;
    properties?: Record<string, unknown>;
    timestamp?: Date;
  }) => void;
};

export type PostHogNodeClientFactory = (
  apiKey: string,
  options: {
    host: string;
    personalApiKey?: string;
    featureFlagsPollingInterval?: number;
    flushAt: number;
    flushInterval: number;
    requestTimeout: number;
  },
) => PostHogNodeClientLike;

type GlobalPostHogState = {
  clients?: Map<string, { client: PostHogNodeClientLike; localEval: boolean; failedAt: number }>;
};

const globalForPostHog = globalThis as unknown as GlobalPostHogState;

function getRegistry() {
  if (!globalForPostHog.clients) {
    globalForPostHog.clients = new Map();
  }
  return globalForPostHog.clients;
}

export type ServerAnalyticsOptions = {
  app: AnalyticsApp;
  createClient: PostHogNodeClientFactory;
  isDevEnvironment?: () => boolean;
  /** Hard kill switch (e.g. air-gapped LAN contest profile) that cannot be overridden by `POSTHOG_ALLOW_DEV=1`. */
  isDisabled?: () => boolean;
};

export type TrackServerOptions = {
  isTestAccount?: boolean;
  app?: AnalyticsApp;
  timestamp?: Date;
  $set?: Record<string, unknown>;
  $setOnce?: Record<string, unknown>;
};

function readPersonalApiKey(): string | undefined {
  const key = process.env.POSTHOG_PERSONAL_API_KEY?.trim();
  return key && key.length >= 16 ? key : undefined;
}

/**
 * Create a singleton server-side PostHog helper for a PXL app.
 * Automatically disables capture in dev unless `POSTHOG_ALLOW_DEV=1` is set.
 */
export function createPostHogServerClient(options: ServerAnalyticsOptions) {
  const isDev = options.isDevEnvironment ?? (() => process.env.NODE_ENV !== "production");
  const isHardDisabled = options.isDisabled ?? (() => false);
  const registryKey = options.app;

  function getEntry() {
    if (isHardDisabled()) return null;
    if (isDev() && process.env.POSTHOG_ALLOW_DEV !== "1") return null;
    const config = readPostHogConfig();
    if (!config) return null;
    const registry = getRegistry();
    let entry = registry.get(registryKey);
    if (!entry) {
      const personalApiKey = readPersonalApiKey();
      const client = options.createClient(config.apiKey, {
        host: config.hosts.apiHost,
        ...(personalApiKey
          ? {
              personalApiKey,
              featureFlagsPollingInterval: 30_000,
            }
          : {}),
        flushAt: 20,
        flushInterval: 10_000,
        requestTimeout: 3_000,
      });
      entry = { client, localEval: Boolean(personalApiKey), failedAt: 0 };
      registry.set(registryKey, entry);
    }
    return entry;
  }

  /** True when server-side PostHog capture is active (not hard-disabled, not dev-suppressed, and configured). */
  function isServerAnalyticsEnabled(): boolean {
    if (isHardDisabled()) return false;
    if (isDev() && process.env.POSTHOG_ALLOW_DEV !== "1") return false;
    return Boolean(readPostHogConfig());
  }

  /** True when PostHog server-side local feature-flag evaluation is active in this environment. */
  function isPostHogLocalEvalConfigured(): boolean {
    if (!isServerAnalyticsEnabled()) return false;
    return Boolean(readPersonalApiKey());
  }

  /**
   * Evaluate PostHog feature flags locally (in-memory rules polled every 30s — zero per-request HTTP).
   * Falls back safely to `{}` if unconfigured, in dev mode, or if flag definitions haven't loaded yet.
   */
  async function evaluatePostHogFlagsLocally(
    distinctId: string,
    personProperties: Record<string, string>,
    flagKeys: readonly string[],
  ): Promise<Record<string, string | boolean>> {
    if (!distinctId || flagKeys.length === 0) return {};
    const entry = getEntry();
    if (!entry || !entry.localEval) return {};
    if (entry.failedAt > 0 && Date.now() - entry.failedAt < LOCAL_EVAL_CIRCUIT_COOLDOWN_MS) return {};

    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const timeoutPromise = new Promise<Record<string, string | boolean>>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve({});
        }, LOCAL_EVAL_TIMEOUT_MS);
        timer.unref?.();
      });
      const flags = await Promise.race([
        entry.client.getAllFlags(distinctId, {
          personProperties,
          onlyEvaluateLocally: true,
          flagKeys: [...flagKeys],
        }),
        timeoutPromise,
      ]);
      if (timedOut) {
        entry.failedAt = Date.now();
        return {};
      }
      entry.failedAt = 0;
      return flags && typeof flags === "object" ? (flags as Record<string, string | boolean>) : {};
    } catch {
      entry.failedAt = Date.now();
      return {};
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /**
   * Non-blocking, fire-and-forget server-side event capture.
   * Never awaits network I/O on the request path and never throws.
   */
  function trackServer(
    distinctId: string,
    event: string,
    properties?: Record<string, unknown>,
    opts?: TrackServerOptions,
  ): void {
    if (!distinctId || opts?.isTestAccount) return;
    try {
      const entry = getEntry();
      if (!entry) return;
      const validTimestamp =
        opts?.timestamp instanceof Date && Number.isFinite(opts.timestamp.getTime())
          ? opts.timestamp
          : undefined;
      entry.client.capture({
        distinctId,
        event,
        ...(validTimestamp ? { timestamp: validTimestamp } : {}),
        properties: {
          app: opts?.app ?? options.app,
          ...properties,
          $ip: null,
          ...(opts?.$set ? { $set: opts.$set } : {}),
          ...(opts?.$setOnce ? { $set_once: opts.$setOnce } : {}),
        },
      });
    } catch {
      // Analytics must never break user flows.
    }
  }

  return {
    isServerAnalyticsEnabled,
    isPostHogLocalEvalConfigured,
    evaluatePostHogFlagsLocally,
    trackServer,
  };
}
