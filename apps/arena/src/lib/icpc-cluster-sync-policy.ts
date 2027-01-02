// Pure Phase 4 cluster sync & high-throughput data structures:
// 1. Bucketed Event Merkle Tree for O(log E) anti-entropy partition healing (ASCII-ordered)
// 2. Deterministic Conflict-Free Verdict Precedence using compareHlc() (no Raft required)
// 3. Incremental Scoreboard Delta Index (O(1) per verdict + cached sorted standings)
// 4. Cluster Topology Node Health & Lag Classification

import { createHash } from "node:crypto";
import { compareHlc } from "./icpc-cluster-clock";
import { isPenaltyExcludedVerdict } from "./icpc-rules";

export const EVENT_MERKLE_BUCKET_SIZE = 100;

export type EventMerkleItem = {
  eventId: string;
  originNodeId: string;
  originSeq: number;
  hlcTs: string;
};

export type EventMerkleBucket = {
  originNodeId: string;
  bucketIndex: number;
  minSeq: number;
  maxSeq: number;
  count: number;
  hash: string;
};

export type EventMerkleSummary = {
  bucketSize: number;
  rootHash: string;
  totalEvents: number;
  buckets: EventMerkleBucket[];
};

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Deterministic OS-locale-independent ASCII comparison so Merkle roots match across all hosts. */
function asciiCmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Group append-only `cluster_events` into deterministic buckets of 100 sequence numbers per origin
 * node and compute a 2-level Merkle root so LAN <-> Cloud nodes detect exact missing ranges in 1 RTT.
 */
export function buildEventMerkleBuckets(
  events: ReadonlyArray<EventMerkleItem>,
  bucketSize = EVENT_MERKLE_BUCKET_SIZE,
): EventMerkleSummary {
  const safeBucketSize = Math.max(1, Math.floor(bucketSize));
  const grouped = new Map<string, EventMerkleItem[]>();

  for (const ev of events) {
    const bucketIdx = Math.floor(Math.max(0, ev.originSeq) / safeBucketSize);
    const key = `${ev.originNodeId}\0${bucketIdx}`;
    const list = grouped.get(key) ?? [];
    list.push(ev);
    grouped.set(key, list);
  }

  const buckets: EventMerkleBucket[] = [];
  for (const [key, list] of grouped.entries()) {
    const sep = key.lastIndexOf("\0");
    const originNodeId = key.slice(0, sep);
    const bucketIndex = Number.parseInt(key.slice(sep + 1), 10);
    const sorted = [...list].sort((a, b) => a.originSeq - b.originSeq || asciiCmp(a.eventId, b.eventId));
    const canonical = sorted.map((e) => `${e.originSeq}|${e.eventId}|${e.hlcTs}`).join("\n");
    buckets.push({
      originNodeId,
      bucketIndex,
      minSeq: sorted[0]!.originSeq,
      maxSeq: sorted[sorted.length - 1]!.originSeq,
      count: sorted.length,
      hash: sha256Hex(canonical),
    });
  }

  buckets.sort((a, b) => asciiCmp(a.originNodeId, b.originNodeId) || a.bucketIndex - b.bucketIndex);
  const rootHash = sha256Hex(
    buckets.map((b) => `${b.originNodeId}:${b.bucketIndex}:${b.count}:${b.hash}`).join("\n"),
  );

  return {
    bucketSize: safeBucketSize,
    rootHash,
    totalEvents: events.length,
    buckets,
  };
}

/**
 * Compare local and remote Bucketed Event Merkle summaries and return the exact
 * `(originNodeId, bucketIndex)` buckets whose hashes or counts differ.
 */
export function diffEventMerkleBuckets(
  local: EventMerkleSummary,
  remote: EventMerkleSummary,
): Array<{ originNodeId: string; bucketIndex: number; side: "missing_local" | "missing_remote" | "divergent" }> {
  if (local.rootHash === remote.rootHash && local.totalEvents === remote.totalEvents) {
    return [];
  }
  const localMap = new Map(local.buckets.map((b) => [`${b.originNodeId}\0${b.bucketIndex}`, b]));
  const remoteMap = new Map(remote.buckets.map((b) => [`${b.originNodeId}\0${b.bucketIndex}`, b]));
  const allKeys = new Set([...localMap.keys(), ...remoteMap.keys()]);

  const diffs: Array<{
    originNodeId: string;
    bucketIndex: number;
    side: "missing_local" | "missing_remote" | "divergent";
  }> = [];

  for (const key of allKeys) {
    const l = localMap.get(key);
    const r = remoteMap.get(key);
    const sep = key.lastIndexOf("\0");
    const originNodeId = key.slice(0, sep);
    const bucketIndex = Number.parseInt(key.slice(sep + 1), 10);

    if (!l && r) {
      diffs.push({ originNodeId, bucketIndex, side: "missing_local" });
    } else if (l && !r) {
      diffs.push({ originNodeId, bucketIndex, side: "missing_remote" });
    } else if (l && r && (l.hash !== r.hash || l.count !== r.count)) {
      diffs.push({ originNodeId, bucketIndex, side: "divergent" });
    }
  }

  diffs.sort((a, b) => asciiCmp(a.originNodeId, b.originNodeId) || a.bucketIndex - b.bucketIndex);
  return diffs;
}

