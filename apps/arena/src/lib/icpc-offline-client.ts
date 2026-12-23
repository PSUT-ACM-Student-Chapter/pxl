// Offline-resilient browser helpers for Phase 4:
// 1. Idempotent Submission Outbox (auto-retries queued submissions on reconnect with clientDedupKey)
// 2. Offline Runner Action Queue (validated, deduplicated by (kind, targetId), 2h TTL)
// 3. Cross-Tab Lease Lock (prevents duplicate simultaneous flushes across open tabs)
// 4. Server Clock-Skew Compensation
// 5. Single-Tab SSE Leader Election (probe discovery, onerror/evicted backoff, jittered resign)

import { createTabSyncChannel } from "./icpc-tab-sync";

export type OfflineQueuedSubmission = {
  clientDedupKey: string;
  slug: string;
  problemId: string;
  problemLetter: string;
  language: "cpp" | "java" | "python";
  code: string;
  filename?: string;
  allowDuplicate?: boolean;
  queuedAtMs: number;
};

const OUTBOX_KEY_PREFIX = "pxl:icpc:outbox:";
const MAX_OUTBOX_ITEMS = 12;

export function outboxStorageKey(slug: string): string {
  return `${OUTBOX_KEY_PREFIX}${slug}`;
}

export function generateClientDedupKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dedup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function readSubmissionOutbox(slug: string): OfflineQueuedSubmission[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(outboxStorageKey(slug));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineQueuedSubmission =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as OfflineQueuedSubmission).clientDedupKey === "string" &&
        typeof (item as OfflineQueuedSubmission).problemId === "string" &&
        typeof (item as OfflineQueuedSubmission).code === "string" &&
        ((item as OfflineQueuedSubmission).language === "cpp" ||
          (item as OfflineQueuedSubmission).language === "java" ||
          (item as OfflineQueuedSubmission).language === "python"),
    );
  } catch {
    return [];
  }
}

export function enqueueSubmissionOutbox(
  item: OfflineQueuedSubmission,
): { ok: boolean; items: OfflineQueuedSubmission[] } {
  if (typeof window === "undefined") return { ok: false, items: [] };
  const existing = readSubmissionOutbox(item.slug).filter(
    (x) => x.clientDedupKey !== item.clientDedupKey,
  );
  const next = [...existing, item].slice(-MAX_OUTBOX_ITEMS);
  try {
    window.localStorage.setItem(outboxStorageKey(item.slug), JSON.stringify(next));
    return { ok: true, items: next };
  } catch {
    return { ok: false, items: existing };
  }
}

export function removeSubmissionOutboxItem(slug: string, clientDedupKey: string): OfflineQueuedSubmission[] {
  if (typeof window === "undefined") return [];
  const next = readSubmissionOutbox(slug).filter((x) => x.clientDedupKey !== clientDedupKey);
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(outboxStorageKey(slug));
    } else {
      window.localStorage.setItem(outboxStorageKey(slug), JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

// ---------------------------------------------------------------------------
// Offline Runner Action Queue (Balloons & Print Runners on spotty hallway Wi-Fi)
// ---------------------------------------------------------------------------

export type OfflineRunnerActionKind =
  | "balloon_claim"
  | "balloon_deliver"
  | "print_claim"
  | "print_done";

export type OfflineRunnerAction = {
  id: string;
  kind: OfflineRunnerActionKind;
  targetId: string;
  queuedAtMs: number;
};

const VALID_RUNNER_KINDS = new Set<string>([
  "balloon_claim",
  "balloon_deliver",
  "print_claim",
  "print_done",
]);

const RUNNER_QUEUE_PREFIX = "pxl:icpc:runner-q:";
const MAX_RUNNER_QUEUE_ITEMS = 40;
export const RUNNER_ACTION_TTL_MS = 2 * 60 * 60_000; // 2 hours

export function readRunnerQueue(scopeKey: string, nowMs = Date.now()): OfflineRunnerAction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is OfflineRunnerAction =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as OfflineRunnerAction).id === "string" &&
        VALID_RUNNER_KINDS.has(String((item as OfflineRunnerAction).kind)) &&
        typeof (item as OfflineRunnerAction).targetId === "string" &&
        typeof (item as OfflineRunnerAction).queuedAtMs === "number" &&
        nowMs - (item as OfflineRunnerAction).queuedAtMs <= RUNNER_ACTION_TTL_MS,
    );
    if (valid.length !== parsed.length) {
      if (valid.length === 0) {
        window.localStorage.removeItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`);
      } else {
        window.localStorage.setItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`, JSON.stringify(valid));
      }
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Enqueue a runner action deduplicated by `(kind, targetId)` so repeated taps while offline
 * update the existing entry in place without flooding or evicting other runners' actions.
 */
