import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { problems, users } from "@/db";

// Query conditions shared by many modules, so "who is public" and "which
// problems are fair game" are decided in exactly one place.

/** Members who may appear anywhere public: verified handle, not hidden, not banned. */
export const visibleMember = and(isNotNull(users.cfHandle), eq(users.hidden, false), eq(users.banned, false));

/** Problems fit for quests, duels, dailies and practice: not interactive, not "*special" (joke/unusual rules). */
export const normalProblem = sql`not ('*special' = any(${problems.tags})) and not ('interactive' = any(${problems.tags}))`;
