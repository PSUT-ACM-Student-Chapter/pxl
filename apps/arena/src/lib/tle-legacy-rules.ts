import { z } from "zod";
import { solvePoints } from "./scoring";

// Pure rules for bringing GIT GUD points over from the old TLE Discord bot
// (no database, so they can be unit-tested). The DB side is tle-legacy.ts.

/** The quest key that marks the one "points from the old bot" quest a member can have. */
export const LEGACY_QUEST_KEY = "tle-legacy";

// TLE's own points per solve, by delta (problem rating − your rating): only used to check the export.
const TLE_POINTS = [1, 2, 3, 5, 8, 12, 17, 23];
export function tlePoints(delta: number) {
  if (delta <= -400) return TLE_POINTS[0];
  if (delta >= 300) return TLE_POINTS[TLE_POINTS.length - 1];
  return TLE_POINTS[Math.floor((delta + 400) / 100)];
}

/** Arena GP for TLE solves: the Arena's base GP at the same delta, with no speed, reroll, combo or double-week bonus. */
export function legacyGp(deltas: number[]) {
  // TLE's delta means the same as the Arena's (problem − member rating), so any member rating ≥ 800 gives the same points.
  return deltas.reduce((sum, d) => sum + Math.round(solvePoints(1500 + d, 1500) * 1.5), 0);
}

const exportRow = z.object({
  discordId: z.string().regex(/^\d{5,25}$/),
  handles: z.array(z.string().trim().min(1).max(64)).max(20),
  score: z.number().int().min(0),
  deltas: z.array(z.number().int().min(-4000).max(4000)).max(20_000),
});

export type LegacyRow = { discordId: string; handles: string[]; solved: number; gp: number };

/**
 * Reads the JSON exported from TLE's user.db: `[{discordId, handles, score, deltas}]`.
 * Rows whose TLE score doesn't match their solves are kept and listed in `mismatches`.
 */
export function parseTleExport(text: string): { ok: true; rows: LegacyRow[]; mismatches: string[] } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "That isn't valid JSON." };
  }
  const parsed = z.array(exportRow).min(1).max(5000).safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `Bad export at ${issue?.path.join(".") || "the top"}: ${issue?.message}` };
  }
  const ids = new Set(parsed.data.map((r) => r.discordId));
  if (ids.size !== parsed.data.length) return { ok: false, error: "The same Discord id appears twice." };
  const mismatches = parsed.data
    .filter((r) => r.deltas.reduce((s, d) => s + tlePoints(d), 0) !== r.score)
    .map((r) => r.handles[0] ?? r.discordId);
  const rows = parsed.data.map((r) => ({ discordId: r.discordId, handles: r.handles, solved: r.deltas.length, gp: legacyGp(r.deltas) }));
  return { ok: true, rows, mismatches };
}
