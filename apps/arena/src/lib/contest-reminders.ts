// What the PXL bot posts about Codeforces and AtCoder rounds: an announcement
// when a round first appears (Codeforces doesn't publish when registration
// opens, so "first seen" is the signal), and a morning digest of the rounds
// starting in the next 24 hours. The 1-hour nudge comes from Discord itself:
// each round is also a Discord scheduled event members can mark "Interested".
// Pure, so it can be tested; src/lib/discord.ts does the posting.

export type Round = { key: string; site: "Codeforces" | "AtCoder"; name: string; start: number; durationSec: number; url: string; registerUrl: string };

const HOUR = 3600_000;
/** The digest goes out with the first job after this hour (Amman); the daily Vercel job runs at 04:00. */
export const DIGEST_HOUR = 3;

/** Rounds not announced yet, grouped by start time (Div. 1 and Div. 2 share a post). */
export function newRounds(rounds: Round[], now: number, announced: Set<string>) {
  const groups = new Map<number, Round[]>();
  for (const r of rounds) {
    if (r.start <= now || announced.has(r.key)) continue;
    groups.set(r.start, [...(groups.get(r.start) ?? []), r]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([start, list]) => ({ start, rounds: list }));
}

/** The rounds the morning digest lists: starting within the next 24 hours, soonest first. */
export function todaysRounds(rounds: Round[], now: number) {
  return rounds.filter((r) => r.start > now && r.start - now <= 24 * HOUR).sort((a, b) => a.start - b.start);
}

/** The Amman day and hour (for "one digest per day, in the morning"). */
export function ammanClock(now: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

export function length(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h >= 24) return `${Math.round(h / 24)} days`;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

/** A Discord scheduled event for a round (external, shown in the server's Events list). */
export function roundEvent(r: Round) {
  return {
    name: r.name.slice(0, 100),
    privacy_level: 2, // the server only
    entity_type: 3, // external (a link, not a voice channel)
    scheduled_start_time: new Date(r.start).toISOString(),
    scheduled_end_time: new Date(r.start + Math.max(r.durationSec, 60) * 1000).toISOString(),
    entity_metadata: { location: r.url.slice(0, 100) },
    description: `${r.site} round · ${length(r.durationSec)}. Register: ${r.registerUrl}\nMark "Interested" and Discord reminds you when it starts.`.slice(0, 1000),
  };
}
