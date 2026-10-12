import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { refreshMember } from "@/lib/sync";

// Called by a profile page whose data is older than 5 minutes: fetch that
// member's newest Codeforces data. refreshMember itself refuses to run more
// than once per 5 minutes per member, so this can't be used to hammer Codeforces.
export const maxDuration = 60;

export async function POST(_request: Request, ctx: RouteContext<"/api/refresh/[handle]">) {
  const { handle } = await ctx.params;
  const [m] = await db.select({ id: users.id }).from(users).where(eq(users.cfHandleLower, decodeURIComponent(handle).toLowerCase()));
  if (!m) return Response.json({ updated: false }, { status: 404 });
  try {
    return Response.json({ updated: await refreshMember(m.id) });
  } catch (e) {
    console.error("[refresh] failed", e);
    return Response.json({ updated: false, error: "codeforces" }, { status: 502 });
  }
}
