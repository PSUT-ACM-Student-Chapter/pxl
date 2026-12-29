// Pure helpers + rate limiting for 5-minute single-use 6-digit worker pairing codes (#731).
import { createHmac, randomInt } from "node:crypto";
import type { WorkerPool } from "./icpc-worker-policy";

export const WORKER_PAIRING_TTL_MS = 5 * 60_000;
export const WORKER_PAIRING_KV_PREFIX = "icpc:worker-pair:";

export const PAIRING_MAX_FAILURES_PER_IP = 5;
export const PAIRING_MAX_GLOBAL_FAILURES = 20;
export const PAIRING_WINDOW_MS = 5 * 60_000;
const MAX_LIMITER_IPS = 1024;

export type WorkerPairingPayload = {
  name: string;
  pool: WorkerPool;
  slots: number;
  scopedContestId: string | null;
  createdBy: string | null;
  expiresAtIso: string;
};

/**
 * Strips whitespace/dashes from a user-entered 6-digit pairing code (e.g. "123-456" -> "123456").
 * Returns null if the normalized value is not exactly 6 ASCII digits.
 */
export function normalizePairingCode(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[\s-]+/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** Formats a 6-digit code as `123-456` for easy visual reading on a projector or volunteer screen. */
export function formatPairingCode(code: string): string {
  const clean = normalizePairingCode(code);
  if (!clean) return code;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

/** Generates a cryptographically uniform 6-digit numeric pairing code ("000000"–"999999"). */
export function generateSixDigitPairingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function resolvePairingSecret(overrideSecret?: string): string {
  const secret = (overrideSecret ?? process.env.APP_SECRET ?? process.env.SESSION_SECRET ?? "").trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET or SESSION_SECRET must be configured in production for worker pairing codes.");
  }
  return "pxl-dev-pairing-secret-fallback";
}

/** Derives the KV storage key for a 6-digit pairing code using HMAC-SHA256 (never stores raw code in DB). */
export function pairingCodeKvKey(code: string, overrideSecret?: string): string {
  const clean = normalizePairingCode(code);
  if (!clean) {
    throw new Error("Invalid 6-digit pairing code");
  }
  const digest = createHmac("sha256", resolvePairingSecret(overrideSecret))
    .update(`pxl-worker-pairing-v1:${clean}`)
    .digest("hex");
  return `${WORKER_PAIRING_KV_PREFIX}${digest}`;
}

type FailureBucket = {
  count: number;
  windowStartMs: number;
};

type PairingLimiterState = {
  perIp: Map<string, FailureBucket>;
  global: FailureBucket;
};

const PAIRING_LIMITER_KEY = Symbol.for("pxl.icpc.workerPairingLimiter");

function getLimiterState(): PairingLimiterState {
  const g = globalThis as Record<symbol, PairingLimiterState | undefined>;
  if (!g[PAIRING_LIMITER_KEY]) {
    g[PAIRING_LIMITER_KEY] = {
      perIp: new Map(),
      global: { count: 0, windowStartMs: 0 },
    };
  }
  return g[PAIRING_LIMITER_KEY]!;
}

/**
 * Synchronously checks and reserves a pairing attempt slot BEFORE any async I/O so
 * concurrent request bursts cannot bypass the per-IP (5/5m) or global (20/5m) brute-force caps.
 * Call `refundPairingAttemptSlot(clientIp)` if the code redeems successfully.
 */
export function acquirePairingAttemptSlot(
  clientIp: string,
  nowMs = Date.now(),
): { ok: true } | { ok: false; retryAfterSec: number; reason: string } {
  const state = getLimiterState();

  if (nowMs - state.global.windowStartMs >= PAIRING_WINDOW_MS) {
    state.global = { count: 0, windowStartMs: nowMs };
  }
  if (state.global.count >= PAIRING_MAX_GLOBAL_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((state.global.windowStartMs + PAIRING_WINDOW_MS - nowMs) / 1000));
    return {
      ok: false,
      retryAfterSec,
      reason: "Too many invalid pairing attempts across the server. Wait a few minutes and generate a new code.",
    };
  }

  let bucket = state.perIp.get(clientIp);
  if (!bucket || nowMs - bucket.windowStartMs >= PAIRING_WINDOW_MS) {
    if (!bucket && state.perIp.size >= MAX_LIMITER_IPS) {
      for (const [k, b] of state.perIp) {
        if (nowMs - b.windowStartMs >= PAIRING_WINDOW_MS) {
          state.perIp.delete(k);
        }
        if (state.perIp.size < MAX_LIMITER_IPS) break;
      }
      if (state.perIp.size >= MAX_LIMITER_IPS) {
        const oldestKey = state.perIp.keys().next().value;
        if (oldestKey) state.perIp.delete(oldestKey);
      }
    }
    bucket = { count: 0, windowStartMs: nowMs };
    state.perIp.set(clientIp, bucket);
  }
  if (bucket.count >= PAIRING_MAX_FAILURES_PER_IP) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.windowStartMs + PAIRING_WINDOW_MS - nowMs) / 1000));
    return {
      ok: false,
      retryAfterSec,
      reason: `Too many failed pairing attempts from this address. Retry in ${retryAfterSec}s.`,
    };
  }

  state.global.count += 1;
  bucket.count += 1;
  return { ok: true };
}

/** Refunds a previously reserved attempt slot when a 6-digit pairing code is redeemed successfully. */
export function refundPairingAttemptSlot(clientIp: string): void {
  const state = getLimiterState();
  if (state.global.count > 0) {
    state.global.count -= 1;
  }
  const bucket = state.perIp.get(clientIp);
  if (bucket && bucket.count > 0) {
    bucket.count -= 1;
  }
}

export function resetPairingRateLimiterForTests(): void {
  const state = getLimiterState();
  state.perIp.clear();
  state.global = { count: 0, windowStartMs: 0 };
}
