// Pure rules for Polygon-backed Mini Divs (validation, balanced vault auto-pick,
// statement gating, and pxl-worker verdict normalization for ICPC standings).

import type { VaultDifficulty } from "./problem-vault-rules";

export const MINIDIV_POLYGON_MIN_PROBLEMS = 2;
export const MINIDIV_POLYGON_MAX_PROBLEMS = 8;
export const MAX_MINIDIV_SOURCE_BYTES = 128 * 1024;
export const MINIDIV_SUBMIT_COOLDOWN_MS = 5_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LETTER_RE = /^[A-Z][0-9]?$/;

export type MinidivVaultPickerItem = {
  id: string;
  title: string;
  difficulty: VaultDifficulty;
  topics: string[];
  usageCount: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  hasStatementPdf: boolean;
};

export function isValidMinidivLetter(raw: string): boolean {
  return LETTER_RE.test(raw);
}

/** Deduplicate and validate selected Vault problem UUIDs for a Polygon Mini Div (2–8 problems). */
export function parsePolygonVaultIds(
  rawIds: readonly string[],
): { ok: true; ids: string[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawIds) {
    const id = raw.trim();
    if (!id) continue;
    if (!UUID_RE.test(id)) {
      return { ok: false, error: "One of the selected Problem Vault IDs is invalid." };
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (out.length < MINIDIV_POLYGON_MIN_PROBLEMS) {
    return {
      ok: false,
      error: `Pick at least ${MINIDIV_POLYGON_MIN_PROBLEMS} Polygon problems from the Problem Vault.`,
    };
  }
  if (out.length > MINIDIV_POLYGON_MAX_PROBLEMS) {
    return {
      ok: false,
      error: `A Polygon Mini Div can have at most ${MINIDIV_POLYGON_MAX_PROBLEMS} problems.`,
    };
  }
  return { ok: true, ids: out };
}

const DIFF_ORDER: Record<VaultDifficulty, number> = { easy: 0, medium: 1, hard: 2 };

/**
 * Pick a balanced Easy → Medium → Hard set of up to `count` Vault Polygon problems,
 * preferring unused problems first.
 */
export function pickBalancedVaultProblems(
  items: readonly MinidivVaultPickerItem[],
  count: number,
): MinidivVaultPickerItem[] {
  const target = Math.max(1, Math.min(MINIDIV_POLYGON_MAX_PROBLEMS, Math.round(count)));
  const buckets: Record<VaultDifficulty, MinidivVaultPickerItem[]> = {
    easy: [],
    medium: [],
    hard: [],
  };
  for (const item of items) {
    buckets[item.difficulty]?.push(item);
  }
  for (const tier of ["easy", "medium", "hard"] as const) {
    buckets[tier].sort((a, b) => a.usageCount - b.usageCount || a.title.localeCompare(b.title));
  }

  // Round-robin Easy → Medium → Hard so every set has a natural difficulty ramp.
  const picked: MinidivVaultPickerItem[] = [];
  const cursors: Record<VaultDifficulty, number> = { easy: 0, medium: 0, hard: 0 };
  const order: readonly VaultDifficulty[] = ["easy", "medium", "hard"];
  while (picked.length < target) {
    let advanced = false;
    for (const tier of order) {
      if (picked.length >= target) break;
      const list = buckets[tier];
      if (cursors[tier] < list.length) {
        picked.push(list[cursors[tier]++]);
        advanced = true;
      }
    }
    if (!advanced) break;
  }

  picked.sort((a, b) => DIFF_ORDER[a.difficulty] - DIFF_ORDER[b.difficulty] || a.usageCount - b.usageCount);
  return picked;
}

/** True while a native Polygon submission is waiting on or running in pxl-worker. */
export function isPendingNativeVerdict(raw: string): boolean {
  const v = raw.trim().toUpperCase();
  return v === "PENDING" || v === "QUEUED" || v === "JUDGING" || v === "TESTING" || v === "RUNNING";
}

/**
 * Map native pxl-worker verdicts into the canonical verdict strings used by Mini Div
 * ICPC standings and judge feed (`OK`, `TESTING`, `COMPILATION_ERROR` [free], `JUDGE_ERROR` [free], `WRONG_ANSWER`, etc.).
 */
export function normalizeNativeVerdictForStandings(raw: string): string {
  const v = raw.trim().toUpperCase();
  if (v === "AC" || v === "OK" || v === "ACCEPTED") return "OK";
  if (isPendingNativeVerdict(v)) return "TESTING";
  if (v === "CE" || v === "COMPILATION_ERROR") return "COMPILATION_ERROR";
  if (v === "JUDGE_ERROR" || v === "IE" || v === "INTERNAL_ERROR") return "JUDGE_ERROR";
  if (v === "WA" || v === "WRONG_ANSWER") return "WRONG_ANSWER";
  if (v === "TLE" || v === "TIME_LIMIT_EXCEEDED") return "TIME_LIMIT_EXCEEDED";
  if (v === "MLE" || v === "MEMORY_LIMIT_EXCEEDED") return "MEMORY_LIMIT_EXCEEDED";
  if (v === "RE" || v === "RTE" || v === "RUNTIME_ERROR") return "RUNTIME_ERROR";
  return v || "JUDGE_ERROR";
}

/**
 * Strict statement PDF gating for Polygon Mini Divs:
 * - Before `running` (lobby/cancelled): ONLY the host or a user with `contests.polygon` access may view.
 * - Once `running` or `finished`: any signed-in viewer may open the statement.
 */
export function canViewMinidivStatement(input: {
  signedIn: boolean;
  status: "lobby" | "running" | "finished" | "cancelled";
  isHost: boolean;
  canUsePolygon: boolean;
}): boolean {
  if (!input.signedIn) return false;
  if (input.status === "running" || input.status === "finished") return true;
  return input.isHost || input.canUsePolygon;
}

export type MinidivLanguage = "cpp" | "java" | "python";

export function normalizeMinidivLanguage(raw: unknown): MinidivLanguage | null {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s === "cpp" || s === "java" || s === "python") return s;
  return null;
}

export function formatPlayerDisplayName(user: {
  cfHandle: string | null;
  name: string | null;
}): string {
  const handle = user.cfHandle?.trim();
  if (handle) return handle;
  const name = user.name?.trim();
  if (name) return name;
  return "Player";
}
