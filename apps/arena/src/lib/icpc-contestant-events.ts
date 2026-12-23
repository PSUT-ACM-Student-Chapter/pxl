// Bounded in-process SSE event bus for real-time contestant submission progress & verdict updates.
// Scoped by contestId + teamId/userId so teams only receive their own live judging ticks
// ("Compiling" -> "Running 14/50" -> "AC") plus contest-wide mode/announcement signals.

export type IcpcContestantEventType =
  | "submission_progress"
  | "submission_verdict"
  | "scoreboard_delta"
  | "clarification"
  | "contest_update";

export type IcpcContestantEvent = {
  type: IcpcContestantEventType;
  contestId: string;
  at: number;
  /** When set, delivered ONLY to listeners matching this teamId (or staff). */
  teamId?: string | null;
  /** Fallback scope for solo/non-team users. */
  userId?: string | null;
  submissionId?: string;
  problemId?: string;
  problemLetter?: string | null;
  stage?: string | null;
  progressIndex?: number;
  totalCases?: number;
  verdict?: string | null;
  maxRunTimeMs?: number | null;
  /** Compact incremental scoreboard delta patch (~200 bytes) emitted when warm engine is active. */
  scoreboardPatch?: {
    seq: number;
    changedTeamIds: string[];
    rankChanges: Array<{ teamId: string; oldRank: number; newRank: number }>;
  };
};

type Listener = (event: IcpcContestantEvent) => void;

type SubscriptionEntry = {
  listener: Listener;
  actorId: string;
  teamId: string | null;
  userId: string | null;
  onEvict?: () => void;
};

export const MAX_CONTESTANT_LISTENERS_PER_CONTEST = 512;
export const MAX_CONTESTANT_LISTENERS_PER_ACTOR = 4;
export const MAX_CONTESTANT_TRACKED_CONTESTS = 64;

const globalForContestantEvents = globalThis as typeof globalThis & {
  __pxlIcpcContestantListeners?: Map<string, Set<SubscriptionEntry>>;
};

const listenersByContest = (globalForContestantEvents.__pxlIcpcContestantListeners ??= new Map<
  string,
  Set<SubscriptionEntry>
>());

function safeEvict(entry: SubscriptionEntry): void {
  try {
    entry.onEvict?.();
  } catch {
    // Ignore teardown errors on already-closed streams.
  }
}

export function subscribeIcpcContestantEvents(
  contestId: string,
  listener: Listener,
  opts: {
    actorId: string;
    teamId: string | null;
    userId: string | null;
    onEvict?: () => void;
  },
): () => void {
  let set = listenersByContest.get(contestId);
  if (!set) {
    if (listenersByContest.size >= MAX_CONTESTANT_TRACKED_CONTESTS) {
      const oldestKey = listenersByContest.keys().next().value;
      if (oldestKey !== undefined) {
        const evicted = listenersByContest.get(oldestKey);
        listenersByContest.delete(oldestKey);
        if (evicted) {
          for (const entry of [...evicted]) safeEvict(entry);
        }
      }
    }
    set = new Set<SubscriptionEntry>();
    listenersByContest.set(contestId, set);
  }

  // Cap per-actor open SSE tabs so a single browser can't exhaust contest slots.
  const actorEntries: SubscriptionEntry[] = [];
  for (const existing of set) {
    if (existing.actorId === opts.actorId) actorEntries.push(existing);
  }
  while (actorEntries.length >= MAX_CONTESTANT_LISTENERS_PER_ACTOR) {
    const oldest = actorEntries.shift();
    if (!oldest) break;
    set.delete(oldest);
    safeEvict(oldest);
  }

  while (set.size >= MAX_CONTESTANT_LISTENERS_PER_CONTEST) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    set.delete(oldest);
    safeEvict(oldest);
  }

  const entry: SubscriptionEntry = {
    listener,
    actorId: opts.actorId,
    teamId: opts.teamId,
    userId: opts.userId,
    onEvict: opts.onEvict,
  };
  set.add(entry);

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    const current = listenersByContest.get(contestId);
    if (!current) return;
    current.delete(entry);
    if (current.size === 0) listenersByContest.delete(contestId);
  };
}

export function publishIcpcContestantEvent(
  event: Omit<IcpcContestantEvent, "at"> & { at?: number },
): number {
  const set = listenersByContest.get(event.contestId);
  if (!set || set.size === 0) return 0;

  const payload: IcpcContestantEvent = {
    ...event,
    at: event.at ?? Date.now(),
  };

  const isScoped = Boolean(payload.teamId || payload.userId);
  let delivered = 0;

  for (const entry of [...set]) {
    if (isScoped) {
      const teamMatch = payload.teamId && entry.teamId && payload.teamId === entry.teamId;
      const userMatch = !payload.teamId && payload.userId && entry.userId && payload.userId === entry.userId;
      if (!teamMatch && !userMatch) continue;
    }
    try {
      entry.listener(payload);
      delivered += 1;
    } catch {
      set.delete(entry);
      safeEvict(entry);
    }
  }

  if (set.size === 0) listenersByContest.delete(event.contestId);
  return delivered;
}
