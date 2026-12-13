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
  contestTime: string;
  answered: boolean;
  hasBroadcastReply: boolean;
  replies: JudgeClarReply[];
  claimedByUserId: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
};

function parseMs(iso: string): number {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Group flat DOMjudge clarifications into paired Q&A threads (plus standalone broadcasts).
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
        isBroadcast: !c.toTeamDjId,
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
      contestTime: q.contestTime,
      answered: Boolean(q.answered) || replies.length > 0,
      hasBroadcastReply: replies.some((r) => r.isBroadcast),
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
      contestTime: b.contestTime,
      answered: true,
      hasBroadcastReply: !b.toTeamDjId,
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
