import { isIP } from "node:net";
import { safeEqual } from "./session.mjs";

// Security-hardened HTTP, CSRF, SSRF, bounded streaming, rate-limiting,
// client-IP, and base-URL primitives for PXL server apps (Node 24 plain ESM).

const SINGLE_LABEL_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PURE_DIGITS_RE = /^\d+$/;
const HEX_LITERAL_RE = /^0x[0-9a-f]*$/i;
const STRICT_PORT_RE = /^[1-9]\d{0,4}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const MAX_BEARER_TOKEN_LEN = 8_192;
const DEFAULT_MAX_JSON_BYTES = 64 * 1024;
const DEFAULT_MIN_CRON_SECRET_LEN = 24;
const DEFAULT_MAX_LIMITER_BUCKETS = 5_000;

function trimTrailingSlashes(str) {
  let end = str.length;
  while (end > 0 && str[end - 1] === "/") end--;
  return str.slice(0, end);
}

function readHeader(headersLike, name) {
  if (!headersLike) return null;
  if (typeof headersLike.get === "function") {
    return headersLike.get(name);
  }
  const lower = name.toLowerCase();
  let val = headersLike[lower] ?? headersLike[name];
  if (val === undefined) {
    for (const key of Object.keys(headersLike)) {
      if (key.toLowerCase() === lower) {
        val = headersLike[key];
        break;
      }
    }
  }
  if (Array.isArray(val)) return val.join(", ");
  return typeof val === "string" ? val : null;
}

/**
 * Single SSRF-safe internal HTTP hostname allowlist:
 * accepts ONLY loopback (`localhost`, `127.0.0.1`, `::1`, `[::1]`) or a valid single-label
 * Docker/Compose service name (rejecting decimal/octal/hex IPv4 coercions like `2852039166`,
 * `0xa9fea9fe`, `025177524776`, dotted domains, IP literals, and cloud metadata endpoints).
 * @param {string | null | undefined} hostname
 * @returns {boolean}
 */
export function isSafeInternalHostname(hostname) {
  const host = typeof hostname === "string" ? hostname.trim().toLowerCase() : "";
  if (!host) return false;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return true;
  }
  if (host.includes(":") || host.includes(".")) return false;
  if (PURE_DIGITS_RE.test(host) || HEX_LITERAL_RE.test(host)) return false;
  if (!SINGLE_LABEL_HOST_RE.test(host)) return false;
  try {
    return new URL(`http://${host}`).hostname === host;
  } catch {
    return false;
  }
}

/**
 * Validate and canonicalize a same-origin relative redirect path (CodeQL-clean).
 * Rejects protocol-relative (`//evil.com`), external URLs, backslashes, and control characters.
 * @param {string | null | undefined} raw
 * @param {string} [fallback]
 * @returns {string}
 */
export function safeRelativeRedirectPath(raw, fallback = "/") {
  const safeFallback =
    typeof fallback === "string" &&
    fallback.startsWith("/") &&
    !fallback.startsWith("//") &&
    !fallback.includes("\\") &&
    !CONTROL_CHAR_RE.test(fallback)
      ? fallback
      : "/";
  if (typeof raw !== "string") return safeFallback;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    return safeFallback;
  }
  try {
    const parsed = new URL(trimmed, "https://pxl.invalid");
    if (parsed.origin !== "https://pxl.invalid") return safeFallback;
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return safeFallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return safeFallback;
  }
}

/**
 * Parse an `Authorization: Bearer <token>` header in linear time.
 * Returns `null` if missing, malformed, containing whitespace/control chars, or oversized.
 * @param {string | null | undefined} header
 * @returns {string | null}
 */
export function parseBearerToken(header) {
  if (typeof header !== "string") return null;
  const trimmed = header.trim();
  if (trimmed.length < 8 || trimmed.length > MAX_BEARER_TOKEN_LEN + 16) return null;
  if (trimmed.slice(0, 7).toLowerCase() !== "bearer ") return null;
  const token = trimmed.slice(7).trim();
  if (!token || token.length > MAX_BEARER_TOKEN_LEN) return null;
  if (/\s/.test(token) || CONTROL_CHAR_RE.test(token)) return null;
  return token;
}

/**
 * Constant-time verification of `Authorization: Bearer <secret>` for cron/machine routes.
 * @param {string | null | undefined} authHeader
 * @param {string | null | undefined} expectedSecret
 * @param {number} [minLen]
 * @returns {boolean}
 */
