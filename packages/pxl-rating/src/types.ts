// Public types for @pxl/rating (pure TypeScript, zero runtime dependencies).

export type RatingScope = "solo" | "team";
export type RatingSourceType = "icpc" | "tournament" | "minidiv";
export type RatingTrack = "all_time" | "semester";
export type ContestClassId = "bo" | "socks" | "whiskers" | "luna";
export type RankLadderPresetId = "pxl" | "cf";
export type TuningPresetId = "small_club" | "large_open" | "conservative" | "custom";

export interface RankTier {
  id: string;
  name: string;
  minRating: number;
  /** Semantic CSS custom property (e.g. --arena-tier-kilo or --rank-specialist). */
  cssVar: string;
  /** Fallback hex color for SVG charts and PNG exports. */
  hex: string;
  /** Dark-mode hex color for SVG charts. */
  darkHex: string;
}

export interface ContestClassDef {
  id: ContestClassId;
  name: string;
  mascot: "bo" | "socks" | "whiskers" | "luna";
  mascotKind: "panda" | "cat";
  tagline: string;
  description: string;
  defaultMinRating: number | null;
  defaultMaxRating: number | null;
  defaultAllowUnrated: boolean;
  /** Accent hex color for badges and chips. */
  accent: string;
}

export interface ArenaRatingWeights {
  icpcSolo: number;
  tournamentMatch: number;
  minidiv: number;
}

export interface ArenaRatingMinParticipants {
  icpcSolo: number;
  tournament: number;
  minidiv: number;
}

export interface ArenaRatingConfig {
  preset: TuningPresetId;
  rankLadder: RankLadderPresetId;
  /** Hidden starting skill mean (mu_0). */
  initialMean: number;
  /** Initial uncertainty (sigma_0): higher = newcomers calibrate faster. */
  initialSigma: number;
  /** Performance volatility scale (beta): higher = gentler reaction to upsets. */
  beta: number;
  /** Between-event diffusion (tau): uncertainty added before each event so returning players can move. */
  drift: number;
  /** Minimum uncertainty floor (sigma_min) and ramp-up anchor. */
  sigmaFloor: number;
  /** Display conservatism multiplier: display = round(mu - rampFactor * max(0, sigma - sigmaFloor)). */
  rampFactor: number;
  /** Number of rated events before the "Provisional" badge clears. */
  provisionalCount: number;
  weights: ArenaRatingWeights;
  minParticipants: ArenaRatingMinParticipants;
}

export interface CompetitorState {
  entityId: string;
  mu: number;
  sigma: number;
  ratedCount: number;
  displayRating: number;
  maxRating: number;
}

export interface RankedStanding {
  entityId: string;
  /** 1-indexed rank; ties share the same rank (e.g. 1, 2, 2, 4). */
  rank: number;
  meta?: Record<string, unknown>;
}

export interface MatchOutcomeInput {
  playerAId: string;
  playerBId: string;
  /** 1 = A wins, 0.5 = draw, 0 = B wins. */
  scoreA: 0 | 0.5 | 1;
  round?: number;
  finishedAt?: string;
}

export type ReplayEventPayload =
  | {
      kind: "standings";
      standings: RankedStanding[];
    }
  | {
      kind: "matches";
      matches: MatchOutcomeInput[];
    };

export interface ReplayEventInput {
  eventId: string;
  semesterId: string;
  occurredAt: string;
  weight: number;
  config?: ArenaRatingConfig;
  payload: ReplayEventPayload;
}

export interface RatingChangeResult {
  entityId: string;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  muBefore: number;
  sigmaBefore: number;
  muAfter: number;
  sigmaAfter: number;
  ratedCountAfter: number;
  meta: Record<string, unknown>;
}

export interface ReplayEventOutput {
  eventId: string;
  semesterId: string;
  changes: RatingChangeResult[];
}

export interface ReplayResult {
  states: Map<string, CompetitorState>;
  events: ReplayEventOutput[];
}

export interface DualTrackReplayResult {
  allTime: ReplayResult;
  semesters: Map<string, ReplayResult>;
}

export interface SimulationRow {
  label: string;
  role: "newcomer" | "veteran";
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  tierName: string;
  tierCssVar: string;
}
