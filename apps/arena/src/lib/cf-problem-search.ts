import "server-only";
import { desc } from "drizzle-orm";
import { db, problems } from "@/db";
import {
  buildProblemSearchIndex,
  matchSyncedProblems,
  type IndexedProblem,
  type SyncedProblemHit,
} from "./cf-problem-search-core";

export type { SyncedProblemHit };

const INDEX_TTL_MS = 10 * 60_000;

type ProblemIndexCache = {
  expiresAt: number;
  rows: IndexedProblem[];
  byKey: Map<string, SyncedProblemHit>;
};

let cachedIndex: ProblemIndexCache | null = null;
let inflightIndex: Promise<ProblemIndexCache> | null = null;

/**
 * Shared 10-minute in-memory index of synced Codeforces problems (~1 MB for ~10k rows)
 * reused across Duels, HIIT, and other pickers so live autocomplete never triggers
 * unindexed leading-wildcard `ILIKE '%...%'` scans or duplicates memory per route.
 */
async function loadProblemIndex(): Promise<ProblemIndexCache> {
  const now = Date.now();
  if (cachedIndex && cachedIndex.expiresAt > now) {
    return cachedIndex;
  }
  if (!inflightIndex) {
    inflightIndex = db
      .select({
        key: problems.key,
        name: problems.name,
        rating: problems.rating,
        contestId: problems.contestId,
      })
      .from(problems)
      .orderBy(desc(problems.contestId))
      .then((rows) => {
        const built = buildProblemSearchIndex(rows);
        cachedIndex = { expiresAt: Date.now() + INDEX_TTL_MS, ...built };
        return cachedIndex;
      })
      .finally(() => {
        inflightIndex = null;
      });
  }
  return inflightIndex;
}

export async function searchSyncedProblems(rawQuery: string, maxResults = 8): Promise<SyncedProblemHit[]> {
  if (rawQuery.trim().length < 2) return [];
  const { rows, byKey } = await loadProblemIndex();
  return matchSyncedProblems(rows, byKey, rawQuery, maxResults);
}
