// Browser-safe identity, safe-redirect, origin validation, session probe, and
// cross-tab auth sync helpers shared across Arena, IDE, Reviews, Analytics, and Site.
//
// IMPORTANT: Keep this entrypoint 100% browser-safe (ZERO `node:*` imports).
// Node-only HMAC SSO tokens, session codecs, and server CORS helpers live in `@pxl/auth/server`.

export const SSO_PAUSE_COOKIE = "pxl_sso_paused";
export const SSO_PAUSE_MAX_AGE_SEC = 60 * 60; // 1 hour

export type SsoPortal = "admin" | "trainer";
export type SsoAudience = "reviews" | "judge" | "ide" | "analytics";
export type SsoPromptMode = "none" | "login";

export type SsoErrorCode =
  | "none"
  | "invalid"
  | "inactive"
  | "not_authorized"
  | "test_account"
  | "disabled"
  | "csrf"
  | "replayed"
  | "forbidden"
  | "banned"
  | "icpc_locked";

export type PxlSignedOutSession = {
  signedIn: false;
};

export type PxlSignedInSession = {
  signedIn: true;
  name: string;
  handle: string | null;
  profileUrl: string;
};

export type PxlSessionInfo = PxlSignedOutSession | PxlSignedInSession;

export type IdeSessionUser = {
  id: string;
  name: string;
  handle: string | null;
};

export type IdeSessionResponse =
  | { ok: true; authenticated: false }
  | {
      ok: true;
      authenticated: true;
      token: string;
      expiresAt: string;
      user: IdeSessionUser;
    };

export type ArenaIdeSessionProbeResult =
  | { ok: true; authenticated: true; token: string; expiresAtMs: number; user: IdeSessionUser }
  | { ok: true; authenticated: false }
  | { ok: false };

export type AuthSyncMessage = {
  type: "session_changed" | "signed_out" | "token_updated";
  source?: string;
  at: number;
};

const DEFAULT_MAX_NEXT_LEN = 512;
const DEFAULT_DISALLOWED_NEXT_PREFIXES = ["/login", "/auth"] as const;
const CONTROL_OR_BACKSLASH_RE = /[\u0000-\u001f\u007f\\]/;
const PORT_RE = /^\d{1,5}$/;

/**
 * Validate a relative post-login redirect path (`?next=...`).
 * Prevents open redirects (`//evil.com`, `https://evil.com`, `/\evil.com`) and
 * auth redirect loops (`/login`, `/auth/*`).
 */
