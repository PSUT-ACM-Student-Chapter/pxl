import { isIP } from "node:net";
import { hmac } from "./crypto";
import type { WorkerPool } from "./icpc-worker-policy";

export type WorkerPeerEntry = {
  workerId: string;
  scopedContestId: string | null;
  peerSite: string;
  pool: WorkerPool;
  peerUrl: string;
  warmProblems: string[];
  updatedAtMs: number;
};

export type PeerCasAuthTokens = {
  current: string;
  previous: string;
};

export type PublicPeerInfo = {
  workerId: string;
  peerUrl: string;
  peerSite: string;
  warmProblems: string[];
};

const MAX_PEERS = 256;
const PEER_TTL_MS = 3 * 60_000;
const TOKEN_BUCKET_MS = 60 * 60_000; // 1-hour rotation window
const IPV6_ULA_RE = /^f[cd][0-9a-f]{2}:/i;
const PEER_SITE_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

const globalForPeers = globalThis as typeof globalThis & {
  __pxlWorkerPeers?: Map<string, WorkerPeerEntry>;
};
const peerRegistry = (globalForPeers.__pxlWorkerPeers ??= new Map<string, WorkerPeerEntry>());

/**
 * Normalizes an optional LAN peer site tag (e.g. "psut-lab-a", "room-301").
 * Returns null when empty or invalid so remote/VPS workers without a LAN site
 * never receive unreachable campus LAN peer IPs.
 */
export function normalizePeerSite(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === "none" || clean === "off") return null;
  return PEER_SITE_RE.test(clean) ? clean : null;
}

/**
 * Resolves an optional peerSite value with fail-closed semantics:
 * - Omitted or whitespace-only -> uses `fallback` (e.g. `"default"` or existing registered site)
 * - Explicit `"none"`, `"off"`, or invalid syntax -> returns `null` (disables P2P rather than silently joining `"default"`).
 */
export function resolvePeerSite(
  raw: string | undefined | null,
  fallback: string | null,
): string | null {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return fallback;
  }
  return normalizePeerSite(raw);
}

function allowLoopbackPeers(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.PXL_ALLOW_LOOPBACK_PEERS === "1";
}

function isAllowedLanIp(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  const family = isIP(bare);
  if (family === 4) {
    const parts = bare.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b] = parts as [number, number, number, number];
    // Explicitly reject 0.0.0.0/8, 169.254.0.0/16 (cloud metadata), and all public IPs.
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 127) return allowLoopbackPeers(); // 127.0.0.0/8 (dev/lab only)
    return false;
  }
  if (family === 6) {
    if (bare === "::1") return allowLoopbackPeers();
    // Reject IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254) and require full 4-hex first hextet for RFC 4193 fc00::/7.
    if (bare.includes(".")) return false;
    if (IPV6_ULA_RE.test(bare)) return true;
    return false;
  }
  return false;
}

/**
 * Strictly validates a worker's advertised LAN P2P CAS URL so a rogue worker can never
 * steer peers toward public internet hosts, cloud metadata IPs (169.254.169.254), or privileged ports.
 */
export function validateLanPeerUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (u.pathname !== "" && u.pathname !== "/") return null;
  if (u.search || u.hash) return null;
  if (!isAllowedLanIp(u.hostname)) return null;

  const portNum = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
    return null;
  }
  return `${u.protocol}//${u.hostname}:${portNum}`;
}

function pruneExpired(nowMs: number): void {
  for (const [id, entry] of peerRegistry) {
    if (nowMs - entry.updatedAtMs > PEER_TTL_MS) {
      peerRegistry.delete(id);
    }
  }
}