// ---------------------------------------------------------------------------
// Deterministic Conflict-Free Verdict Precedence (CRDT Lattice)
// ---------------------------------------------------------------------------

export type VerdictCandidate = {
  verdictSource: "auto" | "manual_locked";
  isReferenceVerified: boolean;
  problemRevision: number;
  hlcTs: string;
  eventId: string;
};

/**
 * Deterministic total-order comparison between two verdict updates for the same submission.
 * Returns > 0 if `incoming` MUST supersede `current`, <= 0 if `current` stays authoritative.
 *
 * Precedence (identical on every Cloud & LAN node regardless of network delivery order):
 * 1. `manual_locked` always wins over `auto` (and latest HLC / eventId wins between two `manual_locked` updates)
 * 2. Highest `problemRevision` wins among auto verdicts
 * 3. `isReferenceVerified = true` wins over unverified auto verdicts on the same revision
 * 4. Latest `hlcTs` (via `compareHlc`), then `eventId` breaks ties deterministically
 */
export function compareVerdictPrecedence(
  incoming: VerdictCandidate,
  current: VerdictCandidate,
): number {
  const inManual = incoming.verdictSource === "manual_locked" ? 1 : 0;
  const curManual = current.verdictSource === "manual_locked" ? 1 : 0;
  if (inManual !== curManual) return inManual - curManual;

  if (inManual === 1) {
    const hlcCmp = compareHlc(incoming.hlcTs, current.hlcTs);
    if (hlcCmp !== 0) return hlcCmp;
    return asciiCmp(incoming.eventId, current.eventId);
  }

  if (incoming.problemRevision !== current.problemRevision) {
    return incoming.problemRevision - current.problemRevision;
  }

  const inRef = incoming.isReferenceVerified ? 1 : 0;
  const curRef = current.isReferenceVerified ? 1 : 0;
  if (inRef !== curRef) return inRef - curRef;

  const hlcCmp = compareHlc(incoming.hlcTs, current.hlcTs);
  if (hlcCmp !== 0) return hlcCmp;
  return asciiCmp(incoming.eventId, current.eventId);
}

// ---------------------------------------------------------------------------
// Incremental Scoreboard Delta Index (O(1) per verdict update)
// ---------------------------------------------------------------------------

export type IncrementalSubmissionVerdict = {
  submissionId: string;
  teamId: string;
  problemId: string;
  verdict: string;
  contestMinutes: number;
};

export type IncrementalTeamProblemCell = {
  solved: boolean;
  solveMinutes: number | null;
  wrongAttempts: number;
};

export type IncrementalTeamMeta = {
  penaltyAdjustmentMin?: number;
  isDisqualified?: boolean;
};

export type IncrementalTeamStanding = {
  teamId: string;
  solvedCount: number;
  penaltyMinutes: number;
  isDisqualified: boolean;
  rank: number;
  problems: Record<string, IncrementalTeamProblemCell>;
};

const PENDING_OR_EXCLUDED_VERDICTS = new Set([
  "PENDING",
  "QUEUED",
  "RUNNING",
  "AWAITING_REVIEW",
]);

function isSyncPenaltyExcluded(verdict: string): boolean {
  return PENDING_OR_EXCLUDED_VERDICTS.has(verdict) || isPenaltyExcludedVerdict(verdict);
}

/**
 * In-memory incremental ICPC standings index aligned with `computeContestScoreboard`:
 * Tracks submissions per `(teamId, problemId)` so incoming verdict updates recompute ONLY the
 * affected team instead of rescanning all teams & submissions.
 */
export class IncrementalScoreboardIndex {
  private readonly penaltyPerWrongMin: number;
  private readonly teamMeta = new Map<string, { penaltyAdjustmentMin: number; isDisqualified: boolean }>();
  // teamId -> problemId -> submissionId -> { verdict, contestMinutes }
  private readonly subsByTeamProb = new Map<
    string,
    Map<string, Map<string, { verdict: string; contestMinutes: number }>>
  >();
  private readonly teamSummary = new Map<string, Omit<IncrementalTeamStanding, "rank">>();
  private dirtyRankings = true;
  private cachedStandings: IncrementalTeamStanding[] = [];

