import { normalizeSecret, verifyReviewsSsoToken, type SsoPayload, type SsoPortal } from "@pxl/policy/tokens";

// ---------------------------------------------------------------------------
// Cross-app SSO token verifier (Arena -> Reviews).
//
// Core HMAC-SHA256 verification lives in `@pxl/policy/tokens`.
// Reviews never shares a session cookie with Arena (to keep `/r/[code]`
// strictly anonymous for students). Instead, admins and trainers can click
// "Sign in with PXL Arena", which hands off a 60-second HMAC-signed token
// verified here using the shared `PXL_SSO_SECRET`.
// ---------------------------------------------------------------------------

export type { SsoPayload, SsoPortal };

/** Sentinel stored in password_hash for SSO-provisioned accounts so password login stays disabled while sessions stay valid. */
export const SSO_PASSWORD_SENTINEL = "sso:arena";

function ssoSecret(): string | null {
  return normalizeSecret(process.env.PXL_SSO_SECRET);
}

export function isSsoEnabled(): boolean {
  return Boolean(ssoSecret());
}

export function arenaSsoUrl(portal: SsoPortal, returnOrigin?: string): string {
  const arenaOrigin = (process.env.NEXT_PUBLIC_ARENA_URL?.trim() || "https://arena.psutacm.com").replace(/\/+$/, "");
  const params = new URLSearchParams({ portal });
  if (returnOrigin) params.set("return_to", returnOrigin);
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
