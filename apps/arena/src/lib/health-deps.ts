export const CF_SYNC_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type DepsInput = {
  dbOk: boolean;
  pistonConfigured: boolean;
  pistonOk: boolean;
  lastSyncAt: Date | null;
  nowMs?: number;
};

export type DepsReport = {
  ok: boolean;
  db: { ok: boolean };
  piston: { ok: boolean; status: "ok" | "down" | "unconfigured" };
  cfSync: { ok: boolean; status: "ok" | "stale" | "never"; ageMinutes: number | null };
};

export function evaluateDeps(input: DepsInput): DepsReport {
  const nowMs = input.nowMs ?? Date.now();
  const db = { ok: input.dbOk };

  const piston: DepsReport["piston"] = !input.pistonConfigured
    ? { ok: true, status: "unconfigured" }
    : input.pistonOk
      ? { ok: true, status: "ok" }
      : { ok: false, status: "down" };

  let cfSync: DepsReport["cfSync"];
  if (!input.lastSyncAt) {
    cfSync = { ok: false, status: "never", ageMinutes: null };
  } else {
    const ageMs = Math.max(0, nowMs - input.lastSyncAt.getTime());
    const ok = ageMs <= CF_SYNC_MAX_AGE_MS;
    cfSync = { ok, status: ok ? "ok" : "stale", ageMinutes: Math.round(ageMs / 60_000) };
  }

  return { ok: db.ok && piston.ok && cfSync.ok, db, piston, cfSync };
}