  constructor(
    teams: ReadonlyArray<string | ({ id: string } & IncrementalTeamMeta)>,
    penaltyPerWrongMin = 20,
  ) {
    this.penaltyPerWrongMin = penaltyPerWrongMin;
    for (const t of teams) {
      const id = typeof t === "string" ? t : t.id;
      const meta = {
        penaltyAdjustmentMin: typeof t === "string" ? 0 : (t.penaltyAdjustmentMin ?? 0),
        isDisqualified: typeof t === "string" ? false : Boolean(t.isDisqualified),
      };
      this.teamMeta.set(id, meta);
      this.teamSummary.set(id, {
        teamId: id,
        solvedCount: 0,
        penaltyMinutes: Math.max(0, meta.penaltyAdjustmentMin),
        isDisqualified: meta.isDisqualified,
        problems: {},
      });
    }
  }

  /** Apply or update a single submission verdict in O(submissions for that team+problem). */
  applyVerdict(sub: IncrementalSubmissionVerdict): void {
    if (!this.teamMeta.has(sub.teamId)) {
      this.teamMeta.set(sub.teamId, { penaltyAdjustmentMin: 0, isDisqualified: false });
    }
    let probMap = this.subsByTeamProb.get(sub.teamId);
    if (!probMap) {
      probMap = new Map();
      this.subsByTeamProb.set(sub.teamId, probMap);
    }
    let subMap = probMap.get(sub.problemId);
    if (!subMap) {
      subMap = new Map();
      probMap.set(sub.problemId, subMap);
    }
    subMap.set(sub.submissionId, {
      verdict: sub.verdict.trim().toUpperCase(),
      contestMinutes: Math.max(0, Math.floor(sub.contestMinutes)),
    });

    this.recomputeTeam(sub.teamId);
    this.dirtyRankings = true;
  }

  private recomputeTeam(teamId: string): void {
    const meta = this.teamMeta.get(teamId) ?? { penaltyAdjustmentMin: 0, isDisqualified: false };
    const probMap = this.subsByTeamProb.get(teamId);
    const problems: Record<string, IncrementalTeamProblemCell> = {};
    let solvedCount = 0;
    let penaltyMinutes = 0;

    if (probMap) {
      for (const [problemId, subMap] of probMap.entries()) {
        const ordered = [...subMap.entries()].sort(
          (a, b) => a[1].contestMinutes - b[1].contestMinutes || asciiCmp(a[0], b[0]),
        );
        let solved = false;
        let solveMinutes: number | null = null;
        let wrongAttempts = 0;

        for (const [, entry] of ordered) {
          if (entry.verdict === "AC") {
            solved = true;
            solveMinutes = entry.contestMinutes;
            break;
          }
          if (!isSyncPenaltyExcluded(entry.verdict)) {
            wrongAttempts += 1;
          }
        }

        problems[problemId] = { solved, solveMinutes, wrongAttempts };
        if (solved && solveMinutes !== null) {
          solvedCount += 1;
          penaltyMinutes += solveMinutes + wrongAttempts * this.penaltyPerWrongMin;
        }
      }
    }

    this.teamSummary.set(teamId, {
      teamId,
      solvedCount,
      penaltyMinutes: Math.max(0, penaltyMinutes + meta.penaltyAdjustmentMin),
      isDisqualified: meta.isDisqualified,
      problems,
    });
  }

  /** Return sorted standings aligned with ICPC rules (disqualified teams ranked last). */
  getStandings(): IncrementalTeamStanding[] {
    if (!this.dirtyRankings) return this.cachedStandings;

    const list = [...this.teamSummary.values()].sort(
      (a, b) =>
        Number(a.isDisqualified) - Number(b.isDisqualified) ||
        b.solvedCount - a.solvedCount ||
        a.penaltyMinutes - b.penaltyMinutes ||
        asciiCmp(a.teamId, b.teamId),
    );

    const ranked: IncrementalTeamStanding[] = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i]!;
      const prev = i > 0 ? ranked[i - 1]! : null;
      const isTie =
        prev !== null &&
        prev.isDisqualified === cur.isDisqualified &&
        prev.solvedCount === cur.solvedCount &&
        prev.penaltyMinutes === cur.penaltyMinutes;
      ranked.push({
        ...cur,
        rank: isTie ? prev.rank : i + 1,
      });
    }

    this.cachedStandings = ranked;
    this.dirtyRankings = false;
    return ranked;
  }
}

// ---------------------------------------------------------------------------
// Cluster Topology Health Classification
// ---------------------------------------------------------------------------

export type ClusterPeerHealthStatus = "online" | "lagging" | "offline" | "revoked";

export function evaluateClusterNodeHealth(input: {
  status: "active" | "draining" | "revoked";
  lastSeenAtMs: number | null;
  nowMs: number;
  eventLag: number;
  offlineAfterMs?: number;
  lagThreshold?: number;
}): ClusterPeerHealthStatus {
  if (input.status === "revoked") return "revoked";
  const offlineAfterMs = input.offlineAfterMs ?? 60_000;
  const lagThreshold = input.lagThreshold ?? 25;
  if (input.lastSeenAtMs === null || input.nowMs - input.lastSeenAtMs > offlineAfterMs) {
    return "offline";
  }
  if (input.eventLag > lagThreshold) return "lagging";
  return "online";
}
