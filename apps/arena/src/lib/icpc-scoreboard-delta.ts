// Incremental Scoreboard Delta Engine:
// Maintains an indexed in-memory per-contest scoreboard state (`Map<teamId, Standing>` + sorted rank
// vector + monotonic `seq`) so individual verdicts update ONLY the affected team/problem cell and emit
// compact ~200-byte SSE diff patches instead of re-running full SQL aggregations on every burst.
// Guarantees 100% parity with `computeContestScoreboard` in `icpc-rules.ts` across freezes, rejudges,
// first-to-solve transfers, disqualifications, penalty adjustments, and tie-breaks.

import { buildPreSerializedEtagPayload, type PreSerializedEtagPayload } from "./icpc-etag";
import { computeProblemSolveStats, type ProblemSolveStats } from "./icpc-hub-problems";
import {
  isAutoPendingVerdict,
  isPenaltyExcludedVerdict,
  type ComputedScoreboardRow,
  type ManualScoreboardProblem,
  type ManualScoreboardSubmission,
  type ManualScoreboardTeam,
} from "./icpc-rules";
import { isUnofficialCategory } from "./icpc-standings-policy";
import { getContestScoreboardGen } from "./icpc-runtime-cache";

/** Safety TTL so even out-of-band DB edits or multi-instance nodes converge within 30s. */
export const WARM_SCOREBOARD_SAFETY_TTL_MS = 30_000;

export type ScoreboardDeltaSubmission = {
  id: string;
  teamId: string;
  problemId: string;
  submittedAtMs: number;
  verdict: string | null;
};

type IndexedDeltaSubmission = ScoreboardDeltaSubmission & {
  arrivalOrder: number;
};

export type ScoreboardDeltaPatch = {
  contestId: string;
  seq: number;
  changedRows: ComputedScoreboardRow[];
  rankChanges: Array<{ teamId: string; oldRank: number; newRank: number }>;
};

export type MemoizedScoreboardView = {
  seq: number;
  rows: ComputedScoreboardRow[];
  officialRows: ComputedScoreboardRow[];
  solveStatsByProblemId: Record<string, ProblemSolveStats>;
  officialSolveStatsByProblemId: Record<string, ProblemSolveStats>;
};

type CellState = {
  solved: boolean;
  attempts: number;
  pending: number;
  time: number | null;
  solvedAtMs: number | null;
  solvedOrder: number | null;
  firstToSolve: boolean;
};

type TeamInternalState = {
  team: ManualScoreboardTeam;
  cells: Map<string, CellState>;
  /** Chronological submission list per problemId for exact O(subs_on_cell) rejudge/out-of-order recompute. */
  subsByProblem: Map<string, IndexedDeltaSubmission[]>;
  solved: number;
  penalty: number;
  rank: number;
};

export type ScoreboardProblemHeader = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
};

export type IncrementalScoreboardInit = {
  contestId: string;
  problems: readonly ManualScoreboardProblem[];
  problemHeaders?: readonly ScoreboardProblemHeader[];
  teams: readonly ManualScoreboardTeam[];
  submissions: readonly ManualScoreboardSubmission[];
  verdicts: ReadonlyMap<string, string>;
  contestStartsAtMs: number;
  contestEndsAtMs?: number | null;
  freezeCutoffMs: number | null;
  publicOnly: boolean;
  penaltyPerWrongMin?: number;
  scope?: "official" | "all";
  syncedCacheGen?: number;
  loadedAtMs?: number;
  /** Optional wall-clock boundary (e.g., upcoming scheduled blind-hour freeze or contest end) after which this snapshot must expire. */
  validUntilMs?: number | null;
};

function compareTeamStandings(a: TeamInternalState, b: TeamInternalState): number {
  if (a.team.isDisqualified !== b.team.isDisqualified) return a.team.isDisqualified ? 1 : -1;
  if (b.solved !== a.solved) return b.solved - a.solved;
  if (a.penalty !== b.penalty) return a.penalty - b.penalty;
  return a.team.name.localeCompare(b.team.name);
}

