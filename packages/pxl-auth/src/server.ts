import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  isAllowedBrowserOrigin,
  normalizeOrigin,
  sanitizeSafeNextPath,
  SSO_PAUSE_COOKIE,
  SSO_PAUSE_MAX_AGE_SEC,
  type SsoAudience,
  type SsoErrorCode,
  type SsoPortal,
  type SsoPromptMode,
} from "./index";

export {
  isAllowedBrowserOrigin,
  normalizeOrigin,
  sanitizeSafeNextPath,
  SSO_PAUSE_COOKIE,
  SSO_PAUSE_MAX_AGE_SEC,
  type SsoAudience,
  type SsoErrorCode,
  type SsoPortal,
  type SsoPromptMode,
};

// ---------------------------------------------------------------------------
// Node-only Identity, SSO Handoff Tokens, Versioned Session-Cookie Codec,
// and Canonical PXL CORS / Origin Allowlist Helpers (`@pxl/auth/server`).
//
// Security design:
// - Domain separation prefix `pxl-sso:v1:` isolates SSO tokens from policy
//   snapshot envelopes (`pxl-policy-snapshot:v1:`) and session cookies.
// - Per-app secret isolation: callers always pass the target app's dedicated
//   HMAC secret (`PXL_SSO_SECRET`, `PXL_JUDGE_SSO_SECRET`, `PXL_ANALYTICS_SSO_SECRET`).
// - Constant-time signature verification via `timingSafeEqual`.
// - CodeQL-clean canonical origin matching (never echoes raw request/query origins).
// ---------------------------------------------------------------------------

export const MIN_HMAC_SECRET_LENGTH = 16;
export const SSO_TTL_MS = 60_000; // 60 seconds
export const MAX_SSO_TOKEN_BYTES = 8_192;
export const SSO_STATE_BYTES = 18;
const SHA256_BASE64URL_LEN = 43;
const SSO_DOMAIN = "pxl-sso:v1";
const STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const HOST_PORT_RE = /^[a-z0-9.-]+(?::\d+)?$/i;
const PORT_RE = /^\d{1,5}$/;

export function normalizeSecret(secret: string | null | undefined): string | null {
  const s = secret?.trim();
  return s && s.length >= MIN_HMAC_SECRET_LENGTH ? s : null;
}

export function safeCompare(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Generate a cryptographically strong base64url CSRF state token for SSO handoffs. */
export function generateSsoState(bytes = SSO_STATE_BYTES): string {
  const n = Number.isInteger(bytes) && bytes >= 12 && bytes <= 48 ? bytes : SSO_STATE_BYTES;
  return randomBytes(n).toString("base64url");
}

export function isValidSsoState(state: string | null | undefined): state is string {
  return typeof state === "string" && STATE_RE.test(state);
}

/** @deprecated Prefer `isValidSsoState` (retained for backward compatibility). */
export const isValidJudgeSsoState = isValidSsoState;

/** Standard security headers for all SSO start, mint, and callback responses. */
export function ssoNoStoreHeaders(): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  };
}

function signSegment(domain: string, encoded: string, secret: string): string {
  return createHmac("sha256", secret).update(`${domain}:${encoded}`).digest("base64url");
}

function encodeAndSign(domain: string, payload: unknown, secret: string, maxBytes: number): string | null {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  if (encoded.length + 1 + SHA256_BASE64URL_LEN > maxBytes) return null;
  const sig = signSegment(domain, encoded, secret);
  return `${encoded}.${sig}`;
}

