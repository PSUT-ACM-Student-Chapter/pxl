import "server-only";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { codeFiles, db, problems, users } from "@/db";
import { visibleMember } from "./filters";
import { problemFromLink } from "./ide";

// The command palette (Ctrl/⌘+K): members, problems, and your own IDE files.

/** Escape LIKE wildcards in what the member typed. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function search(q: string, userId: string | null) {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return { members: [], problems: [], files: [] };
  const key = problemFromLink(term);
  const [members, probs, files] = await Promise.all([
    db
      .select({ handle: users.cfHandle, rating: users.cfRating })
      .from(users)
      .where(and(visibleMember, ilike(users.cfHandle, like(term))))
      .orderBy(sql`length(${users.cfHandle})`, desc(users.cfRating))
      .limit(6),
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
