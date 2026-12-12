// Pure PostHog configuration and reverse-proxy URL helpers.
// Kept free of `posthog-js` so route handlers and unit tests can import it directly.

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const ALLOWED_PROXY_SEGMENTS = new Set([
  "array",
  "batch",
  "capture",
  "decide",
  "e",
  "engage",
  "flags",
  "i",
  "s",
  "static",
]);

export type PostHogHosts = {
  /** Ingestion endpoint (e.g. https://us.i.posthog.com). */
  apiHost: string;
  /** Static JS bundle host (e.g. https://us-assets.i.posthog.com). */
  assetsHost: string;
  /** PostHog web app origin for toolbar/heatmap links (e.g. https://us.posthog.com). */
  uiHost: string;
};

export type PostHogConfig = {
  apiKey: string;
  hosts: PostHogHosts;
};

/** Normalize a configured PostHog host into its ingestion, static-asset, and UI origins. */
export function posthogHosts(rawHost?: string | null): PostHogHosts {
  const trimmed = rawHost?.trim();
  let origin = DEFAULT_POSTHOG_HOST;
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        origin = parsed.origin;
      }
    } catch {
      // Fall back to the default US Cloud host if the env var is malformed.
    }
  }

  const cloud = origin.match(/^(https?:\/\/)(us|eu)\.i\.posthog\.com$/i);
  if (cloud) {
    const [, proto, region] = cloud;
    const r = region.toLowerCase();
    return {
      apiHost: `${proto}${r}.i.posthog.com`,
      assetsHost: `${proto}${r}-assets.i.posthog.com`,
      uiHost: `${proto}${r}.posthog.com`,
    };
  }

  return { apiHost: origin, assetsHost: origin, uiHost: origin };
}

/** True only when a non-empty PostHog project key is configured. */
export function isAnalyticsEnabled(key?: string | null): boolean {
  return Boolean(key && key.trim().length > 0);
}

/** Read runtime PostHog config from environment variables (returns null when unset). */
export function readPostHogConfig(env: Record<string, string | undefined> = process.env): PostHogConfig | null {
  const apiKey = (env.POSTHOG_KEY ?? env.NEXT_PUBLIC_POSTHOG_KEY ?? "").trim();
  if (!isAnalyticsEnabled(apiKey)) return null;
  const hosts = posthogHosts(env.POSTHOG_HOST ?? env.NEXT_PUBLIC_POSTHOG_HOST);
  return { apiKey, hosts };
}

/**
 * Resolve an incoming `/ingest/...` request path to its upstream PostHog URL.
 * Returns null if the path is not an allowed PostHog SDK prefix or attempts to
 * escape the upstream origin.
 */
export function resolvePostHogProxyTarget(pathname: string, search: string, hosts: PostHogHosts): string | null {
  if (!pathname.startsWith("/ingest/")) return null;
  const suffix = pathname.slice("/ingest".length);
  if (!suffix || suffix.includes("..") || suffix.startsWith("//") || suffix.includes("\\")) {
    return null;
  }

  const firstSegment = suffix.split("/")[1]?.toLowerCase() ?? "";
  if (!ALLOWED_PROXY_SEGMENTS.has(firstSegment)) return null;

  const base = firstSegment === "static" || firstSegment === "array" ? hosts.assetsHost : hosts.apiHost;
  try {
    const target = new URL(`${suffix}${search}`, base);
    if (target.origin !== base) return null;
    return target.toString();
  } catch {
    return null;
  }
}
