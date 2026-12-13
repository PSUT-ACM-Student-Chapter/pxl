import { randomBytes } from "node:crypto";
import { hmac, safeEqual } from "./crypto";

// ---------------------------------------------------------------------------
// DOMjudge Defense-in-Depth Auth Helpers (Traefik ForwardAuth + Cloudflare):
//
// Why a dedicated host-only `judge_session` cookie + 60s single-use handoff
// token instead of a wildcard `.psutacm.com` cookie:
// `arena_session` MUST stay host-only on `arena.psutacm.com` so `reviews.psutacm.com`
// remains strictly anonymous. When Traefik proxies `judge.psutacm.com`, it calls
// `/api/judge-auth/verify` internally; the browser completes a 60s signed handoff
// via `/api/judge-auth/login` -> `/__judge_auth/callback` to receive a host-only
// `judge_session` cookie scoped strictly to `judge.psutacm.com`.
// ---------------------------------------------------------------------------

export const JUDGE_SESSION_COOKIE = "judge_session";
export const JUDGE_HANDOFF_TTL_MS = 60_000; // 60 seconds
export const JUDGE_SESSION_TTL_SEC = 60 * 60 * 12; // 12 hours
export const JUDGE_CALLBACK_PATH = "/__judge_auth/callback";

const MAX_NEXT_LEN = 512;
const MAX_CONSUMED_NONCES = 1024;
export const STRICT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type JudgeHandoffPayload = {
  v: 1;
  sub: string;
  sv: number; // users.sessionVersion at mint time
  exp: number;
  nonce: string;
};

export type CloudflareAccessGroupShape = {
  name?: string;
  decision?: string;
  session_duration?: string;
  include?: Array<Record<string, unknown>>;
  exclude?: Array<Record<string, unknown>>;
  require?: Array<Record<string, unknown>>;
  is_default?: boolean;
};

function parseOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal && process.env.NODE_ENV !== "production")) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Resolve and validate the configured DOMjudge origin (e.g. https://judge.psutacm.com). */
export function resolveDomjudgeUrl(rawOverride?: string | null): string | null {
  return parseOrigin(rawOverride ?? process.env.DOMJUDGE_URL ?? "");
}

/**
 * Resolve Arena's canonical origin strictly from env (ARENA_URL / NEXT_PUBLIC_APP_URL),
 * NEVER from request Host / X-Forwarded-Host headers (which are `judge.psutacm.com`
 * inside Traefik ForwardAuth and attacker-controlled on direct calls).
 */
export function resolveArenaUrl(rawOverride?: string | null): string | null {
  return parseOrigin(rawOverride ?? process.env.ARENA_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "");
}

/** Constant-time verification of the internal Traefik ForwardAuth shared secret. */
export function verifyForwardAuthSecret(
  provided: string | null | undefined,
  configuredOverride?: string | null,
): boolean {
  const expected = (configuredOverride ?? process.env.JUDGE_FORWARDAUTH_SECRET ?? "").trim();
  if (!expected || expected.length < 16 || !provided) return false;
  return safeEqual(provided.trim(), expected);
}

/**
 * Extract candidate ForwardAuth secrets from the request header and query string.
 * Includes a raw query-param parse (without `+` -> space conversion) so base64
 * secrets interpolated into Traefik `forwardauth.address` labels still verify.
 */
export function extractForwardAuthSecrets(reqUrl: URL, headerSecret: string | null): string[] {
  const candidates: string[] = [];
  const push = (v: string | null | undefined) => {
    const trimmed = v?.trim();
    if (trimmed && !candidates.includes(trimmed)) candidates.push(trimmed);
  };
  push(headerSecret);
  push(reqUrl.searchParams.get("secret"));

  const rawQuery = reqUrl.search.startsWith("?") ? reqUrl.search.slice(1) : "";
  if (rawQuery) {
    for (const pair of rawQuery.split("&")) {
      if (!pair.startsWith("secret=")) continue;
      const rawVal = pair.slice("secret=".length);
      push(rawVal);
      try {
        push(decodeURIComponent(rawVal));
      } catch {
        // Ignore malformed percent-encoding; raw value was already added.
      }
      break;
    }
  }
  return candidates;
}

/** Safe, secret-free diagnostic reason when ForwardAuth secret verification fails. */
export function diagnoseForwardAuthFailure(
  candidates: readonly string[],
  configuredOverride?: string | null,
): "server_secret_missing_or_short" | "request_secret_missing" | "secret_mismatch" {
  const expected = (configuredOverride ?? process.env.JUDGE_FORWARDAUTH_SECRET ?? "").trim();
  if (!expected || expected.length < 16) return "server_secret_missing_or_short";
  if (candidates.length === 0) return "request_secret_missing";
  return "secret_mismatch";
}

/** Sanitize a relative redirect target on the DOMjudge host (blocks open redirects & callback loops). */
export function sanitizeJudgeNext(raw: string | null | undefined, fallback = "/jury"): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NEXT_LEN) return fallback;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) return fallback;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  try {
    const normalized = new URL(trimmed, "https://judge.local");
    if (normalized.origin !== "https://judge.local") return fallback;
    if (normalized.pathname === JUDGE_CALLBACK_PATH || normalized.pathname.startsWith(`${JUDGE_CALLBACK_PATH}/`)) {
      return fallback;
    }
    return `${normalized.pathname}${normalized.search}${normalized.hash}`;
  } catch {
    return fallback;
  }
}

