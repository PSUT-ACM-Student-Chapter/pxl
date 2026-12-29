// Pure PostHog configuration, reverse-proxy URL resolution, and bounded HTTP response helpers.
// Kept free of `posthog-js`, `posthog-node`, and `server-only` so route handlers, apps, and unit tests can import it directly.

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
export const MAX_POSTHOG_RESPONSE_BYTES = 512 * 1024;

const NUMERIC_PROJECT_ID_RE = /^\d+$/;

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

export type AnalyticsApp = "arena" | "ide" | "site" | "reviews" | "analytics" | "discord";

export type PostHogHosts = {
  /** Ingestion endpoint (e.g. https://us.i.posthog.com). */
  apiHost: string;
  /** Static JS bundle host (e.g. https://us-assets.i.posthog.com). */
  assetsHost: string;
  /** PostHog web app origin for toolbar/API/UI links (e.g. https://us.posthog.com). */
  uiHost: string;
};

export type PostHogConfig = {
  apiKey: string;
  hosts: PostHogHosts;
};

export type PostHogApiConfig =
  | {
      configured: true;
      apiKey: string;
      projectId: string;
      uiHost: string;
    }
  | {
      configured: false;
      missing: string[];
      uiHost: string | null;
    };

export type BoundedBodyReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: "too_large" | "timeout" | "network" };

/** Normalize a configured PostHog host into its ingestion, static-asset, and UI origins. */
export function posthogHosts(rawHost?: string | null): PostHogHosts {
  const trimmed = rawHost?.trim();
  let origin = DEFAULT_POSTHOG_HOST;
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password) {
        origin = parsed.origin;
      }
    } catch {
      // Fall back to the default US Cloud host if the env var is malformed.
    }
  }

  const cloudIngest = origin.match(/^(https?:\/\/)(us|eu)\.i\.posthog\.com$/i);
  if (cloudIngest) {
    const [, proto, region] = cloudIngest;
    const r = region.toLowerCase();
    return {
      apiHost: `${proto}${r}.i.posthog.com`,
      assetsHost: `${proto}${r}-assets.i.posthog.com`,
      uiHost: `${proto}${r}.posthog.com`,
    };
  }

  const cloudUi = origin.match(/^(https?:\/\/)(us|eu)\.posthog\.com$/i);
  if (cloudUi) {
    const [, proto, region] = cloudUi;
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

/** Read runtime PostHog capture config from environment variables (returns null when unset). */
export function readPostHogConfig(env: Record<string, string | undefined> = process.env): PostHogConfig | null {
  const apiKey = env.POSTHOG_KEY?.trim() || env.NEXT_PUBLIC_POSTHOG_KEY?.trim() || "";
  if (!isAnalyticsEnabled(apiKey)) return null;
  const rawHost = env.POSTHOG_HOST?.trim() || env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || undefined;
  const hosts = posthogHosts(rawHost);
  return { apiKey, hosts };
}

function isValidExplicitPostHogHost(rawHost: string): boolean {
  try {
    const parsed = new URL(rawHost);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Read PostHog Management / Query API credentials (Personal API key + numeric Project ID + UI host).
 * Never returns or logs secrets in error messages; requires a valid explicit host (HTTPS in production).
 */
export function getPostHogApiConfig(
  env: Record<string, string | undefined> = process.env,
): PostHogApiConfig {
  const apiKey = (env.POSTHOG_PERSONAL_API_KEY ?? "").trim();
  const projectId = (env.POSTHOG_PROJECT_ID ?? "").trim();
  const rawHost = env.POSTHOG_HOST?.trim() || env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "";
  const hasProjectKey = Boolean(env.POSTHOG_KEY?.trim() || env.NEXT_PUBLIC_POSTHOG_KEY?.trim());

  let hosts: PostHogHosts | null = null;
  let hostInvalid = false;
  if (rawHost) {
    if (isValidExplicitPostHogHost(rawHost)) {
      hosts = posthogHosts(rawHost);
    } else {
      hostInvalid = true;
    }
  } else if (hasProjectKey) {
    hosts = posthogHosts(undefined);
  }

  const missing: string[] = [];
  if (!apiKey || apiKey.length < 16) missing.push("POSTHOG_PERSONAL_API_KEY");
  if (!NUMERIC_PROJECT_ID_RE.test(projectId)) missing.push("POSTHOG_PROJECT_ID");
  let validUiHost: string | null = hosts?.uiHost ?? null;
  if (hostInvalid || !hosts) {
    missing.push("POSTHOG_HOST");
    validUiHost = null;
  } else if (env.NODE_ENV === "production" && !hosts.uiHost.startsWith("https://")) {
    missing.push("POSTHOG_HOST (https)");
    validUiHost = null;
  }

  if (missing.length > 0 || !validUiHost) {
    return {
      configured: false,
      missing,
      uiHost: validUiHost,
    };
  }

  return {
    configured: true,
    apiKey,
    projectId,
    uiHost: validUiHost,
  };
}

const ENCODED_TRAVERSAL_RE = /%(2e|2f|5c)/i;

/**
 * Resolve an incoming `/ingest/...` request path to its upstream PostHog URL.
 * Returns null if the path is not an allowed PostHog SDK prefix or attempts to escape the upstream origin.
 */
export function resolvePostHogProxyTarget(pathname: string, search: string, hosts: PostHogHosts): string | null {
  if (!pathname.startsWith("/ingest/")) return null;
  const suffix = pathname.slice("/ingest".length);
  if (
    !suffix ||
    suffix.includes("..") ||
    suffix.startsWith("//") ||
    suffix.includes("\\") ||
    ENCODED_TRAVERSAL_RE.test(suffix)
  ) {
    return null;
  }

  const firstSegment = suffix.split("/")[1]?.toLowerCase() ?? "";
  if (!ALLOWED_PROXY_SEGMENTS.has(firstSegment)) return null;

  const base = firstSegment === "static" || firstSegment === "array" ? hosts.assetsHost : hosts.apiHost;
  try {
    const target = new URL(`${suffix}${search}`, base);
    if (target.origin !== base) return null;
    const normalizedFirst = target.pathname.split("/")[1]?.toLowerCase() ?? "";
    if (!ALLOWED_PROXY_SEGMENTS.has(normalizedFirst)) return null;
    return target.toString();
  } catch {
    return null;
  }
}

/** Strip origin, query params, and hash from a path so tokens/PII are never captured in analytics. */
export function sanitizePostHogPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      return u.pathname || "/";
    }
  } catch {
    return null;
  }
  const qIdx = trimmed.search(/[?#]/);
  const path = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  return path.startsWith("/") ? path : `/${path}`;
}

/** Strip query string and hash from a full URL while preserving its origin + pathname. */
export function sanitizePostHogUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return sanitizePostHogPath(raw);
  }
}

