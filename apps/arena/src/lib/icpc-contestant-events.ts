// Bounded in-process SSE event bus for real-time contestant submission progress & verdict updates.
// - O(1) secondary indexes (`byTeam`, `byUser`, `byActor`) eliminate O(N) Set cloning on progress ticks.
// - Coarse quartile progress buckets (0%, 25%, 50%, 75%, 100%) cut traffic & prevent leaking secret testcase counts.
// - Pre-encoded UTF-8 frames + 1 shared contest keepalive timer minimize CPU & timer overhead for 200-300+ teams.
// - 50-event per-contest broadcast ring buffer supports instant `Last-Event-ID` replay after hidden-tab pauses.
// - Smart eviction prioritizes non-pending duplicate tabs, then idle non-pending streams, protecting teams with active PENDING submissions.

export type IcpcContestantEventType =
  | "submission_progress"
  | "submission_verdict"
  | "scoreboard_delta"
  | "clarification"
  | "contest_update";

export type ProgressBucket = 0 | 25 | 50 | 75 | 100;

export type ContestantEvictReason = "duplicate" | "capacity" | "contest_cap" | "error";

export type IcpcContestantEvent = {
  type: IcpcContestantEventType;
  contestId: string;
  at: number;
  /** Monotonic SSE event ID (`<epoch>:<seq>`) set on unscoped broadcast events for `Last-Event-ID` replay. */
  eventId?: string;
  /** When set, delivered ONLY to listeners matching this teamId. */
  teamId?: string | null;
  /** Fallback scope for solo/non-team users. */
  userId?: string | null;
  submissionId?: string;
  problemId?: string;
  problemLetter?: string | null;
  stage?: string | null;
  /** Coarse quartile progress bucket (0 | 25 | 50 | 75 | 100) exposed to contestants. */
  progressBucket?: ProgressBucket;
  /**
   * Input-only raw testcase counters accepted from worker heartbeats to compute `progressBucket`.
   * Always stripped before delivery to contestant SSE streams so secret testcase counts are never leaked.
   */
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

type Listener = (event: IcpcContestantEvent, preEncodedFrame?: Uint8Array) => void;

type SubscriptionEntry = {
  listener: Listener;
  sendKeepalive?: (frame: Uint8Array) => void;
  actorId: string;
  teamId: string | null;
  userId: string | null;
  isRelay: boolean;
  connectedAtMs: number;
  lastActivityMs: number;
  hasPending: boolean;
  onEvict?: (reason: ContestantEvictReason) => void;
};

type BroadcastRingEntry = {
  seq: number;
  id: string;
  directFrame: Uint8Array;
  relayFrame: Uint8Array | null;
};

type ContestBucket = {
  all: Set<SubscriptionEntry>;
  byTeam: Map<string, Set<SubscriptionEntry>>;
  byUser: Map<string, Set<SubscriptionEntry>>;
  byActor: Map<string, Set<SubscriptionEntry>>;
  relays: Set<SubscriptionEntry>;
  /** Active pending submission IDs -> expiry timestamp per team (survives reconnect races & multi-submit). */
  pendingByTeam: Map<string, Map<string, number>>;
  keepaliveTimer: ReturnType<typeof setInterval> | null;
  nextSeq: number;
  ring: BroadcastRingEntry[];
};

export const MAX_CONTESTANT_LISTENERS_PER_CONTEST = 2_048;
export const MAX_CONTESTANT_LISTENERS_PER_ACTOR = 4;
export const MAX_RELAY_LISTENERS_PER_CONTEST = 16;
export const MAX_CONTESTANT_TRACKED_CONTESTS = 64;
export const CONTESTANT_EVENT_RING_SIZE = 50;
export const CONTESTANT_KEEPALIVE_MS = 25_000;
export const CAPACITY_EVICT_RETRY_MS = 180_000;
export const DUPLICATE_EVICT_RETRY_MS = 10_000;
export const STREAM_MIN_LIFETIME_MS = 25 * 60_000;
export const STREAM_LIFETIME_JITTER_MS = 10 * 60_000;
const MAX_TRACKED_SUBMISSION_PROGRESS = 4_096;
const MAX_TRACKED_PENDING_TEAMS = 2_000;
const PENDING_PROTECTION_TTL_MS = 10 * 60_000;
const DEFAULT_PENDING_SENTINEL = "__pending__";

const PUBLIC_RELAY_EVENT_TYPES = new Set<IcpcContestantEventType>([
  "scoreboard_delta",
  "contest_update",
  "clarification",
]);

const encoder = new TextEncoder();
export const SSE_KEEPALIVE_FRAME = encoder.encode(": keepalive\n\n");

type ContestantBusState = {
  epoch: string;
  buckets: Map<string, ContestBucket>;
  lastProgressBySubmission: Map<string, { stage: string | null; bucket: ProgressBucket | undefined }>;
};

const globalForContestantEvents = globalThis as typeof globalThis & {
  __pxlIcpcContestantBusV2?: ContestantBusState;
};

function createEpoch(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID().slice(0, 8);
  }
  return Date.now().toString(36);
}

