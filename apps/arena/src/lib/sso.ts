import {
  SSO_TTL_MS,
  isValidJudgeSsoState,
  isValidSsoState,
  mintAnalyticsSsoToken as mintAnalyticsTokenShared,
  mintJudgeSsoToken as mintJudgeTokenShared,
  mintReviewsSsoToken,
  normalizeOrigin,
  normalizeSecret,
  resolveAllowedSsoOrigin,
  verifyAnalyticsSsoToken as verifyAnalyticsTokenShared,
  verifyJudgeSsoToken as verifyJudgeTokenShared,
  verifyReviewsSsoToken,
  type AnalyticsSsoPayload,
  type JudgeSsoPayload,
  type SsoPayload,
  type SsoPortal,
} from "@pxl/auth/server";

// ---------------------------------------------------------------------------
// Cross-app SSO handoff tokens (Arena -> Reviews, Judge Portal, & Analytics).
//
// Core HMAC-SHA256 minting, verification & canonical origin allowlisting live
// in `@pxl/auth/server`. This module binds Arena's per-app environment
// secrets and default origins.
//
// Why one-time signed handoff tokens instead of a wildcard `.psutacm.com` cookie:
// PXL Reviews MUST stay strictly anonymous for students submitting lecture
// reviews on `/r/[code]`. Keeping `arena_session` host-only ensures no student
// identity cookie is ever sent to `reviews.psutacm.com`, while still giving
// committee admins and trainers one-click sign-in via PXL Arena.
// ---------------------------------------------------------------------------

export {
  SSO_TTL_MS,
  isValidJudgeSsoState,
  isValidSsoState,
  type AnalyticsSsoPayload,
  type JudgeSsoPayload,
  type SsoPayload,
  type SsoPortal,
};

function ssoSecret(): string | null {
  return normalizeSecret(process.env.PXL_SSO_SECRET);
}

export function isSsoConfigured(): boolean {
  return Boolean(ssoSecret());
}

/** Mint a 60-second HMAC-signed SSO handoff token for Reviews. */
export function mintSsoToken(
  input: Omit<SsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts?: { secret?: string; nowMs?: number; ttlMs?: number },
): string | null {
  return mintReviewsSsoToken(input, {
    secret: opts?.secret ?? ssoSecret(),
    nowMs: opts?.nowMs,
    ttlMs: opts?.ttlMs,
  });
}

/** Verify a signed Reviews SSO handoff token and return its payload, or null if invalid/expired. */
export function verifySsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): SsoPayload | null {
  return verifyReviewsSsoToken(token, {
    secret: opts?.secret ?? ssoSecret(),
    nowMs: opts?.nowMs,
  });
}

/** Allowed Reviews origins for SSO redirect handoff (returns canonical allowlisted origin). */
export function resolveReviewsSsoOrigin(
  rawReturnTo: string | null,
  envReviewsUrl?: string,
  nodeEnv?: string,
): string | null {
  return resolveAllowedSsoOrigin(rawReturnTo, {
    defaultOrigin: "https://reviews.psutacm.com",
    envUrl: envReviewsUrl ?? process.env.NEXT_PUBLIC_REVIEWS_URL,
    nodeEnv,
  });
}

// ---------------------------------------------------------------------------
// Cross-domain SSO handoff tokens (Arena -> Judge Portal: judge.psutacm.com).
// Uses dedicated `PXL_JUDGE_SSO_SECRET` (never falls back to Reviews' secret)
// plus `aud: "judge"` and a CSRF `state` bound to a Judge Portal HttpOnly cookie.
// ---------------------------------------------------------------------------

function judgeSsoSecret(): string | null {
  return normalizeSecret(process.env.PXL_JUDGE_SSO_SECRET);
}

export function isJudgeSsoConfigured(): boolean {
  return Boolean(judgeSsoSecret());
}

/** Mint a 60-second HMAC-signed SSO handoff token for `judge.psutacm.com`. */
export function mintJudgeSsoToken(
  input: Omit<JudgeSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts?: { secret?: string; nowMs?: number; ttlMs?: number },
): string | null {
  return mintJudgeTokenShared(input, {
    secret: opts?.secret ?? judgeSsoSecret(),
    nowMs: opts?.nowMs,
    ttlMs: opts?.ttlMs,
  });
}