export class IncrementalScoreboardState {
  readonly contestId: string;
  readonly problemHeaders: ScoreboardProblemHeader[];
  readonly hasUnofficialTeams: boolean;
  syncedCacheGen: number;
  readonly loadedAtMs: number;
  readonly validUntilMs: number | null;
  private readonly problems: ManualScoreboardProblem[];
  private readonly problemById: Map<string, ManualScoreboardProblem>;
  private readonly problemByDjId: Map<string, ManualScoreboardProblem>;
  private readonly teamByDjId: Map<string, ManualScoreboardTeam>;
  private readonly standings = new Map<string, TeamInternalState>();
  private rankedTeamIds: string[] = [];
  private readonly firstSolveByProblem = new Map<string, { teamId: string; ms: number; order: number }>();

  private readonly contestStartsAtMs: number;
  private readonly contestEndsAtMs: number | null;
  private readonly freezeCutoffMs: number | null;
  private readonly publicOnly: boolean;
  private readonly penaltyPerWrong: number;
  private readonly scope: "official" | "all";

  private _seq = 0;
  private nextArrivalOrder = 0;
  private cachedView: MemoizedScoreboardView | null = null;
  private cachedPreSerializedSeq = -1;
  private readonly cachedPreSerialized = new Map<string, PreSerializedEtagPayload>();

