// Lightweight, bounded in-process event bus & pure helpers for real-time ICPC Balloon Runner updates.
// Used by SSE (`GET /api/icpc/[slug]/balloons/stream`) to push 250ms-coalesced delta updates when
// balloons are awarded, claimed, delivered, released, updated, frozen, or print jobs change —
// eliminating polling load and thundering herds on a single-node VPS with zero idle DB queries.

export type EnrichedBalloon = {
  id: string;
  contestId: string;
  teamId: string;
  teamName: string;
  lab: string | null;
  seat: string | null;
  problemId: string | null;
  problemLetter: string | null;
  problemTitle: string | null;
  balloonColor: string;
  balloonLabel: string;
  solvedAt: string;
  isFirstSolve: boolean;
  isFirstEverSolve: boolean;
  balloonCount: number;
  prizeLabel: string | null;
  extraItems: string | null;
  runnerNote: string | null;
  isManual: boolean;
  status: "unclaimed" | "claimed" | "delivered";
  claimedBy: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
  deliveredBy: string | null;
  deliveredByName: string | null;
  deliveredAt: string | null;
};

export type IcpcBalloonEventType =
  | "awarded"
  | "claimed"
  | "delivered"
  | "released"
  | "updated"
  | "removed"
  | "freeze"
  | "print"
  | "runner_invite"
  | "sync";

export type BalloonEvictReason = "limit" | "revoked";

export type IcpcBalloonPublishInput = {
  contestId: string;
  type: IcpcBalloonEventType;
  balloons?: readonly EnrichedBalloon[];
  removedIds?: readonly string[];
  addedCount?: number;
  heldForFreeze?: boolean;
  needsResync?: boolean;
  at?: number;
};

export type IcpcBalloonBurstEvent = {
  contestId: string;
  epoch: string;
  version: number;
  types: IcpcBalloonEventType[];
  at: number;
  balloons?: EnrichedBalloon[];
  removedIds?: string[];
  addedCount?: number;
  heldForFreeze?: boolean;
  needsResync: boolean;
};

type Listener = (event: IcpcBalloonBurstEvent) => void;

type SubscriptionEntry = {
  listener: Listener;
  actorId?: string;
  onEvict?: (reason: BalloonEvictReason) => void;
};

type PendingBatch = {
  types: Set<IcpcBalloonEventType>;
  balloonsById: Map<string, EnrichedBalloon>;
  removedIds: Set<string>;
  addedCount: number;
  heldForFreeze?: boolean;
  needsResync: boolean;
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
};

export const MAX_BALLOON_LISTENERS_PER_CONTEST = 256;
export const MAX_BALLOON_LISTENERS_PER_ACTOR = 3;
export const MAX_BALLOON_TRACKED_CONTESTS = 128;
export const BALLOON_COALESCE_WINDOW_MS = 250;
export const MAX_COALESCED_DELTAS = 20;
export const MAX_NOTIFIED_BALLOON_IDS = 2_000;

type BalloonBusState = {
  epoch: string;
  listenersByContest: Map<string, Set<SubscriptionEntry>>;
  versionByContest: Map<string, number>;
  mutationSeqByContest: Map<string, number>;
  pendingByContest: Map<string, PendingBatch>;
};

const globalForBalloonEvents = globalThis as typeof globalThis & {
  __pxlIcpcBalloonBus?: BalloonBusState;
};

function createBusEpoch(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `ep-${Date.now().toString(36)}`;
}

const bus: BalloonBusState = (globalForBalloonEvents.__pxlIcpcBalloonBus ??= {
  epoch: createBusEpoch(),
  listenersByContest: new Map(),
  versionByContest: new Map(),
  mutationSeqByContest: new Map(),
  pendingByContest: new Map(),
});
// Backfill fields if an older hot-reload global existed.
bus.mutationSeqByContest ??= new Map();
bus.epoch ??= createBusEpoch();

function safeEvict(entry: SubscriptionEntry, reason: BalloonEvictReason): void {
  try {
    entry.onEvict?.(reason);
  } catch {
    // ignore teardown errors on already-closed streams
  }
}

function trimContestMap(map: Map<string, number>): void {
  if (map.size <= MAX_BALLOON_TRACKED_CONTESTS * 2) return;
  for (const key of map.keys()) {
    if (map.size <= MAX_BALLOON_TRACKED_CONTESTS) break;
    if (!bus.listenersByContest.has(key)) {
      map.delete(key);
    }
  }
}

