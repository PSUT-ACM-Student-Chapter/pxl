import { DEFAULT_ARENA_RATING_CONFIG } from "./presets";
import type { ArenaRatingConfig, CompetitorState, RankedStanding, RatingChangeResult } from "./types";

// ---------------------------------------------------------------------------
// Elo-MMR Rating Engine (Ebtekar & Liu, 2021)
//
// Pure Bayesian logistic multi-player rating update:
// - Includes self (s_ii = 0.5) in the logistic performance equation so a unique,
//   finite, strictly rank-monotonic performance rating always exists for any N >= 2
//   (1st place, last place, exact ties, and 1v1 matches alike).
// - Scales naturally from 4–20 player club rounds to 500+ player open contests.
// - Zero runtime dependencies; deterministic to the last bit.
// ---------------------------------------------------------------------------

const LOGISTIC_SCALE = Math.sqrt(3) / Math.PI;
const SIGMA_MAX_MULT = 1.5;

/** Compute conservative displayed rating from internal (mu, sigma). */
export function computeDisplayRating(mu: number, sigma: number, config: ArenaRatingConfig = DEFAULT_ARENA_RATING_CONFIG): number {
  const penalty = config.rampFactor * Math.max(0, sigma - config.sigmaFloor);
  return Math.max(0, Math.round(mu - penalty));
}

/** Create a brand-new competitor state before their first rated event. */
export function initialCompetitorState(entityId: string, config: ArenaRatingConfig = DEFAULT_ARENA_RATING_CONFIG): CompetitorState {
  const display = computeDisplayRating(config.initialMean, config.initialSigma, config);
  return {
    entityId,
    mu: config.initialMean,
    sigma: config.initialSigma,
    ratedCount: 0,
    displayRating: display,
    maxRating: display,
  };
}

/**
 * Solve for performance rating `p` satisfying:
 *   sum_j tanh((p - mu_j) / (2 * c_j)) = targetSum
 * where targetSum = sum_j (2 * s_ij - 1), strictly inside (-N, +N).
 *
 * Uses bracketed Newton-Raphson with bisection fallback for guaranteed convergence.
 */
function solvePerformance(
  opponents: ReadonlyArray<{ mu: number; twoC: number }>,
  targetSum: number,
  initialGuess: number,
): number {
  const n = opponents.length;
  // Guard floating-point edge near +/-N (self-inclusion keeps |targetSum| <= N - 1).
  const clampedTarget = Math.max(-(n - 1e-6), Math.min(n - 1e-6, targetSum));

  let minMu = Infinity;
  let maxMu = -Infinity;
  let maxTwoC = 1;
  for (let j = 0; j < n; j++) {
    const o = opponents[j];
    if (o.mu < minMu) minMu = o.mu;
    if (o.mu > maxMu) maxMu = o.mu;
    if (o.twoC > maxTwoC) maxTwoC = o.twoC;
  }

  // Tight guaranteed bracket: even for N=10,000, atanh(1 - 1/N) <= 6, so 10 * maxTwoC is generous.
  const margin = Math.max(4000, 12 * maxTwoC);
  let lo = minMu - margin;
  let hi = maxMu + margin;
  let p = Math.max(lo, Math.min(hi, initialGuess));

  for (let iter = 0; iter < 60; iter++) {
    let f = -clampedTarget;
    let df = 0;
    for (let j = 0; j < n; j++) {
      const o = opponents[j];
      const z = (p - o.mu) / o.twoC;
      const t = Math.tanh(z);
      f += t;
      const sech2 = 1 - t * t;
      df += sech2 / o.twoC;
    }

    if (Math.abs(f) < 1e-7) return p;

    if (f < 0) lo = p;
    else hi = p;

    if (hi - lo < 1e-6) return 0.5 * (lo + hi);

    // Damped Newton step when inside bracket, otherwise bisection.
    const next = df > 1e-12 ? p - f / df : 0.5 * (lo + hi);
    if (next > lo && next < hi) {
      p = next;
    } else {
      p = 0.5 * (lo + hi);
    }
  }
  return p;
}

/**
 * Apply one multi-player (or 2-player) Elo-MMR rating update.
 * Does not mutate `currentStates`; returns both the per-participant change rows
 * and the updated states for all participants in this event.
 */
