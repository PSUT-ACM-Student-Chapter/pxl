import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  isFeatureMode,
  isPxlApp,
  normalizeAudienceRule,
  type FeaturePolicyRecord,
  type OverrideEffect,
  type PolicyPrincipalRecord,
  type PolicySnapshot,
  type PxlApp,
  type RoleRecord,
} from "./engine";

// ---------------------------------------------------------------------------
// Shared HMAC-SHA256 Token & Snapshot Envelope Primitives (Node-only).
//
// Security design:
// - Domain separation prefix per protocol (`pxl-sso:v1:` vs `pxl-policy-snapshot:v1:`).
// - Secrets are ALWAYS passed by the caller (per-app isolation: a leaked Reviews
//   secret can never mint Judge Portal or IDE tokens).
// - Constant-time signature verification via `timingSafeEqual`.
// ---------------------------------------------------------------------------

export const MIN_HMAC_SECRET_LENGTH = 16;
export const SSO_TTL_MS = 60_000; // 60 seconds
export const MAX_SSO_TOKEN_BYTES = 8_192;
export const MAX_SNAPSHOT_TOKEN_BYTES = 512_000;
const SHA256_BASE64URL_LEN = 43;
const SSO_DOMAIN = "pxl-sso:v1";
const SNAPSHOT_DOMAIN = "pxl-policy-snapshot:v1";
const STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function normalizeSecret(secret: string | null | undefined): string | null {
  const s = secret?.trim();
  return s && s.length >= MIN_HMAC_SECRET_LENGTH ? s : null;
}