function bumpVersion(contestId: string): number {
  const next = (bus.versionByContest.get(contestId) ?? 0) + 1;
  bus.versionByContest.set(contestId, next);
  trimContestMap(bus.versionByContest);
  return next;
}

function bumpMutationSeq(contestId: string): number {
  const next = (bus.mutationSeqByContest.get(contestId) ?? 0) + 1;
  bus.mutationSeqByContest.set(contestId, next);
  trimContestMap(bus.mutationSeqByContest);
  return next;
}

function clearPendingBatch(contestId: string): void {
  const pending = bus.pendingByContest.get(contestId);
  if (!pending) return;
  if (pending.timer) clearTimeout(pending.timer);
  bus.pendingByContest.delete(contestId);
}

function flushPendingBatch(contestId: string): number {
  const pending = bus.pendingByContest.get(contestId);
  if (!pending) return 0;
  if (pending.timer) clearTimeout(pending.timer);
  bus.pendingByContest.delete(contestId);

  const version = bumpVersion(contestId);
  const set = bus.listenersByContest.get(contestId);
  if (!set || set.size === 0) return 0;

  const needsResync = pending.needsResync;
  const payload: IcpcBalloonBurstEvent = {
    contestId,
    epoch: bus.epoch,
    version,
    types: Array.from(pending.types),
    at: pending.at,
    needsResync,
    ...(!needsResync && pending.balloonsById.size > 0
      ? { balloons: Array.from(pending.balloonsById.values()) }
      : {}),
    ...(!needsResync && pending.removedIds.size > 0
      ? { removedIds: Array.from(pending.removedIds) }
      : {}),
    ...(pending.addedCount > 0 ? { addedCount: pending.addedCount } : {}),
    ...(!needsResync && pending.heldForFreeze !== undefined
      ? { heldForFreeze: pending.heldForFreeze }
      : {}),
  };

  let delivered = 0;
  for (const entry of [...set]) {
    try {
      entry.listener(payload);
      delivered += 1;
    } catch {
      set.delete(entry);
      safeEvict(entry, "revoked");
    }
  }
  if (set.size === 0) {
    bus.listenersByContest.delete(contestId);
  }
  return delivered;
}

export function subscribeIcpcBalloonEvents(
  contestId: string,
  listener: Listener,
  opts?: { actorId?: string; onEvict?: (reason: BalloonEvictReason) => void },
): () => void {
  let set = bus.listenersByContest.get(contestId);
  if (!set) {
    if (bus.listenersByContest.size >= MAX_BALLOON_TRACKED_CONTESTS) {
      const oldestKey = bus.listenersByContest.keys().next().value;
      if (oldestKey !== undefined) {
        const evictedSet = bus.listenersByContest.get(oldestKey);
        bus.listenersByContest.delete(oldestKey);
        clearPendingBatch(oldestKey);
        if (evictedSet) {
          for (const entry of [...evictedSet]) safeEvict(entry, "limit");
        }
      }
    }
    set = new Set<SubscriptionEntry>();
    bus.listenersByContest.set(contestId, set);
  }

  // Enforce per-actor cap first so one runner with many tabs cannot crowd out others.
  const actorId = opts?.actorId;
  if (actorId) {
    const actorEntries: SubscriptionEntry[] = [];
    for (const existing of set) {
      if (existing.actorId === actorId) actorEntries.push(existing);
    }
    while (actorEntries.length >= MAX_BALLOON_LISTENERS_PER_ACTOR) {
      const oldestActorEntry = actorEntries.shift();
      if (!oldestActorEntry) break;
      set.delete(oldestActorEntry);
      safeEvict(oldestActorEntry, "limit");
    }
  }

  // Enforce per-contest cap, cleanly closing evicted stream timers/sockets.
  while (set.size >= MAX_BALLOON_LISTENERS_PER_CONTEST) {
    const oldestEntry = set.values().next().value;
    if (!oldestEntry) break;
    set.delete(oldestEntry);
    safeEvict(oldestEntry, "limit");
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
    const current = bus.listenersByContest.get(contestId);
    if (!current) return;
    current.delete(entry);
    if (current.size === 0) {
      bus.listenersByContest.delete(contestId);
      if (bus.pendingByContest.has(contestId)) {
        clearPendingBatch(contestId);
        bumpVersion(contestId);
      }
    }
  };
}

