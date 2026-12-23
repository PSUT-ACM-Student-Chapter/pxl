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

// ---------------------------------------------------------------------------
// Cross-domain SSO handoff tokens (Arena -> Judge Portal: judge.psutacm.com).
// Uses dedicated `PXL_JUDGE_SSO_SECRET` (never falls back to Reviews' secret)
// plus `aud: "judge"` and a CSRF `state` bound to a Judge Portal HttpOnly cookie.
// ---------------------------------------------------------------------------

export type JudgeSsoPayload = {
  v: 1;
  aud: "judge";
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

const STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function isValidJudgeSsoState(state: string | null | undefined): state is string {
  return typeof state === "string" && STATE_RE.test(state);
}

function judgeSsoSecret(): string | null {
  const dedicated = process.env.PXL_JUDGE_SSO_SECRET?.trim();
  return dedicated && dedicated.length >= 16 ? dedicated : null;
}

export function isJudgeSsoConfigured(): boolean {
  return Boolean(judgeSsoSecret());
}

/** Mint a 60-second HMAC-signed SSO handoff token for `judge.psutacm.com`. */
export function mintJudgeSsoToken(
  input: Omit<JudgeSsoPayload, "v" | "aud" | "exp" | "nonce">,
  opts?: { secret?: string; nowMs?: number; ttlMs?: number },
): string | null {
  const secret = opts?.secret ?? judgeSsoSecret();
  if (!secret || !isValidJudgeSsoState(input.state)) return null;
  const nowMs = opts?.nowMs ?? Date.now();
  const payload: JudgeSsoPayload = {
    v: 1,
    aud: "judge",
    sub: input.sub,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim().slice(0, 80),
    handle: input.handle,
    roles: [...new Set(input.roles)],
    isSuper: Boolean(input.isSuper),
    state: input.state,
    exp: nowMs + (opts?.ttlMs ?? SSO_TTL_MS),
    nonce: randomBytes(12).toString("base64url"),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signSegment(encoded, secret);
  return `${encoded}.${sig}`;
}

/** Verify a signed Judge Portal SSO handoff token and return its payload, or null if invalid/expired. */
export function verifyJudgeSsoToken(
  token: string | null | undefined,
  opts?: { secret?: string; nowMs?: number },
): JudgeSsoPayload | null {
  if (!token) return null;
  const secret = opts?.secret ?? judgeSsoSecret();
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = signSegment(encoded, secret);
  if (!safeCompare(sig, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<JudgeSsoPayload>;
    const nowMs = opts?.nowMs ?? Date.now();
    if (
      parsed.v !== 1 ||
      parsed.aud !== "judge" ||
      typeof parsed.sub !== "string" ||
      !parsed.sub ||
      typeof parsed.email !== "string" ||
      !parsed.email.includes("@") ||
      typeof parsed.name !== "string" ||
      !isValidJudgeSsoState(parsed.state) ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= nowMs ||
      typeof parsed.nonce !== "string" ||
      parsed.nonce.length < 8
    ) {
      return null;
    }
    return {
      v: 1,
      aud: "judge",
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
  } catch {
    return null;
  }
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
