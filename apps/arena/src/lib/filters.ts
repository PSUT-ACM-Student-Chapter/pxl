import "server-only";
import { randomInt } from "node:crypto";
import { and, eq, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { contests, problems, users } from "@/db";
import { DIVISIONS, type Position } from "./gitgud";

// Query conditions shared by many modules, so "who is public" and "which
// problems are fair game" are decided in exactly one place.

/** Members who chose to be seen, aren't banned and aren't ephemeral test accounts. */
export const notHidden = and(eq(users.hidden, false), eq(users.banned, false), isNull(users.testExpiresAt));

/** Members who may appear anywhere public: verified handle, not hidden, not banned, not a test account. */
export const visibleMember = and(isNotNull(users.cfHandle), notHidden);

/**
 * Newer problems first: gitguds, Gimme and the Daily Gud pick at random among
 * the NEWEST_POOL newest problems that match (Codeforces contest ids grow over
 * time), so picks are fresh but not the same for everyone at once.
 */
export const NEWEST_POOL = 25;

/** A random element of `rows` (null when empty). */
export function pickRandom<T>(rows: T[]): T | null {
  return rows.length ? rows[randomInt(rows.length)] : null;
}

/** Unbiased Fisher-Yates shuffle returning a new array. */
export function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Problems fit for quests, duels, dailies and practice: not interactive, not "*special" (joke/unusual rules),
 * and from a contest we keep (unrated rounds aren't in `contests`, see syncProblems).
 */
export const normalProblem = sql`not ('*special' = any(${problems.tags})) and not ('interactive' = any(${problems.tags})) and ${problems.contestId} in (select ${contests.id} from ${contests})`;

/**
 * BY LETTER: problems at one division + letter (e.g. Div. 2 D; "D" also covers
 * D1, the easy version, but not D2/D3: those can be far harder, so a gitgud
 * offers them as a switch instead, see versionsOf in quests.ts). Needs `contests` joined. A combined "Div. 1 + Div. 2" round's D is far
 * harder than a Div. 2 D: those rounds don't count as either.
 */
export function atPosition(p: Position) {
  const div = DIVISIONS.find((d) => d.id === p.div)!;
  return and(
    sql`${contests.name} ~ ${div.re}`,
    p.div === "div1" || p.div === "div2" ? sql`${contests.name} !~ ${"Div\\. ?1 ?\\+ ?Div\\. ?2"}` : undefined,
    sql`${problems.index} ~ ${`^${p.letter}1?$`}`,
  )!;
}

/**
 * BY LETTER with several picks ("Div. 2 C or Div. 3 E"): `pick` at one of them
 * at random, trying the others if it finds nothing. One pick at a time keeps
 * them equally likely, though Div. 2 rounds are far more common than Div. 4.
 */
export async function atRandomPosition<T>(picks: Position[], pick: (at: SQL) => Promise<T | null>) {
  for (const p of shuffle(picks)) {
    const found = await pick(atPosition(p));
    if (found) return found;
  }
  return null;
}