function verifyAndDecode(
  domain: string,
  token: string | null | undefined,
  rawSecret: string | null | undefined,
  maxBytes: number,
): unknown | null {
  if (!token || token.length > maxBytes) return null;
  const secret = normalizeSecret(rawSecret);
  if (!secret) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) return null;
  const encoded = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (sig.length !== SHA256_BASE64URL_LEN) return null;
  const expected = signSegment(domain, encoded, secret);
  if (!safeCompare(sig, expected)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Unified State-Bound SSO Handoff Tokens (`aud: "reviews" | "judge" | "ide" | "analytics"`)
// ---------------------------------------------------------------------------

export type StateBoundSsoPayload<TAud extends string = SsoAudience> = {
  v: 1;
  aud: TAud;
  sub: string;
  email: string;
  name: string;
  handle: string | null;
  roles: string[];
  isSuper: boolean;
  state: string;
  exp: number;
  nonce: string;
};

export type ReviewsSsoPayload = StateBoundSsoPayload<"reviews"> & {
  portal: SsoPortal;
};

/** Alias preserved for existing Reviews/Arena callers. */
export type SsoPayload = ReviewsSsoPayload;
export type JudgeSsoPayload = StateBoundSsoPayload<"judge">;
export type AnalyticsSsoPayload = StateBoundSsoPayload<"analytics">;
export type IdeSsoPayload = StateBoundSsoPayload<"ide">;

/** Mint a 60-second HMAC-signed, CSRF-state-bound SSO handoff token for `aud`. */
export function mintStateBoundSsoToken<TAud extends string>(
  aud: TAud,
  input: Omit<StateBoundSsoPayload<TAud>, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  const secret = normalizeSecret(opts.secret);
  if (!secret || typeof aud !== "string" || !aud.trim() || !isValidSsoState(input.state)) return null;
  const nowMs = opts.nowMs ?? Date.now();
  const payload: StateBoundSsoPayload<TAud> = {
    v: 1,
    aud,
    sub: input.sub,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim().slice(0, 80),
    handle: input.handle,
    roles: [...new Set(input.roles)],
    isSuper: Boolean(input.isSuper),
    state: input.state,
    exp: nowMs + (opts.ttlMs ?? SSO_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  return encodeAndSign(SSO_DOMAIN, payload, secret, MAX_SSO_TOKEN_BYTES);
}

/** Verify a signed, CSRF-state-bound SSO handoff token for `aud` and return its payload, or null if invalid/expired. */
export function verifyStateBoundSsoToken<TAud extends string>(
  aud: TAud,
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): StateBoundSsoPayload<TAud> | null {
  if (typeof aud !== "string" || !aud.trim()) return null;
  const raw = verifyAndDecode(SSO_DOMAIN, token, opts.secret, MAX_SSO_TOKEN_BYTES);
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<StateBoundSsoPayload<TAud>>;
  const nowMs = opts.nowMs ?? Date.now();
  if (
    parsed.v !== 1 ||
    parsed.aud !== aud ||
    typeof parsed.sub !== "string" ||
    !parsed.sub ||
    typeof parsed.email !== "string" ||
    !parsed.email.includes("@") ||
    typeof parsed.name !== "string" ||
    !isValidSsoState(parsed.state) ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp <= nowMs ||
    typeof parsed.nonce !== "string" ||
    parsed.nonce.length < 8
  ) {
    return null;
  }
  return {
    v: 1,
    aud,
    sub: parsed.sub,
    email: parsed.email.trim().toLowerCase(),
    name: parsed.name.trim().slice(0, 80) || parsed.email.split("@")[0],
    handle: typeof parsed.handle === "string" ? parsed.handle : null,
    roles: Array.isArray(parsed.roles) ? parsed.roles.filter((r): r is string => typeof r === "string") : [],
    isSuper: Boolean(parsed.isSuper),
    state: parsed.state,
    exp: parsed.exp,
    nonce: parsed.nonce,
  };
}

/** Mint a 60-second HMAC-signed, CSRF-state-bound SSO handoff token for PXL Reviews (`aud: "reviews"`). */
export function mintReviewsSsoToken(
  input: Omit<ReviewsSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  const secret = normalizeSecret(opts.secret);
  if (!secret || (input.portal !== "admin" && input.portal !== "trainer") || !isValidSsoState(input.state)) {
    return null;
  }
  const nowMs = opts.nowMs ?? Date.now();
  const payload: ReviewsSsoPayload = {
    v: 1,
    aud: "reviews",
    portal: input.portal,
    sub: input.sub,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim().slice(0, 80),
    handle: input.handle,
    roles: [...new Set(input.roles)],
    isSuper: Boolean(input.isSuper),
    state: input.state,
    exp: nowMs + (opts.ttlMs ?? SSO_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  return encodeAndSign(SSO_DOMAIN, payload, secret, MAX_SSO_TOKEN_BYTES);
}

/** Verify a signed Reviews SSO handoff token (`aud: "reviews"`) including CSRF `state`, `nonce`, and expiry. */
export function verifyReviewsSsoToken(
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): ReviewsSsoPayload | null {
  const raw = verifyAndDecode(SSO_DOMAIN, token, opts.secret, MAX_SSO_TOKEN_BYTES);
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<ReviewsSsoPayload>;
  const nowMs = opts.nowMs ?? Date.now();
  if (
    parsed.v !== 1 ||
    parsed.aud !== "reviews" ||
    (parsed.portal !== "admin" && parsed.portal !== "trainer") ||
    typeof parsed.sub !== "string" ||
    !parsed.sub ||
    typeof parsed.email !== "string" ||
    !parsed.email.includes("@") ||
    typeof parsed.name !== "string" ||
    !isValidSsoState(parsed.state) ||
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp <= nowMs ||
    typeof parsed.nonce !== "string" ||
    parsed.nonce.length < 8
  ) {
    return null;
  }
  return {
    v: 1,
    aud: "reviews",
    portal: parsed.portal,
    sub: parsed.sub,
    email: parsed.email.trim().toLowerCase(),
    name: parsed.name.trim().slice(0, 80) || parsed.email.split("@")[0],
    handle: typeof parsed.handle === "string" ? parsed.handle : null,
    roles: Array.isArray(parsed.roles) ? parsed.roles.filter((r): r is string => typeof r === "string") : [],
    isSuper: Boolean(parsed.isSuper),
    state: parsed.state,
    exp: parsed.exp,
    nonce: parsed.nonce,
  };
}

/** Mint a 60-second HMAC-signed SSO handoff token for `judge.psutacm.com`. */
export function mintJudgeSsoToken(
  input: Omit<JudgeSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  return mintStateBoundSsoToken("judge", input, opts);
}

/** Verify a signed Judge Portal SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyJudgeSsoToken(
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): JudgeSsoPayload | null {
  return verifyStateBoundSsoToken("judge", token, opts);
}

/** Mint a 60-second HMAC-signed SSO handoff token for `analytics.psutacm.com`. */
export function mintAnalyticsSsoToken(
  input: Omit<AnalyticsSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  return mintStateBoundSsoToken("analytics", input, opts);
}

/** Verify a signed Analytics SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyAnalyticsSsoToken(
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): AnalyticsSsoPayload | null {
  return verifyStateBoundSsoToken("analytics", token, opts);
}

/** Mint a 60-second HMAC-signed SSO handoff token for `ide.psutacm.com`. */
export function mintIdeSsoToken(
  input: Omit<IdeSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  return mintStateBoundSsoToken("ide", input, opts);
}

/** Verify a signed IDE SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyIdeSsoToken(
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): IdeSsoPayload | null {
  return verifyStateBoundSsoToken("ide", token, opts);
}

// ---------------------------------------------------------------------------
// Shared Versioned Session-Cookie Codec (`${id}.${version}.${expires}.${sig}`)
//
// Wire-compatible with existing Arena (`prefix: "session"`) and Reviews
// (`prefix: "admin" | "trainer"`) cookies so active sessions stay valid across deploys.
// ---------------------------------------------------------------------------

export type VersionedSessionToken = {
  id: string;
  version: number;
  expires: number;
};

/** Sign a versioned session cookie value (`${id}.${version}.${expires}.${sig}`). */
export function signVersionedSessionCookie(
  input: VersionedSessionToken & { prefix: string },
  signFn: (payload: string) => string,
): string {
  const sig = signFn(`${input.prefix}:${input.id}:${input.version}:${input.expires}`);
  return `${input.id}.${input.version}.${input.expires}.${sig}`;
}

/** Verify a versioned session cookie value in constant time and return `{ id, version, expires }` or null. */
export function verifyVersionedSessionCookie(
  value: string | undefined,
  opts: {
    prefix: string;
    signFn: (payload: string) => string;
    nowMs?: number;
  },
): VersionedSessionToken | null {
  if (!value || value.length > 512) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [id, v, exp, sig] = parts;
  if (!id || !v || !exp || !sig) return null;
  const version = Number(v);
  const expires = Number(exp);
  const nowMs = opts.nowMs ?? Date.now();
  if (!Number.isInteger(version) || version < 0 || !Number.isFinite(expires) || expires < nowMs) {
    return null;
  }
  const expected = signVersionedSessionCookie({ prefix: opts.prefix, id, version, expires }, opts.signFn);
  if (!safeCompare(value, expected)) return null;
  return { id, version, expires };
}

// ---------------------------------------------------------------------------
// Canonical SSO Origin & Cross-Origin CORS Allowlist Helpers (CodeQL-safe)
// ---------------------------------------------------------------------------

/**
 * Resolve a canonical, allowlisted SSO redirect origin (CodeQL-safe: always returns
 * an untainted allowlist entry or reconstructed localhost literal, never raw `parsed.origin`).
 */
export function resolveAllowedSsoOrigin(
  rawReturnTo: string | null | undefined,
  opts: {
    defaultOrigin: string;
    envUrl?: string | null;
    extraHosts?: string | null;
    nodeEnv?: string;
  },
): string | null {
  const nodeEnv = opts.nodeEnv ?? process.env.NODE_ENV;
  const canonicalFallback = new URL(opts.defaultOrigin).origin;
  const resolvedDefault = (() => {
    const rawEnv = opts.envUrl?.trim();
    if (!rawEnv) return canonicalFallback;
    try {
      const parsedEnv = new URL(rawEnv);
      if (parsedEnv.username || parsedEnv.password) return canonicalFallback;
      if (parsedEnv.protocol === "https:") return parsedEnv.origin;
      if (nodeEnv !== "production" && parsedEnv.protocol === "http:") return parsedEnv.origin;
      return canonicalFallback;
    } catch {
      return canonicalFallback;
    }
  })();

  if (!rawReturnTo) return resolvedDefault;

  try {
    const parsed = new URL(rawReturnTo);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

    const allowed = new Set<string>([resolvedDefault, canonicalFallback]);
    if (opts.extraHosts) {
      for (const part of opts.extraHosts.split(",")) {
        const h = part.trim().toLowerCase();
        if (h && HOST_PORT_RE.test(h)) {
          try {
            allowed.add(new URL(`https://${h}`).origin);
          } catch {
            // Skip malformed host entry.
          }
        }
      }
    }

    // Return canonical allowlisted entry rather than tainted parsed.origin.
    for (const candidate of allowed) {
      if (candidate === parsed.origin) return candidate;
    }

    if (nodeEnv !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      const rawPort = parsed.port;
      if (rawPort) {
        const portNum = Number(rawPort);
        if (!PORT_RE.test(rawPort) || portNum < 1 || portNum > 65535) return null;
      }
      const port = rawPort ? `:${Number(rawPort)}` : "";
      const proto = parsed.protocol === "https:" ? "https:" : "http:";
      const host = parsed.hostname === "127.0.0.1" ? "127.0.0.1" : "localhost";
      return `${proto}//${host}${port}`;
    }
    return null;
  } catch {
    return null;
  }
}

export const PXL_CROSS_APP_ORIGINS = [
  "https://psutacm.com",
  "https://www.psutacm.com",
  "https://reviews.psutacm.com",
  "https://arena.psutacm.com",
  "https://dev-arena.psutacm.com",
  "https://ide.psutacm.com",
] as const;

export const PXL_SESSION_PROBE_ORIGINS = [
  "https://psutacm.com",
  "https://www.psutacm.com",
  "https://ide.psutacm.com",
] as const;

/**
 * Resolve a canonical allowlisted CORS origin (CodeQL-safe: always returns an untainted
 * allowlist entry or reconstructed localhost literal, never raw request `Origin`).
 */
export function resolveAllowedCorsOrigin(
  rawOrigin: string | null | undefined,
  opts: {
    allowedOrigins?: readonly string[];
    extraOriginsCsv?: string | null;
    extraUrls?: readonly (string | null | undefined)[];
    allowLocalhost?: boolean;
    /** Permit explicit `http://` entries configured in `extraOriginsCsv`/`extraUrls` (e.g. LAN ICPC lab Docker). */
    allowExplicitHttp?: boolean;
    nodeEnv?: string;
  } = {},
): string | null {
  if (!rawOrigin) return null;
  const nodeEnv = opts.nodeEnv ?? process.env.NODE_ENV;
  const allowHttpInEnv = nodeEnv !== "production";
  const allowLocalhost = opts.allowLocalhost ?? allowHttpInEnv;

  const allowed = new Set<string>();
  const addUrl = (candidate: string | null | undefined, allowHttp: boolean) => {
    const normalized = normalizeOrigin(candidate, { allowHttp });
    if (normalized) allowed.add(normalized);
  };

  for (const origin of opts.allowedOrigins ?? []) addUrl(origin, allowHttpInEnv);
  const allowExtraHttp = allowHttpInEnv || Boolean(opts.allowExplicitHttp);
  if (opts.extraOriginsCsv) {
    for (const part of opts.extraOriginsCsv.split(",")) addUrl(part, allowExtraHttp);
  }
  for (const extra of opts.extraUrls ?? []) addUrl(extra, allowExtraHttp);

  return isAllowedBrowserOrigin(rawOrigin, [...allowed], { allowLocalhost });
}

/** Build standardized CORS headers (`Vary: Origin` is always included). */
export function buildCorsHeaders(
  allowedOrigin: string | null,
  opts: {
    methods?: string;
    allowHeaders?: string;
    exposeHeaders?: string;
    credentials?: boolean;
    maxAge?: number;
    cacheControl?: string;
  } = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    ...(opts.cacheControl ? { "Cache-Control": opts.cacheControl } : {}),
    Vary: "Origin",
  };
  if (!allowedOrigin) return headers;
  headers["Access-Control-Allow-Origin"] = allowedOrigin;
  if (opts.credentials) headers["Access-Control-Allow-Credentials"] = "true";
  if (opts.methods) headers["Access-Control-Allow-Methods"] = opts.methods;
  if (opts.allowHeaders) headers["Access-Control-Allow-Headers"] = opts.allowHeaders;
  if (opts.exposeHeaders) headers["Access-Control-Expose-Headers"] = opts.exposeHeaders;
  if (opts.maxAge !== undefined) headers["Access-Control-Max-Age"] = String(opts.maxAge);
  return headers;
}