  constructor(init: IncrementalScoreboardInit) {
    this.contestId = init.contestId;
    this.syncedCacheGen = init.syncedCacheGen ?? 0;
    this.loadedAtMs = init.loadedAtMs ?? Date.now();
    this.validUntilMs = init.validUntilMs ?? null;
    this.problems = [...init.problems];
    this.problemHeaders = init.problemHeaders
      ? [...init.problemHeaders]
      : this.problems.map((p) => ({
          id: p.id,
          letter: p.letter,
          title: p.letter,
          balloonColor: "#3B82F6",
        }));
    this.problemById = new Map(this.problems.map((p) => [p.id, p]));
    this.problemByDjId = new Map(
      this.problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]),
    );
    this.teamByDjId = new Map(
      init.teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]),
    );
    this.contestStartsAtMs = init.contestStartsAtMs;
    this.contestEndsAtMs = init.contestEndsAtMs ?? null;
    this.freezeCutoffMs = init.freezeCutoffMs;
    this.publicOnly = init.publicOnly;
    this.penaltyPerWrong = init.penaltyPerWrongMin ?? 20;
    this.scope = init.scope ?? "all";
    this.hasUnofficialTeams = init.teams.some(
      (t) => (!this.publicOnly || !t.isDisqualified) && isUnofficialCategory(t.category),
    );

    // Initialize visible teams
    for (const t of init.teams) {
      if (this.publicOnly && t.isDisqualified) continue;
      if (this.scope === "official" && isUnofficialCategory(t.category)) continue;
      const cells = new Map<string, CellState>();
      const subsByProblem = new Map<string, IndexedDeltaSubmission[]>();
      for (const p of this.problems) {
        cells.set(p.id, {
          solved: false,
          attempts: 0,
          pending: 0,
          time: null,
          solvedAtMs: null,
          solvedOrder: null,
          firstToSolve: false,
        });
        subsByProblem.set(p.id, []);
      }
      this.standings.set(t.id, {
        team: t,
        cells,
        subsByProblem,
        solved: 0,
        penalty: Math.max(0, t.penaltyAdjustmentMin),
        rank: 0,
      });
    }

    // Ingest initial submissions chronologically
    const sortedSubs = [...init.submissions].sort(
      (a, b) => (Date.parse(a.timeIso) || 0) - (Date.parse(b.timeIso) || 0),
    );
    for (const sub of sortedSubs) {
      const team = this.teamByDjId.get(sub.teamDjId);
      const prob = this.problemByDjId.get(sub.problemDjId);
      if (!team || !prob) continue;
      const st = this.standings.get(team.id);
      if (!st) continue;
      const subMs = Date.parse(sub.timeIso) || this.contestStartsAtMs;
      if (this.contestEndsAtMs != null && subMs >= this.contestEndsAtMs) continue;
      const rawVerdict = init.verdicts.get(sub.id) ?? null;
      st.subsByProblem.get(prob.id)?.push({
        id: sub.id,
        teamId: team.id,
        problemId: prob.id,
        submittedAtMs: subMs,
        verdict: rawVerdict,
        arrivalOrder: this.nextArrivalOrder++,
      });
    }

    // Recompute all cells, first-to-solve flags, totals, and ranks
    for (const st of this.standings.values()) {
      for (const p of this.problems) {
        this.recomputeCell(st, p.id);
      }
      this.recomputeTeamTotals(st);
    }
    for (const p of this.problems) {
      this.recomputeFirstToSolve(p.id);
    }
    this.recomputeRanks();
  }

  get seq(): number {
    return this._seq;
  }

  /** True iff this warm snapshot is still synced with the process cache generation, within safety TTL, and before any scheduled freeze/end boundary. */
  isFresh(currentCacheGen: number, nowMs = Date.now()): boolean {
    return (
      this.syncedCacheGen === currentCacheGen &&
      nowMs - this.loadedAtMs < WARM_SCOREBOARD_SAFETY_TTL_MS &&
      (this.validUntilMs === null || nowMs < this.validUntilMs)
    );
  }

  /** True iff this warm snapshot was built for the exact same contest schedule & freeze window. */
  matchesWindow(startsAtMs: number, endsAtMs: number | null, freezeCutoffMs: number | null): boolean {
    return (
      this.contestStartsAtMs === startsAtMs &&
      this.contestEndsAtMs === endsAtMs &&
      this.freezeCutoffMs === freezeCutoffMs
    );
  }

  /**
   * Apply a single submission arrival, verdict update, or rejudge in O(subs_on_cell + T log T)
   * and return a compact delta patch containing ONLY rows whose cells or ranks changed.
   * Returns `null` (without bumping `seq`) when the visible scoreboard is unchanged (e.g. frozen verdict, CE, post-AC).
   */
  applySubmissionVerdict(sub: ScoreboardDeltaSubmission): ScoreboardDeltaPatch | null {
    const st = this.standings.get(sub.teamId);
    if (!st || !this.problemById.has(sub.problemId)) return null;
    if (this.contestEndsAtMs != null && sub.submittedAtMs >= this.contestEndsAtMs) return null;

    const list = st.subsByProblem.get(sub.problemId);
    if (!list) return null;

    const existingIdx = list.findIndex((s) => s.id === sub.id);
    if (existingIdx >= 0) {
      const prevOrder = list[existingIdx]!.arrivalOrder;
      list[existingIdx] = { ...sub, arrivalOrder: prevOrder };
    } else {
      list.push({ ...sub, arrivalOrder: this.nextArrivalOrder++ });
      // Maintain chronological order (usually O(1) append since new submissions arrive in time order)
      let i = list.length - 1;
      while (i > 0 && list[i]!.submittedAtMs < list[i - 1]!.submittedAtMs) {
        const tmp = list[i - 1]!;
        list[i - 1] = list[i]!;
        list[i] = tmp;
        i--;
      }
    }

    const prevCell = st.cells.get(sub.problemId);
    const prevCellSnapshot = prevCell ? { ...prevCell } : null;

    const oldRanks = new Map<string, number>();
    for (const [tid, row] of this.standings.entries()) {
      oldRanks.set(tid, row.rank);
    }
    const prevFirstWinner = this.firstSolveByProblem.get(sub.problemId)?.teamId ?? null;

    this.recomputeCell(st, sub.problemId);
    this.recomputeTeamTotals(st);
    const nextFirstWinner = this.recomputeFirstToSolve(sub.problemId);
    this.recomputeRanks();

    const nextCell = st.cells.get(sub.problemId);
    const cellChanged =
      !prevCellSnapshot ||
      !nextCell ||
      prevCellSnapshot.solved !== nextCell.solved ||
      prevCellSnapshot.attempts !== nextCell.attempts ||
      prevCellSnapshot.pending !== nextCell.pending ||
      prevCellSnapshot.time !== nextCell.time ||
      prevCellSnapshot.firstToSolve !== nextCell.firstToSolve;

    const ftsChanged = prevFirstWinner !== nextFirstWinner;

    const affectedTeamIds = new Set<string>();
    if (cellChanged) affectedTeamIds.add(sub.teamId);
    if (prevFirstWinner && ftsChanged) affectedTeamIds.add(prevFirstWinner);
    if (nextFirstWinner && ftsChanged) affectedTeamIds.add(nextFirstWinner);

    const rankChanges: Array<{ teamId: string; oldRank: number; newRank: number }> = [];
    for (const [tid, row] of this.standings.entries()) {
      const oldRank = oldRanks.get(tid) ?? 0;
      if (oldRank !== row.rank) {
        rankChanges.push({ teamId: tid, oldRank, newRank: row.rank });
        affectedTeamIds.add(tid);
      }
    }

    if (!cellChanged && !ftsChanged && rankChanges.length === 0) {
      return null;
    }

    this._seq += 1;
    this.cachedView = null;
    this.cachedPreSerialized.clear();
    this.cachedPreSerializedSeq = -1;
    const changedRows: ComputedScoreboardRow[] = [];
    for (const tid of this.rankedTeamIds) {
      if (affectedTeamIds.has(tid)) {
        const row = this.toComputedRow(this.standings.get(tid)!, null);
        changedRows.push(row);
      }
    }

    return {
      contestId: this.contestId,
      seq: this._seq,
      changedRows,
      rankChanges,
    };
  }

  /** Materialize the full sorted scoreboard snapshot (matching `computeContestScoreboard` 1:1). */
  snapshot(actorTeamId: string | null = null): ComputedScoreboardRow[] {
    return this.rankedTeamIds.map((tid) => this.toComputedRow(this.standings.get(tid)!, actorTeamId));
  }

  /**
   * Return memoized all/official rows + per-problem solve stats for the current `seq`
   * so concurrent scoreboard GETs perform zero row cloning or solve-stat re-aggregation.
   */
  getMemoizedView(): MemoizedScoreboardView {
    if (this.cachedView && this.cachedView.seq === this._seq) {
      return this.cachedView;
    }
    const rows = this.snapshot(null);
    const officialRows = this.hasUnofficialTeams
      ? rows.filter((r) => !isUnofficialCategory(r.category))
      : rows;
    const solveStatsByProblemId = computeProblemSolveStats(rows, this.problemHeaders);
    const officialSolveStatsByProblemId = this.hasUnofficialTeams
      ? computeProblemSolveStats(officialRows, this.problemHeaders)
      : solveStatsByProblemId;

    this.cachedView = {
      seq: this._seq,
      rows,
      officialRows,
      solveStatsByProblemId,
      officialSolveStatsByProblemId,
    };
    return this.cachedView;
  }

  /**
   * Return a pre-serialized JSON + weak ETag payload memoized per `(seq, variantKey)`
   * so 300+ concurrent scoreboard polls perform O(1) `304` checks with zero JSON.stringify / SHA-256.
   */
  getOrBuildPreSerialized(
    variantKey: string,
    buildHashPayload: () => Record<string, unknown>,
  ): PreSerializedEtagPayload {
    if (this.cachedPreSerializedSeq !== this._seq) {
      this.cachedPreSerialized.clear();
      this.cachedPreSerializedSeq = this._seq;
    }
    const existing = this.cachedPreSerialized.get(variantKey);
    if (existing) return existing;
    if (this.cachedPreSerialized.size >= 8) {
      const oldest = this.cachedPreSerialized.keys().next().value;
      if (oldest !== undefined) this.cachedPreSerialized.delete(oldest);
    }
    const built = buildPreSerializedEtagPayload(buildHashPayload());
    this.cachedPreSerialized.set(variantKey, built);
    return built;
  }

  private recomputeCell(st: TeamInternalState, problemId: string): void {
    const subs = st.subsByProblem.get(problemId) ?? [];
    const cell: CellState = {
      solved: false,
      attempts: 0,
      pending: 0,
      time: null,
      solvedAtMs: null,
      solvedOrder: null,
      firstToSolve: false,
    };

    for (const sub of subs) {
      if (cell.solved) break;
      const isFrozenSub =
        this.publicOnly && this.freezeCutoffMs !== null && sub.submittedAtMs >= this.freezeCutoffMs;
      const rawVerdict = sub.verdict?.trim().toUpperCase() ?? null;
      const isUnresolved =
        !rawVerdict || isAutoPendingVerdict(rawVerdict) || rawVerdict === "AWAITING_REVIEW";

      if (isFrozenSub || isUnresolved) {
        cell.pending++;
        continue;
      }

      if (rawVerdict === "AC") {
        const elapsedMin = Math.max(0, Math.floor((sub.submittedAtMs - this.contestStartsAtMs) / 60_000));
        cell.solved = true;
        cell.attempts++;
        cell.time = elapsedMin;
        cell.solvedAtMs = sub.submittedAtMs;
        cell.solvedOrder = sub.arrivalOrder;
      } else if (!isPenaltyExcludedVerdict(rawVerdict)) {
        cell.attempts++;
      }
    }

    st.cells.set(problemId, cell);
  }

  private recomputeTeamTotals(st: TeamInternalState): void {
    let solved = 0;
    let penalty = 0;
    for (const p of this.problems) {
      const c = st.cells.get(p.id);
      if (c?.solved) {
        solved++;
        const wrongBeforeAc = Math.max(0, c.attempts - 1);
        penalty += (c.time ?? 0) + wrongBeforeAc * this.penaltyPerWrong;
      }
    }
    st.solved = solved;
    st.penalty = Math.max(0, penalty + st.team.penaltyAdjustmentMin);
  }

  private recomputeFirstToSolve(problemId: string): string | null {
    // Clear previous firstToSolve flag on all teams for this problem
    for (const st of this.standings.values()) {
      const c = st.cells.get(problemId);
      if (c) c.firstToSolve = false;
    }

    let winner: { teamId: string; ms: number; order: number } | null = null;
    for (const st of this.standings.values()) {
      const isOfficial = !isUnofficialCategory(st.team.category);
      if (!isOfficial || st.team.isDisqualified) continue;
      const c = st.cells.get(problemId);
      if (!c || !c.solved || c.solvedAtMs === null || c.solvedOrder === null) continue;
      if (
        !winner ||
        c.solvedAtMs < winner.ms ||
        (c.solvedAtMs === winner.ms && c.solvedOrder < winner.order)
      ) {
        winner = { teamId: st.team.id, ms: c.solvedAtMs, order: c.solvedOrder };
      }
    }

    if (winner) {
      this.firstSolveByProblem.set(problemId, winner);
      const cell = this.standings.get(winner.teamId)?.cells.get(problemId);
      if (cell) cell.firstToSolve = true;
      return winner.teamId;
    }
    this.firstSolveByProblem.delete(problemId);
    return null;
  }

  private recomputeRanks(): void {
    const all = [...this.standings.values()];
    all.sort(compareTeamStandings);

    let officialSeen = 0;
    let lastRank = 0;
    let lastSolved = -1;
    let lastPenalty = -1;
    this.rankedTeamIds = all.map((st) => {
      if (st.team.isDisqualified || isUnofficialCategory(st.team.category)) {
        st.rank = 0;
      } else {
        officialSeen++;
        if (st.solved !== lastSolved || st.penalty !== lastPenalty) {
          lastRank = officialSeen;
          lastSolved = st.solved;
          lastPenalty = st.penalty;
        }
        st.rank = lastRank;
      }
      return st.team.id;
    });
  }

  private toComputedRow(st: TeamInternalState, actorTeamId: string | null): ComputedScoreboardRow {
    return {
      rank: st.rank,
      teamId: st.team.id,
      teamName: st.team.name,
      affiliation: st.team.affiliation,
      category: st.team.category ?? "official",
      isMe: Boolean(actorTeamId && st.team.id === actorTeamId),
      isDisqualified: st.team.isDisqualified,
      penaltyAdjustmentMin: st.team.penaltyAdjustmentMin,
      solved: st.solved,
      penalty: st.penalty,
      problems: this.problems.map((p) => {
        const c = st.cells.get(p.id)!;
        return {
          letter: p.letter,
          solved: c.solved,
          attempts: c.attempts,
          pending: c.pending,
          time: c.time,
          firstToSolve: c.firstToSolve,
        };
      }),
    };
  }
}

