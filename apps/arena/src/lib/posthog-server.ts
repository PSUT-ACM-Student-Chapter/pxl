import "server-only";
import { PostHog } from "posthog-node";
import { isDevSite } from "./env";
import { readPostHogConfig } from "./posthog";

const LOCAL_EVAL_TIMEOUT_MS = 120;
const LOCAL_EVAL_CIRCUIT_COOLDOWN_MS = 30_000;

const globalForPostHog = globalThis as unknown as {
  pxlPostHogClient?: PostHog;
  pxlPostHogLocalEval?: boolean;
  pxlPostHogLocalEvalFailedAt?: number;
};

function isDevEnvironment(): boolean {
  return process.env.NODE_ENV !== "production" || isDevSite();
}

function readPersonalApiKey(): string | undefined {
  const key = process.env.POSTHOG_PERSONAL_API_KEY?.trim();
  return key && key.length >= 16 ? key : undefined;
}

function getClient(): PostHog | null {
  if (isDevEnvironment() && process.env.POSTHOG_ALLOW_DEV !== "1") return null;
  const config = readPostHogConfig();
  if (!config) return null;
  if (!globalForPostHog.pxlPostHogClient) {
    const personalApiKey = readPersonalApiKey();
    globalForPostHog.pxlPostHogLocalEval = Boolean(personalApiKey);
    globalForPostHog.pxlPostHogClient = new PostHog(config.apiKey, {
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
  }
  return globalForPostHog.pxlPostHogClient;
}

/** True when PostHog server-side local feature-flag evaluation is active in this environment. */
export function isPostHogLocalEvalConfigured(): boolean {
  if (isDevEnvironment() && process.env.POSTHOG_ALLOW_DEV !== "1") return false;
  return Boolean(readPostHogConfig() && readPersonalApiKey());
}

/**
 * Evaluate PostHog feature flags locally (in-memory rules polled every 30s — zero per-request HTTP).
 * Falls back safely to `{}` if unconfigured, in dev mode, or if flag definitions haven't loaded yet.
 */
export async function evaluatePostHogFlagsLocally(
  distinctId: string,
  personProperties: Record<string, string>,
  flagKeys: readonly string[],
): Promise<Record<string, string | boolean>> {
  if (!distinctId || flagKeys.length === 0) return {};
  const failedAt = globalForPostHog.pxlPostHogLocalEvalFailedAt ?? 0;
  if (failedAt > 0 && Date.now() - failedAt < LOCAL_EVAL_CIRCUIT_COOLDOWN_MS) return {};
  const client = getClient();
  if (!client || !globalForPostHog.pxlPostHogLocalEval) return {};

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
      client.getAllFlags(distinctId, {
        personProperties,
        onlyEvaluateLocally: true,
        flagKeys: [...flagKeys],
      }),
      timeoutPromise,
    ]);
    if (timedOut) {
      globalForPostHog.pxlPostHogLocalEvalFailedAt = Date.now();
      return {};
    }
    globalForPostHog.pxlPostHogLocalEvalFailedAt = 0;
    return flags && typeof flags === "object" ? (flags as Record<string, string | boolean>) : {};
  } catch {
    globalForPostHog.pxlPostHogLocalEvalFailedAt = Date.now();
    return {};
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type TrackServerOptions = {
  isTestAccount?: boolean;
  $set?: Record<string, unknown>;
  $setOnce?: Record<string, unknown>;
};

/**
 * Non-blocking, fire-and-forget server-side event capture.
 * Never awaits network I/O on the request path and never throws.
 */
export function trackServer(
  distinctId: string,
  event: string,
  properties?: Record<string, unknown>,
  opts?: TrackServerOptions,
): void {
  if (!distinctId || opts?.isTestAccount) return;
  try {
    const client = getClient();
    if (!client) return;
    client.capture({
      distinctId,
      event,
      properties: {
        app: "arena",
        $ip: null,
        ...properties,
        ...(opts?.$set ? { $set: opts.$set } : {}),
        ...(opts?.$setOnce ? { $set_once: opts.$setOnce } : {}),
      },
    });
  } catch {
    // Analytics must never break user flows.
  }
}