export function verifyCronBearerToken(authHeader, expectedSecret, minLen = DEFAULT_MIN_CRON_SECRET_LEN) {
  const min = Number.isFinite(minLen) && minLen >= 1 ? Math.floor(minLen) : DEFAULT_MIN_CRON_SECRET_LEN;
  const secret = typeof expectedSecret === "string" ? expectedSecret.trim() : "";
  if (secret.length < min) return false;
  const provided = parseBearerToken(authHeader);
  if (!provided) return false;
  return safeEqual(provided, secret);
}

/**
 * Verify strict same-origin CSRF headers (`Sec-Fetch-Site`, `Origin`, `Referer`)
 * against a canonical allowlist of origins. Fails closed if no valid allowed origins are provided.
 * @param {Request} request
 * @param {string | Iterable<string | null | undefined>} allowedOrigins
 * @returns {{ ok: true; origin: string | null } | { ok: false; reason: string }}
 */
export function verifySameOriginRequest(request, allowedOrigins) {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return { ok: false, reason: "Cross-site request rejected." };
  }

  const canonicalAllowed = new Set();
  const inputs = typeof allowedOrigins === "string" ? [allowedOrigins] : allowedOrigins ?? [];
  for (const raw of inputs) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    try {
      const parsed = new URL(raw.trim());
      if ((parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password) {
        canonicalAllowed.add(parsed.origin);
      }
    } catch {
      // Skip malformed allowlist entries.
    }
  }
  if (canonicalAllowed.size === 0) {
    return { ok: false, reason: "No allowed origins configured." };
  }

  function matchAllowed(candidateOrigin) {
    for (const allowed of canonicalAllowed) {
      if (allowed === candidateOrigin) return allowed;
    }
    return null;
  }

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");

  if (originHeader) {
    const trimmedOrigin = originHeader.trim();
    try {
      const parsedOrigin = new URL(trimmedOrigin);
      if (parsedOrigin.username || parsedOrigin.password || parsedOrigin.origin !== trimmedOrigin) {
        return { ok: false, reason: "Cross-origin request rejected." };
      }
      const matched = matchAllowed(parsedOrigin.origin);
      if (!matched) return { ok: false, reason: "Cross-origin request rejected." };
      return { ok: true, origin: matched };
    } catch {
      return { ok: false, reason: "Invalid origin header." };
    }
  }

  if (refererHeader) {
    try {
      const parsedRef = new URL(refererHeader);
      if (parsedRef.username || parsedRef.password) {
        return { ok: false, reason: "Cross-origin request rejected." };
      }
      const matched = matchAllowed(parsedRef.origin);
      if (!matched) return { ok: false, reason: "Cross-origin request rejected." };
      return { ok: true, origin: matched };
    } catch {
      return { ok: false, reason: "Invalid referer header." };
    }
  }

  if (secFetchSite === "same-origin") {
    return { ok: true, origin: null };
  }
  return { ok: false, reason: "Missing same-origin verification." };
}

/**
 * Stream-read a Fetch `Request` or `Response` body as UTF-8 text with a strict byte cap.
 * Cancels the underlying stream immediately when `maxBytes` is exceeded to prevent VPS OOMs.
 * @param {Request | Response} source
 * @param {number} maxBytes
 * @returns {Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }>}
 */
export async function readBoundedText(source, maxBytes) {
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    return { ok: false, status: 500, error: "Invalid byte limit." };
  }
  const contentLengthRaw = source?.headers?.get?.("content-length");
  if (contentLengthRaw !== null && contentLengthRaw !== undefined && contentLengthRaw !== "") {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      try {
        await source.body?.cancel?.();
      } catch {
        // Ignore stream cleanup errors.
      }
      return { ok: false, status: 413, error: "Payload too large." };
    }
  }

  const body = source?.body;
  if (!body || typeof body.getReader !== "function") {
    if (typeof source?.text === "function") {
      try {
        const text = await source.text();
        if (Buffer.byteLength(text, "utf8") > maxBytes) {
          return { ok: false, status: 413, error: "Payload too large." };
        }
        return { ok: true, text };
      } catch {
        return { ok: false, status: 400, error: "Failed to read body." };
      }
    }
    return { ok: false, status: 400, error: "Missing body." };
  }

  let reader;
  try {
    reader = body.getReader();
  } catch {
    return { ok: false, status: 400, error: "Failed to read body." };
  }

  const chunks = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cleanup errors.
        }
        return { ok: false, status: 413, error: "Payload too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Failed to read body." };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released after cancel.
    }
  }

  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

