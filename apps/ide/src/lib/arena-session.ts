import type { ArenaUser, IdeSessionResponse } from "@pxl/ide-protocol/contest";
import type { WorkspaceStorageKeys } from "./arena-target";

export type ArenaAuthMethod = "cookie" | "redirect";

export type ArenaAuthMeta = {
  method: ArenaAuthMethod;
  /** Epoch ms when the current bearer token expires. */
  expiresAt?: number;
};

/** Refresh silent cookie-backed tokens once fewer than 30 minutes remain. */
export const ARENA_TOKEN_REFRESH_LEAD_MS = 30 * 60_000;
/** Throttle tab-focus silent session checks while signed out (detects fresh Arena sign-in). */
export const ARENA_SESSION_FOCUS_THROTTLE_MS = 60_000;
/** Throttle tab-focus checks for already-authenticated fresh cookie sessions (5m avoids lab NAT query bursts). */
export const ARENA_SESSION_AUTHED_FOCUS_THROTTLE_MS = 5 * 60_000;
/** Default redirect launch token TTL (matches Arena's 12h IDE_TOKEN_TTL_MS). */
export const ARENA_REDIRECT_TOKEN_TTL_MS = 12 * 3600_000;

export function ideSessionEndpointUrl(arenaOrigin: string): string {
  return `${arenaOrigin.replace(/\/+$/, "")}/api/ide/session`;
}

export function parseArenaAuthMeta(raw: string | null): ArenaAuthMeta | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.method !== "cookie" && obj.method !== "redirect") return null;
    const expiresAt =
      typeof obj.expiresAt === "number" && Number.isFinite(obj.expiresAt) && obj.expiresAt > 0
        ? Math.floor(obj.expiresAt)
        : undefined;
    return expiresAt !== undefined ? { method: obj.method, expiresAt } : { method: obj.method };
  } catch {
    return null;
  }
}

export function serializeArenaAuthMeta(meta: ArenaAuthMeta): string {
  return JSON.stringify(meta);
}

export function shouldRefreshArenaToken(
  meta: ArenaAuthMeta | null,
  hasToken: boolean,
  now = Date.now(),
): boolean {
  if (!hasToken) return true;
  if (!meta?.expiresAt) return true;
  return meta.expiresAt - now <= ARENA_TOKEN_REFRESH_LEAD_MS;
}

export function shouldAutoProbeArenaSession(opts: {
  hasToken: boolean;
  meta: ArenaAuthMeta | null;
  paused: boolean;
  hasStandaloneIcpc: boolean;
  now?: number;
  lastProbeAt?: number;
  trigger: "mount" | "focus" | "interval";
}): boolean {
  const now = opts.now ?? Date.now();
  const lastProbeAt = opts.lastProbeAt ?? 0;

  // Never auto-attach or silently swap a personal Arena account while an ICPC lab-PC session is active.
  if (opts.hasStandaloneIcpc) return false;
  // Respect explicit Disconnect until the user signs in manually or launches from Arena.
  if (opts.paused) return false;

  if (!opts.hasToken) {
    if (opts.trigger === "focus" && now - lastProbeAt < ARENA_SESSION_FOCUS_THROTTLE_MS) return false;
    // Only probe when signed out on mount or throttled focus (not periodic background timer).
    return opts.trigger === "mount" || opts.trigger === "focus";
  }

  const needsRefresh = shouldRefreshArenaToken(opts.meta, true, now);

  // Cookie-backed sessions probe on mount, throttled focus (5m when fresh; 60s if near expiry), and interval near expiry.
  if (opts.meta?.method === "cookie") {
    if (opts.trigger === "mount") return true;
    if (opts.trigger === "focus") {
      const throttle = needsRefresh ? ARENA_SESSION_FOCUS_THROTTLE_MS : ARENA_SESSION_AUTHED_FOCUS_THROTTLE_MS;
      return now - lastProbeAt >= throttle;
    }
    return needsRefresh;
  }

  // Redirect-backed sessions (or legacy stored tokens without meta) only probe when approaching expiry,
  // so strict cookie-blocking browsers keep working seamlessly.
  if (opts.trigger === "focus" && now - lastProbeAt < ARENA_SESSION_FOCUS_THROTTLE_MS) return false;
  return needsRefresh;
}

export type ArenaSessionProbeResult =
  | { ok: true; authenticated: true; token: string; expiresAtMs: number; user: ArenaUser }
  | { ok: true; authenticated: false }
  | { ok: false };

/**
 * Silently probe `POST /api/ide/session` with `credentials: "include"` to bootstrap
 * or refresh a 2h cookie-backed Arena IDE bearer token.
 * Network or 5xx errors return `{ ok: false }` so callers never falsely sign users out offline.
 */
export async function requestArenaIdeSession(
  arenaOrigin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ArenaSessionProbeResult> {
  try {
    const res = await fetchImpl(ideSessionEndpointUrl(arenaOrigin), {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8_000) : undefined,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json().catch(() => null)) as IdeSessionResponse | null;
    if (!data || !data.ok) return { ok: false };
    if (!data.authenticated) return { ok: true, authenticated: false };
    const parsedExp = Date.parse(data.expiresAt);
    const expiresAtMs = Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : Date.now() + 2 * 3600_000;
    return {
      ok: true,
      authenticated: true,
      token: data.token,
      expiresAtMs,
      user: data.user,
    };
  } catch {
    return { ok: false };
  }
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {}
}

export function readArenaAuthMeta(keys: WorkspaceStorageKeys): ArenaAuthMeta | null {
  return parseArenaAuthMeta(readStorage(keys.arenaAuthMeta));
}

export function writeArenaAuthMeta(keys: WorkspaceStorageKeys, meta: ArenaAuthMeta | null): void {
  writeStorage(keys.arenaAuthMeta, meta ? serializeArenaAuthMeta(meta) : null);
}

export function isAutoSignInPaused(keys: WorkspaceStorageKeys): boolean {
  return readStorage(keys.autoSignInPaused) === "1";
}

export function setAutoSignInPaused(keys: WorkspaceStorageKeys, paused: boolean): void {
  writeStorage(keys.autoSignInPaused, paused ? "1" : null);
}

export function readLastUserId(keys: WorkspaceStorageKeys): string | null {
  return readStorage(keys.lastUserId) || null;
}

export function writeLastUserId(keys: WorkspaceStorageKeys, userId: string | null): void {
  writeStorage(keys.lastUserId, userId);
}

export function readLastSyncedFp(keys: WorkspaceStorageKeys): string {
  return readStorage(keys.lastSyncedFp) ?? "";
}

export function writeLastSyncedFp(keys: WorkspaceStorageKeys, fp: string): void {
  writeStorage(keys.lastSyncedFp, fp || null);
}

export function readSharedLastProbeAt(keys: WorkspaceStorageKeys): number {
  const raw = readStorage(`${keys.arenaAuthMeta}:probe-at`);
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function writeSharedLastProbeAt(keys: WorkspaceStorageKeys, at: number): void {
  writeStorage(`${keys.arenaAuthMeta}:probe-at`, String(Math.floor(at)));
}

export type AuthStorageEventKind = "token" | "meta" | "paused" | null;

export function classifyAuthStorageEvent(key: string | null, keys: WorkspaceStorageKeys): AuthStorageEventKind {
  if (!key) return null;
  if (key === keys.arenaToken) return "token";
  if (key === keys.arenaAuthMeta) return "meta";
  if (key === keys.autoSignInPaused) return "paused";
  return null;
}
