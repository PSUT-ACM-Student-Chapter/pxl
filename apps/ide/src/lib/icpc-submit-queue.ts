import { icpcTokenScope } from "./icpc-cockpit";
import { isLanguage, LIMITS, type Language } from "./ide";

// Per-team localStorage queue for ICPC Cockpit submissions that fail while offline
// or while Arena is unreachable. Reuses the exact same `clientDedupKey` across retries
// so Arena's idempotent submit endpoint never double-submits.

export const ICPC_SUBMIT_QUEUE_PREFIX = "pxl:icpc:subqueue:";
export const MAX_QUEUED_ICPC_SUBMISSIONS = 10;
export const QUEUED_SUBMISSION_TTL_MS = 6 * 60 * 60 * 1000;

export type QueuedIcpcSubmission = {
  clientDedupKey: string;
  problemId: string;
  problemLetter: string;
  language: Language;
  code: string;
  filename?: string;
  allowDuplicate?: boolean;
  queuedAtMs: number;
  attempts: number;
  lastError: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function getStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createClientDedupKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function icpcSubmitQueueKey(slug: string, token?: string | null): string {
  return `${ICPC_SUBMIT_QUEUE_PREFIX}${slug.trim().toLowerCase()}:${icpcTokenScope(token)}`;
}

function sanitizeEntry(raw: unknown, nowMs: number): QueuedIcpcSubmission | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.clientDedupKey !== "string" || !r.clientDedupKey.trim()) return null;
  if (typeof r.problemId !== "string" || !r.problemId.trim()) return null;
  if (typeof r.problemLetter !== "string" || !r.problemLetter.trim()) return null;
  if (!isLanguage(r.language)) return null;
  if (typeof r.code !== "string" || !r.code.trim()) return null;
  if (typeof r.queuedAtMs !== "number" || !Number.isFinite(r.queuedAtMs)) return null;
  if (nowMs - r.queuedAtMs > QUEUED_SUBMISSION_TTL_MS) return null;

  return {
    clientDedupKey: r.clientDedupKey.trim().slice(0, 128),
    problemId: r.problemId.trim().slice(0, 64),
    problemLetter: r.problemLetter.trim().slice(0, 12),
    language: r.language,
    code: r.code.slice(0, LIMITS.codeChars),
    ...(typeof r.filename === "string" && r.filename.trim() ? { filename: r.filename.trim().slice(0, 64) } : {}),
    ...(r.allowDuplicate === true ? { allowDuplicate: true } : {}),
    queuedAtMs: Math.floor(r.queuedAtMs),
    attempts: typeof r.attempts === "number" && Number.isFinite(r.attempts) && r.attempts >= 0 ? Math.floor(r.attempts) : 1,
    lastError: typeof r.lastError === "string" ? r.lastError.slice(0, 240) : "Queued offline",
  };
}

export function loadQueuedIcpcSubmissions(
  slug: string,
  token?: string | null,
  nowMs = Date.now(),
  storage?: StorageLike | null,
): QueuedIcpcSubmission[] {
  const store = getStorage(storage);
  if (!store || !slug.trim()) return [];
  try {
    const raw = store.getItem(icpcSubmitQueueKey(slug, token));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: QueuedIcpcSubmission[] = [];
    for (const item of parsed) {
      const clean = sanitizeEntry(item, nowMs);
      if (!clean || seen.has(clean.clientDedupKey)) continue;
      seen.add(clean.clientDedupKey);
      out.push(clean);
      if (out.length >= MAX_QUEUED_ICPC_SUBMISSIONS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function saveQueuedIcpcSubmissions(
  slug: string,
  token: string | null | undefined,
  items: readonly QueuedIcpcSubmission[],
  storage?: StorageLike | null,
): boolean {
  const store = getStorage(storage);
  if (!store || !slug.trim()) return false;
  const key = icpcSubmitQueueKey(slug, token);
  try {
    if (items.length === 0) {
      store.removeItem(key);
    } else {
      store.setItem(key, JSON.stringify(items.slice(0, MAX_QUEUED_ICPC_SUBMISSIONS)));
    }
    return true;
  } catch {
    return false;
  }
}

export function clearQueuedIcpcSubmissions(
  slug: string,
  token?: string | null,
  storage?: StorageLike | null,
): void {
  const store = getStorage(storage);
  if (!store || !slug.trim()) return;
  try {
    store.removeItem(icpcSubmitQueueKey(slug, token));
  } catch {
    // ignore storage errors
  }
}

/**
 * Enqueue a failed submission, preserving the existing `clientDedupKey` if an identical
 * (problemId, language, code) submission is already queued.
 */
export function enqueueIcpcSubmission(
  current: readonly QueuedIcpcSubmission[],
  nextEntry: QueuedIcpcSubmission,
): QueuedIcpcSubmission[] {
  const existingIdx = current.findIndex(
    (item) =>
      item.clientDedupKey === nextEntry.clientDedupKey ||
      (item.problemId === nextEntry.problemId &&
        item.language === nextEntry.language &&
        item.code === nextEntry.code),
  );
  if (existingIdx !== -1) {
    const copy = [...current];
    const prev = copy[existingIdx];
    copy[existingIdx] = {
      ...prev,
      attempts: prev.attempts + 1,
      lastError: nextEntry.lastError,
      allowDuplicate: prev.allowDuplicate || nextEntry.allowDuplicate,
    };
    return copy;
  }
  return [...current, nextEntry].slice(-MAX_QUEUED_ICPC_SUBMISSIONS);
}

export function removeQueuedIcpcSubmission(
  current: readonly QueuedIcpcSubmission[],
  clientDedupKey: string,
): QueuedIcpcSubmission[] {
  return current.filter((item) => item.clientDedupKey !== clientDedupKey);
}

export function markQueuedIcpcSubmissionAttempt(
  current: readonly QueuedIcpcSubmission[],
  clientDedupKey: string,
  error: string,
): QueuedIcpcSubmission[] {
  return current.map((item) =>
    item.clientDedupKey === clientDedupKey
      ? { ...item, attempts: item.attempts + 1, lastError: error.slice(0, 240) }
      : item,
  );
}

/**
 * Coordinate offline submission queue flushes across multiple open IDE tabs
 * using Web Locks (`navigator.locks`) with a localStorage lease fallback.
 */
export async function withCrossTabSubmitLock<T>(
  lockName: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T | undefined> {
  if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(`pxl-ide:${lockName}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return undefined;
      return fn();
    });
  }
  const store = getStorage();
  if (!store) return fn();
  const key = `pxl-ide:lock:${lockName}`;
  const owner = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  try {
    const raw = store.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt?: number } | null;
      if (typeof parsed?.expiresAt === "number" && parsed.expiresAt > now) {
        return undefined;
      }
    }
    store.setItem(key, JSON.stringify({ owner, expiresAt: now + ttlMs }));
  } catch {
    return fn();
  }
  try {
    return await fn();
  } finally {
    try {
      const raw = store.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { owner?: string } | null;
        if (parsed?.owner === owner) store.removeItem(key);
      }
    } catch {
      // ignore
    }
  }
}