/**
 * Read and parse a JSON object body with strict byte cap and prototype-pollution key rejection
 * (`__proto__`, `constructor`, `prototype` at any nesting depth).
 * @param {Request | Response} source
 * @param {number} [maxBytes]
 * @returns {Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; status: number; error: string }>}
 */
export async function readJsonObject(source, maxBytes = DEFAULT_MAX_JSON_BYTES) {
  const read = await readBoundedText(source, maxBytes);
  if (!read.ok) return read;

  let sawUnsafeKey = false;
  let parsed;
  try {
    parsed = JSON.parse(read.text, (key, value) => {
      if (UNSAFE_OBJECT_KEYS.has(key)) {
        sawUnsafeKey = true;
        return undefined;
      }
      return value;
    });
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON payload." };
  }

  if (sawUnsafeKey) {
    return { ok: false, status: 400, error: "Payload contains forbidden property names." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: "Expected a JSON object body." };
  }

  return { ok: true, data: parsed };
}

/**
 * Bounded-memory fixed-window rate limiter.
 * Prunes expired buckets when reaching `maxBuckets` and evicts oldest entries at the hard cap
 * so spoofed IP headers can never OOM the server.
 * @param {number} windowMs
 * @param {number} maxPerWindow
 * @param {number} [maxBuckets]
 * @returns {(rawKey: string | null | undefined, now?: number) => boolean}
 */
export function createWindowLimiter(windowMs, maxPerWindow, maxBuckets = DEFAULT_MAX_LIMITER_BUCKETS) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError("windowMs must be a positive finite number.");
  }
  if (!Number.isFinite(maxPerWindow) || maxPerWindow < 1) {
    throw new RangeError("maxPerWindow must be >= 1.");
  }
  const cap = Number.isFinite(maxBuckets) && maxBuckets >= 1 ? Math.floor(maxBuckets) : DEFAULT_MAX_LIMITER_BUCKETS;
  const buckets = new Map();

  return (rawKey, nowArg = Date.now()) => {
    const now = typeof nowArg === "number" && Number.isFinite(nowArg) ? nowArg : Date.now();
    const key = String(rawKey || "unknown").slice(0, 64);
    const rec = buckets.get(key);
    if (rec && now <= rec.resetAt) {
      if (rec.count >= maxPerWindow) return false;
      rec.count += 1;
      return true;
    }
    if (rec) buckets.delete(key);

    if (buckets.size >= cap) {
      for (const [k, v] of buckets) {
        if (now > v.resetAt) buckets.delete(k);
        if (buckets.size < cap) break;
      }
      while (buckets.size >= cap) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey === undefined) break;
        buckets.delete(oldestKey);
      }
    }

    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  };
}

/** Extract and validate a canonical IPv4 or IPv6 address from `ip`, `[ipv6]`, `[ipv6]:port`, or `ipv4:port`. */
function extractValidatedIp(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;

  // Bracketed IPv6: `[2001:db8::1]` or `[2001:db8::1]:443`
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx <= 1) return null;
    const addr = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest && (!rest.startsWith(":") || !STRICT_PORT_RE.test(rest.slice(1)) || Number(rest.slice(1)) > 65535)) {
      return null;
    }
    return isIP(addr) === 6 ? addr : null;
  }

  // Plain IPv4 or IPv6
  if (isIP(trimmed) !== 0) return trimmed;

  // `ipv4:port`
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon > 0 && trimmed.indexOf(":") === lastColon) {
    const hostPart = trimmed.slice(0, lastColon);
    const portPart = trimmed.slice(lastColon + 1);
    if (STRICT_PORT_RE.test(portPart) && Number(portPart) <= 65535 && isIP(hostPart) === 4) {
      return hostPart;
    }
  }

  return null;
}

/**
 * Resolve the client IP behind Cloudflare / Traefik without trusting spoofable leftmost XFF hops.
 * Uses Node's built-in `net.isIP` validation and strips ephemeral ports so port rotation cannot
 * bypass rate limiting. Set `opts.trustCloudflare = false` for routes not strictly behind Cloudflare.
 * Works with both Web `Headers` and Node `IncomingHttpHeaders`.
 * @param {Headers | Record<string, string | string[] | undefined> | null | undefined} headers
 * @param {string | { fallback?: string; trustCloudflare?: boolean }} [fallbackOrOpts]
 * @returns {string}
 */
