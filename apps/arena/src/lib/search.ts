import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { codeFiles, db, kv, problems, users } from "@/db";
import { visibleMember } from "./filters";
import { problemFromLink } from "./ide";

// The command palette (Ctrl/⌘+K): members, problems, and your own IDE files.

/** Escape LIKE wildcards in what the member typed. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function search(q: string, userId: string | null, { includeMembers = true } = {}) {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return { members: [], problems: [], files: [] };
  const key = problemFromLink(term);
  const [members, probs, files] = await Promise.all([
    includeMembers
      ? db
          .select({ handle: users.cfHandle, rating: users.cfRating })
          .from(users)
          .where(and(visibleMember, ilike(users.cfHandle, like(term))))
          .orderBy(sql`length(${users.cfHandle})`, desc(users.cfRating))
          .limit(6)
      : Promise.resolve([]),
    db
      .select({ key: problems.key, name: problems.name, rating: problems.rating })
      .from(problems)
      .where(key ? eq(problems.key, key) : or(ilike(problems.name, like(term)), ilike(problems.key, like(term.replace(/^(\d+)([A-Za-z]\d?)$/, "$1-$2")))))
      .orderBy(desc(problems.contestId))
      .limit(6),
    userId
      ? db
          .select({ id: codeFiles.id, title: codeFiles.title, language: codeFiles.language })
          .from(codeFiles)
          .where(and(eq(codeFiles.userId, userId), ilike(codeFiles.title, like(term))))
          .orderBy(desc(codeFiles.updatedAt))
          .limit(5)
      : Promise.resolve([]),
  ]);
  return { members: members as { handle: string; rating: number | null }[], problems: probs, files };
}

export type Player = { handle: string; name: string; rating: number | null; batch: number | null; discord: string | null };

/**
 * /u (FIND A PLAYER): visible members whose Codeforces handle, name or
 * Discord username contains `q`. Discord usernames come from the cache the
 * profile and the sync keep (kv discord:name:<id>).
 */
export async function findPlayers(q: string, limit = 30): Promise<Player[]> {
  const term = q.trim().replace(/^@/, "").slice(0, 60);
  if (term.length < 2) return [];
  const discord = sql<string | null>`(select (${kv.value})::json->>'name' from ${kv} where ${kv.key} = 'discord:name:' || ${users.discordId})`;
  const rows = await db
    .select({ handle: users.cfHandle, name: users.name, rating: users.cfRating, batch: users.batch, discord })
    .from(users)
    .where(and(visibleMember, or(ilike(users.cfHandle, like(term)), ilike(users.name, like(term)), sql`${discord} ilike ${like(term)}`)))
    .orderBy(sql`lower(${users.cfHandle}) = lower(${term}) desc`, desc(users.cfRating))
    .limit(limit);
  return rows.map((r) => ({ ...r, handle: r.handle! }));
}
