import { rateStandingsEvent } from "./elo-mmr";
import { DEFAULT_ARENA_RATING_CONFIG } from "./presets";
import type {
  ArenaRatingConfig,
  CompetitorState,
  DualTrackReplayResult,
  MatchOutcomeInput,
  RatingChangeResult,
  ReplayEventInput,
  ReplayEventOutput,
  ReplayResult,
} from "./types";

/**
 * Apply a chronological sequence of tournament matches and roll all per-match updates
 * into one clean RatingChangeResult per active player.
 */
function rateMatchesEvent(
  matches: ReadonlyArray<MatchOutcomeInput>,
  currentStates: Map<string, CompetitorState>,
  options: { weight: number; config: ArenaRatingConfig },
): RatingChangeResult[] {
  const { weight, config } = options;

  type Tracker = {
    oldRating: number | null;
    oldMax: number;
    ratedCountBefore: number;
    muBefore: number;
    sigmaBefore: number;
    wins: number;
    losses: number;
    draws: number;
    matches: number;
    perfSum: number;
  };

  const trackers = new Map<string, Tracker>();

  const ensureTracker = (entityId: string) => {
    let t = trackers.get(entityId);
    if (!t) {
      const existing = currentStates.get(entityId);
      const isNew = !existing || existing.ratedCount === 0;
      t = {
        oldRating: isNew ? null : existing.displayRating,
        oldMax: isNew ? 0 : existing.maxRating,
        ratedCountBefore: existing ? existing.ratedCount : 0,
        muBefore: existing ? existing.mu : config.initialMean,
        sigmaBefore: existing ? existing.sigma : config.initialSigma,
        wins: 0,
        losses: 0,
        draws: 0,
        matches: 0,
        perfSum: 0,
      };
      trackers.set(entityId, t);
    }
    return t;
  };

  // Preserve supplied order (callers sort by round asc, finishedAt asc).
  for (const m of matches) {
    if (!m.playerAId || !m.playerBId || m.playerAId === m.playerBId) continue;
    const tA = ensureTracker(m.playerAId);
    const tB = ensureTracker(m.playerBId);

    const standings =
      m.scoreA === 1
        ? [
            { entityId: m.playerAId, rank: 1 },
            { entityId: m.playerBId, rank: 2 },
          ]
        : m.scoreA === 0
          ? [
              { entityId: m.playerBId, rank: 1 },
              { entityId: m.playerAId, rank: 2 },
            ]
          : [
              { entityId: m.playerAId, rank: 1 },
              { entityId: m.playerBId, rank: 1 },
            ];

    const { changes, updatedStates } = rateStandingsEvent(standings, currentStates, { weight, config });

    for (const [id, st] of updatedStates) {
      currentStates.set(id, st);
    }

    for (const c of changes) {
      const t = c.entityId === m.playerAId ? tA : tB;
      t.matches += 1;
      t.perfSum += c.performance;
      if (m.scoreA === 0.5) t.draws += 1;
      else if ((c.entityId === m.playerAId && m.scoreA === 1) || (c.entityId === m.playerBId && m.scoreA === 0)) t.wins += 1;
      else t.losses += 1;
    }
  }

  // Finalize ratedCount (+1 per tournament event) and maxRating, then rank players by (points, avgPerf).
  const rolled: Array<{ entityId: string; points: number; avgPerf: number; state: CompetitorState; tracker: Tracker }> = [];
  for (const [entityId, tracker] of trackers) {
    const st = currentStates.get(entityId);
    if (!st || tracker.matches === 0) continue;
    const finalState: CompetitorState = {
      ...st,
      ratedCount: tracker.ratedCountBefore + 1,
      maxRating: tracker.oldRating == null ? st.displayRating : Math.max(tracker.oldMax, st.displayRating),
    };
    currentStates.set(entityId, finalState);
    rolled.push({
      entityId,
      points: tracker.wins * 2 + tracker.draws,
      avgPerf: Math.round(tracker.perfSum / tracker.matches),
      state: finalState,
      tracker,
    });
  }

  rolled.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.avgPerf !== a.avgPerf) return b.avgPerf - a.avgPerf;
    return a.entityId.localeCompare(b.entityId);
  });

  const changes: RatingChangeResult[] = [];
  for (let i = 0; i < rolled.length; i++) {
    const row = rolled[i];
    const prev = i > 0 ? rolled[i - 1] : null;
    const rank = prev && prev.points === row.points && prev.avgPerf === row.avgPerf ? changes[i - 1].rank : i + 1;
    const oldRating = row.tracker.oldRating;
    const newRating = row.state.displayRating;
    changes.push({
      entityId: row.entityId,
      rank,
      oldRating,
      newRating,
      delta: oldRating == null ? 0 : newRating - oldRating,
      performance: row.avgPerf,
      muBefore: row.tracker.muBefore,
      sigmaBefore: row.tracker.sigmaBefore,
      muAfter: row.state.mu,
      sigmaAfter: row.state.sigma,
      ratedCountAfter: row.state.ratedCount,
      meta: {
        wins: row.tracker.wins,
        losses: row.tracker.losses,
        draws: row.tracker.draws,
        matches: row.tracker.matches,
      },
    });
  }

  return changes;
}

