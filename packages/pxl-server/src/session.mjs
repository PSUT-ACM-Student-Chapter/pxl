import { createHmac, timingSafeEqual } from "node:crypto";

// Domain-separated HMAC-SHA256 & signed session cookie helpers.
// Secrets are ALWAYS passed explicitly by the caller (per-app isolation).

export const DEFAULT_MIN_SECRET_LENGTH = 16;
export const DEFAULT_MAX_SESSION_BYTES = 4_096;

const SHA256_BASE64URL_LEN = 43;
const MAX_INSPECT_DEPTH = 16;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Constant-time UTF-8 string comparison using `crypto.timingSafeEqual`.
 * Returns `false` if either input is not a string or byte lengths differ.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Normalize and validate an HMAC secret (must be a non-empty string meeting `minLength`).
 * @param {string | null | undefined} secret
 * @param {number} [minLength]
 * @returns {string | null}
 */
export function normalizeHmacSecret(secret, minLength = DEFAULT_MIN_SECRET_LENGTH) {
  if (typeof secret !== "string") return null;
  const min = Number.isFinite(minLength) && minLength >= 1 ? Math.floor(minLength) : DEFAULT_MIN_SECRET_LENGTH;
  const trimmed = secret.trim();
  return trimmed.length >= min ? trimmed : null;
}

/**
 * Compute an HMAC-SHA256 digest as lowercase hex.
 * Throws if `secret` is shorter than `minLength`.
 * @param {string} secret
 * @param {string} payload
 * @param {{ minSecretLength?: number }} [opts]
 * @returns {string}
 */
export function hmacSha256Hex(secret, payload, opts = {}) {
  const minLen =
    typeof opts?.minSecretLength === "number" && Number.isFinite(opts.minSecretLength) && opts.minSecretLength >= 1
      ? Math.floor(opts.minSecretLength)
      : DEFAULT_MIN_SECRET_LENGTH;
  const valid = normalizeHmacSecret(secret, minLen);
  if (!valid) {
    throw new Error(`HMAC secret must be at least ${minLen} characters.`);
  }
  return createHmac("sha256", valid).update(String(payload)).digest("hex");
}

/**
 * Compute an HMAC-SHA256 digest as URL-safe base64url (unpadded, 43 chars).
 * Throws if `secret` is shorter than `minLength`.
 * @param {string} secret
 * @param {string} payload
 * @param {{ minSecretLength?: number }} [opts]
 * @returns {string}
 */
export function hmacSha256Base64Url(secret, payload, opts = {}) {
  const minLen =
    typeof opts?.minSecretLength === "number" && Number.isFinite(opts.minSecretLength) && opts.minSecretLength >= 1
      ? Math.floor(opts.minSecretLength)
      : DEFAULT_MIN_SECRET_LENGTH;
  const valid = normalizeHmacSecret(secret, minLen);
  if (!valid) {
    throw new Error(`HMAC secret must be at least ${minLen} characters.`);
  }
  return createHmac("sha256", valid).update(String(payload)).digest("base64url");
}

const MAX_INSPECT_NODES = 2_048;

/**
 * Fail-closed deep inspection for prototype-pollution keys, true cycles, and overly-deep/wide graphs.
 * Allows valid shared non-cyclic references (DAGs) while bounding exponential diamond DAGs via a node budget.
 * Returns `true` if any unsafe key, cycle, depth > MAX_INSPECT_DEPTH, or budget overflow is encountered.
 */
function hasUnsafeKeyDeep(value, depth = 0, ancestors = new Set(), budget = { remaining: MAX_INSPECT_NODES }) {
  if (!value || typeof value !== "object") return false;
  if (depth > MAX_INSPECT_DEPTH) return true;
  if (ancestors.has(value)) return true;
  if (budget.remaining <= 0) return true;
  budget.remaining -= 1;

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasUnsafeKeyDeep(item, depth + 1, ancestors, budget)) return true;
      }
      return false;
    }
    for (const key of Object.getOwnPropertyNames(value)) {
      if (UNSAFE_KEYS.has(key)) return true;
      if (hasUnsafeKeyDeep(value[key], depth + 1, ancestors, budget)) return true;
    }
    return false;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Sign a domain-separated, versioned, expiring session token (`<base64url>.<hmac-base64url>`).
 * Returns `null` if secret/domain is invalid, payload is unsafe/unserializable, or encoded token exceeds `maxBytes`.
 * @param {unknown} data
 * @param {{ secret: string | null | undefined; domain: string; ttlMs: number; nowMs?: number; maxBytes?: number; minSecretLength?: number }} opts
 * @returns {string | null}
 */
