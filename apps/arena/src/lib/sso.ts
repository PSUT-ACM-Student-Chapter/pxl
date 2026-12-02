import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// ---------------------------------------------------------------------------
// Cross-app SSO handoff tokens (Arena -> Reviews).
//
// Why one-time signed handoff tokens instead of a wildcard `.psutacm.com` cookie:
// PXL Reviews MUST stay strictly anonymous for students submitting lecture
// reviews on `/r/[code]`. Keeping `arena_session` host-only ensures no student
// identity cookie is ever sent to `reviews.psutacm.com`, while still giving
// committee admins and trainers one-click sign-in via PXL Arena.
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

export const SSO_TTL_MS = 60_000; // 60 seconds

function ssoSecret(): string | null {
  const s = process.env.PXL_SSO_SECRET?.trim();
  return s && s.length >= 16 ? s : null;
}

export function isSsoConfigured(): boolean {
  return Boolean(ssoSecret());
}

function signSegment(encoded: string, secret: string): string {
  return createHmac("sha256", secret).update(`pxl-sso:v1:${encoded}`).digest("base64url");
}

function safeCompare(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Mint a 60-second HMAC-signed SSO handoff token for Reviews. */
export function mintSsoToken(
  input: Omit<SsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts?: { secret?: string; nowMs?: number; ttlMs?: number },
): string | null {
  const secret = opts?.secret ?? ssoSecret();
  if (!secret) return null;
  const nowMs = opts?.nowMs ?? Date.now();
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
    exp: nowMs + (opts?.ttlMs ?? SSO_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signSegment(encoded, secret);
  return `${encoded}.${sig}`;
}

/** Verify a signed SSO handoff token and return its payload, or null if invalid/expired. */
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
