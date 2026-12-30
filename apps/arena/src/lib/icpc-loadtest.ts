// Server-side HMAC token helpers and bounded in-memory telemetry ring store for Load-Test Studio (#783).
// Never import from "use client" modules (depends on node:crypto via ./crypto).

import { hmac, safeEqual } from "./crypto";
import type {
  LoadTestTelemetrySample,
  LoadTestTelemetrySnapshot,
} from "./icpc-loadtest-core";

export type LoadTestTokenScope = "telemetry" | "control";

export type VerifiedLoadTestToken = {
  contestId: string;
  scope: LoadTestTokenScope;
  exp: number;
};

const DEFAULT_TOKEN_TTL_SEC = 2 * 3600; // 2 hours
const MAX_CONTESTS_IN_STORE = 16;
const MAX_SAMPLES_PER_CONTEST = 120;
const TELEMETRY_TTL_MS = 15 * 60_000;
const TELEMETRY_STALE_MS = 15_000;

export function mintLoadTestToken(
  contestId: string,
  scope: LoadTestTokenScope,
  ttlSec = DEFAULT_TOKEN_TTL_SEC,
): string {
  const safeTtl = Math.max(60, Math.min(12 * 3600, Math.round(ttlSec)));
  const payload: VerifiedLoadTestToken = {
    contestId,
    scope,
    exp: Math.floor(Date.now() / 1000) + safeTtl,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${b64}.${hmac(`icpc-loadtest:${scope}:${b64}`)}`;
}

export function verifyLoadTestToken(
  token: string | undefined | null,
  expectedScope: LoadTestTokenScope,
  expectedContestId?: string,
): VerifiedLoadTestToken | null {
  if (!token) return null;
  const trimmed = token.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0) return null;
  const b64 = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  if (!b64 || !sig) return null;
  try {
    if (!safeEqual(sig, hmac(`icpc-loadtest:${expectedScope}:${b64}`))) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(b64, "base64url").toString("utf8"),
    ) as Partial<VerifiedLoadTestToken>;
    if (
      typeof parsed.contestId !== "string" ||
      !parsed.contestId ||
      parsed.scope !== expectedScope ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (expectedContestId && parsed.contestId !== expectedContestId) return null;
    return {
      contestId: parsed.contestId,
      scope: parsed.scope,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (!auth) return null;
  const trimmed = auth.trim();
  if (!/^bearer[ \t]/i.test(trimmed)) return null;
  const tok = trimmed.slice(7).trim();
  return tok.length > 0 ? tok : null;
}

/**
 * Reads a request body as UTF-8 text while enforcing a hard streaming byte ceiling so
 * chunked transfers without `Content-Length` cannot exhaust VPS RAM.
 */
export async function readTextWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413; error: string }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} byte limit.` };
  }
  if (!request.body) {
    return { ok: true, text: "" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: `Request body exceeds ${maxBytes} byte limit.` };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Could not read request body." };
  }
  return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
}

// ---------------------------------------------------------------------------
// Bounded In-Memory Telemetry Ring Store (zero Postgres writes during drills)
// ---------------------------------------------------------------------------

type ContestTelemetryEntry = {
  latest: LoadTestTelemetrySnapshot;
  samples: LoadTestTelemetrySample[];
  updatedAtMs: number;
};

const globalStore = globalThis as typeof globalThis & {
  __pxlLoadTestTelemetry?: Map<string, ContestTelemetryEntry>;
};

function getTelemetryMap(): Map<string, ContestTelemetryEntry> {
  if (!globalStore.__pxlLoadTestTelemetry) {
    globalStore.__pxlLoadTestTelemetry = new Map<string, ContestTelemetryEntry>();
  }
  return globalStore.__pxlLoadTestTelemetry;
}

function pruneExpiredEntries(store: Map<string, ContestTelemetryEntry>, nowMs: number) {
  for (const [id, entry] of store.entries()) {
    if (nowMs - entry.updatedAtMs > TELEMETRY_TTL_MS) {
      store.delete(id);
    }
  }
  const excess = store.size - MAX_CONTESTS_IN_STORE;
  if (excess > 0) {
    const oldest = [...store.entries()].sort((a, b) => a[1].updatedAtMs - b[1].updatedAtMs);
    for (let i = 0; i < excess; i++) {
      store.delete(oldest[i][0]);
    }
  }
}

export function recordLoadTestTelemetry(
  contestId: string,
  snapshot: LoadTestTelemetrySnapshot,
  nowMs = Date.now(),
): { latest: LoadTestTelemetrySnapshot; samples: LoadTestTelemetrySample[] } {
  const store = getTelemetryMap();
  pruneExpiredEntries(store, nowMs);

  const existing = store.get(contestId);
  const samples = existing ? existing.samples.slice() : [];
  const nextSample: LoadTestTelemetrySample = {
    atIso: snapshot.receivedAt || new Date(nowMs).toISOString(),
    subsPerMin: snapshot.subsPerMinActual,
    errorRatePct: snapshot.errorRatePct,
    stateP95Ms: snapshot.stateP95Ms,
    sseConnected: snapshot.sseConnected,
    cacheHitRatioPct: snapshot.cacheHitRatioPct,
  };
  samples.push(nextSample);
  if (samples.length > MAX_SAMPLES_PER_CONTEST) {
    samples.splice(0, samples.length - MAX_SAMPLES_PER_CONTEST);
  }

  store.set(contestId, {
    latest: snapshot,
    samples,
    updatedAtMs: nowMs,
  });
  pruneExpiredEntries(store, nowMs);

  return { latest: snapshot, samples };
}

export function getLoadTestTelemetry(
  contestId: string,
  nowMs = Date.now(),
): {
  latest: LoadTestTelemetrySnapshot | null;
  samples: LoadTestTelemetrySample[];
  stale: boolean;
} {
  const store = getTelemetryMap();
  pruneExpiredEntries(store, nowMs);
  const entry = store.get(contestId);
  if (!entry) {
    return { latest: null, samples: [], stale: false };
  }
  const ageMs = nowMs - entry.updatedAtMs;
  const stale = entry.latest.running && ageMs > TELEMETRY_STALE_MS;
  return {
    latest: stale ? { ...entry.latest, running: false } : entry.latest,
    samples: entry.samples,
    stale,
  };
}

export function clearLoadTestTelemetry(contestId: string): void {
  const store = getTelemetryMap();
  store.delete(contestId);
}
