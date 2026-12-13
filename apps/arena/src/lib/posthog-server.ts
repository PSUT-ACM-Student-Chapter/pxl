import "server-only";
import { PostHog } from "posthog-node";
import { isDevSite } from "./env";
import { readPostHogConfig } from "./posthog";

let singleton: PostHog | null = null;

function isDevEnvironment(): boolean {
  return process.env.NODE_ENV !== "production" || isDevSite();
}

function getClient(): PostHog | null {
  if (isDevEnvironment() && process.env.POSTHOG_ALLOW_DEV !== "1") return null;
  const config = readPostHogConfig();
  if (!config) return null;
  if (!singleton) {
    singleton = new PostHog(config.apiKey, {
      host: config.hosts.apiHost,
      flushAt: 20,
      flushInterval: 10_000,
      requestTimeout: 3_000,
    });
  }
  return singleton;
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