export function resolveClientIp(headers, fallbackOrOpts = "unknown") {
  const fallback = typeof fallbackOrOpts === "string" ? fallbackOrOpts : (fallbackOrOpts?.fallback ?? "unknown");
  const trustCloudflare = typeof fallbackOrOpts === "string" ? true : (fallbackOrOpts?.trustCloudflare ?? true);

  if (trustCloudflare) {
    const cfIp = extractValidatedIp(readHeader(headers, "cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  const xff = readHeader(headers, "x-forwarded-for");
  if (xff) {
    const parts = xff
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const valid = extractValidatedIp(parts[i]);
      if (valid) return valid;
    }
  }

  const realIp = extractValidatedIp(readHeader(headers, "x-real-ip"));
  if (realIp) return realIp;

  return fallback;
}

/** Validate a `Host` / `X-Forwarded-Host` header strictly (DNS labels, IPv4, or bracketed IPv6 + optional valid port). */
function isValidHostHeader(candidate) {
  if (!candidate || candidate.length > 255 || CONTROL_CHAR_RE.test(candidate)) return false;

  // Bracketed IPv6 (`[::1]` or `[::1]:3000`)
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx <= 1) return false;
    const addr = candidate.slice(1, closeIdx);
    const rest = candidate.slice(closeIdx + 1);
    if (isIP(addr) !== 6) return false;
    if (!rest) return true;
    return rest.startsWith(":") && STRICT_PORT_RE.test(rest.slice(1)) && Number(rest.slice(1)) <= 65535;
  }

  let hostPart = candidate;
  const colonIdx = candidate.indexOf(":");
  if (colonIdx !== -1) {
    if (candidate.indexOf(":", colonIdx + 1) !== -1) return false;
    const portPart = candidate.slice(colonIdx + 1);
    if (!STRICT_PORT_RE.test(portPart) || Number(portPart) > 65535) return false;
    hostPart = candidate.slice(0, colonIdx);
  }

  const lower = hostPart.toLowerCase();
  if (!lower || lower.length > 253) return false;
  if (isIP(lower) === 4) return true;

  // Reject single-label numeric/hex IPv4 coercions (e.g. `2130706433`, `0x7f000001`).
  if (!lower.includes(".") && (PURE_DIGITS_RE.test(lower) || HEX_LITERAL_RE.test(lower))) {
    return false;
  }

  const labels = lower.split(".");
  for (const label of labels) {
    if (!SINGLE_LABEL_HOST_RE.test(label)) return false;
  }
  try {
    return new URL(`http://${lower}`).hostname === lower;
  } catch {
    return false;
  }
}

/**
 * Resolve the canonical app base origin (without trailing slash) from explicit env URL
 * or validated request host headers.
 * @param {{
 *   envUrl?: string | null;
 *   headers?: Headers | Record<string, string | string[] | undefined> | null;
 *   fallback?: string;
 *   nodeEnv?: string;
 * }} [opts]
 * @returns {string}
 */
export function resolveBaseUrl(opts = {}) {
  const nodeEnv = opts?.nodeEnv ?? process.env.NODE_ENV;
  const fallback =
    typeof opts?.fallback === "string" && opts.fallback.trim()
      ? trimTrailingSlashes(opts.fallback.trim())
      : "http://localhost:3000";

  const rawEnv = typeof opts?.envUrl === "string" ? opts.envUrl.trim() : "";
  if (rawEnv) {
    try {
      const parsed = new URL(rawEnv);
      if (!parsed.username && !parsed.password) {
        if (parsed.protocol === "https:" || (nodeEnv !== "production" && parsed.protocol === "http:")) {
          return parsed.origin;
        }
      }
    } catch {
      // Fall through to headers/fallback.
    }
  }

  const forwardedHost = readHeader(opts?.headers, "x-forwarded-host")?.trim() || "";
  const directHost = readHeader(opts?.headers, "host")?.trim() || "";
  const rawHostHeader = forwardedHost || directHost;

  if (rawHostHeader) {
    const hostCandidate = rawHostHeader
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .at(-1);
    if (hostCandidate && isValidHostHeader(hostCandidate)) {
      const rawProto = readHeader(opts?.headers, "x-forwarded-proto")
        ?.split(",")
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean)
        .at(-1);
      const proto = rawProto === "https" || nodeEnv === "production" ? "https" : "http";
      try {
        return new URL(`${proto}://${hostCandidate}`).origin;
      } catch {
        // Fall through to fallback.
      }
    }
  }

  return fallback;
}