// Global bounded registry of warm incremental scoreboard engines (keyed by `${contestId}:${viewKey}`).
const MAX_TRACKED_SCOREBOARDS = 32;

const globalForScoreboardDelta = globalThis as typeof globalThis & {
  __pxlScoreboardDeltaRegistry?: Map<string, IncrementalScoreboardState>;
};

function getRegistry(): Map<string, IncrementalScoreboardState> {
  return (globalForScoreboardDelta.__pxlScoreboardDeltaRegistry ??= new Map());
}

export function getIncrementalScoreboard(
  contestId: string,
  viewKey: "public" | "staff" = "public",
): IncrementalScoreboardState | undefined {
  return getRegistry().get(`${contestId}:${viewKey}`);
}

export function setIncrementalScoreboard(
  contestId: string,
  viewKey: "public" | "staff",
  state: IncrementalScoreboardState,
): void {
  const reg = getRegistry();
  const key = `${contestId}:${viewKey}`;
  if (!reg.has(key) && reg.size >= MAX_TRACKED_SCOREBOARDS) {
    const oldest = reg.keys().next().value;
    if (oldest !== undefined) reg.delete(oldest);
  }
  reg.set(key, state);
}

/**
 * Apply a single verdict update to any warm incremental scoreboard engines for `contestId`
 * and return the resulting public delta patch (if warm, fresh, and synced) for instant ~200-byte SSE fan-out.
 * Any warm engine that is past its safety TTL, past an automatic scheduled freeze/end boundary (`validUntilMs`),
 * or whose `syncedCacheGen !== prevGen` is evicted immediately instead of drifting stale or leaking frozen verdicts.
 */