/**
 * Close and remove active balloon SSE streams for a contest (e.g. immediately disconnecting
 * a runner whose staff role was revoked or when role policy changes).
 * Invokes `onEvict("revoked")` so streams close cleanly and clients re-authenticate on reconnect.
 */
export function closeIcpcBalloonStreams(
  contestId: string,
  predicate?: (actorId: string | undefined) => boolean,
): number {
  const set = bus.listenersByContest.get(contestId);
  if (!set || set.size === 0) return 0;

  let closed = 0;
  for (const entry of [...set]) {
    if (!predicate || predicate(entry.actorId)) {
      set.delete(entry);
      safeEvict(entry, "revoked");
      closed += 1;
    }
  }
  if (set.size === 0) {
    bus.listenersByContest.delete(contestId);
    if (bus.pendingByContest.has(contestId)) {
      clearPendingBatch(contestId);
      bumpVersion(contestId);
    }
  }
  return closed;
}

/**
 * Publish a balloon queue event. Immediately bumps the synchronous mutation sequence
 * (for `/balloons/live` ETag accuracy), and when listeners are connected coalesces bursts
 * within `coalesceMs` (default 250ms) into a single broadcast so Minute-0 AC storms never
 * stampede `/balloons/live`.
 */
export function publishIcpcBalloonEvent(
  event: IcpcBalloonPublishInput,
  opts?: { coalesceMs?: number },
): number {
  bumpMutationSeq(event.contestId);
  const set = bus.listenersByContest.get(event.contestId);
  if (!set || set.size === 0) {
    bumpVersion(event.contestId);
    return 0;
  }

  let batch = bus.pendingByContest.get(event.contestId);
  if (!batch) {
    batch = {
      types: new Set(),
      balloonsById: new Map(),
      removedIds: new Set(),
      addedCount: 0,
      needsResync: false,
      at: event.at ?? Date.now(),
      timer: null,
    };
    bus.pendingByContest.set(event.contestId, batch);
  }

  batch.types.add(event.type);
  batch.at = event.at ?? Date.now();
  if (event.addedCount && event.addedCount > 0) {
    batch.addedCount += event.addedCount;
  }
  if (event.heldForFreeze !== undefined) {
    batch.heldForFreeze = event.heldForFreeze;
  }
  if (event.needsResync) {
    batch.needsResync = true;
    batch.balloonsById.clear();
    batch.removedIds.clear();
  }
  if (!batch.needsResync && event.balloons) {
    for (const row of event.balloons) {
      batch.removedIds.delete(row.id);
      batch.balloonsById.set(row.id, row);
      if (batch.balloonsById.size > MAX_COALESCED_DELTAS) {
        batch.needsResync = true;
        batch.balloonsById.clear();
        batch.removedIds.clear();
        break;
      }
    }
  }
  if (!batch.needsResync && event.removedIds) {
    for (const id of event.removedIds) {
      batch.balloonsById.delete(id);
      batch.removedIds.add(id);
      if (batch.removedIds.size > MAX_COALESCED_DELTAS) {
        batch.needsResync = true;
        batch.balloonsById.clear();
        batch.removedIds.clear();
        break;
      }
    }
  }

  const coalesceMs = opts?.coalesceMs ?? BALLOON_COALESCE_WINDOW_MS;
  if (coalesceMs <= 0) {
    return flushPendingBatch(event.contestId);
  }

  if (!batch.timer) {
    batch.timer = setTimeout(() => {
      flushPendingBatch(event.contestId);
    }, coalesceMs);
    if (typeof batch.timer === "object" && "unref" in batch.timer && typeof batch.timer.unref === "function") {
      batch.timer.unref();
    }
  }
  return set.size;
}

export function getIcpcBalloonListenerCount(contestId: string): number {
  return bus.listenersByContest.get(contestId)?.size ?? 0;
}

export function getIcpcBalloonVersion(contestId: string): number {
  return bus.versionByContest.get(contestId) ?? 0;
}

export function getIcpcBalloonBusEpoch(): string {
  return bus.epoch;
}

export function getIcpcBalloonMutationSeq(contestId: string): number {
  return bus.mutationSeqByContest.get(contestId) ?? 0;
}

/** Flush any pending coalesced batch immediately (useful for deterministic tests). */
export function flushIcpcBalloonEvents(contestId: string): number {
  return flushPendingBatch(contestId);
}

