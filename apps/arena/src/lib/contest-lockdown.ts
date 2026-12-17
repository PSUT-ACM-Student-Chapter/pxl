import "server-only";
import { getGlobalTtlCache } from "./icpc-runtime-cache";
import { getKv, setKv } from "./kv";

export const CONTEST_LOCKDOWN_KV_KEY = "site:contest-lockdown";

const LOCKDOWN_CACHE_TTL_MS = 3_000;
const lockdownCache = getGlobalTtlCache<boolean>("site:contest-lockdown", 4);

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