export function enqueueRunnerAction(
  scopeKey: string,
  action: OfflineRunnerAction,
): { ok: boolean; items: OfflineRunnerAction[] } {
  if (typeof window === "undefined") return { ok: false, items: [] };
  const existing = readRunnerQueue(scopeKey);
  const idx = existing.findIndex((a) => a.kind === action.kind && a.targetId === action.targetId);
  const next =
    idx >= 0
      ? existing.map((a, i) => (i === idx ? { ...a, queuedAtMs: action.queuedAtMs } : a))
      : [...existing, action].slice(-MAX_RUNNER_QUEUE_ITEMS);
  try {
    window.localStorage.setItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`, JSON.stringify(next));
    return { ok: true, items: next };
  } catch {
    return { ok: false, items: existing };
  }
}

export function removeRunnerAction(scopeKey: string, actionId: string): OfflineRunnerAction[] {
  if (typeof window === "undefined") return [];
  const next = readRunnerQueue(scopeKey).filter((a) => a.id !== actionId);
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`);
    } else {
      window.localStorage.setItem(`${RUNNER_QUEUE_PREFIX}${scopeKey}`, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

// ---------------------------------------------------------------------------
// Cross-Tab Lease Lock (prevents simultaneous multi-tab queue flushes)
// ---------------------------------------------------------------------------

export async function withCrossTabLock<T>(
  lockKey: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T | null> {
  if (typeof window === "undefined") return null;

  // Prefer Web Locks API when available (non-blocking ifAvailable: true).
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }) : null;
  if (nav?.locks?.request) {
    return nav.locks.request(lockKey, { ifAvailable: true }, async (lock) => {
      if (!lock) return null;
      return fn();
    });
  }

  // Fallback: short TTL lease in localStorage.
  const storageKey = `pxl:lock:${lockKey}`;
  const owner = generateClientDedupKey();
  const now = Date.now();
  try {
    const existing = window.localStorage.getItem(storageKey);
    if (existing) {
      const parsed = JSON.parse(existing) as { expiresAt?: number };
      if (typeof parsed.expiresAt === "number" && parsed.expiresAt > now) {
        return null;
      }
    }
    window.localStorage.setItem(storageKey, JSON.stringify({ owner, expiresAt: now + ttlMs }));
  } catch {
    // If localStorage is blocked, fall through safely to tab-local execution.
  }

  try {
    return await fn();
  } finally {
    try {
      const cur = window.localStorage.getItem(storageKey);
      if (cur && cur.includes(owner)) {
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      // Ignore storage cleanup errors
    }
  }
}

// ---------------------------------------------------------------------------
// Server Clock-Skew Compensation
// ---------------------------------------------------------------------------

export function computeClockSkewMs(serverNowMs: number, clientNowMs = Date.now()): number {
  if (!Number.isFinite(serverNowMs) || serverNowMs <= 0) return 0;
  return Math.round(serverNowMs - clientNowMs);
}

export function getCompensatedNowMs(skewMs: number, clientNowMs = Date.now()): number {
  return clientNowMs + (Number.isFinite(skewMs) ? skewMs : 0);
}

// ---------------------------------------------------------------------------
// Single-Tab SSE Leader Election (shares 1 EventSource across all open tabs)
// ---------------------------------------------------------------------------

type SseLeaderMessage<T> =
  | { kind: "probe"; tabId: string }
  | { kind: "heartbeat"; tabId: string; ts: number }
  | { kind: "event"; tabId: string; payload: T }
  | { kind: "resign"; tabId: string };

const LEADER_HEARTBEAT_MS = 4_000;
const LEADER_TIMEOUT_MS = 10_500;
const MAX_RECONNECT_BACKOFF_MS = 30_000;

/**
 * Subscribe to a live SSE URL while sharing a SINGLE underlying `EventSource` across
 * all same-origin browser tabs via `BroadcastChannel` leader election.
 * - Sends an immediate `probe` so new tabs discover an active leader in <10ms without opening a duplicate stream.
 * - Detects `EventSource.CLOSED` / `evicted` events and backs off exponentially instead of staying a zombie leader.
 * - Uses randomized jitter on `resign` to avoid thundering herds when the leader tab closes.
 */
export function subscribeSharedSse<T>(opts: {
  channelName: string;
  url: string;
  eventNames: readonly string[];
  onEvent: (eventName: string, data: T) => void;
}): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => {};
  }

  const tabId = generateClientDedupKey();
  const channel = createTabSyncChannel<SseLeaderMessage<{ eventName: string; data: T }>>(opts.channelName);

  let es: EventSource | null = null;
  let isLeader = false;
  let lastLeaderSeenMs = 0;
  let currentLeaderId: string | null = null;
  let closed = false;
  let reconnectAttempt = 0;
  let electTimer: number | null = null;

  const clearElectTimer = () => {
    if (electTimer !== null) {
      window.clearTimeout(electTimer);
      electTimer = null;
    }
  };

  const stopEventSource = () => {
    if (es) {
      try {
        es.close();
      } catch {}
      es = null;
    }
    isLeader = false;
  };

  const scheduleElection = (delayMs: number) => {
    clearElectTimer();
    electTimer = window.setTimeout(() => {
      electTimer = null;
      if (!closed && !isLeader && Date.now() - lastLeaderSeenMs > LEADER_TIMEOUT_MS) {
        startEventSource();
      }
    }, delayMs);
  };

  const handleStreamFailure = () => {
    if (!isLeader || closed) return;
    stopEventSource();
    currentLeaderId = null;
    lastLeaderSeenMs = 0;
    channel.publish({ kind: "resign", tabId });
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    const backoffMs = Math.min(MAX_RECONNECT_BACKOFF_MS, 2_000 * 2 ** (reconnectAttempt - 1));
    scheduleElection(backoffMs + Math.floor(Math.random() * 500));
  };

  const startEventSource = () => {
    if (closed || es) return;
    isLeader = true;
    currentLeaderId = tabId;
    lastLeaderSeenMs = Date.now();
    try {
      es = new EventSource(opts.url);
      es.onopen = () => {
        reconnectAttempt = 0;
        lastLeaderSeenMs = Date.now();
      };
      es.onerror = () => {
        if (es && es.readyState === EventSource.CLOSED) {
          handleStreamFailure();
        }
      };
      es.addEventListener("evicted", () => {
        handleStreamFailure();
      });
      for (const evName of opts.eventNames) {
        es.addEventListener(evName, (ev) => {
          lastLeaderSeenMs = Date.now();
          reconnectAttempt = 0;
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as T;
            opts.onEvent(evName, parsed);
            channel.publish({ kind: "event", tabId, payload: { eventName: evName, data: parsed } });
          } catch {
            // Ignore malformed SSE payloads
          }
        });
      }
      channel.publish({ kind: "heartbeat", tabId, ts: Date.now() });
    } catch {
      handleStreamFailure();
    }
  };

  const unsub = channel.subscribe((msg) => {
    if (closed || msg.tabId === tabId) return;
    if (msg.kind === "probe") {
      if (isLeader) {
        channel.publish({ kind: "heartbeat", tabId, ts: Date.now() });
      }
    } else if (msg.kind === "heartbeat") {
      lastLeaderSeenMs = Date.now();
      reconnectAttempt = 0;
      clearElectTimer();
      // Deterministic tie-breaker if two tabs elected simultaneously: lowest tabId stays leader.
      if (isLeader && msg.tabId < tabId) {
        stopEventSource();
        currentLeaderId = msg.tabId;
      } else if (!isLeader) {
        currentLeaderId = msg.tabId;
      }
    } else if (msg.kind === "event") {
      lastLeaderSeenMs = Date.now();
      opts.onEvent(msg.payload.eventName, msg.payload.data);
    } else if (msg.kind === "resign" && msg.tabId === currentLeaderId) {
      currentLeaderId = null;
      lastLeaderSeenMs = 0;
      // Jittered failover prevents all N follower tabs from opening N connections simultaneously.
      scheduleElection(50 + Math.floor(Math.random() * 250));
    }
  });

  // Immediately probe for an existing healthy leader before scheduling initial election.
  channel.publish({ kind: "probe", tabId });
  scheduleElection(180 + Math.floor(Math.random() * 220));

  const tickTimer = window.setInterval(() => {
    if (closed) return;
    if (isLeader) {
      if (!es || es.readyState === EventSource.CLOSED) {
        handleStreamFailure();
      } else {
        channel.publish({ kind: "heartbeat", tabId, ts: Date.now() });
      }
    } else if (electTimer === null && Date.now() - lastLeaderSeenMs > LEADER_TIMEOUT_MS) {
      scheduleElection(50 + Math.floor(Math.random() * 250));
    }
  }, LEADER_HEARTBEAT_MS);

  const onUnload = () => {
    if (isLeader) {
      channel.publish({ kind: "resign", tabId });
      stopEventSource();
    }
  };
  window.addEventListener("beforeunload", onUnload);
  window.addEventListener("pagehide", onUnload);

  return () => {
    closed = true;
    clearElectTimer();
    window.clearInterval(tickTimer);
    window.removeEventListener("beforeunload", onUnload);
    window.removeEventListener("pagehide", onUnload);
    if (isLeader) channel.publish({ kind: "resign", tabId });
    stopEventSource();
    unsub();
    channel.close();
  };
}
