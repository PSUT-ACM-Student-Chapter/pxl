import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { problems, users } from "@/db";

// Query conditions shared by many modules, so "who is public" and "which
// problems are fair game" are decided in exactly one place.

/** Members who chose to be seen and aren't banned (their handle may still be unverified). */
export const notHidden = and(eq(users.hidden, false), eq(users.banned, false));

/** Members who may appear anywhere public: verified handle, not hidden, not banned. */
export const visibleMember = and(isNotNull(users.cfHandle), notHidden);

/**
 * Newer problems first: gitguds, Gimme and the Daily Gud pick at random among
 * the NEWEST_POOL newest problems that match (Codeforces contest ids grow over
 * time), so picks are fresh but not the same for everyone at once.
 */
export const NEWEST_POOL = 25;

/** A random element of `rows` (null when empty). */
export function pickRandom<T>(rows: T[]): T | null {
  return rows.length ? rows[Math.floor(Math.random() * rows.length)] : null;
}

/** Problems fit for quests, duels, dailies and practice: not interactive, not "*special" (joke/unusual rules). */
export const normalProblem = sql`not ('*special' = any(${problems.tags})) and not ('interactive' = any(${problems.tags}))`;
