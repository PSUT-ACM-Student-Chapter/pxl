import "server-only";
import { type AtCoderContest, parseUpcoming } from "./atcoder-parse";
import { getKv, setKv } from "./sync";

// AtCoder has no contest API (and the community one only lists contests after
// they start), so we read the "Upcoming Contests" table on atcoder.jp — at most
// once every 3 hours, falling back to the last good copy if AtCoder is down.

export type { AtCoderContest };

const URL_LIST = "https://atcoder.jp/contests/?lang=en";
const KEY = "atcoder:upcoming";
const FRESH_MS = 3 * 3600_000;

/** Upcoming AtCoder contests (cached; never throws). */
export async function atcoderUpcoming(): Promise<AtCoderContest[]> {
  const raw = await getKv(KEY);
  const cached = raw ? (JSON.parse(raw) as { at: number; list: AtCoderContest[] }) : null;
  const now = Date.now();
  if (cached && now - cached.at < FRESH_MS) return cached.list.filter((c) => c.start + c.durationSec * 1000 > now);
  try {
    const res = await fetch(URL_LIST, {
      headers: { "user-agent": "PXL Arena (PSUT ACM student chapter; contest reminders)" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`AtCoder returned ${res.status}`);
    const list = parseUpcoming(await res.text());
    if (list.length || !cached) await setKv(KEY, JSON.stringify({ at: now, list }));
    return (list.length ? list : (cached?.list ?? [])).filter((c) => c.start + c.durationSec * 1000 > now);
  } catch (e) {
    console.error("[atcoder] fetch failed", e);
    return (cached?.list ?? []).filter((c) => c.start + c.durationSec * 1000 > now);
  }
}