/** Strip `#hash` fragments (e.g. IDE share links carry compressed source code in the fragment). */
export function stripUrlHash(value: string): string;
export function stripUrlHash(value: unknown): unknown;
export function stripUrlHash(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const idx = value.indexOf("#");
  return idx === -1 ? value : value.slice(0, idx);
}

const EVENT_URL_KEYS = [
  "$current_url",
  "$referrer",
  "$initial_current_url",
  "$initial_referrer",
  "$session_entry_url",
] as const;

const EVENT_PATH_KEYS = [
  "$pathname",
  "pathname",
  "$initial_pathname",
  "$session_entry_pathname",
] as const;

function sanitizeUrlValue(value: unknown, mode: "strip_hash" | "strip_query_and_hash"): unknown {
  if (typeof value !== "string") return value;
  return mode === "strip_query_and_hash" ? (sanitizePostHogUrl(value) ?? value) : stripUrlHash(value);
}

export type ViewportBucket = "mobile" | "tablet" | "desktop";
export type ThemePreference = "light" | "dark" | "auto";
export type ResolvedTheme = "light" | "dark";

/** Bucket viewport width into coarse device classes (zero fingerprinting). */
export function viewportBucketForWidth(width: number): ViewportBucket {
  if (!Number.isFinite(width) || width < 640) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

/** Normalize app theme cookie/state (`system` -> `auto`) into canonical analytics values. */
export function normalizeThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === "light" || raw === "dark") return raw;
  return "auto";
}

/** Resolve active visual mode from preference + `prefers-color-scheme: dark`. */
export function resolveThemeMode(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === "dark") return "dark";
  if (preference === "light") return "light";
  return prefersDark ? "dark" : "light";
}

/**
 * Scrub URL and pathname properties on a PostHog event (including nested `$set` and `$set_once`
 * person properties) so share-link `#hash` fragments, query tokens, and redacted path segments
 * (such as private collab room IDs) never leak into PostHog.
 */
export function sanitizePostHogEventProperties(
  properties: Record<string, unknown> | null | undefined,
  mode: "strip_hash" | "strip_query_and_hash",
  redactPath?: (pathname: string) => string,
): void {
  if (!properties || typeof properties !== "object") return;
  const scrubPath = (raw: string): string => {
    const cleaned =
      mode === "strip_query_and_hash" ? (sanitizePostHogPath(raw) ?? raw) : stripUrlHash(raw);
    return redactPath ? redactPath(cleaned) : cleaned;
  };
  const scrubUrl = (value: unknown): unknown => {
    const cleaned = sanitizeUrlValue(value, mode);
    if (!redactPath || typeof cleaned !== "string") return cleaned;
    try {
      const parsed = new URL(cleaned);
      const nextPath = redactPath(parsed.pathname);
      if (nextPath !== parsed.pathname) {
        parsed.pathname = nextPath;
        return parsed.toString();
      }
      return cleaned;
    } catch {
      return cleaned.startsWith("/") ? scrubPath(cleaned) : cleaned;
    }
  };
  const scrubBag = (bag: Record<string, unknown>) => {
    for (const key of EVENT_URL_KEYS) {
      if (key in bag) {
        bag[key] = scrubUrl(bag[key]);
      }
    }
    for (const key of EVENT_PATH_KEYS) {
      if (typeof bag[key] === "string") {
        bag[key] = scrubPath(bag[key] as string);
      }
    }
  };
  scrubBag(properties);
  for (const nestedKey of ["$set", "$set_once"] as const) {
    const nested = properties[nestedKey];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      scrubBag(nested as Record<string, unknown>);
    }
  }
}

/** Stream a response body up to `maxBytes`, distinguishing size-limit violations from timeouts and network errors. */
export async function readBoundedResponseText(
  res: Response,
  maxBytes: number = MAX_POSTHOG_RESPONSE_BYTES,
): Promise<BoundedBodyReadResult> {
  const safeMaxBytes =
    Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : MAX_POSTHOG_RESPONSE_BYTES;
  const contentLength = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > safeMaxBytes) {
    await res.body?.cancel().catch(() => {});
    return { ok: false, reason: "too_large" };
  }
  if (!res.body) return { ok: true, text: "" };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > safeMaxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "too_large" };
      }
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return { ok: true, text: out };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return { ok: false, reason: isTimeout ? "timeout" : "network" };
  } finally {
    reader.releaseLock();
  }
}
