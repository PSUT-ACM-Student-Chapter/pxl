// Lightweight in-memory presence tracker showing which judge(s) are currently
// viewing/handling each submission in an ICPC contest. Supports multiple concurrent
// judges on the same submission and auto-expires after TTL so closed tabs never stick.

export type SubmissionHandler = {
  userId: string;
  name: string;
};

export type SubmissionHandlersMap = Record<string, SubmissionHandler[]>;

type PresenceEntry = {
  userId: string;
  name: string;
  submissionId: string;
  updatedAtMs: number;
};

export const JUDGE_PRESENCE_TTL_MS = 90_000;

// contestId -> (userId -> PresenceEntry), shared via globalThis across Next.js RSC & API chunks
const globalPresence = globalThis as typeof globalThis & {
  __pxlIcpcJudgePresence?: Map<string, Map<string, PresenceEntry>>;
};
const contestPresence = (globalPresence.__pxlIcpcJudgePresence ??= new Map<
  string,
  Map<string, PresenceEntry>
>());

function pruneContest(contestMap: Map<string, PresenceEntry>, nowMs: number) {
  for (const [uid, entry] of contestMap) {
    if (nowMs - entry.updatedAtMs > JUDGE_PRESENCE_TTL_MS) {
      contestMap.delete(uid);
    }
  }
}

/**
 * Record which submission a judge is currently viewing/handling (or clear if `submissionId` is null).
 * Multiple judges can simultaneously handle the same submission; each judge holds at most one active slot.
 */
export function updateJudgeSubmissionPresence(
  contestId: string,
  user: { id: string; name: string },
  submissionId: string | null,
  nowMs = Date.now(),
): void {
  let map = contestPresence.get(contestId);
  if (!map) {
    if (!submissionId) return;
    map = new Map<string, PresenceEntry>();
    contestPresence.set(contestId, map);
  }

  pruneContest(map, nowMs);

  const cleanSubId = submissionId?.trim().slice(0, 64) || null;
  if (!cleanSubId) {
    map.delete(user.id);
    if (map.size === 0) contestPresence.delete(contestId);
    return;
  }

  map.set(user.id, {
    userId: user.id,
    name: (user.name || "Judge").trim().slice(0, 80),
    submissionId: cleanSubId,
    updatedAtMs: nowMs,
  });

  // Guard against unbounded growth across old contests
  if (contestPresence.size > 100) {
    for (const [cid, m] of contestPresence) {
      pruneContest(m, nowMs);
      if (m.size === 0) contestPresence.delete(cid);
    }
  }
}

/** Return active judge handlers grouped by `submissionId` for a contest. */
export function getContestSubmissionHandlers(
  contestId: string,
  nowMs = Date.now(),
): SubmissionHandlersMap {
  const map = contestPresence.get(contestId);
  if (!map) return {};

  pruneContest(map, nowMs);
  if (map.size === 0) {
    contestPresence.delete(contestId);
    return {};
  }

  const grouped: SubmissionHandlersMap = {};
  for (const entry of map.values()) {
    const list = grouped[entry.submissionId] ?? [];
    list.push({ userId: entry.userId, name: entry.name });
    grouped[entry.submissionId] = list;
  }

  for (const list of Object.values(grouped)) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  return grouped;
}

/** Format a compact, human-friendly label for submission handlers relative to the current judge. */
export function formatSubmissionHandlersLabel(
  handlers: readonly SubmissionHandler[] | undefined,
  currentUserId: string,
): string | null {
  if (!handlers || handlers.length === 0) return null;
  const includesMe = handlers.some((h) => h.userId === currentUserId);
  const others = handlers.filter((h) => h.userId !== currentUserId).map((h) => h.name);

  if (includesMe) {
    if (others.length === 0) return "You";
    if (others.length === 1) return `You + ${others[0]}`;
    return `You + ${others[0]} +${others.length - 1}`;
  }

  if (others.length === 1) return others[0];
  if (others.length === 2) return `${others[0]}, ${others[1]}`;
  return `${others[0]}, ${others[1]} +${others.length - 2}`;
}

// ---------------------------------------------------------------------------
// Judge-Only Internal Handoff Notes (persisted per contest in `kv`)
// ---------------------------------------------------------------------------

export type JudgeHandoffNote = {
  text: string;
  authorName: string;
  authorUserId: string;
  updatedAtIso: string;
};

export type JudgeHandoffNotesMap = Record<string, JudgeHandoffNote>;

export function judgeNotesKvKey(contestId: string): string {
  return `icpc:judge-notes:${contestId}`;
}

export function parseJudgeHandoffNotes(raw: string | null | undefined): JudgeHandoffNotesMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: JudgeHandoffNotesMap = {};
    for (const [subId, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!subId || subId.length > 64 || !val || typeof val !== "object") continue;
      const item = val as Record<string, unknown>;
      if (typeof item.text !== "string" || !item.text.trim()) continue;
      out[subId] = {
        text: item.text.trim().slice(0, 300),
        authorName: typeof item.authorName === "string" && item.authorName.trim() ? item.authorName.trim().slice(0, 80) : "Judge",
        authorUserId: typeof item.authorUserId === "string" ? item.authorUserId : "",
        updatedAtIso: typeof item.updatedAtIso === "string" ? item.updatedAtIso : new Date(0).toISOString(),
      };
    }
    return out;
  } catch {
    return {};
  }
}