export function safeCompare(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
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
// Cross-app SSO Handoff Tokens: Arena -> Reviews (`aud: "reviews"`)
// ---------------------------------------------------------------------------

export type SsoPortal = "admin" | "trainer";

export type SsoPayload = {
  v: 1;
  aud: "reviews";
  portal: SsoPortal;
  sub: string;
  email: string;
  name: string;
  handle: string | null;
  roles: string[];
  isSuper: boolean;
  exp: number;
  nonce: string;
};

/** Mint a 60-second HMAC-signed SSO handoff token for PXL Reviews. */
export function mintReviewsSsoToken(
  input: Omit<SsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts: { secret: string | null | undefined; nowMs?: number; ttlMs?: number },
): string | null {
  const secret = normalizeSecret(opts.secret);
  if (!secret) return null;
  const nowMs = opts.nowMs ?? Date.now();
  const payload: SsoPayload = {
    v: 1,
    aud: "reviews",
    portal: input.portal,
    sub: input.sub,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim().slice(0, 80),
    handle: input.handle,
    roles: [...new Set(input.roles)],
    isSuper: Boolean(input.isSuper),
    exp: nowMs + (opts.ttlMs ?? SSO_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  return encodeAndSign(SSO_DOMAIN, payload, secret, MAX_SSO_TOKEN_BYTES);
}

/** Verify a signed Reviews SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyReviewsSsoToken(
  token: string | null | undefined,
  opts: { secret: string | null | undefined; nowMs?: number },
): SsoPayload | null {
  const raw = verifyAndDecode(SSO_DOMAIN, token, opts.secret, MAX_SSO_TOKEN_BYTES);
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<SsoPayload>;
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
    typeof parsed.exp !== "number" ||
    !Number.isFinite(parsed.exp) ||
    parsed.exp <= nowMs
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
    exp: parsed.exp,
    nonce: typeof parsed.nonce === "string" ? parsed.nonce : "",
  };
}

// ---------------------------------------------------------------------------
// Cross-domain State-Bound SSO Handoff Tokens (Arena -> Judge Portal / Analytics)
// Each target app passes its own dedicated HMAC secret and audience (`aud`)
// plus a CSRF `state` bound to a host-only HttpOnly cookie.
// ---------------------------------------------------------------------------

export type StateBoundSsoPayload<TAud extends string = string> = {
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

export type JudgeSsoPayload = StateBoundSsoPayload<"judge">;
export type AnalyticsSsoPayload = StateBoundSsoPayload<"analytics">;

export function isValidSsoState(state: string | null | undefined): state is string {
  return typeof state === "string" && STATE_RE.test(state);
}

/** @deprecated Prefer `isValidSsoState` (retained for backward compatibility). */
export const isValidJudgeSsoState = isValidSsoState;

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

const HOST_PORT_RE = /^[a-z0-9.-]+(?::\d+)?$/i;
const PORT_RE = /^\d{1,5}$/;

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

// ---------------------------------------------------------------------------
// Signed Policy Snapshot Envelopes (`pxl-policy-snapshot:v1`)
// Used to distribute cached, verifiable, monotonically versioned PolicySnapshots
// from Arena (control plane) to subscriber apps (Reviews, IDE, future apps).
// ---------------------------------------------------------------------------

export type PolicySnapshotPayload = {
  v: 1;
  aud: PxlApp;
  /** Monotonically non-decreasing version (e.g. revision counter or epoch ms) for anti-rollback. */
  version: number;
  issuedAt: number;
  snapshot: PolicySnapshot;
};

export type SignedPolicySnapshotResult = {
  token: string;
  etag: string;
  payload: PolicySnapshotPayload;
};

/**
 * Compute a deterministic strong HTTP ETag from the snapshot's content
 * (aud + version + snapshot, intentionally excluding `issuedAt` so repeated
 * mints of an unchanged snapshot match `If-None-Match` -> 304 Not Modified).
 */
export function snapshotContentEtag(input: { aud: PxlApp; version: number; snapshot: PolicySnapshot }): string {
  const digest = createHash("sha256")
    .update(JSON.stringify({ v: 1, aud: input.aud, version: input.version, snapshot: input.snapshot }))
    .digest("hex")
    .slice(0, 20);
  return `"pxl-pol-${digest}"`;
}

/** Compute a deterministic strong HTTP ETag from a raw token string. */
export function snapshotEtag(token: string): string {
  const digest = createHash("sha256").update(token).digest("hex").slice(0, 20);
  return `"pxl-pol-${digest}"`;
}

/**
 * Derive a domain-separated bearer auth token for `GET /api/policy/snapshot?app=<aud>`
 * so the raw HMAC signing secret is never transmitted over HTTP headers.
 */
export function derivePolicyPullAuthToken(aud: PxlApp, rawSecret: string | null | undefined): string | null {
  const secret = normalizeSecret(rawSecret);
  if (!secret || !isPxlApp(aud)) return null;
  return createHmac("sha256", secret).update(`pxl-policy-pull:v1:${aud}`).digest("base64url");
}

/**
 * Derive a domain-separated bearer auth token for `POST /api/policy/sync` push webhooks
 * so subscribers can reject unauthenticated requests before buffering/parsing JSON bodies.
 */
export function derivePolicyPushAuthToken(aud: PxlApp, rawSecret: string | null | undefined): string | null {
  const secret = normalizeSecret(rawSecret);
  if (!secret || !isPxlApp(aud)) return null;
  return createHmac("sha256", secret).update(`pxl-policy-push:v1:${aud}`).digest("base64url");
}

function sanitizeRoleRecord(raw: unknown): RoleRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.slug !== "string" || !r.slug.trim() || typeof r.name !== "string") return null;
  return {
    slug: r.slug.trim(),
    name: r.name,
    description: typeof r.description === "string" ? r.description : null,
    color: typeof r.color === "string" ? r.color : "bg-panel text-ink",
    isSystem: Boolean(r.isSystem),
    isSuper: Boolean(r.isSuper),
    capabilities: Array.isArray(r.capabilities) ? r.capabilities.filter((c): c is string => typeof c === "string") : [],
    priority: typeof r.priority === "number" && Number.isFinite(r.priority) ? r.priority : 0,
  };
}

function sanitizeFeatureRecord(key: string, raw: unknown): FeaturePolicyRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  return {
    key,
    // Fail closed if an unrecognized or corrupted feature mode arrives in a snapshot.
    mode: isFeatureMode(f.mode) ? f.mode : "disabled",
    audience: normalizeAudienceRule(f.audience),
    startsAt: typeof f.startsAt === "string" ? f.startsAt : null,
    endsAt: typeof f.endsAt === "string" ? f.endsAt : null,
    message: typeof f.message === "string" ? f.message : null,
    navVisible: typeof f.navVisible === "boolean" ? f.navVisible : true,
  };
}

function sanitizePrincipalRecord(raw: unknown): PolicyPrincipalRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.email !== "string" || !p.email.includes("@")) return null;
  const overridesRaw = p.featureOverrides;
  let featureOverrides: Record<string, OverrideEffect> | undefined;
  if (overridesRaw && typeof overridesRaw === "object" && !Array.isArray(overridesRaw)) {
    const clean: Record<string, OverrideEffect> = {};
    for (const [k, v] of Object.entries(overridesRaw as Record<string, unknown>)) {
      if (UNSAFE_OBJECT_KEYS.has(k)) continue;
      if (v === "allow" || v === "deny") clean[k] = v;
    }
    if (Object.keys(clean).length > 0) featureOverrides = clean;
  }
  return {
    email: p.email.trim().toLowerCase(),
    name: typeof p.name === "string" ? p.name : null,
    roles: Array.isArray(p.roles) ? [...new Set(p.roles.filter((r): r is string => typeof r === "string"))] : [],
    isSuper: Boolean(p.isSuper),
    ...(featureOverrides ? { featureOverrides } : {}),
  };
}

