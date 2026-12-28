import {
  SSO_TTL_MS,
  isValidJudgeSsoState,
  mintAnalyticsSsoToken as mintAnalyticsTokenShared,
  mintJudgeSsoToken as mintJudgeTokenShared,
  mintReviewsSsoToken,
  normalizeSecret,
  verifyAnalyticsSsoToken as verifyAnalyticsTokenShared,
  verifyJudgeSsoToken as verifyJudgeTokenShared,
  verifyReviewsSsoToken,
  type AnalyticsSsoPayload,
  type JudgeSsoPayload,
  type SsoPayload,
  type SsoPortal,
} from "@pxl/policy/tokens";

// ---------------------------------------------------------------------------
// Cross-app SSO handoff tokens (Arena -> Reviews, Judge Portal, & Analytics).
//
// Core HMAC-SHA256 minting & verification lives in `@pxl/policy/tokens`.
// This module binds Arena's per-app environment secrets and canonical origin
// allowlists.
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

/** Allowed Reviews origins for SSO redirect handoff. */
export function resolveReviewsSsoOrigin(rawReturnTo: string | null, envReviewsUrl?: string): string | null {
  const defaultOrigin = (() => {
    try {
      return new URL(envReviewsUrl || process.env.NEXT_PUBLIC_REVIEWS_URL || "https://reviews.psutacm.com").origin;
    } catch {
      return "https://reviews.psutacm.com";
    }
  })();

  if (!rawReturnTo) return defaultOrigin;
  try {
    const parsed = new URL(rawReturnTo);
    const allowed = new Set([defaultOrigin, "https://reviews.psutacm.com"]);
    if (allowed.has(parsed.origin)) return parsed.origin;
    if (process.env.NODE_ENV !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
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
  const envUrl = opts?.envJudgeUrl ?? process.env["JUDGE_URL"] ?? process.env["NEXT_PUBLIC_JUDGE_URL"];
  const defaultOrigin = (() => {
    try {
      return new URL(envUrl || "https://judge.psutacm.com").origin;
    } catch {
      return "https://judge.psutacm.com";
    }
  })();

  if (!rawReturnTo) return defaultOrigin;
  try {
    const parsed = new URL(rawReturnTo);
    const allowed = new Set<string>([defaultOrigin, "https://judge.psutacm.com"]);
    const rawHosts = opts?.envJudgeHosts ?? process.env.JUDGE_PORTAL_HOSTS ?? "";
    for (const part of rawHosts.split(",")) {
      const h = part.trim().toLowerCase();
      if (h && /^[a-z0-9.-]+(?::\d+)?$/.test(h)) {
        try {
          allowed.add(new URL(`https://${h}`).origin);
        } catch {
          // skip malformed host entry
        }
      }
    }
    // Return canonical allowlisted entry rather than tainted parsed.origin.
    for (const candidate of allowed) {
      if (candidate === parsed.origin) return candidate;
    }
    const nodeEnv = opts?.nodeEnv ?? process.env.NODE_ENV;
    if (nodeEnv !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      const port = parsed.port ? `:${parsed.port}` : "";
      const proto = parsed.protocol === "https:" ? "https:" : "http:";
      const host = parsed.hostname === "127.0.0.1" ? "127.0.0.1" : "localhost";
      return `${proto}//${host}${port}`;
    }
    return null;
  } catch {
    return null;
  }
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

/** Allowed PXL Analytics origins for SSO redirect handoff. */
export function resolveAnalyticsSsoOrigin(
  rawReturnTo: string | null,
  opts?: { envAnalyticsUrl?: string; nodeEnv?: string },
): string | null {
  const defaultOrigin = (() => {
    try {
      return new URL(opts?.envAnalyticsUrl || process.env.NEXT_PUBLIC_ANALYTICS_URL || "https://analytics.psutacm.com").origin;
    } catch {
      return "https://analytics.psutacm.com";
    }
  })();

  if (!rawReturnTo) return defaultOrigin;
  try {
    const parsed = new URL(rawReturnTo);
    const allowed = new Set([defaultOrigin, "https://analytics.psutacm.com"]);
    for (const candidate of allowed) {
      if (candidate === parsed.origin) return candidate;
    }
    const nodeEnv = opts?.nodeEnv ?? process.env.NODE_ENV;
    if (nodeEnv !== "production" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
      const port = parsed.port ? `:${parsed.port}` : "";
      const proto = parsed.protocol === "https:" ? "https:" : "http:";
      const host = parsed.hostname === "127.0.0.1" ? "127.0.0.1" : "localhost";
      return `${proto}//${host}${port}`;
    }
    return null;
  } catch {
    return null;
  }
}
