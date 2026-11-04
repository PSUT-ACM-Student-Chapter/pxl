import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, solves } from "@/db";
import { currentUser } from "@/lib/auth";
import { ammanMidnight, dayKey } from "@/lib/scoring";

// GET /api/gifts — December's gift pile: the signed-in member's solves this
// month (Amman time), oldest first, for the falling gift boxes. Off outside
// December; admins can preview it any month with ?preview=1.
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user?.cfHandle) return Response.json({ active: false, gifts: [] });
  const today = dayKey(new Date());
  const december = today.slice(5, 7) === "12";
  const preview = user.isAdmin && new URL(request.url).searchParams.get("preview") === "1";
  if (!december && !preview) return Response.json({ active: false, gifts: [] });
  const month = today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const rows = await db
    .select({ key: solves.problemKey, name: solves.problemName, at: solves.solvedAt })
    .from(solves)
    .where(and(eq(solves.userId, user.id), gte(solves.solvedAt, ammanMidnight(`${month}-01`)), lt(solves.solvedAt, ammanMidnight(next))))
    .orderBy(asc(solves.solvedAt))
    .limit(400);
  return Response.json(
    { active: true, month, handle: user.cfHandle, gifts: rows.map((r) => ({ key: r.key, name: r.name ?? r.key.replace("-", ""), at: r.at.getTime() })) },
    { headers: { "cache-control": "private, no-store" } },
  );
}