/** Mint a signed, versioned PolicySnapshot token + content-based ETag for a target PXL app. */
export function mintPolicySnapshotToken(
  input: { aud: PxlApp; version: number; snapshot: PolicySnapshot; issuedAt?: number },
  opts: { secret: string | null | undefined },
): SignedPolicySnapshotResult | null {
  const secret = normalizeSecret(opts.secret);
  if (!secret || !isPxlApp(input.aud) || !Number.isSafeInteger(input.version) || input.version < 0) return null;
  const issuedAt = input.issuedAt ?? Date.now();
  if (!Number.isFinite(issuedAt)) return null;
  const payload: PolicySnapshotPayload = {
    v: 1,
    aud: input.aud,
    version: input.version,
    issuedAt,
    snapshot: input.snapshot,
  };
  const token = encodeAndSign(SNAPSHOT_DOMAIN, payload, secret, MAX_SNAPSHOT_TOKEN_BYTES);
  if (!token) return null;
  return { token, etag: snapshotContentEtag({ aud: input.aud, version: input.version, snapshot: input.snapshot }), payload };
}

/**
 * Verify a signed PolicySnapshot token, enforcing target audience, valid structure,
 * and optional anti-rollback minimum version / max age / clock-skew checks.
 */
export function verifyPolicySnapshotToken(
  token: string | null | undefined,
  opts: {
    secret: string | null | undefined;
    expectedAud: PxlApp;
    minVersion?: number;
    maxAgeMs?: number;
    maxFutureSkewMs?: number;
    nowMs?: number;
  },
): PolicySnapshotPayload | null {
  const raw = verifyAndDecode(SNAPSHOT_DOMAIN, token, opts.secret, MAX_SNAPSHOT_TOKEN_BYTES);
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<PolicySnapshotPayload>;
  if (
    parsed.v !== 1 ||
    parsed.aud !== opts.expectedAud ||
    typeof parsed.version !== "number" ||
    !Number.isSafeInteger(parsed.version) ||
    parsed.version < 0 ||
    typeof parsed.issuedAt !== "number" ||
    !Number.isFinite(parsed.issuedAt) ||
    !parsed.snapshot ||
    typeof parsed.snapshot !== "object"
  ) {
    return null;
  }

  if (opts.minVersion !== undefined && parsed.version < opts.minVersion) {
    return null;
  }

  if (opts.maxAgeMs !== undefined || opts.maxFutureSkewMs !== undefined) {
    const nowMs = opts.nowMs ?? Date.now();
    if (opts.maxAgeMs !== undefined && nowMs - parsed.issuedAt > opts.maxAgeMs) return null;
    const maxFutureSkewMs = opts.maxFutureSkewMs ?? 60_000;
    if (parsed.issuedAt - nowMs > maxFutureSkewMs) return null;
  }

  const snapRaw = parsed.snapshot as Record<string, unknown>;
  if (!Array.isArray(snapRaw.roles) || !snapRaw.features || typeof snapRaw.features !== "object" || Array.isArray(snapRaw.features)) {
    return null;
  }

  const roles: RoleRecord[] = [];
  for (const r of snapRaw.roles) {
    const clean = sanitizeRoleRecord(r);
    if (!clean) return null;
    roles.push(clean);
  }

  const features: Record<string, FeaturePolicyRecord> = {};
  for (const [key, val] of Object.entries(snapRaw.features as Record<string, unknown>)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    const clean = sanitizeFeatureRecord(key, val);
    if (!clean) return null;
    features[key] = clean;
  }

  let principals: PolicyPrincipalRecord[] | undefined;
  if (Array.isArray(snapRaw.principals)) {
    principals = [];
    for (const p of snapRaw.principals) {
      const clean = sanitizePrincipalRecord(p);
      if (!clean) return null;
      principals.push(clean);
    }
  }

  return {
    v: 1,
    aud: parsed.aud,
    version: parsed.version,
    issuedAt: parsed.issuedAt,
    snapshot: {
      roles,
      features,
      ...(principals ? { principals } : {}),
    },
  };
}
