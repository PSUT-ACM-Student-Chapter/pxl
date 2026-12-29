import {
  generateSsoState,
  isValidSsoState,
  normalizeOrigin,
  normalizeSecret,
  resolveAllowedSsoOrigin,
  safeCompare,
  ssoNoStoreHeaders,
  verifyReviewsSsoToken,
  type SsoPayload,
  type SsoPortal,
  type SsoPromptMode,
} from "@pxl/auth/server";

// ---------------------------------------------------------------------------
// Cross-app SSO token verifier (Arena -> Reviews).
//
// Core HMAC-SHA256 verification and CSRF state primitives live in `@pxl/auth/server`.
// Reviews never shares a session cookie with Arena (to keep `/r/[code]`
// strictly anonymous for students). Instead, admins and trainers sign in via
// `/api/sso/start` -> Arena `/api/sso/reviews` -> `/api/sso/callback`, using
// a 60-second HMAC-signed token bound to an HttpOnly CSRF state cookie and
// single-use Postgres `sso_nonces` table.
// ---------------------------------------------------------------------------

export const REVIEWS_SSO_STATE_COOKIE = "pxl_reviews_sso_state";
export {
  generateSsoState,
  isValidSsoState,
  safeCompare,
  ssoNoStoreHeaders,
  type SsoPayload,
  type SsoPortal,
  type SsoPromptMode,
};

/** Sentinel stored in password_hash for SSO-provisioned accounts so password login stays disabled while sessions stay valid. */
export const SSO_PASSWORD_SENTINEL = "sso:arena";

function ssoSecret(): string | null {
  return normalizeSecret(process.env.PXL_SSO_SECRET);
}

export function isSsoEnabled(): boolean {
  return Boolean(ssoSecret());
}

/** Canonical public origin for PXL Arena (used for SSO redirects and staff return links). */
export function arenaPublicUrl(): string {
  return (
    normalizeOrigin(process.env.NEXT_PUBLIC_ARENA_URL, {
      allowHttp: process.env.NODE_ENV !== "production",
    }) ?? "https://arena.psutacm.com"
  );
}

/** Canonical allowlisted Reviews origin (prevents Host/X-Forwarded-Host redirect poisoning). */
export function resolveReviewsOrigin(rawOrigin: string | null | undefined): string {
  return (
    resolveAllowedSsoOrigin(rawOrigin, {
      defaultOrigin: "https://reviews.psutacm.com",
      envUrl: process.env.NEXT_PUBLIC_APP_URL,
    }) ?? "https://reviews.psutacm.com"
  );
}

const ARENA_SSO_V2_OK_TTL_MS = 5 * 60_000;
const ARENA_SSO_V2_RETRY_TTL_MS = 30_000;
const globalForSsoReady = globalThis as unknown as {
  arenaSsoV2Cache?: { ready: boolean; expiresAt: number };
};

/**
 * Checks whether the configured Arena deployment advertises `ssoV2: true` on `/api/health`
 * (CSRF state-bound tokens + `prompt=none` silent SSO support). Prevents deploy-skew outages
 * while `reviews.psutacm.com` runs ahead of `arena-prod`, and preserves local break-glass login
 * if Arena is temporarily unreachable.
 */
export async function isArenaSsoV2Ready(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!isSsoEnabled()) return false;
  const now = Date.now();
  const cached = globalForSsoReady.arenaSsoV2Cache;
  if (cached && cached.expiresAt > now) return cached.ready;

  const probeOrigin =
    normalizeOrigin(process.env.ARENA_INTERNAL_URL, { allowHttp: true }) ?? arenaPublicUrl();
  try {
    const res = await fetchImpl(`${probeOrigin}/api/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1_500),
    });
    const data = res.ok ? ((await res.json().catch(() => null)) as { ok?: unknown; ssoV2?: unknown } | null) : null;
    const ready = Boolean(data && data.ok === true && data.ssoV2 === true);
    globalForSsoReady.arenaSsoV2Cache = {
      ready,
      expiresAt: now + (ready ? ARENA_SSO_V2_OK_TTL_MS : ARENA_SSO_V2_RETRY_TTL_MS),
    };
    return ready;
  } catch {
    globalForSsoReady.arenaSsoV2Cache = {
      ready: false,
      expiresAt: now + ARENA_SSO_V2_RETRY_TTL_MS,
    };
    return false;
  }
}

/** Build the Arena SSO handoff URL with CSRF `state`, `return_to`, and optional `prompt=none`. */
export function arenaSsoUrl(
  portal: SsoPortal,
  opts: { returnOrigin?: string; state: string; prompt?: SsoPromptMode },
): string {
  const arenaOrigin = arenaPublicUrl();
  const params = new URLSearchParams({ portal, state: opts.state });
  if (opts.returnOrigin) params.set("return_to", opts.returnOrigin);
  if (opts.prompt === "none") params.set("prompt", "none");
  return `${arenaOrigin}/api/sso/reviews?${params}`;
}

/** Verify a signed Arena SSO handoff token and return its payload, or null if invalid/expired. */
export function verifySsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): SsoPayload | null {
  return verifyReviewsSsoToken(token, {
    secret: opts?.secret ?? ssoSecret(),
    nowMs: opts?.nowMs,
  });
}
