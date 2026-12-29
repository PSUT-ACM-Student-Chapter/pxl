// Lightweight, bounded in-process event bus for real-time ICPC Judge Console updates.
// Used by SSE (`GET /api/icpc/[slug]/judge/stream`) to push instant notifications when
// submissions, verdicts, clarifications, or judge access requests change — eliminating
// polling latency without extra DB/Redis overhead on a single-node VPS.

export type IcpcJudgeEventType =
  | "submission"
  | "verdict"
  | "clarification"
  | "judge_request"
  | "staff";

export type IcpcJudgeEvent = {
  type: IcpcJudgeEventType;
  contestId: string;
  at: number;
  submissionId?: string;
  problemLetter?: string | null;
  teamName?: string | null;
  verdict?: string | null;
};

type Listener = (event: IcpcJudgeEvent) => void;

type SubscriptionEntry = {
  listener: Listener;
  actorId?: string;
  onEvict?: () => void;
};

export const MAX_LISTENERS_PER_CONTEST = 256;
export const MAX_LISTENERS_PER_ACTOR = 4;
export const MAX_TRACKED_CONTESTS = 128;

const globalForJudgeEvents = globalThis as typeof globalThis & {
  __pxlIcpcJudgeListeners?: Map<string, Set<SubscriptionEntry>>;
};

const listenersByContest = (globalForJudgeEvents.__pxlIcpcJudgeListeners ??= new Map<
  string,
  Set<SubscriptionEntry>
>());

function safeEvict(entry: SubscriptionEntry): void {
  try {
    entry.onEvict?.();
  } catch {
    // ignore teardown errors on already-closed streams
  }
}

export function subscribeIcpcJudgeEvents(
  contestId: string,
  listener: Listener,
  opts?: { actorId?: string; onEvict?: () => void },
): () => void {
  let set = listenersByContest.get(contestId);
  if (!set) {
    if (listenersByContest.size >= MAX_TRACKED_CONTESTS) {
      // Evict the oldest contest bucket and tear down all of its active streams cleanly.
      const oldestKey = listenersByContest.keys().next().value;
      if (oldestKey !== undefined) {
        const evictedSet = listenersByContest.get(oldestKey);
        listenersByContest.delete(oldestKey);
        if (evictedSet) {
          for (const entry of [...evictedSet]) safeEvict(entry);
        }
      }
    }
    set = new Set<SubscriptionEntry>();
    listenersByContest.set(contestId, set);
  }

  // Enforce per-actor stream cap first so one actor cannot crowd out other judges.
  const actorId = opts?.actorId;
  if (actorId) {
    const actorEntries: SubscriptionEntry[] = [];
    for (const existing of set) {
      if (existing.actorId === actorId) actorEntries.push(existing);
    }
    while (actorEntries.length >= MAX_LISTENERS_PER_ACTOR) {
      const oldestActorEntry = actorEntries.shift();
      if (!oldestActorEntry) break;
      set.delete(oldestActorEntry);
      safeEvict(oldestActorEntry);
    }
  }

  // Enforce per-contest cap, cleanly closing evicted stream timers/sockets.
  while (set.size >= MAX_LISTENERS_PER_CONTEST) {
    const oldestEntry = set.values().next().value;
    if (!oldestEntry) break;
    set.delete(oldestEntry);
    safeEvict(oldestEntry);
  }

  const entry: SubscriptionEntry = {
    listener,
    actorId,
    onEvict: opts?.onEvict,
  };
  set.add(entry);

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    const current = listenersByContest.get(contestId);
    if (!current) return;
    current.delete(entry);
    if (current.size === 0) {
      listenersByContest.delete(contestId);
    }
  };
}

/**
 * Close and remove active SSE streams for a contest (e.g. immediately disconnecting
 * a revoked Lab PC pass or removed judge instead of waiting for keepalive/expiry).
 */
export function closeIcpcJudgeStreams(
  contestId: string,
  predicate?: (actorId: string | undefined) => boolean,
): number {
  const set = listenersByContest.get(contestId);
  if (!set || set.size === 0) return 0;

  let closed = 0;
  for (const entry of [...set]) {
    if (!predicate || predicate(entry.actorId)) {
      set.delete(entry);
      safeEvict(entry);
      closed += 1;
    }
  }
  if (set.size === 0) {
    listenersByContest.delete(contestId);
  }
  return closed;
}

export function publishIcpcJudgeEvent(
  event: Omit<IcpcJudgeEvent, "at"> & { at?: number },
): number {
  const set = listenersByContest.get(event.contestId);
  if (!set || set.size === 0) return 0;

  const payload: IcpcJudgeEvent = {
    ...event,
    at: event.at ?? Date.now(),
  };

  let delivered = 0;
  for (const entry of [...set]) {
    try {
      entry.listener(payload);
      delivered += 1;
    } catch {
      set.delete(entry);
      safeEvict(entry);
    }
  }
  if (set.size === 0) {
    listenersByContest.delete(event.contestId);
  }
  return delivered;
}

export function getIcpcJudgeListenerCount(contestId: string): number {
  return listenersByContest.get(contestId)?.size ?? 0;
}
