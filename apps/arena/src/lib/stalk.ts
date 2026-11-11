import "server-only";
import { and, eq } from "drizzle-orm";
import { db, solves, users } from "@/db";
import * as cf from "./cf";
import { notHidden } from "./filters";

// TLE's ;stalk: what has someone solved? Members come from our database;
// any other Codeforces handle is fetched live (one API call). Used by /stalk
// and the PXL bot's /stalk.

export type Solve = { key: string; name: string; rating: number | null; tags: string[]; at: Date };
export type StalkSort = "recent" | "hardest";

export async function stalk(handle: string): Promise<{ handle: string; rating: number | null; member: boolean; solves: Solve[] } | { error: string }> {
  const [m] = await db.select().from(users).where(and(eq(users.cfHandleLower, handle.toLowerCase()), notHidden));
  if (m?.cfHandle) {
    // Private group problems (seen through the member's API key) are counted but never listed.
    const rows = await db.select().from(solves).where(and(eq(solves.userId, m.id), eq(solves.private, false)));
    return {
      handle: m.cfHandle,
      rating: m.cfRating,
      member: true,
      solves: rows.map((r) => ({ key: r.problemKey, name: r.problemName, rating: r.problemRating, tags: r.tags, at: r.solvedAt })),
    };
  }
  try {
    const [info] = await cf.userInfo([handle]);
    const subs = await cf.userStatus(info.handle);
    const first = new Map<string, Solve>();
    for (const s of subs.filter((x) => x.verdict === "OK" && x.problem.contestId).sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds)) {
      const key = cf.problemKey(s.problem);
      if (!first.has(key)) first.set(key, { key, name: s.problem.name, rating: s.problem.rating ?? null, tags: s.problem.tags ?? [], at: new Date(s.creationTimeSeconds * 1000) });
    }
    return { handle: info.handle, rating: info.rating ?? null, member: false, solves: [...first.values()] };
  } catch (e) {
    return { error: cf.missingHandle(e) ? `No Codeforces user called "${handle}".` : "Codeforces didn't answer. Try again in a minute." };
  }
}


/** Rating range and tag filters, then most recent or hardest first. */
export function filterSolves(list: Solve[], { sort, from = 0, to = 4000, tag = "" }: { sort: StalkSort; from?: number; to?: number; tag?: string }) {
  return list
    .filter((s) => (s.rating ?? 0) >= from && (s.rating ?? 0) <= to && (!tag || s.tags.includes(tag)))
    .sort((a, b) => (sort === "hardest" ? (b.rating ?? 0) - (a.rating ?? 0) || b.at.getTime() - a.at.getTime() : b.at.getTime() - a.at.getTime()));
}