const bus: ContestantBusState = (globalForContestantEvents.__pxlIcpcContestantBusV2 ??= {
  epoch: createEpoch(),
  buckets: new Map<string, ContestBucket>(),
  lastProgressBySubmission: new Map(),
});

/** Compute coarse quartile progress bucket (0, 25, 50, 75, 100) without exposing raw testcase counts. */
export function computeProgressBucket(
  progressIndex?: number,
  totalCases?: number,
): ProgressBucket | undefined {
  if (
    typeof progressIndex !== "number" ||
    typeof totalCases !== "number" ||
    !Number.isFinite(progressIndex) ||
    !Number.isFinite(totalCases) ||
    totalCases <= 0
  ) {
    return undefined;
  }
  const pct = Math.max(0, Math.min(100, Math.floor((progressIndex / totalCases) * 100)));
  if (pct >= 100) return 100;
  if (pct >= 75) return 75;
  if (pct >= 50) return 50;
  if (pct >= 25) return 25;
  return 0;
}

/** Return a jittered stream lifetime between 25 and 35 minutes to prevent synchronized reconnect cliffs. */
export function jitteredSseLifetimeMs(rand: () => number = Math.random): number {
  const r = Math.max(0, Math.min(0.999999, rand()));
  return STREAM_MIN_LIFETIME_MS + Math.floor(r * STREAM_LIFETIME_JITTER_MS);
}

export function getIcpcContestantBusEpoch(): string {
  return bus.epoch;
}

/** Current latest broadcast cursor (`<epoch>:<seq>`) for `ready` / `resync` frames. */
export function getLatestContestantEventId(contestId: string): string {
  const seq = bus.buckets.get(contestId)?.nextSeq ?? 0;
  return `${bus.epoch}:${seq}`;
}

/** Encode a `resync` frame stamped with the latest event cursor so reconnecting clients never loop. */
export function encodeContestantResyncFrame(contestId: string): Uint8Array {
  const latestEventId = getLatestContestantEventId(contestId);
  return encodeSseFrame("resync", { reason: "gap", latestEventId }, latestEventId);
}

function safeEvict(entry: SubscriptionEntry, reason: ContestantEvictReason): void {
  try {
    entry.onEvict?.(reason);
  } catch {
    // Ignore teardown errors on already-closed streams.
  }
}

function addToIndex(map: Map<string, Set<SubscriptionEntry>>, key: string, entry: SubscriptionEntry): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<SubscriptionEntry>();
    map.set(key, set);
  }
  set.add(entry);
}

function removeFromIndex(map: Map<string, Set<SubscriptionEntry>>, key: string, entry: SubscriptionEntry): void {
  const set = map.get(key);
  if (!set) return;
  set.delete(entry);
  if (set.size === 0) map.delete(key);
}