export function rateStandingsEvent(
  standings: ReadonlyArray<RankedStanding>,
  currentStates: ReadonlyMap<string, CompetitorState>,
  options: {
    weight: number;
    config?: ArenaRatingConfig;
  },
): { changes: RatingChangeResult[]; updatedStates: Map<string, CompetitorState> } {
  const config = options.config ?? DEFAULT_ARENA_RATING_CONFIG;
  const rawWeight = Number.isFinite(options.weight) ? options.weight : 1.0;
  const weight = Math.max(0.05, rawWeight);

  // Deduplicate defensively (first occurrence wins), skip invalid ranks, and sort stably by rank asc, entityId asc.
  const seen = new Set<string>();
  const participants: RankedStanding[] = [];
  for (const s of standings) {
    if (!s.entityId || !Number.isFinite(s.rank) || seen.has(s.entityId)) continue;
    seen.add(s.entityId);
    participants.push(s);
  }
  participants.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.entityId.localeCompare(b.entityId)));

  const n = participants.length;
  if (n < 2) {
    return { changes: [], updatedStates: new Map() };
  }

  const sigmaMax = Math.max(config.initialSigma * SIGMA_MAX_MULT, 450);

  // 1. Snapshot prior states and apply pre-event diffusion (drift) for returning competitors.
  const priors = participants.map((p) => {
    const existing = currentStates.get(p.entityId);
    const isNew = !existing || existing.ratedCount === 0;
    const base = existing ?? initialCompetitorState(p.entityId, config);
    const sigmaPre = isNew
      ? config.initialSigma
      : Math.min(sigmaMax, Math.hypot(base.sigma, Math.sqrt(weight) * config.drift));
    const gamma = Math.hypot(config.beta, sigmaPre);
    const twoC = 2 * LOGISTIC_SCALE * gamma;
    return {
      participant: p,
      isNew,
      oldDisplay: isNew ? null : base.displayRating,
      oldMax: isNew ? 0 : base.maxRating,
      muBefore: base.mu,
      sigmaBefore: base.sigma,
      sigmaPre,
      twoC,
      ratedCountBefore: base.ratedCount,
    };
  });

  // 2. Count strictly-better and strictly-worse competitors in O(N) using sorted ranks.
  //    For player i: targetSum = (# strictly worse) - (# strictly better), since ties & self contribute 0.
  const targetSums = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && priors[j].participant.rank === priors[i].participant.rank) j++;
    const better = i;
    const worse = n - j;
    const target = worse - better;
    for (let k = i; k < j; k++) targetSums[k] = target;
    i = j;
  }

  const opponents = priors.map((p) => ({ mu: p.muBefore, twoC: p.twoC }));
  const perfPrecision = weight / (config.beta * config.beta);

  const changes: RatingChangeResult[] = [];
  const updatedStates = new Map<string, CompetitorState>();

  // 3. Solve performance rating and apply Bayesian posterior update per competitor.
  for (let idx = 0; idx < n; idx++) {
    const entry = priors[idx];
    const perf = solvePerformance(opponents, targetSums[idx], entry.muBefore);

    const priorPrecision = 1 / (entry.sigmaPre * entry.sigmaPre);
    const totalPrecision = priorPrecision + perfPrecision;
    const muAfter = (entry.muBefore * priorPrecision + perf * perfPrecision) / totalPrecision;
    const sigmaAfter = Math.max(config.sigmaFloor, 1 / Math.sqrt(totalPrecision));
    const ratedCountAfter = entry.ratedCountBefore + 1;
    const newDisplay = computeDisplayRating(muAfter, sigmaAfter, config);
    const delta = entry.oldDisplay == null ? 0 : newDisplay - entry.oldDisplay;
    const maxRating = entry.isNew ? newDisplay : Math.max(entry.oldMax, newDisplay);

    updatedStates.set(entry.participant.entityId, {
      entityId: entry.participant.entityId,
      mu: muAfter,
      sigma: sigmaAfter,
      ratedCount: ratedCountAfter,
      displayRating: newDisplay,
      maxRating,
    });

    changes.push({
      entityId: entry.participant.entityId,
      rank: entry.participant.rank,
      oldRating: entry.oldDisplay,
      newRating: newDisplay,
      delta,
      performance: Math.round(perf),
      muBefore: entry.muBefore,
      sigmaBefore: entry.sigmaBefore,
      muAfter,
      sigmaAfter,
      ratedCountAfter,
      meta: entry.participant.meta ? { ...entry.participant.meta } : {},
    });
  }

  return { changes, updatedStates };
}
