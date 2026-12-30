import "server-only";
import { and, eq } from "drizzle-orm";
import { db, problemTries, solves, users } from "@/db";
import * as cf from "./cf";
import { resolveUserByHandle } from "./cf-handles";
import { getKv, setKv } from "./kv";
import { isFreeVerdict } from "./scoring";

// TLE's ;stalk: what has someone solved? Members come from our database;
// any other Codeforces handle is fetched live (one API call, cached 15m).

export type Solve = {
  key: string;
  name: string;
  rating: number | null;
  tags: string[];
  at: Date;
  /** Rejected attempts before the first AC (null when try history isn't tracked). */
  wrong: number | null;
};
export type StalkSort = "recent" | "hardest";

type StalkResult = { handle: string; rating: number | null; member: boolean; solves: Solve[] } | { error: string };

const EXT_CACHE_MS = 15 * 60_000;
const inflight = new Map<string, Promise<StalkResult>>();

/** Direct DB fetch of a registered member's public solves + wrong-try counts (no extra users lookup, works for hidden self-view). */
export async function memberSolvesWithTries(userId: string): Promise<Solve[]> {
  const [rows, tries] = await Promise.all([
    db.select().from(solves).where(and(eq(solves.userId, userId), eq(solves.private, false))),
    db.select({ key: problemTries.problemKey, wrong: problemTries.wrong }).from(problemTries).where(eq(problemTries.userId, userId)),
  ]);
  const wrongByKey = new Map(tries.map((t) => [t.key, t.wrong]));
  const hasTryData = wrongByKey.size > 0;
  return rows.map((r) => ({
    key: r.problemKey,
    name: r.problemName,
    rating: r.problemRating,
    tags: r.tags,
    at: r.solvedAt,
    wrong: hasTryData ? (wrongByKey.get(r.problemKey) ?? 0) : null,
  }));
}

export async function stalk(handle: string): Promise<StalkResult> {
  const trimmed = handle.trim();
  const lower = trimmed.toLowerCase();
  if (!lower) return { error: `No Codeforces user called "${handle}".` };
  const found = await resolveUserByHandle(lower);
  if (found && !found.user.testExpiresAt) {
    if (found.user.banned || found.user.hidden) {
      return { error: `No Codeforces user called "${trimmed}".` };
    }
    return {
      handle: found.user.cfHandle,
      rating: found.user.cfRating,
      member: true,
      solves: await memberSolvesWithTries(found.user.id),
    };
  }

  // External Codeforces handle: check 15m kv cache + dedupe concurrent requests.
  const cacheKey = `stalk:ext:${lower}`;
  const raw = await getKv(cacheKey);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { at: number; handle: string; rating: number | null; solves: (Omit<Solve, "at"> & { at: number })[] };
      if (Date.now() - parsed.at < EXT_CACHE_MS) {
        return {
          handle: parsed.handle,
          rating: parsed.rating,
          member: false,
          solves: parsed.solves.map((s) => ({ ...s, at: new Date(s.at) })),
        };
      }
    } catch {
      // ignore corrupt cache
    }
  }

  const pending = inflight.get(lower);
  if (pending) return pending;

  const job: Promise<StalkResult> = (async () => {
    try {
      const [info] = await cf.userInfo([trimmed], { checkHistoricHandles: false });
      const [existing] = await db
        .select({ hidden: users.hidden, banned: users.banned })
        .from(users)
        .where(eq(users.cfHandleLower, info.handle.toLowerCase()))
        .limit(1);
      if (existing && (existing.hidden || existing.banned)) {
        return { error: `No Codeforces user called "${trimmed}".` };
      }
      const subs = await cf.userStatus(info.handle);
      const ordered = [...subs].filter((x) => x.problem.contestId).sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds);
      const first = new Map<string, Solve>();
      const wrongBefore = new Map<string, number>();
      for (const s of ordered) {
        const key = cf.problemKey(s.problem);
        if (first.has(key)) continue;
        if (s.verdict === "OK") {
          first.set(key, {
            key,
            name: s.problem.name,
            rating: s.problem.rating ?? null,
            tags: s.problem.tags ?? [],
            at: new Date(s.creationTimeSeconds * 1000),
            wrong: wrongBefore.get(key) ?? 0,
          });
        } else if (s.verdict && !isFreeVerdict(s.verdict)) {
          wrongBefore.set(key, (wrongBefore.get(key) ?? 0) + 1);
        }
      }
      const list = [...first.values()];
      await setKv(
        cacheKey,
        JSON.stringify({
          at: Date.now(),
          handle: info.handle,
          rating: info.rating ?? null,
          solves: list.map((s) => ({ ...s, at: s.at.getTime() })),
        }),
      );
      return { handle: info.handle, rating: info.rating ?? null, member: false, solves: list };
    } catch (e) {
      return { error: cf.missingHandle(e) ? `No Codeforces user called "${handle}".` : "Codeforces didn't answer. Try again in a minute." };
    } finally {
      inflight.delete(lower);
    }
  })();

  inflight.set(lower, job);
  return job;
}

/** Rating range and tag filters, then most recent or hardest first. */
export function filterSolves(list: Solve[], { sort, from = 0, to = 4000, tag = "" }: { sort: StalkSort; from?: number; to?: number; tag?: string }) {
  return list
    .filter((s) => (s.rating ?? 0) >= from && (s.rating ?? 0) <= to && (!tag || s.tags.includes(tag)))
    .sort((a, b) => (sort === "hardest" ? (b.rating ?? 0) - (a.rating ?? 0) || b.at.getTime() - a.at.getTime() : b.at.getTime() - a.at.getTime()));
}
