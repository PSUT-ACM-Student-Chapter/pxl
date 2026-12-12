import "server-only";
import { getKv, setKv } from "./kv";

export const CONTEST_LOCKDOWN_KV_KEY = "site:contest-lockdown";

/**
 * When true, non-contest Arena website features (cats, holiday effects, falling gifts,
 * tours, command palette, and non-contest navigation for contestants) and IDE cats/toys
 * are disabled during live contests.
 */
export async function getContestLockdown(): Promise<boolean> {
  const raw = await getKv(CONTEST_LOCKDOWN_KV_KEY);
  return raw === "1" || raw === "true";
}

export async function setContestLockdown(enabled: boolean): Promise<void> {
  await setKv(CONTEST_LOCKDOWN_KV_KEY, enabled ? "1" : "0");
}
