// Pure server-side helpers for PXL IDE's optional `/api/run-fallback` proxy and rate limiting.
// Extracted from server.mjs so they can be unit-tested cleanly without starting Next.js.

import {
  createWindowLimiter,
  isSafeInternalHostname,
  readBoundedText,
} from "@pxl/server/http";

export const MAX_FALLBACK_CODE_CHARS = 65_536;
export const MAX_FALLBACK_INPUT_CHARS = 65_536;
export const MAX_FALLBACK_TESTS = 20;
export const MAX_FALLBACK_UPSTREAM_BYTES = 512 * 1024;
export const MAX_LIMITER_BUCKETS = 5_000;

const ALLOWED_LANGUAGES = new Set(["cpp", "java", "python"]);

export { createWindowLimiter };

/** SSRF-safe internal HTTP host check delegated to `@pxl/server/http`. */
export const isInternalHttpHost = isSafeInternalHostname;

export function resolveFallbackRunUrl(env = process.env) {
  const raw = String(env?.IDE_FALLBACK_RUN_URL || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === "https:") return parsed.toString();
    if (parsed.protocol === "http:" && isSafeInternalHostname(parsed.hostname)) return parsed.toString();
  } catch {
    // ignore malformed URL
  }
  return null;
}

/** Validate and normalize a PublicRunRequest payload before proxying to a fallback runner. */
export function validateFallbackRunPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const language = typeof raw.language === "string" ? raw.language.trim() : "";
  if (!ALLOWED_LANGUAGES.has(language)) {
    return { ok: false, error: "Unsupported language." };
  }
  if (typeof raw.code !== "string" || raw.code.length === 0 || raw.code.length > MAX_FALLBACK_CODE_CHARS) {
    return { ok: false, error: "Code is empty or exceeds size limit." };
  }
  if (!Array.isArray(raw.inputs) || raw.inputs.length === 0 || raw.inputs.length > MAX_FALLBACK_TESTS) {
    return { ok: false, error: "Inputs must be a non-empty array." };
  }
  const inputs = [];
  for (const item of raw.inputs) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "Invalid test input entry." };
    }
    if (typeof item.input !== "string" || item.input.length > MAX_FALLBACK_INPUT_CHARS) {
      return { ok: false, error: "Test input exceeds size limit." };
    }
    const clean = { input: item.input };
    if (item.expected !== undefined) {
      if (typeof item.expected !== "string" || item.expected.length > MAX_FALLBACK_INPUT_CHARS) {
        return { ok: false, error: "Expected output exceeds size limit." };
      }
      clean.expected = item.expected;
    }
    inputs.push(clean);
  }
  return { ok: true, payload: { language, code: raw.code, inputs } };
}

/** Clamp non-JSON-body / invalid upstream HTTP statuses so sendJson never breaks HTTP framing. */
export function clampUpstreamStatus(status) {
  if (!Number.isInteger(status) || status < 200 || status > 599) return 502;
  if (status === 204 || status === 205 || status === 304) return 502;
  return status;
}

/** Read a fetch Response body up to `maxBytes` UTF-8 bytes via `@pxl/server/http`, returning `null` if exceeded. */
export async function readBoundedResponseText(res, maxBytes = MAX_FALLBACK_UPSTREAM_BYTES) {
  const result = await readBoundedText(res, maxBytes);
  return result.ok ? result.text : null;
}

/**
 * Forward a validated PublicRunRequest to the configured fallback runner.
 * Tracks client disconnects via `res.on("close")` (not `req.on("close")`, which fires
 * when Node auto-destroys `IncomingMessage` immediately after reading the POST body).
 */
export async function proxyFallbackRun({
  res,
  fallbackRunUrl,
  payload,
  timeoutMs,
  sendJson,
  fetchImpl = fetch,
  maxBytes = MAX_FALLBACK_UPSTREAM_BYTES,
}) {
  const ctrl = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) ctrl.abort();
  };
  res.on("close", onClose);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const upstream = await fetchImpl(fallbackRunUrl, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const read = await readBoundedText(upstream, maxBytes);
    if (!read.ok) {
      if (!res.writableEnded) {
        sendJson(res, 502, {
          ok: false,
          error:
            read.status === 413
              ? "Backup runner returned an oversized response."
              : "Backup runner is unreachable.",
        });
      }
      return;
    }
    let data;
    try {
      data = JSON.parse(read.text);
    } catch {
      data = { ok: false, error: `Backup runner answered ${upstream.status}.` };
    }
    if (!res.writableEnded) {
      sendJson(res, clampUpstreamStatus(upstream.status), data);
    }
  } catch {
    if (!res.writableEnded) {
      sendJson(res, 502, { ok: false, error: "Backup runner is unreachable." });
    }
  } finally {
    clearTimeout(timer);
    res.off("close", onClose);
  }
}