export function applyVerdictToWarmScoreboards(
  contestId: string,
  sub: ScoreboardDeltaSubmission,
  cacheGenTransition?: { prevGen: number; nextGen: number },
  nowMs = Date.now(),
): { publicPatch: ScoreboardDeltaPatch | null; staffPatch: ScoreboardDeltaPatch | null } {
  const reg = getRegistry();

  const applyOne = (viewKey: "public" | "staff"): ScoreboardDeltaPatch | null => {
    const key = `${contestId}:${viewKey}`;
    const engine = reg.get(key);
    if (!engine) return null;
    const expectedGen = cacheGenTransition ? cacheGenTransition.prevGen : engine.syncedCacheGen;
    if (!engine.isFresh(expectedGen, nowMs)) {
      reg.delete(key);
      return null;
    }
    const patch = engine.applySubmissionVerdict(sub);
    if (cacheGenTransition) {
      engine.syncedCacheGen = cacheGenTransition.nextGen;
    }
    return patch;
  };

  return {
    publicPatch: applyOne("public"),
    staffPatch: applyOne("staff"),
  };
}

/** Evict a single warm incremental scoreboard view (`public` or `staff`) for `contestId`. */
export function evictIncrementalScoreboardView(contestId: string, viewKey: "public" | "staff"): void {
  getRegistry().delete(`${contestId}:${viewKey}`);
}

