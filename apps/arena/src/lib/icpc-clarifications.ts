// Pure clarification pairing/threading helpers for ICPC Judge Console and Contest Hub.
// Keeps each team question paired together with its judge answer(s) as a single item
// instead of counting/rendering the question and answer as 2 separate clarifications.

export type RawJudgeClarification = {
  id: string;
  fromTeamId?: string | null;
  fromTeamDjId: string | null;
  fromTeamName: string | null;
  fromTeamLab?: string | null;
  fromTeamSeat?: string | null;
  toTeamId?: string | null;
  toTeamDjId: string | null;
  toTeamName: string | null;
  toTeamLab?: string | null;
  toTeamSeat?: string | null;
  replyToId: string | null;
  problemId: string | null;
  problemLetter: string | null;
  text: string;
  time: string;
  contestTime: string;
  answered: boolean;
  isBroadcast?: boolean;
  archivedAt?: string | null;
};

export type ClarificationClaimInfo = {
  claimedByUserId: string;
  claimedByName: string;
  claimedAt: string;
};

export type JudgeClarReply = {
  id: string;
  toTeamDjId: string | null;
  toTeamName: string | null;
  isBroadcast: boolean;
  text: string;
  time: string;
  contestTime: string;
};

export type JudgeClarThread = {
  /** Root clarification ID (the team's question ID, or the standalone broadcast ID). */
  id: string;
  kind: "question" | "broadcast";
  fromTeamId: string | null;
  fromTeamDjId: string | null;
  fromTeamName: string | null;
  fromTeamLab: string | null;
  fromTeamSeat: string | null;
  toTeamId: string | null;
  toTeamDjId: string | null;
  toTeamName: string | null;
  toTeamLab: string | null;
  toTeamSeat: string | null;
  problemId: string | null;
  problemLetter: string | null;
  text: string;
  time: string;
  /** ISO timestamp of the latest reply (or the root question if no replies yet). */
  lastActivityTime: string;
  contestTime: string;
  answered: boolean;
  hasBroadcastReply: boolean;
  archivedAt: string | null;
  replies: JudgeClarReply[];
  claimedByUserId: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
};

export type JudgeClarTab = "open" | "answered" | "broadcasts" | "archived";

export const CLAR_AUTO_ARCHIVE_OPTIONS = [0, 30, 60] as const;
export type ClarAutoArchiveMinutes = (typeof CLAR_AUTO_ARCHIVE_OPTIONS)[number];

export function clarAutoArchiveKvKey(contestId: string): string {
  return `icpc:clar-auto-archive:${contestId}`;
}

export function parseClarAutoArchiveMinutes(raw: string | null | undefined): ClarAutoArchiveMinutes {
  const n = Number(raw);
  if (n === 30) return 30;
  if (n === 60) return 60;
  return 0;
}

