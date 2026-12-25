import type {
  ArenaRatingConfig,
  ContestClassDef,
  ContestClassId,
  RankLadderPresetId,
  RankTier,
  TuningPresetId,
} from "./types";

// ---------------------------------------------------------------------------
// Mascot Contest Classes (replaces "Divs" on Solo ICPC rounds)
// ---------------------------------------------------------------------------

export const CONTEST_CLASSES: Record<ContestClassId, ContestClassDef> = {
  bo: {
    id: "bo",
    name: "Bo",
    mascot: "bo",
    mascotKind: "panda",
    tagline: "Open · Everyone rated together",
    description: "PXL's ICPC World Finals panda welcomes every tier on one unified board.",
    defaultMinRating: null,
    defaultMaxRating: null,
    defaultAllowUnrated: true,
    accent: "#1d5c38",
  },
  socks: {
    id: "socks",
    name: "Socks",
    mascot: "socks",
    mascotKind: "cat",
    tagline: "Entry · Rated under 1400",
    description: "Chill beginner-friendly round. Rated for Bit, Byte & Kilo (< 1400); higher-rated join Out of Competition.",
    defaultMinRating: null,
    defaultMaxRating: 1399,
    defaultAllowUnrated: true,
    accent: "#5b4b9a",
  },
  whiskers: {
    id: "whiskers",
    name: "Whiskers",
    mascot: "whiskers",
    mascotKind: "cat",
    tagline: "Intermediate · Rated under 1600",
    description: "Scholar's workshop round. Rated under 1600; higher-rated members can still solve Out of Competition.",
    defaultMinRating: null,
    defaultMaxRating: 1599,
    defaultAllowUnrated: true,
    accent: "#4b7bec",
  },
  luna: {
    id: "luna",
    name: "Luna",
    mascot: "luna",
    mascotKind: "cat",
    tagline: "Hardest · Rated 1400+",
    description: "Our toughest problem set for seasoned solvers. Rated at 1400+; lower-rated or unrated can join Out of Competition.",
    defaultMinRating: 1400,
    defaultMaxRating: null,
    defaultAllowUnrated: false,
    accent: "#e67e22",
  },
};

export const CONTEST_CLASS_ORDER: readonly ContestClassId[] = ["bo", "socks", "whiskers", "luna"];

// ---------------------------------------------------------------------------
// Player Rank Ladders (PXL Bit → Peta default, plus optional Codeforces preset)
// ---------------------------------------------------------------------------

export const PXL_RANK_TIERS: readonly RankTier[] = [
  { id: "bit", name: "Bit", minRating: 0, cssVar: "--arena-tier-bit", hex: "#5a6375", darkHex: "#9aa4b8" },
  { id: "byte", name: "Byte", minRating: 1050, cssVar: "--arena-tier-byte", hex: "#15803d", darkHex: "#4ade80" },
  { id: "kilo", name: "Kilo", minRating: 1250, cssVar: "--arena-tier-kilo", hex: "#0e7490", darkHex: "#38bdf8" },
  { id: "mega", name: "Mega", minRating: 1450, cssVar: "--arena-tier-mega", hex: "#2563eb", darkHex: "#818cf8" },
  { id: "giga", name: "Giga", minRating: 1650, cssVar: "--arena-tier-giga", hex: "#9333ea", darkHex: "#d884ff" },
  { id: "tera", name: "Tera", minRating: 1850, cssVar: "--arena-tier-tera", hex: "#c2690a", darkHex: "#fbbf24" },
  { id: "peta", name: "Peta", minRating: 2050, cssVar: "--arena-tier-peta", hex: "#dc2626", darkHex: "#fb7185" },
];