/** Verify a signed Judge Portal SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyJudgeSsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): JudgeSsoPayload | null {
  return verifyJudgeTokenShared(token, {
    secret: opts?.secret ?? judgeSsoSecret(),
    nowMs: opts?.nowMs,
  });
}

/** Allowed Judge Portal origins for SSO redirect handoff (returns canonical allowlisted origin). */
export function resolveJudgeSsoOrigin(
  rawReturnTo: string | null,
  opts?: { envJudgeUrl?: string; envJudgeHosts?: string; nodeEnv?: string },
): string | null {
  return resolveAllowedSsoOrigin(rawReturnTo, {
    defaultOrigin: "https://judge.psutacm.com",
    envUrl: opts?.envJudgeUrl ?? process.env["JUDGE_URL"] ?? process.env["NEXT_PUBLIC_JUDGE_URL"],
    extraHosts: opts?.envJudgeHosts ?? process.env.JUDGE_PORTAL_HOSTS,
    nodeEnv: opts?.nodeEnv,
  });
}

/** Resolve a canonical trusted Judge Portal origin from request Host headers (for start/callback/logout redirects). */
export function resolveTrustedJudgeOrigin(
  headersLike: { get(name: string): string | null },
  opts?: { envJudgeUrl?: string; envJudgeHosts?: string; nodeEnv?: string },
): string | null {
  const rawHost = (headersLike.get("host") ?? headersLike.get("x-forwarded-host"))
    ?.split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .at(-1);
  if (rawHost && /^[a-z0-9.-]+(?::\d+)?$/i.test(rawHost)) {
    const nodeEnv = opts?.nodeEnv ?? process.env.NODE_ENV;
    const proto = nodeEnv === "production" ? "https" : "http";
    const matched = resolveJudgeSsoOrigin(`${proto}://${rawHost}`, opts);
    if (matched) return matched;
  }
  return resolveJudgeSsoOrigin(null, opts);
}

/**
 * Resolve the canonical public origin of PXL Arena, safely avoiding self-links
 * on Mode 2 Judge Portal containers where `NEXT_PUBLIC_APP_URL` is `judge.psutacm.com`.
 */
export function resolveArenaPublicOrigin(excludeOrigin?: string | null): string {
  const allowHttp = process.env.NODE_ENV !== "production";
  const configuredApp = normalizeOrigin(process.env["NEXT_PUBLIC_APP_URL"], { allowHttp });
  return (
    normalizeOrigin(process.env["ARENA_URL"], { allowHttp }) ??
    normalizeOrigin(process.env["NEXT_PUBLIC_ARENA_URL"], { allowHttp }) ??
    (configuredApp && configuredApp !== excludeOrigin ? configuredApp : null) ??
    "https://arena.psutacm.com"
  );
}

// ---------------------------------------------------------------------------
// Cross-domain SSO handoff tokens (Arena -> Analytics: analytics.psutacm.com).
// Uses dedicated `PXL_ANALYTICS_SSO_SECRET` (never falls back to Reviews/Judge secrets)
// plus `aud: "analytics"` and a CSRF `state` bound to a host-only HttpOnly cookie.
// ---------------------------------------------------------------------------

function analyticsSsoSecret(): string | null {
  return normalizeSecret(process.env.PXL_ANALYTICS_SSO_SECRET);
}

export function isAnalyticsSsoConfigured(): boolean {
  return Boolean(analyticsSsoSecret());
}

/** Mint a 60-second HMAC-signed SSO handoff token for `analytics.psutacm.com`. */
export function mintAnalyticsSsoToken(
  input: Omit<AnalyticsSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts?: { secret?: string; nowMs?: number; ttlMs?: number },
): string | null {
  return mintAnalyticsTokenShared(input, {
    secret: opts?.secret ?? analyticsSsoSecret(),
    nowMs: opts?.nowMs,
    ttlMs: opts?.ttlMs,
  });
}

/** Verify a signed Analytics SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyAnalyticsSsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): AnalyticsSsoPayload | null {
  return verifyAnalyticsTokenShared(token, {
    secret: opts?.secret ?? analyticsSsoSecret(),
    nowMs: opts?.nowMs,
  });
}

/** Allowed PXL Analytics origins for SSO redirect handoff (returns canonical allowlisted origin). */
export function resolveAnalyticsSsoOrigin(
  rawReturnTo: string | null,
  opts?: { envAnalyticsUrl?: string; nodeEnv?: string },
): string | null {
  return resolveAllowedSsoOrigin(rawReturnTo, {
    defaultOrigin: "https://analytics.psutacm.com",
    envUrl: opts?.envAnalyticsUrl ?? process.env.NEXT_PUBLIC_ANALYTICS_URL,
    nodeEnv: opts?.nodeEnv,
  });
}