function parseMs(iso: string): number {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Determine whether a thread is effectively archived:
 * - Manually archived (`archivedAt != null`), OR
 * - Auto-archived when `autoArchiveMinutes > 0`, thread is an answered private question
 *   (never broadcasts, never unanswered questions), and `lastActivityTime` is older than threshold.
 */
export function isThreadEffectivelyArchived(
  thread: Pick<JudgeClarThread, "kind" | "answered" | "hasBroadcastReply" | "archivedAt" | "lastActivityTime" | "time">,
  autoArchiveMinutes: ClarAutoArchiveMinutes,
  nowMs: number,
): boolean {
  if (thread.kind === "broadcast" || thread.hasBroadcastReply) return false;
  if (!thread.answered) return false;
  if (thread.archivedAt) return true;
  if (autoArchiveMinutes <= 0) return false;
  const activityMs = parseMs(thread.lastActivityTime || thread.time);
  if (activityMs <= 0) return false;
  return nowMs - activityMs >= autoArchiveMinutes * 60_000;
}

/** Classify a Judge Console clarification thread into Open, Broadcasts, Archived, or Answered. */
export function classifyJudgeClarThread(
  thread: Pick<JudgeClarThread, "kind" | "answered" | "hasBroadcastReply" | "archivedAt" | "lastActivityTime" | "time">,
  autoArchiveMinutes: ClarAutoArchiveMinutes,
  nowMs: number,
): JudgeClarTab {
  if (thread.kind === "broadcast" || thread.hasBroadcastReply) return "broadcasts";
  if (!thread.answered) return "open";
  if (isThreadEffectivelyArchived(thread, autoArchiveMinutes, nowMs)) return "archived";
  return "answered";
}

const STRICT_ISO_8601_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Escape SQL LIKE wildcards (`%`, `_`, `\`) safely for parameterized `ILIKE` search. */
export function escapeSqlLike(input: string): string {
  return input.replace(/[\\%_]/g, "\\$&");
}

/** Encode a composite `(isoTimestamp, id)` pagination cursor for tie-safe keyset paging. */
export function encodeCompositeCursor(isoTimestamp: string, id: string): string {
  return `${isoTimestamp}|${id}`;
}

/** Parse a composite `(isoTimestamp, id)` cursor (strict ISO-8601 only, preventing Postgres 22007 errors). */
export function parseCompositeCursor(
  raw: string | null | undefined,
): { iso: string; id: string | null } | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > 160) return null;
  const sep = trimmed.indexOf("|");
  if (sep > 0) {
    const rawIso = trimmed.slice(0, sep);
    const id = trimmed.slice(sep + 1).trim();
    if (!STRICT_ISO_8601_RE.test(rawIso)) return null;
    const ms = Date.parse(rawIso);
    if (!Number.isFinite(ms) || !id || id.length > 64) return null;
    return { iso: new Date(ms).toISOString(), id };
  }
  if (!STRICT_ISO_8601_RE.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return { iso: new Date(ms).toISOString(), id: null };
}

/**
 * Group flat DOMjudge or Native clarifications into paired Q&A threads (plus standalone broadcasts).
 * A team question and its judge answer(s) form ONE thread, not two separate entries.
 */
export function groupJudgeClarifications(
  raw: readonly RawJudgeClarification[],
  claimsByClarId: ReadonlyMap<string, ClarificationClaimInfo> = new Map(),
): JudgeClarThread[] {
  const questionsById = new Map<string, RawJudgeClarification>();
  for (const c of raw) {
    if (c.fromTeamDjId) {
      questionsById.set(c.id, c);
    }
  }

  const repliesByQuestionId = new Map<string, JudgeClarReply[]>();
  const standaloneBroadcasts: RawJudgeClarification[] = [];

  for (const c of raw) {
    if (c.fromTeamDjId) continue;
    if (c.replyToId && questionsById.has(c.replyToId)) {
      const list = repliesByQuestionId.get(c.replyToId) ?? [];
      list.push({
        id: c.id,
        toTeamDjId: c.toTeamDjId,
        toTeamName: c.toTeamName,
        isBroadcast: c.isBroadcast ?? !c.toTeamDjId,
        text: c.text,
        time: c.time,
        contestTime: c.contestTime,
      });
      repliesByQuestionId.set(c.replyToId, list);
    } else {
      standaloneBroadcasts.push(c);
    }
  }

  const threads: JudgeClarThread[] = [];

  for (const q of questionsById.values()) {
    const replies = (repliesByQuestionId.get(q.id) ?? []).sort(
      (a, b) => parseMs(a.time) - parseMs(b.time),
    );
    const claim = claimsByClarId.get(q.id) ?? null;
    const latestReplyTime = replies.length > 0 ? replies[replies.length - 1]!.time : q.time;
    threads.push({
      id: q.id,
      kind: "question",
      fromTeamId: q.fromTeamId ?? null,
      fromTeamDjId: q.fromTeamDjId,
      fromTeamName: q.fromTeamName,
      fromTeamLab: q.fromTeamLab ?? null,
      fromTeamSeat: q.fromTeamSeat ?? null,
      toTeamId: q.toTeamId ?? null,
      toTeamDjId: q.toTeamDjId,
      toTeamName: q.toTeamName,
      toTeamLab: q.toTeamLab ?? null,
      toTeamSeat: q.toTeamSeat ?? null,
      problemId: q.problemId,
      problemLetter: q.problemLetter,
      text: q.text,
      time: q.time,
      lastActivityTime: latestReplyTime,
      contestTime: q.contestTime,
      answered: Boolean(q.answered) || replies.length > 0,
      hasBroadcastReply: replies.some((r) => r.isBroadcast),
      archivedAt: q.archivedAt ?? null,
      replies,
      claimedByUserId: claim?.claimedByUserId ?? null,
      claimedByName: claim?.claimedByName ?? null,
      claimedAt: claim?.claimedAt ?? null,
    });
  }

  for (const b of standaloneBroadcasts) {
    threads.push({
      id: b.id,
      kind: "broadcast",
      fromTeamId: null,
      fromTeamDjId: null,
      fromTeamName: null,
      fromTeamLab: null,
      fromTeamSeat: null,
      toTeamId: b.toTeamId ?? null,
      toTeamDjId: b.toTeamDjId,
      toTeamName: b.toTeamName,
      toTeamLab: b.toTeamLab ?? null,
      toTeamSeat: b.toTeamSeat ?? null,
      problemId: b.problemId,
      problemLetter: b.problemLetter,
      text: b.text,
      time: b.time,
      lastActivityTime: b.time,
      contestTime: b.contestTime,
      answered: true,
      hasBroadcastReply: b.isBroadcast ?? !b.toTeamDjId,
      archivedAt: null,
      replies: [],
      claimedByUserId: null,
      claimedByName: null,
      claimedAt: null,
    });
  }

  return threads.sort((a, b) => parseMs(b.time) - parseMs(a.time));
}

export type TeamClarItem = {
  id: string;
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
  text: string;
  time?: string;
  contestTime: string;
  replyToId?: string | null;
};

export type TeamClarThread = {
  id: string;
  kind: "question" | "broadcast";
  problemLetter: string | null;
  text: string;
  time?: string;
  contestTime: string;
  isBroadcast: boolean;
  replies: TeamClarItem[];
};

/**
 * Group a team's visible clarifications into Q&A pairs + standalone judge broadcasts.
 * If a judge reply references a team question in the list (`replyToId`), it is attached
 * directly to that question so the Q&A pair renders together as one card.
 */
export function groupTeamClarifications(items: readonly TeamClarItem[]): TeamClarThread[] {
  const questionsById = new Map<string, TeamClarItem>();
  for (const c of items) {
    if (!c.fromJudge) questionsById.set(c.id, c);
  }

  const repliesByQuestionId = new Map<string, TeamClarItem[]>();
  const standalone: TeamClarItem[] = [];

  for (const c of items) {
    if (!c.fromJudge) continue;
    if (c.replyToId && questionsById.has(c.replyToId)) {
      const list = repliesByQuestionId.get(c.replyToId) ?? [];
      list.push(c);
      repliesByQuestionId.set(c.replyToId, list);
    } else {
      standalone.push(c);
    }
  }

  const threads: TeamClarThread[] = [];

  for (const q of questionsById.values()) {
    const replies = (repliesByQuestionId.get(q.id) ?? []).sort(
      (a, b) => parseMs(a.time ?? "") - parseMs(b.time ?? ""),
    );
    threads.push({
      id: q.id,
      kind: "question",
      problemLetter: q.problemLetter,
      text: q.text,
      time: q.time,
      contestTime: q.contestTime,
      isBroadcast: false,
      replies,
    });
  }

  for (const s of standalone) {
    threads.push({
      id: s.id,
      kind: "broadcast",
      problemLetter: s.problemLetter,
      text: s.text,
      time: s.time,
      contestTime: s.contestTime,
      isBroadcast: s.isBroadcast,
      replies: [],
    });
  }

  return threads.sort((a, b) => parseMs(b.time ?? "") - parseMs(a.time ?? ""));
}
