import { desc, eq } from "drizzle-orm";
import { db, problems } from "@/db";
import { currentUser } from "@/lib/auth";
import { createBoundedRateLimiter, parseDuelProblemInput } from "@/lib/duel-problems";
import { getActiveLockedIcpcContest } from "@/lib/icpc";
import { checkFeature } from "@/lib/policy";

const MAX_RESULTS = 8;
const INDEX_TTL_MS = 10 * 60_000;

type IndexedProblem = {
  key: string;
  keyLower: string;
  codeLower: string;
  name: string;
  nameLower: string;
  rating: number | null;
  contestId: number;
};

let cachedIndex: { expiresAt: number; rows: IndexedProblem[] } | null = null;
let inflightIndex: Promise<IndexedProblem[]> | null = null;

const allowSearch = createBoundedRateLimiter({ maxPerWindow: 40, windowMs: 60_000, maxTracked: 512 });

/**
 * Compact 10-minute cached problem index (~1 MB for ~10k problems) so live autocomplete
 * never triggers unindexed leading-wildcard `ILIKE '%...%'` sequential scans in Postgres.
 */
async function loadProblemIndex(): Promise<IndexedProblem[]> {
  const now = Date.now();
  if (cachedIndex && cachedIndex.expiresAt > now) {
    return cachedIndex.rows;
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
        const mapped: IndexedProblem[] = rows.map((r) => ({
          key: r.key,
          keyLower: r.key.toLowerCase(),
          codeLower: r.key.replace("-", "").toLowerCase(),
          name: r.name,
          nameLower: r.name.toLowerCase(),
          rating: r.rating,
          contestId: r.contestId,
        }));
        cachedIndex = { expiresAt: Date.now() + INDEX_TTL_MS, rows: mapped };
        return mapped;
      })
      .finally(() => {
        inflightIndex = null;
      });
  }
  return inflightIndex;
}

/**
 * GET /api/duels/problems?q=...
 * Authenticated, policy-gated, rate-limited search over synced Codeforces problems
 * by ID, name, contest ID, or rating.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json({ error: "sign in" }, { status: 401 });
  }

  const [gate, lockedIcpc] = await Promise.all([
    checkFeature("duels"),
    getActiveLockedIcpcContest(user).catch(() => null),
  ]);
  if (!gate.visible || lockedIcpc) {
    return Response.json({ error: "unavailable" }, { status: 403 });
  }

  if (!allowSearch(user.id)) {
    return Response.json({ error: "too many requests" }, { status: 429 });
  }

  const raw = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (raw.length < 2) {
    return Response.json({ problems: [] }, { headers: { "cache-control": "private, no-store" } });
  }

  const parsed = parseDuelProblemInput(raw);
  if (parsed && !parsed.groupCode) {
    const rows = await db
      .select({ key: problems.key, name: problems.name, rating: problems.rating })
      .from(problems)
      .where(eq(problems.key, parsed.problemKey))
      .limit(1);
    return Response.json({ problems: rows }, { headers: { "cache-control": "private, max-age=30" } });
  }

  const index = await loadProblemIndex();
  const numeric = /^\d{3,6}$/.test(raw) ? Number(raw) : null;
  const isRatingQuery =
    numeric != null && numeric >= 800 && numeric <= 3500 && numeric % 100 === 0;

  const term = raw.toLowerCase();
  const compactTerm = term.replace(/[-\s]/g, "");
  const out: Array<{ key: string; name: string; rating: number | null }> = [];
  const seen = new Set<string>();

  if (numeric != null) {
    // Prioritize matching contest IDs first (e.g. "2000" shows Round 2000 problems before 2000-rated ones).
    for (const p of index) {
      if (p.contestId === numeric && !seen.has(p.key)) {
        seen.add(p.key);
        out.push({ key: p.key, name: p.name, rating: p.rating });
        if (out.length >= MAX_RESULTS) break;
      }
    }
    if (isRatingQuery && out.length < MAX_RESULTS) {
      for (const p of index) {
        if (p.rating === numeric && !seen.has(p.key)) {
          seen.add(p.key);
          out.push({ key: p.key, name: p.name, rating: p.rating });
          if (out.length >= MAX_RESULTS) break;
        }
      }
    }
  }

  if (out.length < MAX_RESULTS) {
    for (const p of index) {
      if (seen.has(p.key)) continue;
      if (
        p.codeLower.startsWith(compactTerm) ||
        p.keyLower.startsWith(term) ||
        p.nameLower.includes(term)
      ) {
        seen.add(p.key);
        out.push({ key: p.key, name: p.name, rating: p.rating });
        if (out.length >= MAX_RESULTS) break;
      }
    }
  }

  return Response.json(
    { problems: out },
    { headers: { "cache-control": "private, max-age=30" } },
  );
}