/** Invalidate all warm incremental scoreboard states for `contestId` (freeze, disqualification, admin override). */
export function invalidateIncrementalScoreboard(contestId: string): void {
  const reg = getRegistry();
  reg.delete(`${contestId}:public`);
  reg.delete(`${contestId}:staff`);
}

export function getWarmScoreboardTelemetry(
  contestId: string,
  nowMs = Date.now(),
  expectedCacheGen = getContestScoreboardGen(contestId),
): { publicWarm: boolean; staffWarm: boolean; seq: number; ageMs: number | null } {
  const reg = getRegistry();
  const rawPub = reg.get(`${contestId}:public`);
  const rawStaff = reg.get(`${contestId}:staff`);
  const pub = rawPub && rawPub.isFresh(expectedCacheGen, nowMs) ? rawPub : undefined;
  const staff = rawStaff && rawStaff.isFresh(expectedCacheGen, nowMs) ? rawStaff : undefined;
  const active =
    pub && staff ? (pub.loadedAtMs >= staff.loadedAtMs ? pub : staff) : (pub ?? staff);
  return {
    publicWarm: Boolean(pub),
    staffWarm: Boolean(staff),
    seq: active?.seq ?? 0,
    ageMs: active ? Math.max(0, nowMs - active.loadedAtMs) : null,
  };
}
