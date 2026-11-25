import "server-only";
import { and, desc, eq, gte, inArray, lte, notInArray, type SQL, sql } from "drizzle-orm";
import { contests, db, problems, ratingChanges, solves } from "@/db";
import * as cf from "./cf";
import { atRandomPosition, NEWEST_POOL, normalProblem, pickRandom } from "./filters";
import { DIVISIONS, type DivisionId, type Position } from "./gitgud";
import { getKv, setKv } from "./kv";

// Practice tools from the PSUT TLE bot, on the web: ;gimme, ;upsolve, ;retry.

export { DIVISIONS, type DivisionId };

/** A Postgres text[] literal from a JS list (drizzle would otherwise expand it to a tuple). */
function textArray(list: string[]) {
  return sql`array[${sql.join(list.map((t) => sql`${t}`), sql`, `)}]::text[]`;
}

export type GimmeFilters = {
  from: number;
  to: number;
  tags: string[];
  ban: string[];
  div?: DivisionId;
  /** BY LETTER picks, like gitgud's (e.g. Div. 2 C or Div. 3 E): one of them at random, instead of `div`. */
  positions?: Position[];
  skip?: string;
};

/**
 * ;gimme — a random unsolved problem in the rating range, with all `tags`, none
 * of `ban`, optionally from one division or at one of the BY LETTER picks.
 * Newer problems first: a random one of the newest matches (by contest date).
 */
export async function gimme(userId: string, f: GimmeFilters) {
  if (f.positions?.length) return atRandomPosition(f.positions, (at) => gimmeWhere(userId, f, at));
  const div = DIVISIONS.find((d) => d.id === f.div);
  return gimmeWhere(userId, f, div ? sql`${contests.name} ~ ${div.re}` : undefined);
}

async function gimmeWhere(userId: string, f: GimmeFilters, where: SQL | undefined) {
  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, userId));
  const rows = await db
    .select({ key: problems.key, name: problems.name, rating: problems.rating, tags: problems.tags, contest: contests.name, startsAt: contests.startsAt })
    .from(problems)
    .innerJoin(contests, eq(contests.id, problems.contestId))
    .where(
      and(
        gte(problems.rating, f.from),
        lte(problems.rating, f.to),
        notInArray(problems.key, solved),
        f.skip ? sql`${problems.key} <> ${f.skip}` : undefined,
        f.tags.length ? sql`${problems.tags} @> ${textArray(f.tags)}` : undefined,
        f.ban.length ? sql`not (${problems.tags} && ${textArray(f.ban)})` : undefined,
        where,
        normalProblem,
      ),
    )
    .orderBy(desc(contests.startsAt))
    .limit(NEWEST_POOL);
  return pickRandom(rows);
}

/** ;upsolve — problems from rated contests you entered that you still haven't solved, easiest first. */
export async function upsolveList(userId: string, limit = 60) {
  const mine = db.select({ c: ratingChanges.contestId }).from(ratingChanges).where(eq(ratingChanges.userId, userId));
  const solved = db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, userId));
  return db
    .select({ key: problems.key, name: problems.name, rating: problems.rating, tags: problems.tags, contest: contests.name })
    .from(problems)
    .innerJoin(contests, eq(contests.id, problems.contestId))
    .where(and(inArray(problems.contestId, mine), notInArray(problems.key, solved), sql`${problems.rating} is not null`, normalProblem))
    .orderBy(problems.rating, sql`${contests.startsAt} desc`)
    .limit(limit);
}

/** ;retry — problems you submitted to recently but never got accepted (one Codeforces call). */
export async function retryList(userId: string, handle: string, limit = 15) {
  const subs = await cf.userStatus(handle, 1, 500);
  const ok = new Set(subs.filter((s) => s.verdict === "OK").map((s) => cf.problemKey(s.problem)));
  const tried = new Map<string, { key: string; name: string; rating: number | null; fails: number; last: number }>();
  for (const s of subs) {
    const key = cf.problemKey(s.problem);
    if (ok.has(key) || !s.problem.contestId || s.problem.contestId >= 100000) continue;
    if (s.verdict === "COMPILATION_ERROR" || s.verdict === "TESTING" || !s.verdict) continue;
    const t = tried.get(key) ?? { key, name: s.problem.name, rating: s.problem.rating ?? null, fails: 0, last: 0 };
    t.fails++;
    t.last = Math.max(t.last, s.creationTimeSeconds);
    tried.set(key, t);
  }
  // Also drop anything solved earlier than the last 500 submissions.
  const keys = [...tried.keys()];
  const solvedBefore = keys.length
    ? new Set(
        (await db.select({ k: solves.problemKey }).from(solves).where(and(eq(solves.userId, userId), inArray(solves.problemKey, keys)))).map((r) => r.k),
      )
    : new Set<string>();
  return [...tried.values()]
    .filter((t) => !solvedBefore.has(t.key))
    .sort((a, b) => (a.rating ?? 9999) - (b.rating ?? 9999) || b.last - a.last)
    .slice(0, limit);
}

export type RetryRow = Awaited<ReturnType<typeof retryList>>[number];

const RETRY_TTL_MS = 10 * 60_000;

/**
 * retryList, kept for 10 minutes per member (in kv): every Codeforces call
 * waits its turn in one queue, behind the sync too, so the Upsolve tab
 * shouldn't make a new one each visit. Problems solved since are dropped.
 */
export async function cachedRetryList(userId: string, handle: string) {
  const key = `retry:${userId}`;
  let rows: RetryRow[] | null = null;
  try {
    const cached = JSON.parse((await getKv(key)) ?? "null") as { at: number; handle: string; rows: RetryRow[] } | null;
    if (cached && cached.handle === handle && Date.now() - cached.at < RETRY_TTL_MS) rows = cached.rows;
  } catch {
    // A broken cache entry: fetch again.
  }
  if (!rows) {
    rows = await retryList(userId, handle);
    await setKv(key, JSON.stringify({ at: Date.now(), handle, rows }));
    return rows;
  }
  if (!rows.length) return rows;
  const solved = await db
    .select({ k: solves.problemKey })
    .from(solves)
    .where(and(eq(solves.userId, userId), inArray(solves.problemKey, rows.map((r) => r.key))));
  const done = new Set(solved.map((s) => s.k));
  return rows.filter((r) => !done.has(r.key));
}

let tagsCache: { at: number; tags: string[] } | null = null;

/** Tags seen in the problemset, most common first (for the filter pickers). Cached 10 min since problems sync daily. */
export async function allTags() {
  if (tagsCache && Date.now() - tagsCache.at < 10 * 60_000) return tagsCache.tags;
  const rows = await db.execute<{ tag: string; n: number }>(sql`
    select t as tag, count(*)::int as n from ${problems}, unnest(${problems.tags}) as t
    where t <> '*special' group by t order by n desc`);
  const tags = [...rows].map((r) => r.tag);
  tagsCache = { at: Date.now(), tags };
  return tags;
}
