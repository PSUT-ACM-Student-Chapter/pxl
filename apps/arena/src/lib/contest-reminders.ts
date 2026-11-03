// What the PXL bot posts about Codeforces and AtCoder rounds: an announcement
// when a round first appears (Codeforces doesn't publish when registration
// opens, so "first seen" is the signal), a morning digest of the rounds
// starting in the next 24 hours, and a post 1 hour before each round (a
// durable workflow sleeps until then: src/workflows/round-reminder.ts). Each
// round is also a Discord scheduled event members can mark "Interested".
// Pure, so it can be tested; src/lib/discord.ts does the posting.

export type Round = { key: string; site: "Codeforces" | "AtCoder"; name: string; start: number; durationSec: number; url: string; registerUrl: string };

const HOUR = 3600_000;
/** The digest goes out with the first job after this hour (Amman); the daily Vercel job runs at 04:00. */
export const DIGEST_HOUR = 3;

/** How long before a round the reminder goes out. */
export const REMIND_BEFORE = HOUR;

/**
 * What a round's reminder should do now: sleep until an hour before (the
 * round may have moved since it last looked), post, or stop (the round is
 * gone, or it's already started).
 */
export function reminderPlan(round: Round | undefined, now: number): { kind: "sleep"; until: number } | { kind: "post" } | { kind: "stop" } {
  if (!round || round.start <= now) return { kind: "stop" };
  const at = round.start - REMIND_BEFORE;
  // Within a couple of minutes counts as on time (the wake-up is never exact).
  return at - now > 2 * 60_000 ? { kind: "sleep", until: at } : { kind: "post" };
}

/** Rounds not announced yet, grouped by start time (Div. 1 and Div. 2 share a post). */
export function newRounds(rounds: Round[], now: number, announced: Set<string>) {
  const groups = new Map<number, Round[]>();
  for (const r of rounds) {
    if (r.start <= now || announced.has(r.key)) continue;
    groups.set(r.start, [...(groups.get(r.start) ?? []), r]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([start, list]) => ({ start, rounds: list }));
}

/**
 * The rounds the "today's rounds" digest lists: still to start and on today's
 * date in Amman, soonest first. (Not "the next 24 hours": the sync can run in
 * the evening, and tomorrow's rounds aren't today's.)
 */
export function todaysRounds(rounds: Round[], now: number) {
  const today = ammanClock(now).day;
  return rounds.filter((r) => r.start > now && ammanClock(r.start).day === today).sort((a, b) => a.start - b.start);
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