export function sanitizeSafeNextPath(
  raw: string | null | undefined,
  opts?: {
    maxLen?: number;
    disallowedPrefixes?: readonly string[];
  },
): string | null {
  if (typeof raw !== "string") return null;
  const maxLen = opts?.maxLen ?? DEFAULT_MAX_NEXT_LEN;
  if (raw.length === 0 || raw.length > maxLen) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (CONTROL_OR_BACKSLASH_RE.test(raw)) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw, "https://pxl.local");
  } catch {
    return null;
  }

  if (parsed.origin !== "https://pxl.local") return null;
  if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) return null;

  const disallowed = opts?.disallowedPrefixes ?? DEFAULT_DISALLOWED_NEXT_PREFIXES;
  for (const prefix of disallowed) {
    if (parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`)) {
      return null;
    }
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

/**
 * Parse and return a canonical HTTP(S) origin string (`https://host[:port]`),
 * rejecting embedded credentials, invalid protocols, and port 0.
 */
export function normalizeOrigin(
  raw: string | null | undefined,
  opts?: { allowHttp?: boolean },
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== "https:" && !(opts?.allowHttp && parsed.protocol === "http:")) {
      return null;
    }
    if (parsed.port) {
      const portNum = Number(parsed.port);
      if (!PORT_RE.test(parsed.port) || portNum < 1 || portNum > 65535) return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Match a browser origin against a canonical allowlist (plus optional localhost/127.0.0.1 in dev).
 * Always returns the canonical allowlisted entry or reconstructed localhost literal — never raw input.
 */
export function isAllowedBrowserOrigin(
  rawOrigin: string | null | undefined,
  allowedOrigins: readonly string[],
  opts?: { allowLocalhost?: boolean },
): string | null {
  if (!rawOrigin) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;

  for (const entry of allowedOrigins) {
    const canonical = normalizeOrigin(entry, { allowHttp: true });
    if (canonical && canonical === parsed.origin) return canonical;
  }

  if (opts?.allowLocalhost && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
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
}

function buildCombinedSignal(signal?: AbortSignal, timeoutMs?: number): AbortSignal | undefined {
  const timeoutSignal =
    timeoutMs && timeoutMs > 0 && typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  if (signal && timeoutSignal && "any" in AbortSignal) {
    return AbortSignal.any([signal, timeoutSignal]);
  }
  return signal ?? timeoutSignal;
}

function sanitizeSameOriginProfileUrl(rawProfileUrl: unknown, arenaBaseOrigin: string): string {
  if (typeof rawProfileUrl !== "string") return arenaBaseOrigin;
  try {
    const parsed = new URL(rawProfileUrl);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password &&
      parsed.origin === arenaBaseOrigin
    ) {
      return `${arenaBaseOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Fall back to canonical Arena origin.
  }
  return arenaBaseOrigin;
}

/**
 * Lightweight credentialed session check against Arena's `GET /api/auth/session`.
 * Used by sibling sites (`psutacm.com`) to show a progressive-enhancement `@handle` pill.
 * Returns `null` on offline/CORS/server errors so callers degrade quietly.
 */
export async function probeArenaSession(
  arenaOrigin: string,
  opts?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<PxlSessionInfo | null> {
  const base = normalizeOrigin(arenaOrigin, { allowHttp: true });
  if (!base) return null;
  const fetchFn = opts?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${base}/api/auth/session`, {
      credentials: "include",
      cache: "no-store",
      signal: buildCombinedSignal(opts?.signal, opts?.timeoutMs ?? 6_000),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || typeof data !== "object") return null;
    if (data.signedIn === false) return { signedIn: false };
    if (
      data.signedIn === true &&
      typeof data.name === "string" &&
      typeof data.profileUrl === "string"
    ) {
      return {
        signedIn: true,
        name: data.name,
        handle: typeof data.handle === "string" ? data.handle : null,
        profileUrl: sanitizeSameOriginProfileUrl(data.profileUrl, base),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Silently probe Arena's `POST /api/ide/session` with `credentials: "include"` to bootstrap
 * or refresh a cookie-backed Arena IDE bearer token.
 * Network/5xx errors return `{ ok: false }` so callers never falsely sign users out offline.
 */
export async function probeArenaIdeSession(
  arenaOrigin: string,
  opts?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    defaultTtlMs?: number;
  },
): Promise<ArenaIdeSessionProbeResult> {
  const base = normalizeOrigin(arenaOrigin, { allowHttp: true });
  if (!base) return { ok: false };
  const fetchFn = opts?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${base}/api/ide/session`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      signal: buildCombinedSignal(opts?.signal, opts?.timeoutMs ?? 8_000),
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || typeof data !== "object" || data.ok !== true) return { ok: false };
    if (data.authenticated === false) return { ok: true, authenticated: false };
    if (data.authenticated !== true) return { ok: false };
    const token = typeof data.token === "string" && data.token.length > 0 ? data.token : null;
    const rawUser = data.user && typeof data.user === "object" ? (data.user as Record<string, unknown>) : null;
    if (
      !token ||
      !rawUser ||
      typeof rawUser.id !== "string" ||
      !rawUser.id ||
      typeof rawUser.name !== "string"
    ) {
      return { ok: false };
    }
    const parsedExp = typeof data.expiresAt === "string" ? Date.parse(data.expiresAt) : Number.NaN;
    const fallbackTtl = opts?.defaultTtlMs ?? 2 * 3600_000;
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : Date.now() + fallbackTtl;
    return {
      ok: true,
      authenticated: true,
      token,
      expiresAtMs,
      user: {
        id: rawUser.id,
        name: rawUser.name,
        handle: typeof rawUser.handle === "string" ? rawUser.handle : null,
      },
    };
  } catch {
    return { ok: false };
  }
}

/** Broadcast an auth state change across tabs of the same origin via BroadcastChannel. */
export function broadcastAuthSync(
  channelName: string,
  msg: Omit<AuthSyncMessage, "at">,
): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(channelName);
    ch.postMessage({ ...msg, at: Date.now() } satisfies AuthSyncMessage);
    ch.close();
  } catch {
    // Ignore in restricted browsing contexts (e.g. sandboxed iframes).
  }
}

/** Subscribe to cross-tab auth state changes on the same origin. Returns an unsubscribe callback. */
export function subscribeAuthSync(
  channelName: string,
  onMessage: (msg: AuthSyncMessage) => void,
): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const ch = new BroadcastChannel(channelName);
    const handler = (event: MessageEvent<unknown>) => {
      const data = event.data as Partial<AuthSyncMessage> | null;
      if (
        data &&
        typeof data === "object" &&
        (data.type === "session_changed" || data.type === "signed_out" || data.type === "token_updated") &&
        typeof data.at === "number"
      ) {
        onMessage(data as AuthSyncMessage);
      }
    };
    ch.addEventListener("message", handler);
    return () => {
      ch.removeEventListener("message", handler);
      ch.close();
    };
  } catch {
    return () => {};
  }
}
