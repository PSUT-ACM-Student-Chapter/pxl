// Pure server-side helpers for PXL IDE's optional `/api/run-fallback` proxy and rate limiting.
// Extracted from server.mjs so they can be unit-tested cleanly without starting Next.js.

export const MAX_FALLBACK_CODE_CHARS = 65_536;
export const MAX_FALLBACK_INPUT_CHARS = 65_536;
export const MAX_FALLBACK_TESTS = 20;
export const MAX_FALLBACK_UPSTREAM_BYTES = 512 * 1024;
export const MAX_LIMITER_BUCKETS = 5_000;

const ALLOWED_LANGUAGES = new Set(["cpp", "java", "python"]);

export function isInternalHttpHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]") return true;
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(h)) return true;
  return false;
}

export function resolveFallbackRunUrl(env = process.env) {
  const raw = String(env?.IDE_FALLBACK_RUN_URL || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:") return parsed.toString();
    if (parsed.protocol === "http:" && isInternalHttpHost(parsed.hostname)) return parsed.toString();
  } catch {
    // ignore malformed URL
  }
  return null;
}

/**
 * Bounded-memory sliding-window rate limiter.
 * Prunes expired buckets when reaching `maxBuckets` and enforces a hard cap
 * by evicting the oldest entries so spoofed IP headers can never OOM or cause O(N) DoS.
 */
export function createWindowLimiter(windowMs, maxPerWindow, maxBuckets = MAX_LIMITER_BUCKETS) {
  const buckets = new Map();
  return (rawKey, now = Date.now()) => {
    const key = String(rawKey || "unknown").slice(0, 64);
    const rec = buckets.get(key);
    if (rec && now <= rec.resetAt) {
      if (rec.count >= maxPerWindow) return false;
      rec.count++;
      return true;
    }
    if (rec) buckets.delete(key);

    if (buckets.size >= maxBuckets) {
      // First pass: remove expired buckets.
      for (const [k, v] of buckets) {
        if (now > v.resetAt) buckets.delete(k);
        if (buckets.size < maxBuckets) break;
      }
      // Hard cap: evict oldest entries (Map preserves insertion order).
      while (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }

    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  };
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

/** Read a fetch Response body up to `maxBytes` UTF-8 bytes, cancelling the stream if exceeded. */
export async function readBoundedResponseText(res, maxBytes = MAX_FALLBACK_UPSTREAM_BYTES) {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) return null;
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString("utf8");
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
    const text = await readBoundedResponseText(upstream, maxBytes);
    if (text === null) {
      if (!res.writableEnded) {
        sendJson(res, 502, { ok: false, error: "Backup runner returned an oversized response." });
      }
      return;
    }
    let data;
    try {
      data = JSON.parse(text);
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
