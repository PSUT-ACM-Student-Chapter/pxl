import "server-only";
import { randomBytes } from "node:crypto";
import {
  isValidSsoState as isValidSsoStateShared,
  normalizeSecret,
  verifyAnalyticsSsoToken as verifyTokenShared,
  type AnalyticsSsoPayload,
} from "@pxl/policy/tokens";

export const SSO_STATE_COOKIE = "pxl_analytics_sso_state";
export type { AnalyticsSsoPayload };

export function analyticsSsoSecret(): string | null {
  return normalizeSecret(process.env.PXL_ANALYTICS_SSO_SECRET);
}

export function isAnalyticsSsoConfigured(): boolean {
  return Boolean(analyticsSsoSecret());
}

export function generateSsoState(): string {
  return randomBytes(24).toString("base64url");
}

export function isValidSsoState(state: string | null | undefined): state is string {
  return isValidSsoStateShared(state);
}

export function verifyAnalyticsSsoToken(token: string | null | undefined): AnalyticsSsoPayload | null {
  return verifyTokenShared(token, { secret: analyticsSsoSecret() });
}

/** Public browser-reachable URL for PXL Arena (used for SSO browser redirects and deep links). */
export function arenaPublicUrl(): string {
  const raw = process.env.NEXT_PUBLIC_ARENA_URL?.trim() || "https://arena.psutacm.com";
  try {
    return new URL(raw).origin;
  } catch {
    return "https://arena.psutacm.com";
  }
}

/** Canonical public origin of this PXL Analytics deployment. */
export function analyticsAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://analytics.psutacm.com";
  try {
    return new URL(raw).origin;
  } catch {
    return "https://analytics.psutacm.com";
  }
}