// ---------------------------------------------------------------------------
// Pure helpers for Native freeze check, delta merging, and alert deduplication
// ---------------------------------------------------------------------------

/**
 * Determine whether DOMjudge balloon polling/sync should run for this contest.
 * Native PXL contests and effectively frozen contests never call DOMjudge sync.
 */
export function shouldSyncBalloonsFromDomjudge(
  contest: { judgeBackend?: string | null; domjudgeContestId?: string | null },
  isEffectivelyFrozen: boolean,
): boolean {
  if (isEffectivelyFrozen) return false;
  if (contest.judgeBackend === "native") return false;
  return Boolean(contest.domjudgeContestId?.trim());
}

/**
 * Compute the soonest upcoming wall-clock boundary (scheduled Blind Hour start or contest end)
 * so zero-poll SSE clients can schedule a single resync at automatic freeze/unfreeze transitions.
 */
export function computeNextFreezeBoundaryMs(
  freezeStartsAtMs: number | null | undefined,
  endsAtMs: number,
  nowMs: number,
): number | null {
  const candidates: number[] = [];
  if (typeof freezeStartsAtMs === "number" && Number.isFinite(freezeStartsAtMs) && freezeStartsAtMs > nowMs) {
    candidates.push(freezeStartsAtMs);
  }
  if (Number.isFinite(endsAtMs) && endsAtMs > nowMs) {
    candidates.push(endsAtMs);
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

/**
 * Returns true if `nowMs` has crossed a scheduled Blind Hour start or contest end
 * since `snapshot.fetchedAtMs`, so TTL caches never serve a pre-boundary `heldForFreeze`.
 */
export function hasSnapshotCrossedFreezeBoundary(
  snapshot: { fetchedAtMs: number; freezeStartsAtMs: number | null; endsAtMs: number },
  nowMs: number,
): boolean {
  if (
    typeof snapshot.freezeStartsAtMs === "number" &&
    Number.isFinite(snapshot.freezeStartsAtMs) &&
    snapshot.fetchedAtMs < snapshot.freezeStartsAtMs &&
    nowMs >= snapshot.freezeStartsAtMs
  ) {
    return true;
  }
  if (
    Number.isFinite(snapshot.endsAtMs) &&
    snapshot.fetchedAtMs < snapshot.endsAtMs &&
    nowMs >= snapshot.endsAtMs
  ) {
    return true;
  }
  return false;
}

/**
 * Merge delta balloon updates/removals into an existing list while preserving
 * queue ordering (`solvedAt` ascending, `isFirstEverSolve` descending).
 */
export function applyBalloonDelta(
  current: readonly EnrichedBalloon[],
  updates: readonly EnrichedBalloon[] = [],
  removedIds: readonly string[] = [],
): EnrichedBalloon[] {
  if (updates.length === 0 && removedIds.length === 0) return [...current];
  const removedSet = removedIds.length > 0 ? new Set(removedIds) : null;
  const byId = new Map<string, EnrichedBalloon>();
  for (const row of current) {
    if (!removedSet?.has(row.id)) {
      byId.set(row.id, row);
    }
  }
  for (const row of updates) {
    if (!removedSet?.has(row.id)) {
      byId.set(row.id, row);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.solvedAt) || 0;
    const tB = Date.parse(b.solvedAt) || 0;
    if (tA !== tB) return tA - tB;
    if (a.isFirstEverSolve !== b.isFirstEverSolve) return a.isFirstEverSolve ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Record seen balloon IDs in an append-only bounded set and return only the
 * genuinely new `unclaimed` balloons that have NEVER triggered an alert yet.
 * Prevents released balloons or stale-poll races from double-chiming or double-flashing.
 */
export function collectNewBalloonAlerts<T extends { id: string; status: string }>(
  balloons: readonly T[],
  notifiedIds: Set<string>,
  maxTracked: number = MAX_NOTIFIED_BALLOON_IDS,
): T[] {
  const newlyUnclaimed: T[] = [];
  for (const b of balloons) {
    if (!notifiedIds.has(b.id)) {
      notifiedIds.add(b.id);
      if (b.status === "unclaimed") {
        newlyUnclaimed.push(b);
      }
    }
  }
  const cap = Math.max(1, maxTracked);
  while (notifiedIds.size > cap) {
    const oldest = notifiedIds.values().next().value;
    if (oldest === undefined) break;
    notifiedIds.delete(oldest);
  }
  return newlyUnclaimed;
}