/** Mint a 60-second HMAC-signed handoff token for Arena -> DOMjudge ForwardAuth callback. */
export function mintJudgeHandoffToken(
  input: { sub: string; sessionVersion: number },
  opts?: { nowMs?: number; ttlMs?: number },
): string {
  const nowMs = opts?.nowMs ?? Date.now();
  const payload: JudgeHandoffPayload = {
    v: 1,
    sub: input.sub,
    sv: input.sessionVersion,
    exp: nowMs + (opts?.ttlMs ?? JUDGE_HANDOFF_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmac(`judge-handoff:v1:${encoded}`);
  return `${encoded}.${sig}`;
}

/** Verify a handoff token and return its payload, or null if invalid/expired. */
export function verifyJudgeHandoffToken(
  token: string | null | undefined,
  opts?: { nowMs?: number },
): JudgeHandoffPayload | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = hmac(`judge-handoff:v1:${encoded}`);
  if (!safeEqual(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<JudgeHandoffPayload>;
    const nowMs = opts?.nowMs ?? Date.now();
    if (
      parsed.v !== 1 ||
      typeof parsed.sub !== "string" ||
      !parsed.sub ||
      typeof parsed.sv !== "number" ||
      !Number.isInteger(parsed.sv) ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      parsed.exp <= nowMs ||
      typeof parsed.nonce !== "string" ||
      !parsed.nonce
    ) {
      return null;
    }
    return {
      v: 1,
      sub: parsed.sub,
      sv: parsed.sv,
      exp: parsed.exp,
      nonce: parsed.nonce,
    };
  } catch {
    return null;
  }
}

// Single-use nonce tracker for 60s handoff tokens (prevents replay from logs/history).
const consumedNonces = new Map<string, number>();

/** Returns true on first redemption of `nonce`, false if already redeemed. */
export function consumeHandoffNonce(nonce: string, expMs: number, nowMs = Date.now()): boolean {
  for (const [k, exp] of consumedNonces) {
    if (exp <= nowMs) consumedNonces.delete(k);
  }
  if (consumedNonces.has(nonce)) return false;
  if (consumedNonces.size >= MAX_CONSUMED_NONCES) {
    const oldest = consumedNonces.keys().next().value;
    if (oldest !== undefined) consumedNonces.delete(oldest);
  }
  consumedNonces.set(nonce, expMs);
  return true;
}

/** Sign a host-only `judge_session` cookie value (domain-separated from `arena_session`). */
export function signJudgeSession(userId: string, sessionVersion: number, expiresMs: number): string {
  return `${userId}.${sessionVersion}.${expiresMs}.${hmac(`judge-session:v1:${userId}:${sessionVersion}:${expiresMs}`)}`;
}

/** Verify a `judge_session` cookie value; returns null if missing, malformed, tampered, or expired. */
export function verifyJudgeSession(
  value: string | null | undefined,
  nowMs = Date.now(),
): { id: string; version: number; expires: number } | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [id, v, exp] = parts;
  const version = Number(v);
  const expires = Number(exp);
  if (!id || !Number.isInteger(version) || !Number.isFinite(expires) || expires <= nowMs) return null;
  if (!safeEqual(value, signJudgeSession(id, version, expires))) return null;
  return { id, version, expires };
}

/** Extract a single cookie value from a raw `Cookie` request header. */
export function parseCookieHeader(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) return part.slice(eqIdx + 1).trim();
  }
  return null;
}

