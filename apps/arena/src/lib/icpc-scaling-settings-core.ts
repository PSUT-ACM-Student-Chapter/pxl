// Pure types, bounds, and presets for dynamic ICPC runtime scaling knobs.
// Safe to import from both server modules and "use client" Admin Studio panels.

export type IcpcScalingPresetId = "standard" | "large";

export const SCOREBOARD_TTL_OPTIONS_MS = [2_500, 10_000, 15_000] as const;
export type ScoreboardTtlMs = (typeof SCOREBOARD_TTL_OPTIONS_MS)[number];

export type IcpcScalingSettings = {
  /** Max concurrent contestant SSE streams per contest (default 2048). */
  sseContestantCap: number;
  /** Max failed team passcode logins per 5 min per (contest, IP) — failed attempts only. */
  natLoginIpCap: number;
  /** Max failed team passcode logins per 5 min per (contest, username). */
  teamLoginUserCap: number;
  /** Global IDE custom-run hourly cap across all contest teams. */
  ideGlobalRunsPerHour: number;
  /** Per-team IDE custom-run hourly cap during a contest. */
  ideTeamRunsPerHour: number;
  /** Max concurrent in-flight IDE run waiters before fast-rejecting with 429/503. */
  maxIdeWaiters: number;
  /** Scoreboard computation cache TTL in milliseconds (2.5s / 10s / 15s). */
  scoreboardCacheTtlMs: ScoreboardTtlMs;
};

export const ICPC_SCALING_KV_KEY = "icpc:scaling:v1";

export const ICPC_SCALING_BOUNDS = {
  sseContestantCap: { min: 128, max: 8_192 },
  natLoginIpCap: { min: 20, max: 5_000 },
  teamLoginUserCap: { min: 3, max: 30 },
  ideGlobalRunsPerHour: { min: 100, max: 50_000 },
  ideTeamRunsPerHour: { min: 5, max: 300 },
  maxIdeWaiters: { min: 32, max: 2_048 },
} as const;

export const ICPC_SCALING_PRESETS: Record<IcpcScalingPresetId, IcpcScalingSettings> = {
  standard: {
    sseContestantCap: 1_024,
    natLoginIpCap: 200,
    teamLoginUserCap: 5,
    ideGlobalRunsPerHour: 1_800,
    ideTeamRunsPerHour: 60,
    maxIdeWaiters: 256,
    scoreboardCacheTtlMs: 2_500,
  },
  large: {
    sseContestantCap: 2_048,
    natLoginIpCap: 400,
    teamLoginUserCap: 5,
    ideGlobalRunsPerHour: 20_000,
    ideTeamRunsPerHour: 90,
    maxIdeWaiters: 512,
    scoreboardCacheTtlMs: 10_000,
  },
};

/**
 * Default scaling settings when no KV override has been saved yet.
 * Keeps campus-NAT login (400), strict per-team brute-force (5), and 2048 SSE cap safe out of the box.
 */
export const DEFAULT_ICPC_SCALING_SETTINGS: IcpcScalingSettings = {
  sseContestantCap: 2_048,
  natLoginIpCap: 400,
  teamLoginUserCap: 5,
  ideGlobalRunsPerHour: 9_000,
  ideTeamRunsPerHour: 90,
  maxIdeWaiters: 256,
  scoreboardCacheTtlMs: 2_500,
};

/**
 * Recommended minimum `ideGlobalRunsPerHour` for a given team count (~45 runs/hr/team
 * accounting for pre-submit sample gates + iterative testing, floored at 3,600 and capped at max bound).
 */
export function recommendedIdeGlobalRunsPerHour(teamCount: number): number {
  const safeTeams = Math.max(0, Math.floor(teamCount));
  const scaled = Math.max(3_600, safeTeams * 45);
  return Math.min(ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.max, scaled);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeScoreboardTtlMs(value: unknown, fallback: ScoreboardTtlMs): ScoreboardTtlMs {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  for (const opt of SCOREBOARD_TTL_OPTIONS_MS) {
    if (Math.round(n) === opt) return opt;
  }
  return fallback;
}

export function normalizeIcpcScalingSettings(
  input: Partial<Record<keyof IcpcScalingSettings, unknown>> | null | undefined,
  base: IcpcScalingSettings = DEFAULT_ICPC_SCALING_SETTINGS,
): IcpcScalingSettings {
  if (!input || typeof input !== "object") return { ...base };
  return {
    sseContestantCap: clampInt(
      input.sseContestantCap,
      base.sseContestantCap,
      ICPC_SCALING_BOUNDS.sseContestantCap.min,
      ICPC_SCALING_BOUNDS.sseContestantCap.max,
    ),
    natLoginIpCap: clampInt(
      input.natLoginIpCap,
      base.natLoginIpCap,
      ICPC_SCALING_BOUNDS.natLoginIpCap.min,
      ICPC_SCALING_BOUNDS.natLoginIpCap.max,
    ),
    teamLoginUserCap: clampInt(
      input.teamLoginUserCap,
      base.teamLoginUserCap,
      ICPC_SCALING_BOUNDS.teamLoginUserCap.min,
      ICPC_SCALING_BOUNDS.teamLoginUserCap.max,
    ),
    ideGlobalRunsPerHour: clampInt(
      input.ideGlobalRunsPerHour,
      base.ideGlobalRunsPerHour,
      ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.min,
      ICPC_SCALING_BOUNDS.ideGlobalRunsPerHour.max,
    ),
    ideTeamRunsPerHour: clampInt(
      input.ideTeamRunsPerHour,
      base.ideTeamRunsPerHour,
      ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.min,
      ICPC_SCALING_BOUNDS.ideTeamRunsPerHour.max,
    ),
    maxIdeWaiters: clampInt(
      input.maxIdeWaiters,
      base.maxIdeWaiters,
      ICPC_SCALING_BOUNDS.maxIdeWaiters.min,
      ICPC_SCALING_BOUNDS.maxIdeWaiters.max,
    ),
    scoreboardCacheTtlMs: normalizeScoreboardTtlMs(input.scoreboardCacheTtlMs, base.scoreboardCacheTtlMs),
  };
}

export function parseIcpcScalingSettings(
  raw: string | null | undefined,
  base: IcpcScalingSettings = DEFAULT_ICPC_SCALING_SETTINGS,
): IcpcScalingSettings {
  if (!raw) return { ...base };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof IcpcScalingSettings, unknown>>;
    return normalizeIcpcScalingSettings(parsed, base);
  } catch {
    return { ...base };
  }
}

export function detectScalingPreset(settings: IcpcScalingSettings): IcpcScalingPresetId | "custom" {
  for (const id of ["large", "standard"] as const) {
    const preset = ICPC_SCALING_PRESETS[id];
    if (
      settings.sseContestantCap === preset.sseContestantCap &&
      settings.natLoginIpCap === preset.natLoginIpCap &&
      settings.teamLoginUserCap === preset.teamLoginUserCap &&
      settings.ideGlobalRunsPerHour === preset.ideGlobalRunsPerHour &&
      settings.ideTeamRunsPerHour === preset.ideTeamRunsPerHour &&
      settings.maxIdeWaiters === preset.maxIdeWaiters &&
      settings.scoreboardCacheTtlMs === preset.scoreboardCacheTtlMs
    ) {
      return id;
    }
  }
  return "custom";
}
