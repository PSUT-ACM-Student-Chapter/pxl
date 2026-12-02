import { createHmac, timingSafeEqual } from "node:crypto";

// ---------------------------------------------------------------------------
// Cross-app SSO token verifier (Arena -> Reviews).
//
// Reviews never shares a session cookie with Arena (to keep `/r/[code]`
// strictly anonymous for students). Instead, admins and trainers can click
// "Sign in with PXL Arena", which hands off a 60-second HMAC-signed token
// verified here using the shared `PXL_SSO_SECRET`.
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

/** Sentinel stored in password_hash for SSO-provisioned accounts so password login stays disabled while sessions stay valid. */
export const SSO_PASSWORD_SENTINEL = "sso:arena";

function ssoSecret(): string | null {
  const s = process.env.PXL_SSO_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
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

function signSegment(encoded: string, secret: string): string {
  return createHmac("sha256", secret).update(`pxl-sso:v1:${encoded}`).digest("base64url");
}

function safeCompare(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Verify a signed Arena SSO handoff token and return its payload, or null if invalid/expired. */
export function verifySsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): SsoPayload | null {
  if (!token) return null;
  const secret = opts?.secret ?? ssoSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = signSegment(encoded, secret);
  if (!safeCompare(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<SsoPayload>;
    const nowMs = opts?.nowMs ?? Date.now();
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
  } catch {
    return null;
  }
}
