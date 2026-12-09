import "server-only";
import { after } from "next/server";
import { getContestFilter } from "./admin";
import { type AtCoderContest, isMainRound, parseUpcoming } from "./atcoder-parse";
import { bustTag, cached } from "./cache";
import { isContestHidden } from "./contest-filter";
import { getKv, setKv, tryLock, unlock } from "./kv";

// AtCoder has no contest API (and the community one only lists contests after
// they start), so we read the "Upcoming Contests" table on atcoder.jp — at most
// once every 3 hours, falling back to the last good copy if AtCoder is down.

export type { AtCoderContest };

const URL_LIST = "https://atcoder.jp/contests/?lang=en";
const KEY = "atcoder:upcoming";
const FRESH_MS = 3 * 3600_000;

type AtCoderCache = { at: number; list: AtCoderContest[] };

const loadAtcoderCache = cached(
  async (): Promise<AtCoderCache | null> => {
    const raw = await getKv(KEY);
    return raw ? (JSON.parse(raw) as AtCoderCache) : null;
  },
  ["arena:atcoder"],
  { revalidate: 300, tags: ["atcoder"] },
);

async function fetchAndStoreAtcoder(existing: AtCoderCache | null, now: number): Promise<AtCoderContest[]> {
  try {
    const res = await fetch(URL_LIST, {
      headers: { "user-agent": "PXL Arena (PSUT ACM student chapter; contest reminders)" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`AtCoder returned ${res.status}`);
    const list = parseUpcoming(await res.text());
    if (list.length || !existing) {
      await setKv(KEY, JSON.stringify({ at: now, list }));
      bustTag("atcoder");
    }
    return list.length ? list : (existing?.list ?? []);
  } catch (e) {
    console.error("[atcoder] fetch failed", e);
    return existing?.list ?? [];
  }
}

/** Upcoming AtCoder contests (cached; never throws). */
export async function atcoderUpcoming(opts?: { backgroundRefresh?: boolean; includeHidden?: boolean }): Promise<AtCoderContest[]> {
  const [existing, filter] = await Promise.all([loadAtcoderCache(), opts?.includeHidden ? null : getContestFilter()]);
  const now = Date.now();
  const keep = (list: AtCoderContest[]) =>
    list.filter(
      (c) =>
        isMainRound(c) &&
        c.start + c.durationSec * 1000 > now &&
        (!filter || !isContestHidden({ key: `ac:${c.id}`, name: c.name, durationSec: c.durationSec }, filter)),
    );

  if (existing && now - existing.at < FRESH_MS) return keep(existing.list);
  if (opts?.backgroundRefresh && existing) {
    try {
      after(async () => {
        if (!(await tryLock("atcoder:refresh", 30_000))) return;
        try {
          await fetchAndStoreAtcoder(existing, Date.now());
        } finally {
          await unlock("atcoder:refresh");
        }
      });
    } catch {
      // Outside a Next.js request context — serve cached as-is.
    }
    return keep(existing.list);
  }
  const list = await fetchAndStoreAtcoder(existing, now);
  return keep(list);
}