export function signSessionToken(data, opts) {
  const secret = normalizeHmacSecret(opts?.secret, opts?.minSecretLength ?? DEFAULT_MIN_SECRET_LENGTH);
  const domain = typeof opts?.domain === "string" ? opts.domain.trim() : "";
  const ttlMs = opts?.ttlMs;
  const nowMs = opts?.nowMs ?? Date.now();
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_SESSION_BYTES;

  if (
    !secret ||
    !domain ||
    typeof ttlMs !== "number" ||
    !Number.isFinite(ttlMs) ||
    ttlMs <= 0 ||
    typeof nowMs !== "number" ||
    !Number.isFinite(nowMs) ||
    typeof maxBytes !== "number" ||
    !Number.isFinite(maxBytes) ||
    maxBytes < SHA256_BASE64URL_LEN + 2
  ) {
    return null;
  }
  if (hasUnsafeKeyDeep(data)) {
    return null;
  }

  const envelope = {
    v: 1,
    dom: domain,
    iat: nowMs,
    exp: nowMs + ttlMs,
    data,
  };

  let jsonText;
  try {
    jsonText = JSON.stringify(envelope);
  } catch {
    return null;
  }

  // Re-verify serialized JSON via reviver so custom toJSON() hooks cannot inject unsafe keys.
  let sawUnsafeKey = false;
  try {
    JSON.parse(jsonText, (key, value) => {
      if (UNSAFE_KEYS.has(key)) {
        sawUnsafeKey = true;
        return undefined;
      }
      return value;
    });
  } catch {
    return null;
  }
  if (sawUnsafeKey) return null;

  const encoded = Buffer.from(jsonText, "utf8").toString("base64url");
  if (encoded.length + 1 + SHA256_BASE64URL_LEN > maxBytes) {
    return null;
  }
  const sig = createHmac("sha256", secret).update(`${domain}:v1:${encoded}`).digest("base64url");
  return `${encoded}.${sig}`;
}

/**
 * Verify a domain-separated session token created by `signSessionToken`.
 * Returns `{ v: 1, domain, iat, exp, data }` or `null` if tampered, wrong domain, unsafe, or expired.
 * @param {string | null | undefined} token
 * @param {{ secret: string | null | undefined; domain: string; nowMs?: number; maxBytes?: number; minSecretLength?: number }} opts
 * @returns {{ v: 1; domain: string; iat: number; exp: number; data: unknown } | null}
 */
export function verifySessionToken(token, opts) {
  const secret = normalizeHmacSecret(opts?.secret, opts?.minSecretLength ?? DEFAULT_MIN_SECRET_LENGTH);
  const domain = typeof opts?.domain === "string" ? opts.domain.trim() : "";
  const nowMs = opts?.nowMs ?? Date.now();
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_SESSION_BYTES;

  if (
    !secret ||
    !domain ||
    typeof nowMs !== "number" ||
    !Number.isFinite(nowMs) ||
    typeof maxBytes !== "number" ||
    !Number.isFinite(maxBytes) ||
    maxBytes < SHA256_BASE64URL_LEN + 2 ||
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > maxBytes
  ) {
    return null;
  }

  const dot = token.indexOf(".");
  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) {
    return null;
  }

  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.length !== SHA256_BASE64URL_LEN) {
    return null;
  }

  const expected = createHmac("sha256", secret).update(`${domain}:v1:${encoded}`).digest("base64url");
  if (!safeEqual(sig, expected)) {
    return null;
  }

  let sawUnsafeKey = false;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"), (key, value) => {
      if (UNSAFE_KEYS.has(key)) {
        sawUnsafeKey = true;
        return undefined;
      }
      return value;
    });
  } catch {
    return null;
  }

  if (sawUnsafeKey || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  if (
    parsed.v !== 1 ||
    parsed.dom !== domain ||
    typeof parsed.iat !== "number" ||
    !Number.isFinite(parsed.iat) ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp <= nowMs
  ) {
    return null;
  }

  return {
    v: 1,
    domain,
    iat: parsed.iat,
    exp: parsed.exp,
    data: parsed.data,
  };
}
