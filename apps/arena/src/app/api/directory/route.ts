import { desc } from "drizzle-orm";
import { db, users } from "@/db";
import { cached } from "@/lib/cache";
import { visibleMember } from "@/lib/filters";

const loadDirectory = cached(
  async () => {
    const rows = await db
      .select({
        handle: users.cfHandle,
        name: users.name,
        rating: users.cfRating,
        batch: users.batch,
      })
      .from(users)
      .where(visibleMember)
      .orderBy(desc(users.cfRating));
    return rows.map((r) => ({ handle: r.handle!, name: r.name, rating: r.rating, batch: r.batch }));
  },
  ["arena:directory"],
  { revalidate: 300, tags: ["sync", "boards"] },
);

/** Compact public member list for client-side search (CommandPalette & Find a Player). */
export async function GET() {
  const rows = await loadDirectory();
  return Response.json(rows, {
    headers: { "cache-control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600" },
  });
}