export function upsertWorkerPeer(params: {
  workerId: string;
  scopedContestId: string | null;
  peerSite?: string | null;
  pool: WorkerPool;
  peerUrl: string | null | undefined;
  warmProblems?: string[];
  nowMs?: number;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  pruneExpired(nowMs);

  // Untrusted IDE workers never participate in secret contest testcase P2P sharing.
  if (params.pool === "ide") {
    peerRegistry.delete(params.workerId);
    return false;
  }

  const validUrl = validateLanPeerUrl(params.peerUrl);
  if (!validUrl) {
    peerRegistry.delete(params.workerId);
    return false;
  }

  const site = resolvePeerSite(params.peerSite, "default");
  if (!site) {
    peerRegistry.delete(params.workerId);
    return false;
  }
  const prev = peerRegistry.get(params.workerId);
  if (!prev && peerRegistry.size >= MAX_PEERS) {
    const oldestKey = peerRegistry.keys().next().value;
    if (oldestKey !== undefined) peerRegistry.delete(oldestKey);
  }

  peerRegistry.delete(params.workerId);
  peerRegistry.set(params.workerId, {
    workerId: params.workerId,
    scopedContestId: params.scopedContestId,
    peerSite: site,
    pool: params.pool,
    peerUrl: validUrl,
    warmProblems:
      params.warmProblems !== undefined
        ? params.warmProblems.filter((h) => /^[a-f0-9]{64}$/.test(h)).slice(0, 64)
        : (prev?.warmProblems ?? []),
    updatedAtMs: nowMs,
  });
  return true;
}

export function touchWorkerPeer(workerId: string, nowMs = Date.now()): void {
  const existing = peerRegistry.get(workerId);
  if (!existing) return;
  existing.updatedAtMs = nowMs;
  peerRegistry.delete(workerId);
  peerRegistry.set(workerId, existing);
}

export function getWorkerPeerSite(workerId: string, nowMs = Date.now()): string | null {
  pruneExpired(nowMs);
  return peerRegistry.get(workerId)?.peerSite ?? null;
}

export function removeWorkerPeer(workerId: string): void {
  peerRegistry.delete(workerId);
}

export function listWorkerPeers(params: {
  excludeWorkerId: string;
  scopedContestId: string | null;
  peerSite: string | null;
  nowMs?: number;
}): PublicPeerInfo[] {
  const site = normalizePeerSite(params.peerSite);
  // Workers without a LAN peer site (e.g. Cloud VPS or remote home workers) never receive LAN peer IPs.
  if (!site) return [];

  const nowMs = params.nowMs ?? Date.now();
  pruneExpired(nowMs);

  const candidates: PublicPeerInfo[] = [];
  for (const entry of peerRegistry.values()) {
    if (entry.workerId === params.excludeWorkerId) continue;
    if (entry.pool === "ide") continue;
    // Strict contest scope AND LAN site equality prevent both cross-contest CAS bleed
    // and cross-site unreachable LAN dial timeouts (e.g. VPS worker dialing 192.168.x.x).
    if (entry.scopedContestId !== params.scopedContestId) continue;
    if (entry.peerSite !== site) continue;

    candidates.push({
      workerId: entry.workerId,
      peerUrl: entry.peerUrl,
      peerSite: entry.peerSite,
      warmProblems: entry.warmProblems,
    });
  }

  // Fisher-Yates shuffle when >16 peers so load spreads uniformly across the LAN fleet.
  if (candidates.length > 16) {
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = candidates[i]!;
      candidates[i] = candidates[j]!;
      candidates[j] = tmp;
    }
    return candidates.slice(0, 16);
  }
  return candidates;
}

/**
 * Derives a rotating 1-hour HMAC bearer token strictly scoped to the worker group
 * (`contest:<uuid>` or `global`) and LAN `peerSite` so trusted same-LAN workers authenticate
 * peer CAS fetches without static shared secrets or cross-contest/cross-site bleed.
 */
export function mintPeerCasAuthTokens(
  scopedContestId: string | null,
  peerSite: string | null,
  nowMs = Date.now(),
): PeerCasAuthTokens | null {
  const site = normalizePeerSite(peerSite);
  if (!site) return null;
  const bucket = Math.floor(nowMs / TOKEN_BUCKET_MS);
  const scope = scopedContestId ? `contest:${scopedContestId}` : "global";
  return {
    current: `pxl_p2p_${hmac(`icpc-p2p-cas:${scope}:site:${site}:${bucket}`)}`,
    previous: `pxl_p2p_${hmac(`icpc-p2p-cas:${scope}:site:${site}:${bucket - 1}`)}`,
  };
}

export function clearWorkerPeersForTest(): void {
  peerRegistry.clear();
}
