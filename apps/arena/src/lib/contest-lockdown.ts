import "server-only";
import {
  DEFAULT_CONTEST_DAY_MODE,
  normalizeContestDayMode,
  type ContestDayModeConfig,
} from "./contest-day-mode-core";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { getKv, setKv } from "./kv";

export const CONTEST_LOCKDOWN_KV_KEY = "site:contest-lockdown";
export const CONTEST_PROTECTION_KV_KEY = "site:contest-protection-mode";
export const CONTEST_DAY_MODE_KV_KEY = "site:contest-day-mode";

const LOCKDOWN_CACHE_TTL_MS = 3_000;
const lockdownCache = getGlobalTtlCache<boolean>("site:contest-lockdown", 8);
const dayModeCache = getGlobalTtlCache<ContestDayModeConfig>("site:contest-day-mode", 4);

/**
 * When true, non-contest Arena website features (cats, holiday effects, falling gifts,
 * tours, command palette, and non-contest navigation for contestants) and IDE cats/toys
 * are disabled during live contests.
 */
export async function getContestLockdown(): Promise<boolean> {
  return lockdownCache.getOrLoad("lockdown", LOCKDOWN_CACHE_TTL_MS, async () => {
    const raw = await getKv(CONTEST_LOCKDOWN_KV_KEY);
    return raw === "1" || raw === "true";
  });
}

export async function setContestLockdown(enabled: boolean): Promise<void> {
  await setKv(CONTEST_LOCKDOWN_KV_KEY, enabled ? "1" : "0");
  lockdownCache.delete("lockdown");
  lockdownCache.set("lockdown", enabled, LOCKDOWN_CACHE_TTL_MS);
}

/**
 * Emergency Contest Protection Mode (graceful load shedding):
 * - Pauses public non-contest IDE runs so 100% of worker slots stay dedicated to live contestants.
 * - Extends public scoreboard cache TTL to 15s to absorb spectator traffic spikes.
 */
export async function getContestProtectionMode(): Promise<boolean> {
  return lockdownCache.getOrLoad("protection", LOCKDOWN_CACHE_TTL_MS, async () => {
    const raw = await getKv(CONTEST_PROTECTION_KV_KEY);
    return raw === "1" || raw === "true";
  });
}

export async function setContestProtectionMode(enabled: boolean): Promise<void> {
  await setKv(CONTEST_PROTECTION_KV_KEY, enabled ? "1" : "0");
  lockdownCache.delete("protection");
  lockdownCache.set("protection", enabled, LOCKDOWN_CACHE_TTL_MS);
}

/**
 * Unified Contest Day Mode (Pause Non-ICPC) settings (#730):
 * Cached 3s in-process so /ingest, crons, and layout.tsx add 0 steady-state DB load.
 */
export async function getContestDayMode(): Promise<ContestDayModeConfig> {
  return dayModeCache.getOrLoad("day-mode", LOCKDOWN_CACHE_TTL_MS, async () => {
    const raw = await getKv(CONTEST_DAY_MODE_KV_KEY);
    if (!raw) return { ...DEFAULT_CONTEST_DAY_MODE };
    try {
      return normalizeContestDayMode(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_CONTEST_DAY_MODE };
    }
  });
}

export async function setContestDayMode(
  next: Partial<ContestDayModeConfig> & { enabled: boolean },
): Promise<ContestDayModeConfig> {
  const current = await getContestDayMode();
  const merged = normalizeContestDayMode({
    ...current,
    ...next,
    updatedAt: new Date().toISOString(),
  });
  await setKv(CONTEST_DAY_MODE_KV_KEY, JSON.stringify(merged));
  dayModeCache.delete("day-mode");
  dayModeCache.set("day-mode", merged, LOCKDOWN_CACHE_TTL_MS);
  return merged;
}