export const CF_RANK_TIERS: readonly RankTier[] = [
  { id: "newbie", name: "Newbie", minRating: 0, cssVar: "--rank-newbie", hex: "#808080", darkHex: "#a8abba" },
  { id: "pupil", name: "Pupil", minRating: 1200, cssVar: "--rank-pupil", hex: "#008000", darkHex: "#63d46f" },
  { id: "specialist", name: "Specialist", minRating: 1400, cssVar: "--rank-specialist", hex: "#03a89e", darkHex: "#43d9ce" },
  { id: "expert", name: "Expert", minRating: 1600, cssVar: "--rank-expert", hex: "#0000ff", darkHex: "#95a2ff" },
  { id: "cm", name: "Candidate Master", minRating: 1900, cssVar: "--rank-cm", hex: "#aa00aa", darkHex: "#e384e3" },
  { id: "master", name: "Master", minRating: 2100, cssVar: "--rank-master", hex: "#ff8c00", darkHex: "#ffad52" },
  { id: "gm", name: "Grandmaster", minRating: 2400, cssVar: "--rank-gm", hex: "#ff0000", darkHex: "#ff7070" },
];

export function getRankTiers(preset: RankLadderPresetId = "pxl"): readonly RankTier[] {
  return preset === "cf" ? CF_RANK_TIERS : PXL_RANK_TIERS;
}

export function tierForRating(rating: number | null | undefined, preset: RankLadderPresetId = "pxl"): RankTier | null {
  if (rating == null || !Number.isFinite(rating)) return null;
  const tiers = getRankTiers(preset);
  let match = tiers[0];
  for (const tier of tiers) {
    if (rating >= tier.minRating) match = tier;
  }
  return match;
}

/** Display label for a tier, adding an "Arena" prefix for CF preset so it never blurs with Codeforces rating. */
export function tierDisplayName(tier: RankTier | null, preset: RankLadderPresetId = "pxl"): string {
  if (!tier) return "Unrated";
  return preset === "cf" ? `Arena ${tier.name}` : tier.name;
}

// ---------------------------------------------------------------------------
// Tuning Presets & Validation
// ---------------------------------------------------------------------------

export const TUNING_PRESETS: Record<Exclude<TuningPresetId, "custom">, { label: string; summary: string; config: Omit<ArenaRatingConfig, "rankLadder"> }> = {
  small_club: {
    label: "Small Club (6–25 players)",
    summary: "Recommended for weekly PSUT club rounds: calibrates newcomers in 3–4 events and stays steady in small fields.",
    config: {
      preset: "small_club",
      initialMean: 1500,
      initialSigma: 300,
      beta: 200,
      drift: 40,
      sigmaFloor: 100,
      rampFactor: 1.25,
      provisionalCount: 3,
      weights: { icpcSolo: 1.0, tournamentMatch: 0.35, minidiv: 0.5 },
      minParticipants: { icpcSolo: 6, tournament: 4, minidiv: 6 },
    },
  },
  large_open: {
    label: "Large / Open (30–200+ players)",
    summary: "Standard Elo-MMR settings tuned for big multi-university or open regional contests.",
    config: {
      preset: "large_open",
      initialMean: 1500,
      initialSigma: 350,
      beta: 200,
      drift: 35,
      sigmaFloor: 80,
      rampFactor: 1.5,
      provisionalCount: 5,
      weights: { icpcSolo: 1.0, tournamentMatch: 0.3, minidiv: 0.5 },
      minParticipants: { icpcSolo: 10, tournament: 6, minidiv: 8 },
    },
  },
  conservative: {
    label: "Conservative / Slow",
    summary: "Smaller rating swings per round and stronger upset dampening for high-stakes ladders.",
    config: {
      preset: "conservative",
      initialMean: 1500,
      initialSigma: 250,
      beta: 250,
      drift: 25,
      sigmaFloor: 95,
      rampFactor: 1.25,
      provisionalCount: 4,
      weights: { icpcSolo: 0.8, tournamentMatch: 0.25, minidiv: 0.4 },
      minParticipants: { icpcSolo: 6, tournament: 4, minidiv: 6 },
    },
  },
};

export const HARD_MIN_PARTICIPANTS = 4;

export const DEFAULT_ARENA_RATING_CONFIG: ArenaRatingConfig = {
  ...TUNING_PRESETS.small_club.config,
  rankLadder: "pxl",
};

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clampNum(v, fallback, min, max));
}

