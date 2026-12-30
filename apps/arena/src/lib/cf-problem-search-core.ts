import { parseDuelProblemInput } from "./duel-problems";

export type SyncedProblemHit = {
  key: string;
  name: string;
  rating: number | null;
};

export type IndexedProblem = SyncedProblemHit & {
  keyLower: string;
  codeLower: string;
  nameLower: string;
  contestId: number;
};

/** Build indexed lookup arrays and an exact-key Map from synced `problems` rows. */
export function buildProblemSearchIndex(
  rows: ReadonlyArray<{ key: string; name: string; rating: number | null; contestId: number }>,
): { rows: IndexedProblem[]; byKey: Map<string, SyncedProblemHit> } {
  const byKey = new Map<string, SyncedProblemHit>();
  const mapped: IndexedProblem[] = rows.map((r) => {
    byKey.set(r.key, { key: r.key, name: r.name, rating: r.rating });
    return {
      key: r.key,
      keyLower: r.key.toLowerCase(),
      codeLower: r.key.replace("-", "").toLowerCase(),
      name: r.name,
      nameLower: r.name.toLowerCase(),
      rating: r.rating,
      contestId: r.contestId,
    };
  });
  return { rows: mapped, byKey };
}

/**
 * Pure matcher over the synced Codeforces problem index:
 * exact key hit → contestId match → rating match (800–3500 step 100) → prefix/name substring.
 * Falls through to prefix search if an exact key (e.g. `1950A`) isn't in `byKey` so sub-versions
 * (`1950A1`/`1950A2`) still surface.
 */
export function matchSyncedProblems(
  index: readonly IndexedProblem[],
  byKey: ReadonlyMap<string, SyncedProblemHit>,
  rawQuery: string,
  maxResults = 8,
): SyncedProblemHit[] {
  const raw = rawQuery.trim().slice(0, 80);
  if (raw.length < 2) return [];

  const parsed = parseDuelProblemInput(raw);
  if (parsed && !parsed.groupCode) {
    const exact = byKey.get(parsed.problemKey);
    if (exact) return [exact];
  }

  const numeric = /^\d{3,6}$/.test(raw) ? Number(raw) : null;
  const isRatingQuery = numeric != null && numeric >= 800 && numeric <= 3500 && numeric % 100 === 0;

  const term = raw.toLowerCase();
  const compactTerm = term.replace(/[-\s]/g, "");
  const out: SyncedProblemHit[] = [];
  const seen = new Set<string>();

  if (numeric != null) {
    for (const p of index) {
      if (p.contestId === numeric && !seen.has(p.key)) {
        seen.add(p.key);
        out.push({ key: p.key, name: p.name, rating: p.rating });
        if (out.length >= maxResults) break;
      }
    }
    if (isRatingQuery && out.length < maxResults) {
      for (const p of index) {
        if (p.rating === numeric && !seen.has(p.key)) {
          seen.add(p.key);
          out.push({ key: p.key, name: p.name, rating: p.rating });
          if (out.length >= maxResults) break;
        }
      }
    }
  }

  if (out.length < maxResults) {
    for (const p of index) {
      if (seen.has(p.key)) continue;
      if (p.codeLower.startsWith(compactTerm) || p.keyLower.startsWith(term) || p.nameLower.includes(term)) {
        seen.add(p.key);
        out.push({ key: p.key, name: p.name, rating: p.rating });
        if (out.length >= maxResults) break;
      }
    }
  }

  return out;
}
