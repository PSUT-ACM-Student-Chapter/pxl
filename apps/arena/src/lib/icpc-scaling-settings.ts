import "server-only";
import { getKv, setKv } from "./kv";
import {
  bumpIcpcCacheGen,
  getGlobalTtlCache,
  getIcpcConfigGen,
} from "./icpc-runtime-cache";
import {
  DEFAULT_ICPC_SCALING_SETTINGS,
  ICPC_SCALING_KV_KEY,
  ICPC_SCALING_PRESETS,
  normalizeIcpcScalingSettings,
  parseIcpcScalingSettings,
  type IcpcScalingPresetId,
  type IcpcScalingSettings,
} from "./icpc-scaling-settings-core";

export * from "./icpc-scaling-settings-core";

const SCALING_CACHE_TTL_MS = 15_000;
const scalingCache = getGlobalTtlCache<IcpcScalingSettings>("icpc:scaling-settings", 8);

const globalScaling = globalThis as typeof globalThis & {
  __pxlIcpcScalingSnapshot?: IcpcScalingSettings;
  __pxlIcpcScalingWriteSeq?: number;
};

function currentWriteSeq(): number {
  return globalScaling.__pxlIcpcScalingWriteSeq ?? 0;
}

function bumpWriteSeq(): number {
  const next = currentWriteSeq() + 1;
  globalScaling.__pxlIcpcScalingWriteSeq = next;
  return next;
}

function envBaselineSettings(): IcpcScalingSettings {
  const envTeamRuns = Number(process.env.IDE_CONTEST_TEAM_RUNS_PER_HOUR);
  const envGlobalRuns = Number(process.env.IDE_CONTEST_GLOBAL_RUNS_PER_HOUR);
  const envMaxWaiters = Number(process.env.MAX_IDE_WAITERS);
  return normalizeIcpcScalingSettings(
    {
      ideTeamRunsPerHour: Number.isFinite(envTeamRuns) && envTeamRuns > 0 ? envTeamRuns : undefined,
      ideGlobalRunsPerHour: Number.isFinite(envGlobalRuns) && envGlobalRuns > 0 ? envGlobalRuns : undefined,
      maxIdeWaiters: Number.isFinite(envMaxWaiters) && envMaxWaiters > 0 ? envMaxWaiters : undefined,
    },
    DEFAULT_ICPC_SCALING_SETTINGS,
  );
}

/**
 * Load dynamic ICPC scaling settings from KV with a 15s singleflight cache keyed on `configGen`.
 * Also refreshes the synchronous snapshot for hot synchronous paths (SSE caps, waiter caps).
 */
export async function getIcpcScalingSettings(): Promise<IcpcScalingSettings> {
  const seqBefore = currentWriteSeq();
  const key = `scaling:c${getIcpcConfigGen()}:w${seqBefore}`;
  const settings = await scalingCache.getOrLoad(key, SCALING_CACHE_TTL_MS, async () => {
    const raw = await getKv(ICPC_SCALING_KV_KEY);
    return parseIcpcScalingSettings(raw, envBaselineSettings());
  });
  if (currentWriteSeq() === seqBefore) {
    globalScaling.__pxlIcpcScalingSnapshot = settings;
    return settings;
  }
  return globalScaling.__pxlIcpcScalingSnapshot ?? settings;
}

/**
 * Synchronous snapshot of the latest loaded scaling settings (falls back to env/defaults before first load).
 * Zero DB I/O; safe for hot synchronous paths like SSE subscription or IDE waiter admission.
 */
export function getIcpcScalingSettingsSync(): IcpcScalingSettings {
  return globalScaling.__pxlIcpcScalingSnapshot ?? envBaselineSettings();
}

/**
 * Persist updated ICPC scaling settings to KV with zero container restart and immediately
 * invalidate runtime config caches across route bundles.
 */
export async function saveIcpcScalingSettings(
  input: Partial<Record<keyof IcpcScalingSettings, unknown>>,
): Promise<IcpcScalingSettings> {
  const current = await getIcpcScalingSettings();
  const next = normalizeIcpcScalingSettings(input, current);
  await setKv(ICPC_SCALING_KV_KEY, JSON.stringify(next));
  bumpWriteSeq();
  globalScaling.__pxlIcpcScalingSnapshot = next;
  scalingCache.clear();
  bumpIcpcCacheGen();
  return next;
}

/** Apply a named scaling preset ("standard" or "large") immediately without restart. */
export async function applyIcpcScalingPreset(presetId: IcpcScalingPresetId): Promise<IcpcScalingSettings> {
  const preset = ICPC_SCALING_PRESETS[presetId];
  await setKv(ICPC_SCALING_KV_KEY, JSON.stringify(preset));
  bumpWriteSeq();
  globalScaling.__pxlIcpcScalingSnapshot = { ...preset };
  scalingCache.clear();
  bumpIcpcCacheGen();
  return { ...preset };
}
