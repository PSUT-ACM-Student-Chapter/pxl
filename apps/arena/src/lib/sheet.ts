import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, problems, solves, users } from "@/db";
import { visibleMember, pickRandom } from "./filters";
import { SHEET_PROBLEMS, SHEET_RATINGS, TLE_SHEET, type TleSummary } from "./tle-sheet";

// The TLE CP-31 sheet, on the web: the PSUT TLE bot's ;tle (a random unsolved
// sheet problem at a rating) and ;tle_lb, plus progress from the solves the
// sync already records. Points come from GIT GUD: any sheet problem can be
// made a gitgud.

const ALL_KEYS = SHEET_PROBLEMS.map((p) => p.key);

export type SheetProblem = { key: string; name: string; rating: number; solved: boolean };

/** Lightweight per-rating CP-31 counts for one member (single query on solves, no problem names). */
export async function sheetSummary(userId: string): Promise<TleSummary> {
  const mine = await db
    .select({ key: solves.problemKey })
    .from(solves)
    .where(and(eq(solves.userId, userId), inArray(solves.problemKey, ALL_KEYS)));
  const solved = new Set(mine.map((s) => s.key));
  const levels = SHEET_RATINGS.map((rating) => {
    const list = TLE_SHEET[rating];
    return { rating, done: list.filter((key) => solved.has(key)).length, total: list.length };
  });
  return { levels, done: solved.size, total: ALL_KEYS.length };
}

/** The member's sheet: every problem with its name and whether they solved it, per rating. */
export async function sheetProgress(userId: string) {
  const [names, mine] = await Promise.all([
    db.select({ key: problems.key, name: problems.name }).from(problems).where(inArray(problems.key, ALL_KEYS)),
    db.select({ key: solves.problemKey }).from(solves).where(and(eq(solves.userId, userId), inArray(solves.problemKey, ALL_KEYS))),
  ]);
  const name = new Map(names.map((n) => [n.key, n.name]));
  const solved = new Set(mine.map((s) => s.key));
  const levels = SHEET_RATINGS.map((rating) => {
    const list: SheetProblem[] = TLE_SHEET[rating].map((key) => ({ key, rating, name: name.get(key) ?? key.replace("-", ""), solved: solved.has(key) }));
    return { rating, problems: list, done: list.filter((p) => p.solved).length };
  });
  return { levels, done: solved.size, total: ALL_KEYS.length };
}

/** The rating to open first: the lowest one the member hasn't finished, at or above their level when they have one. */
export function suggestedLevel(levels: { rating: number; done: number; problems: unknown[] }[], cfRating: number | null) {
  const open = levels.filter((l) => l.done < l.problems.length);
  if (!open.length) return levels.at(-1)!.rating;
  const floor = cfRating ? Math.floor(cfRating / 100) * 100 : 0;
  return (open.find((l) => l.rating >= floor) ?? open.at(-1)!).rating;
}

/** ;tle <rating> — a random unsolved sheet problem at one rating (or anywhere in [from, to]). */
export function sheetPick(levels: { rating: number; problems: SheetProblem[] }[], from: number, to = from, skip?: string) {
  return pickRandom(levels.filter((l) => l.rating >= from && l.rating <= to).flatMap((l) => l.problems.filter((p) => !p.solved && p.key !== skip)));
}

/** ;tle_lb — visible members by sheet problems solved (ties: whoever got there first). */
export async function sheetBoard(limit = 15) {
  return db
    .select({
      handle: users.cfHandle,
      rating: users.cfRating,
      solved: sql<number>`count(*)::int`,
      last: sql<Date>`max(${solves.solvedAt})`,
    })
    .from(solves)
    .innerJoin(users, eq(users.id, solves.userId))
    .where(and(visibleMember, inArray(solves.problemKey, ALL_KEYS)))
    .groupBy(users.id)
    .orderBy(desc(sql`count(*)`), sql`max(${solves.solvedAt})`)
    .limit(limit);
}