function detachEntry(bucket: ContestBucket, entry: SubscriptionEntry): void {
  if (entry.isRelay) {
    bucket.relays.delete(entry);
  } else {
    bucket.all.delete(entry);
    removeFromIndex(bucket.byActor, entry.actorId, entry);
    if (entry.teamId) removeFromIndex(bucket.byTeam, entry.teamId, entry);
    if (entry.userId) removeFromIndex(bucket.byUser, entry.userId, entry);
  }
  stopKeepaliveIfIdle(bucket);
}

function stopKeepaliveIfIdle(bucket: ContestBucket): void {
  if (bucket.all.size === 0 && bucket.relays.size === 0 && bucket.keepaliveTimer) {
    clearInterval(bucket.keepaliveTimer);
    bucket.keepaliveTimer = null;
  }
}

function ensureKeepaliveRunning(contestId: string, bucket: ContestBucket): void {
  if (bucket.keepaliveTimer) return;
  if (bucket.all.size === 0 && bucket.relays.size === 0) return;

  const timer = setInterval(() => {
    const current = bus.buckets.get(contestId);
    if (!current || (current.all.size === 0 && current.relays.size === 0)) {
      if (current?.keepaliveTimer) {
        clearInterval(current.keepaliveTimer);
        current.keepaliveTimer = null;
      }
      return;
    }

    const failed: SubscriptionEntry[] = [];
    for (const entry of current.all) {
      if (!entry.sendKeepalive) continue;
      try {
        entry.sendKeepalive(SSE_KEEPALIVE_FRAME);
      } catch {
        failed.push(entry);
      }
    }
    for (const entry of current.relays) {
      if (!entry.sendKeepalive) continue;
      try {
        entry.sendKeepalive(SSE_KEEPALIVE_FRAME);
      } catch {
        failed.push(entry);
      }
    }
    for (const entry of failed) {
      detachEntry(current, entry);
      safeEvict(entry, "error");
    }
  }, CONTESTANT_KEEPALIVE_MS);

  if (typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
  bucket.keepaliveTimer = timer;
}

function hasActivePendingForTeam(bucket: ContestBucket, teamId: string, nowMs: number): boolean {
  const subs = bucket.pendingByTeam.get(teamId);
  if (!subs || subs.size === 0) return false;
  for (const [subId, expiresAt] of subs) {
    if (expiresAt <= nowMs) subs.delete(subId);
  }
  if (subs.size === 0) {
    bucket.pendingByTeam.delete(teamId);
    return false;
  }
  return true;
}

function syncTeamEntriesPendingFlag(bucket: ContestBucket, teamId: string, nowMs: number): void {
  const active = hasActivePendingForTeam(bucket, teamId, nowMs);
  const teamEntries = bucket.byTeam.get(teamId);
  if (!teamEntries) return;
  for (const entry of teamEntries) {
    entry.hasPending = active;
    entry.lastActivityMs = nowMs;
  }
}

function getOrCreateBucket(contestId: string): ContestBucket {
  let bucket = bus.buckets.get(contestId);
  if (bucket) {
    // Backfill if an older hot-reload bucket existed in dev mode.
    bucket.pendingByTeam ??= new Map();
    return bucket;
  }

  if (bus.buckets.size >= MAX_CONTESTANT_TRACKED_CONTESTS) {
    // Prefer evicting an idle contest bucket (0 active listeners) before an active one.
    let victimKey: string | undefined;
    for (const [key, b] of bus.buckets) {
      if (b.all.size === 0 && b.relays.size === 0) {
        victimKey = key;
        break;
      }
    }
    if (victimKey === undefined) {
      victimKey = bus.buckets.keys().next().value;
    }
    if (victimKey !== undefined) {
      const evicted = bus.buckets.get(victimKey);
      bus.buckets.delete(victimKey);
      if (evicted) {
        if (evicted.keepaliveTimer) {
          clearInterval(evicted.keepaliveTimer);
          evicted.keepaliveTimer = null;
        }
        for (const entry of [...evicted.all]) safeEvict(entry, "contest_cap");
        for (const entry of [...evicted.relays]) safeEvict(entry, "contest_cap");
        evicted.all.clear();
        evicted.byTeam.clear();
        evicted.byUser.clear();
        evicted.byActor.clear();
        evicted.relays.clear();
        evicted.pendingByTeam?.clear();
      }
    }
  }

  bucket = {
    all: new Set<SubscriptionEntry>(),
    byTeam: new Map<string, Set<SubscriptionEntry>>(),
    byUser: new Map<string, Set<SubscriptionEntry>>(),
    byActor: new Map<string, Set<SubscriptionEntry>>(),
    relays: new Set<SubscriptionEntry>(),
    pendingByTeam: new Map<string, Map<string, number>>(),
    keepaliveTimer: null,
    nextSeq: 0,
    ring: [],
  };
  bus.buckets.set(contestId, bucket);
  return bucket;
}

/**
 * Smart eviction victim selector when a contest reaches its contestant SSE cap:
 * 1) Duplicate tabs for any actor — inspecting all tabs (<=4) to pick oldest non-pending duplicate before any pending tab
 * 2) Idle non-pending streams (oldest `lastActivityMs` first)
 * 3) Last resort: oldest `lastActivityMs` stream overall.
 */
function pickSmartEvictionVictim(
  bucket: ContestBucket,
): { entry: SubscriptionEntry; reason: ContestantEvictReason } | null {
  let bestDupNonPending: SubscriptionEntry | null = null;
  let bestDupPending: SubscriptionEntry | null = null;

  for (const actorSet of bucket.byActor.values()) {
    if (actorSet.size <= 1) continue;
    for (const candidate of actorSet) {
      if (!candidate.hasPending) {
        if (!bestDupNonPending || candidate.lastActivityMs < bestDupNonPending.lastActivityMs) {
          bestDupNonPending = candidate;
        }
      } else if (!bestDupPending || candidate.lastActivityMs < bestDupPending.lastActivityMs) {
        bestDupPending = candidate;
      }
    }
  }
  if (bestDupNonPending) return { entry: bestDupNonPending, reason: "duplicate" };
  if (bestDupPending) return { entry: bestDupPending, reason: "duplicate" };

  let oldestIdle: SubscriptionEntry | null = null;
  let oldestAny: SubscriptionEntry | null = null;
  for (const entry of bucket.all) {
    if (!oldestAny || entry.lastActivityMs < oldestAny.lastActivityMs) {
      oldestAny = entry;
    }
    if (!entry.hasPending) {
      if (!oldestIdle || entry.lastActivityMs < oldestIdle.lastActivityMs) {
        oldestIdle = entry;
      }
    }
  }
  const victim = oldestIdle ?? oldestAny;
  return victim ? { entry: victim, reason: "capacity" } : null;
}

function encodeSseFrame(eventType: string, payload: unknown, eventId?: string): Uint8Array {
  const prefix = eventId ? `id: ${eventId}\n` : "";
  return encoder.encode(`${prefix}event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function buildPublicRelayPayload(evt: IcpcContestantEvent): Record<string, unknown> | null {
  if (!PUBLIC_RELAY_EVENT_TYPES.has(evt.type) || evt.teamId || evt.userId) {
    return null;
  }
  // Explicitly project only public fields so future private fields on IcpcContestantEvent can never leak.
  const publicPayload: Record<string, unknown> = {
    type: evt.type,
    contestId: evt.contestId,
    at: evt.at,
  };
  if (evt.eventId) publicPayload.eventId = evt.eventId;
  if (evt.scoreboardPatch) publicPayload.scoreboardPatch = evt.scoreboardPatch;
  if (evt.problemId) publicPayload.problemId = evt.problemId;
  return publicPayload;
}

export function subscribeIcpcContestantEvents(
  contestId: string,
  listener: Listener,
  opts: {
    actorId: string;
    teamId: string | null;
    userId: string | null;
    isRelay?: boolean;
    maxPerContest?: number;
    hasPending?: boolean;
    nowMs?: number;
    sendKeepalive?: (frame: Uint8Array) => void;
    onEvict?: (reason: ContestantEvictReason) => void;
  },
): () => void {
  const bucket = getOrCreateBucket(contestId);
  const isRelay = Boolean(opts.isRelay);
  const nowMs = opts.nowMs ?? Date.now();
  const maxPerContest = isRelay
    ? MAX_RELAY_LISTENERS_PER_CONTEST
    : Math.max(1, opts.maxPerContest ?? MAX_CONTESTANT_LISTENERS_PER_CONTEST);

  if (isRelay) {
    while (bucket.relays.size >= maxPerContest) {
      const oldest = bucket.relays.values().next().value;
      if (!oldest) break;
      detachEntry(bucket, oldest);
      safeEvict(oldest, "capacity");
    }
  } else {
    // O(1) per-actor cap: prevent one browser/actor from exhausting contest slots.
    const actorSet = bucket.byActor.get(opts.actorId);
    if (actorSet) {
      while (actorSet.size >= MAX_CONTESTANT_LISTENERS_PER_ACTOR) {
        const oldest = actorSet.values().next().value;
        if (!oldest) break;
        detachEntry(bucket, oldest);
        safeEvict(oldest, "duplicate");
      }
    }

    // Smart eviction when contest hits maxPerContest (non-pending duplicates -> idle non-pending -> oldest).
    while (bucket.all.size >= maxPerContest) {
      const picked = pickSmartEvictionVictim(bucket);
      if (!picked) break;
      detachEntry(bucket, picked.entry);
      safeEvict(picked.entry, picked.reason);
    }
  }

  const inheritedPending =
    !isRelay && opts.teamId ? hasActivePendingForTeam(bucket, opts.teamId, nowMs) : false;

  const entry: SubscriptionEntry = {
    listener,
    sendKeepalive: opts.sendKeepalive,
    actorId: opts.actorId,
    teamId: opts.teamId,
    userId: opts.userId,
    isRelay,
    connectedAtMs: nowMs,
    lastActivityMs: nowMs,
    hasPending: Boolean(opts.hasPending) || inheritedPending,
    onEvict: opts.onEvict,
  };

  if (isRelay) {
    bucket.relays.add(entry);
  } else {
    bucket.all.add(entry);
    addToIndex(bucket.byActor, entry.actorId, entry);
    if (entry.teamId) addToIndex(bucket.byTeam, entry.teamId, entry);
    if (entry.userId) addToIndex(bucket.byUser, entry.userId, entry);
  }

  if (entry.sendKeepalive) {
    ensureKeepaliveRunning(contestId, bucket);
  }

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    const current = bus.buckets.get(contestId);
    if (!current) return;
    detachEntry(current, entry);
  };
}

/**
 * Track active `PENDING` submission(s) for a team so smart eviction protects both already-open
 * and freshly reconnecting SSE streams until every pending submission resolves.
 */
export function markContestantTeamPending(
  contestId: string,
  teamId: string | null | undefined,
  hasPending: boolean,
  nowMs: number = Date.now(),
  submissionId?: string,
): void {
  if (!teamId) return;
  const bucket = hasPending ? getOrCreateBucket(contestId) : bus.buckets.get(contestId);
  if (!bucket) return;

  const subKey = submissionId ?? DEFAULT_PENDING_SENTINEL;
  if (hasPending) {
    let subs = bucket.pendingByTeam.get(teamId);
    if (!subs) {
      if (bucket.pendingByTeam.size >= MAX_TRACKED_PENDING_TEAMS) {
        const oldestTeam = bucket.pendingByTeam.keys().next().value;
        if (oldestTeam !== undefined) bucket.pendingByTeam.delete(oldestTeam);
      }
      subs = new Map<string, number>();
      bucket.pendingByTeam.set(teamId, subs);
    }
    subs.set(subKey, nowMs + PENDING_PROTECTION_TTL_MS);
  } else {
    const subs = bucket.pendingByTeam.get(teamId);
    if (subs) {
      if (submissionId) {
        subs.delete(submissionId);
        subs.delete(DEFAULT_PENDING_SENTINEL);
      } else {
        subs.clear();
      }
      if (subs.size === 0) bucket.pendingByTeam.delete(teamId);
    }
  }

  syncTeamEntriesPendingFlag(bucket, teamId, nowMs);
}

export function publishIcpcContestantEvent(
  event: Omit<IcpcContestantEvent, "at"> & { at?: number },
): number {
  const nowMs = event.at ?? Date.now();
  const isScoped = Boolean(event.teamId || event.userId);

  // Defense-in-depth privacy guard: never allow submission progress or verdicts to broadcast unscoped.
  if (
    (event.type === "submission_progress" || event.type === "submission_verdict") &&
    !isScoped
  ) {
    return 0;
  }

  // Always strip raw testcase counters from every outbound contestant payload.
  const { progressIndex, totalCases, ...safeRest } = event;

  let sanitized: IcpcContestantEvent;
  if (event.type === "submission_progress") {
    const progressBucket =
      event.progressBucket ?? computeProgressBucket(progressIndex, totalCases);
    const stage = event.stage ?? null;

    if (event.submissionId) {
      const prev = bus.lastProgressBySubmission.get(event.submissionId);
      if (prev && prev.stage === stage && prev.bucket === progressBucket) {
        return 0;
      }
      bus.lastProgressBySubmission.delete(event.submissionId);
      bus.lastProgressBySubmission.set(event.submissionId, { stage, bucket: progressBucket });
      if (bus.lastProgressBySubmission.size > MAX_TRACKED_SUBMISSION_PROGRESS) {
        const oldestKey = bus.lastProgressBySubmission.keys().next().value;
        if (oldestKey !== undefined) bus.lastProgressBySubmission.delete(oldestKey);
      }
    }

    sanitized = {
      ...safeRest,
      at: nowMs,
      stage,
      ...(progressBucket !== undefined ? { progressBucket } : {}),
    };
  } else {
    if (event.type === "submission_verdict" && event.submissionId) {
      bus.lastProgressBySubmission.delete(event.submissionId);
    }
    sanitized = {
      ...safeRest,
      at: nowMs,
    };
  }

  if (sanitized.teamId) {
    if (sanitized.type === "submission_progress") {
      markContestantTeamPending(sanitized.contestId, sanitized.teamId, true, nowMs, sanitized.submissionId);
    } else if (sanitized.type === "submission_verdict") {
      markContestantTeamPending(sanitized.contestId, sanitized.teamId, false, nowMs, sanitized.submissionId);
    }
  }

  let bucket = bus.buckets.get(event.contestId);
  if (!bucket && !isScoped) {
    // Even with 0 currently connected listeners, record unscoped broadcasts in the ring buffer
    // so hidden tabs resuming with `Last-Event-ID` immediately receive missed announcements.
    bucket = getOrCreateBucket(event.contestId);
  }
  if (!bucket) return 0;

  let directFrame: Uint8Array | undefined;
  let relayFrame: Uint8Array | null = null;

  if (!isScoped) {
    bucket.nextSeq += 1;
    const eventId = `${bus.epoch}:${bucket.nextSeq}`;
    sanitized = { ...sanitized, eventId };
    directFrame = encodeSseFrame(sanitized.type, sanitized, eventId);
    const relayPayload = buildPublicRelayPayload(sanitized);
    relayFrame = relayPayload ? encodeSseFrame(sanitized.type, relayPayload, eventId) : null;

    bucket.ring.push({
      seq: bucket.nextSeq,
      id: eventId,
      directFrame,
      relayFrame,
    });
    if (bucket.ring.length > CONTESTANT_EVENT_RING_SIZE) {
      bucket.ring.shift();
    }
  }

  let delivered = 0;

  if (isScoped) {
    // O(1) lookup via secondary index — zero Set cloning or linear scans.
    const targets = sanitized.teamId
      ? bucket.byTeam.get(sanitized.teamId)
      : sanitized.userId
        ? bucket.byUser.get(sanitized.userId)
        : undefined;

    if (targets && targets.size > 0) {
      directFrame = encodeSseFrame(sanitized.type, sanitized);
      const failed: SubscriptionEntry[] = [];
      for (const entry of targets) {
        entry.lastActivityMs = nowMs;
        try {
          entry.listener(sanitized, directFrame);
          delivered += 1;
        } catch {
          failed.push(entry);
        }
      }
      for (const entry of failed) {
        detachEntry(bucket, entry);
        safeEvict(entry, "error");
      }
    }
  } else {
    if (bucket.all.size > 0 && directFrame) {
      const failed: SubscriptionEntry[] = [];
      for (const entry of bucket.all) {
        try {
          entry.listener(sanitized, directFrame);
          delivered += 1;
        } catch {
          failed.push(entry);
        }
      }
      for (const entry of failed) {
        detachEntry(bucket, entry);
        safeEvict(entry, "error");
      }
    }

    // Only unscoped public contest events are ever delivered to public SSE relay subscribers.
    if (bucket.relays.size > 0 && relayFrame) {
      const failed: SubscriptionEntry[] = [];
      for (const entry of bucket.relays) {
        try {
          entry.listener(sanitized, relayFrame);
          delivered += 1;
        } catch {
          failed.push(entry);
        }
      }
      for (const entry of failed) {
        detachEntry(bucket, entry);
        safeEvict(entry, "error");
      }
    }
  }

  return delivered;
}

export type ContestantReplayResult =
  | { status: "ok"; frames: Uint8Array[] }
  | { status: "resync" };

/**
 * Look up missed unscoped broadcast frames since `lastEventId` (`<epoch>:<seq>`).
 * Returns `{ status: "resync" }` if the bus restarted or the client fell behind the 50-event ring.
 */
export function getContestantEventReplay(
  contestId: string,
  lastEventId: string | null | undefined,
  opts?: { isRelay?: boolean },
): ContestantReplayResult {
  const trimmed = lastEventId?.trim();
  if (!trimmed) return { status: "ok", frames: [] };
  const sep = trimmed.indexOf(":");
  if (sep <= 0) return { status: "resync" };

  const epoch = trimmed.slice(0, sep);
  const seqStr = trimmed.slice(sep + 1);
  if (epoch !== bus.epoch || !/^\d+$/.test(seqStr)) {
    return { status: "resync" };
  }
  const clientSeq = Number.parseInt(seqStr, 10);
  if (!Number.isSafeInteger(clientSeq) || clientSeq < 0) {
    return { status: "resync" };
  }

  const bucket = bus.buckets.get(contestId);
  if (!bucket || bucket.nextSeq === 0) {
    return clientSeq === 0 ? { status: "ok", frames: [] } : { status: "resync" };
  }
  if (clientSeq === bucket.nextSeq) {
    return { status: "ok", frames: [] };
  }
  if (clientSeq > bucket.nextSeq) {
    return { status: "resync" };
  }

  const oldestBufferedSeq = bucket.ring[0]?.seq ?? bucket.nextSeq + 1;
  if (clientSeq < oldestBufferedSeq - 1) {
    return { status: "resync" };
  }

  const frames: Uint8Array[] = [];
  for (const item of bucket.ring) {
    if (item.seq <= clientSeq) continue;
    const frame = opts?.isRelay ? item.relayFrame : item.directFrame;
    if (frame) frames.push(frame);
  }
  return { status: "ok", frames };
}

export function getIcpcContestantListenerCount(contestId: string): {
  direct: number;
  relay: number;
  total: number;
} {
  const bucket = bus.buckets.get(contestId);
  const direct = bucket?.all.size ?? 0;
  const relay = bucket?.relays.size ?? 0;
  return { direct, relay, total: direct + relay };
}