/** Format a strict host-only `Set-Cookie` header (intentionally no `Domain` attribute). */
export function buildJudgeSessionCookie(value: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${JUDGE_SESSION_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

/** Format a `Set-Cookie` header that immediately expires `judge_session`. */
export function buildClearJudgeSessionCookie(secure: boolean): string {
  return buildJudgeSessionCookie("", 0, secure);
}

/** True when a ForwardAuth request is a top-level browser HTML navigation (safe to 302-redirect). */
export function isHtmlNavigationRequest(headers: Headers, method: string): boolean {
  if (method !== "GET") return false;
  if (headers.get("x-requested-with")?.toLowerCase() === "xmlhttprequest") return false;
  const fetchMode = headers.get("sec-fetch-mode")?.toLowerCase();
  if (fetchMode && fetchMode !== "navigate") return false;
  const accept = headers.get("accept")?.toLowerCase() ?? "";
  return accept.includes("text/html");
}

/**
 * Build the Cloudflare Access Reusable Policy (or Access Group) PUT payload from
 * authorized emails while preserving existing `decision`, `session_duration`,
 * `exclude`, `require`, `is_default`, and any non-email `include` rules.
 */
export function buildCloudflareAccessGroupPayload(
  existing: CloudflareAccessGroupShape,
  emails: readonly string[],
  kind: "policy" | "group" = "policy",
) {
  const normalized = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => STRICT_EMAIL_RE.test(e)))].sort();
  const nonEmailIncludes = (existing.include ?? []).filter(
    (rule) => !(rule && typeof rule === "object" && "email" in rule),
  );
  return {
    name: existing.name?.trim() || "DOMjudgeJury",
    ...(kind === "policy" ? { decision: existing.decision?.trim() || "allow" } : {}),
    ...(kind === "policy" && existing.session_duration ? { session_duration: existing.session_duration } : {}),
    include: [...nonEmailIncludes, ...normalized.map((email) => ({ email: { email } }))],
    ...(existing.exclude ? { exclude: existing.exclude } : {}),
    ...(existing.require ? { require: existing.require } : {}),
    ...(kind === "group" && typeof existing.is_default === "boolean" ? { is_default: existing.is_default } : {}),
  };
}

/** Format an actionable Cloudflare Access API error (highlighting token permission/scope on 401/403/10000). */
export function formatCloudflareError(
  method: "GET" | "PUT",
  kind: "policy" | "group",
  status: number,
  errors?: { code?: number; message?: string }[],
): string {
  const first = errors?.[0];
  const detail = first?.message
    ? `${first.message}${typeof first.code === "number" ? ` (${first.code})` : ""}`
    : `HTTP ${status}`;
  const resource = kind === "policy" ? "policy" : "group";
  if (status === 401 || status === 403 || first?.code === 10000) {
    const perm =
      kind === "policy"
        ? "Account → Access: Apps and Policies → Edit"
        : "Account → Access: Organizations, Identity Providers, and Groups → Edit";
    return `Cloudflare ${method} ${resource} (${status}): ${detail}. Check CF_API_TOKEN (${perm}, scoped to CF_ACCOUNT_ID).`;
  }
  return `Cloudflare ${method} ${resource} (${status}): ${detail}`;
}
