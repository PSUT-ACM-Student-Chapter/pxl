// Shared internal JSON HTTP client for PostHog Management & Query APIs.
// Enforces redirect blocking, bounded streaming reads, timeouts, and sanitized error messages.

import {
  MAX_POSTHOG_RESPONSE_BYTES,
  readBoundedResponseText,
  type PostHogApiConfig,
} from "./config";

export type PostHogClientOpts = {
  fetchImpl?: typeof fetch;
  maxResponseBytes?: number;
  timeoutMs?: number;
};

export type PostHogApiResponse<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; detail: string };

const DEFAULT_API_TIMEOUT_MS = 8_000;

export async function posthogJsonApiRequest<T>(
  cfg: Extract<PostHogApiConfig, { configured: true }>,
  method: "GET" | "POST" | "PATCH",
  url: string,
  options: {
    body?: unknown;
    scopeHint: string;
    clientOpts?: PostHogClientOpts;
  },
): Promise<PostHogApiResponse<T>> {
  const fetchImpl = options.clientOpts?.fetchImpl ?? fetch;
  const maxBytes = options.clientOpts?.maxResponseBytes ?? MAX_POSTHOG_RESPONSE_BYTES;
  const rawTimeout = options.clientOpts?.timeoutMs;
  const timeoutMs =
    rawTimeout !== undefined && Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.floor(rawTimeout)
      : DEFAULT_API_TIMEOUT_MS;

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      detail: isTimeout ? "PostHog API request timed out." : "Could not reach PostHog API.",
    };
  }

  const bodyRead = await readBoundedResponseText(res, maxBytes);
  if (!bodyRead.ok) {
    const detail =
      bodyRead.reason === "too_large"
        ? "PostHog API response exceeded safe size limit."
        : bodyRead.reason === "timeout"
          ? "PostHog API response timed out while reading body."
          : "PostHog API connection interrupted while reading response.";
    return { ok: false, status: res.status, detail };
  }

  if (!res.ok) {
    let reason = `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) {
      reason = `PostHog rejected the API key (check POSTHOG_PERSONAL_API_KEY scope: ${options.scopeHint}).`;
    } else if (res.status === 404) {
      reason = "PostHog project not found (check POSTHOG_PROJECT_ID and POSTHOG_HOST region).";
    } else if (bodyRead.text) {
      try {
        const parsed = JSON.parse(bodyRead.text) as { detail?: unknown; error?: unknown };
        const msg =
          typeof parsed.detail === "string" && parsed.detail.trim()
            ? parsed.detail.trim()
            : typeof parsed.error === "string" && parsed.error.trim()
              ? parsed.error.trim()
              : null;
        if (msg) {
          reason = `HTTP ${res.status}: ${msg.slice(0, 220)}`;
        }
      } catch {
        // Keep generic status code without echoing raw HTML/response blobs.
      }
    }
    return { ok: false, status: res.status, detail: reason };
  }

  try {
    return { ok: true, status: res.status, data: JSON.parse(bodyRead.text) as T };
  } catch {
    return { ok: false, status: res.status, detail: "Unexpected non-JSON response from PostHog API." };
  }
}
