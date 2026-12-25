import { computeDisplayRating, rateStandingsEvent } from "./elo-mmr";
import { DEFAULT_ARENA_RATING_CONFIG, tierDisplayName, tierForRating } from "./presets";
import type { ArenaRatingConfig, CompetitorState, SimulationRow } from "./types";

/**
 * Sample 6-player contest simulator for the Admin Rating Settings panel.
 * Runs purely client-side so admins see immediate impact of tuning knobs on
 * both newcomers (high uncertainty) and seasoned veterans (low uncertainty).
 */
export function simulateSampleContest(config: ArenaRatingConfig = DEFAULT_ARENA_RATING_CONFIG): SimulationRow[] {
  const veteranSigma = Math.max(config.sigmaFloor, config.sigmaFloor + 12);
  const vetHighMu = config.initialMean + 240;
  const vetMidMu = config.initialMean + 40;
  const vetLowMu = config.initialMean - 180;

  const states = new Map<string, CompetitorState>();
  const addVet = (id: string, mu: number) => {
    const display = computeDisplayRating(mu, veteranSigma, config);
    states.set(id, {
      entityId: id,
      mu,
      sigma: veteranSigma,
      ratedCount: Math.max(6, config.provisionalCount + 3),
      displayRating: display,
      maxRating: display,
    });
  };
  addVet("vet-top", vetHighMu);
  addVet("vet-mid", vetMidMu);
  addVet("vet-low", vetLowMu);

  const labels: Record<string, { label: string; role: "newcomer" | "veteran" }> = {
    "new-1": { label: "Newcomer (1st place upset)", role: "newcomer" },
    "vet-top": { label: "Top Veteran (2nd place)", role: "veteran" },
    "vet-mid": { label: "Mid Veteran (3rd place)", role: "veteran" },
    "new-mid": { label: "Newcomer (4th place)", role: "newcomer" },
    "vet-low": { label: "Lower Veteran (5th place)", role: "veteran" },
    "new-last": { label: "Newcomer (6th place)", role: "newcomer" },
  };

  const standings = [
    { entityId: "new-1", rank: 1 },
    { entityId: "vet-top", rank: 2 },
    { entityId: "vet-mid", rank: 3 },
    { entityId: "new-mid", rank: 4 },
    { entityId: "vet-low", rank: 5 },
    { entityId: "new-last", rank: 6 },
  ];

  const { changes } = rateStandingsEvent(standings, states, {
    weight: config.weights.icpcSolo,
    config,
  });

  return changes.map((c) => {
    const info = labels[c.entityId];
    const tier = tierForRating(c.newRating, config.rankLadder);
    return {
      label: info.label,
      role: info.role,
      rank: c.rank,
      oldRating: c.oldRating,
      newRating: c.newRating,
      delta: c.delta,
      performance: c.performance,
      tierName: tierDisplayName(tier, config.rankLadder),
      tierCssVar: tier?.cssVar ?? "--color-ink",
    };
  });
}
