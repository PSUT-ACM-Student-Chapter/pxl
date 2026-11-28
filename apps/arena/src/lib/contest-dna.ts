import "server-only";
import * as cf from "./cf";
import { computeDivisionStats, computeSubmissionDna, type ContestDna, type RatedRoundRow } from "./contest-dna-rules";
import { getKv, setKv } from "./kv";

const CACHE_TTL_MS = 6 * 3600_000; // 6 hours
const FAIL_TTL_MS = 2 * 60_000; // 2 minutes negative cache on CF error
const inflight = new Map<string, Promise<ContestDna["cf"]>>();

/**
 * Contest & Team DNA for `/u/[handle]?tab=contests`:
 * - Division breakdown & best rank are computed instantly from `history`.
 * - Solve speed, ICPC teams, teammates, upsolve rate, and verdict DNA come
 *   from one `cf.userStatus` call cached in `kv` for 6 hours (with in-flight
 *   deduplication and 2m negative caching).
 */
export async function contestDnaFor(handle: string, history: RatedRoundRow[]): Promise<ContestDna> {
  const { bestRank, roundsSummary, divisions } = computeDivisionStats(history);
  const lower = handle.toLowerCase();
  const key = `dna:${lower}`;
  const raw = await getKv(key);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { at: number; cf: ContestDna["cf"] };
      const ttl = parsed.cf ? CACHE_TTL_MS : FAIL_TTL_MS;
      if (Date.now() - parsed.at < ttl) {
        return { bestRank, roundsSummary, divisions, cf: parsed.cf };
      }
    } catch {
      // ignore corrupt cache
    }
  }

  let job = inflight.get(lower);
  if (!job) {
    job = (async () => {
      try {
        const subs = await cf.userStatus(handle);
        const cfData = computeSubmissionDna(handle, subs);
        await setKv(key, JSON.stringify({ at: Date.now(), cf: cfData }));
        return cfData;
      } catch {
        await setKv(key, JSON.stringify({ at: Date.now(), cf: null })).catch(() => {});
        return null;
      } finally {
        inflight.delete(lower);
      }
    })();
    inflight.set(lower, job);
  }

  return { bestRank, roundsSummary, divisions, cf: await job };
}
