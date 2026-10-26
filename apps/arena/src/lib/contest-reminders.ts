// When the PXL bot posts about Codeforces and AtCoder rounds: once when a
// round is announced (Codeforces doesn't publish when registration opens, so
// "first seen" is the signal), the day before, and an hour before. Pure, so it
// can be tested; src/lib/discord.ts does the posting.

export type Round = { key: string; site: "Codeforces" | "AtCoder"; name: string; start: number; durationSec: number; url: string; registerUrl: string };
export type Stage = "new" | "day" | "hour";

const HOUR = 3600_000;
export const STAGES: Stage[] = ["new", "day", "hour"];

/** The stage a round is in right now (null once it has started). */
export function stageOf(r: Round, now: number): Stage | null {
  const left = r.start - now;
  if (left <= 0) return null;
  if (left <= 75 * 60_000) return "hour"; // the 1-hour reminder (a little slack for the scheduler)
  if (left <= 24 * HOUR) return "day";
  return "new";
}

/**
 * Posts that are due: one per stage and start time (Div. 1 and Div. 2 share
 * one). A round only gets its latest stage: a round first seen 20 hours ahead
 * gets the day-before post, not an announcement too. `done` holds
 * `${stage}:${key}` for posts already made.
 */
export function dueReminders(rounds: Round[], now: number, done: Set<string>) {
  const groups = new Map<string, { stage: Stage; start: number; rounds: Round[] }>();
  for (const r of rounds) {
    const stage = stageOf(r, now);
    if (!stage) continue;
    // Already posted this stage, or a later one.
    if (STAGES.slice(STAGES.indexOf(stage)).some((s) => done.has(`${s}:${r.key}`))) continue;
    const id = `${stage}:${r.start}`;
    const g = groups.get(id) ?? { stage, start: r.start, rounds: [] };
    g.rounds.push(r);
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => a.start - b.start);
}

/** The keys to remember after posting a stage: it and every earlier stage. */
export function doneKeys(stage: Stage, r: Round) {
  return STAGES.slice(0, STAGES.indexOf(stage) + 1).map((s) => `${s}:${r.key}`);
}

export function length(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h >= 24) return `${Math.round(h / 24)} days`;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}