function compareEvents(a: ReplayEventInput, b: ReplayEventInput): number {
  const ta = Date.parse(a.occurredAt) || 0;
  const tb = Date.parse(b.occurredAt) || 0;
  if (ta !== tb) return ta - tb;
  return a.eventId.localeCompare(b.eventId);
}

/**
 * Deterministically replay a sequence of events from a clean slate (single track).
 * If `overrideConfig` is supplied, every event uses `overrideConfig` (for global recompute);
 * otherwise each event uses its snapshotted `event.config` (falling back to `defaultConfig`).
 */
export function replayTrack(
  events: ReadonlyArray<ReplayEventInput>,
  options?: {
    defaultConfig?: ArenaRatingConfig;
    overrideConfig?: ArenaRatingConfig;
  },
): ReplayResult {
  const defaultConfig = options?.defaultConfig ?? DEFAULT_ARENA_RATING_CONFIG;
  const overrideConfig = options?.overrideConfig;

  const sorted = [...events].sort(compareEvents);
  const states = new Map<string, CompetitorState>();
  const out: ReplayEventOutput[] = [];

  for (const ev of sorted) {
    const config = overrideConfig ?? ev.config ?? defaultConfig;
    let changes: RatingChangeResult[] = [];

    if (ev.payload.kind === "standings") {
      const res = rateStandingsEvent(ev.payload.standings, states, { weight: ev.weight, config });
      changes = res.changes;
      for (const [id, st] of res.updatedStates) states.set(id, st);
    } else {
      changes = rateMatchesEvent(ev.payload.matches, states, { weight: ev.weight, config });
    }

    out.push({
      eventId: ev.eventId,
      semesterId: ev.semesterId,
      changes,
    });
  }

  return { states, events: out };
}

/**
 * Deterministically replay both the All-Time track (across all semesters) and
 * each individual Semester track (starting everyone fresh per semester).
 */
export function replayDualTracks(
  events: ReadonlyArray<ReplayEventInput>,
  options?: {
    defaultConfig?: ArenaRatingConfig;
    overrideConfig?: ArenaRatingConfig;
  },
): DualTrackReplayResult {
  const allTime = replayTrack(events, options);

  const bySemester = new Map<string, ReplayEventInput[]>();
  for (const ev of events) {
    let list = bySemester.get(ev.semesterId);
    if (!list) {
      list = [];
      bySemester.set(ev.semesterId, list);
    }
    list.push(ev);
  }

  const semesters = new Map<string, ReplayResult>();
  for (const [semesterId, semEvents] of bySemester) {
    semesters.set(semesterId, replayTrack(semEvents, options));
  }

  return { allTime, semesters };
}