/** Validate & normalize a partial or untrusted config object into safe Elo-MMR bounds. */
export function normalizeRatingConfig(raw: unknown): ArenaRatingConfig {
  const base = DEFAULT_ARENA_RATING_CONFIG;
  if (!raw || typeof raw !== "object") return { ...base, weights: { ...base.weights }, minParticipants: { ...base.minParticipants } };
  const obj = raw as Record<string, unknown>;
  const presetRaw = obj.preset;
  const preset: TuningPresetId =
    presetRaw === "small_club" || presetRaw === "large_open" || presetRaw === "conservative" || presetRaw === "custom"
      ? presetRaw
      : "custom";
  const rankLadder: RankLadderPresetId = obj.rankLadder === "cf" ? "cf" : "pxl";
  const wRaw = (obj.weights && typeof obj.weights === "object" ? obj.weights : {}) as Record<string, unknown>;
  const mRaw = (obj.minParticipants && typeof obj.minParticipants === "object" ? obj.minParticipants : {}) as Record<string, unknown>;

  const initialSigma = clampInt(obj.initialSigma, base.initialSigma, 120, 500);
  const sigmaFloor = clampInt(obj.sigmaFloor, base.sigmaFloor, 40, Math.min(200, initialSigma - 20));

  return {
    preset,
    rankLadder,
    initialMean: clampInt(obj.initialMean, base.initialMean, 800, 2200),
    initialSigma,
    beta: clampInt(obj.beta, base.beta, 80, 500),
    drift: clampInt(obj.drift, base.drift, 0, 150),
    sigmaFloor,
    rampFactor: Math.round(clampNum(obj.rampFactor, base.rampFactor, 0, 2.5) * 100) / 100,
    provisionalCount: clampInt(obj.provisionalCount, base.provisionalCount, 1, 10),
    weights: {
      icpcSolo: Math.round(clampNum(wRaw.icpcSolo, base.weights.icpcSolo, 0.2, 2.0) * 100) / 100,
      tournamentMatch: Math.round(clampNum(wRaw.tournamentMatch, base.weights.tournamentMatch, 0.1, 1.5) * 100) / 100,
      minidiv: Math.round(clampNum(wRaw.minidiv, base.weights.minidiv, 0.1, 1.5) * 100) / 100,
    },
    minParticipants: {
      icpcSolo: clampInt(mRaw.icpcSolo, base.minParticipants.icpcSolo, HARD_MIN_PARTICIPANTS, 100),
      tournament: clampInt(mRaw.tournament, base.minParticipants.tournament, HARD_MIN_PARTICIPANTS, 64),
      minidiv: clampInt(mRaw.minidiv, base.minParticipants.minidiv, HARD_MIN_PARTICIPANTS, 100),
    },
  };
}

/** Check whether a competitor's All-Time Arena rating is eligible for a contest's rated band. */
export function checkRatedEligibility(
  arenaRating: number | null,
  band: { ratedMinRating: number | null; ratedMaxRating: number | null; allowUnrated: boolean },
): { eligible: true } | { eligible: false; reason: string } {
  if (arenaRating == null) {
    if (band.allowUnrated) return { eligible: true };
    return {
      eligible: false,
      reason: band.ratedMinRating != null
        ? `Unrated members join Out of Competition (requires ${band.ratedMinRating}+ Arena Rating).`
        : "Unrated members join Out of Competition for this round.",
    };
  }
  if (band.ratedMinRating != null && arenaRating < band.ratedMinRating) {
    return {
      eligible: false,
      reason: `Your Arena Rating (${arenaRating}) is below this round's ${band.ratedMinRating}+ rated floor.`,
    };
  }
  if (band.ratedMaxRating != null && arenaRating > band.ratedMaxRating) {
    return {
      eligible: false,
      reason: `Your Arena Rating (${arenaRating}) is above this round's ${band.ratedMaxRating} rated cap.`,
    };
  }
  return { eligible: true };
}
