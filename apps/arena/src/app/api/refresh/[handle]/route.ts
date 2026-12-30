import { and, eq } from "drizzle-orm";
import { db, users } from "@/db";
import { currentUser } from "@/lib/auth";
import { findMemberByHandleAlias } from "@/lib/cf-handles";
import { refreshAge } from "@/lib/coaching";
import { sameOrigin } from "@/lib/origin";
import { tryLock, unlock } from "@/lib/kv";
import { backfillCoachSubmissions, refreshMember } from "@/lib/sync";

// Called by a profile page whose data is older than 5 minutes: fetch that
// member's newest Codeforces data. refreshMember refuses to run more than once
// per 5 minutes per member (a minute with ?soon=1, the coaching tracker's CHECK
// NOW, for that member and their coach only), and the lock stops a burst of
// parallel requests from all passing that check at once, so this can't be used
// to hammer Codeforces.
export const maxDuration = 60;

export async function POST(request: Request, ctx: RouteContext<"/api/refresh/[handle]">) {
  if (!sameOrigin(request)) return Response.json({ updated: false }, { status: 403 });
  const { handle } = await ctx.params;
  let decoded: string;
  try {
    decoded = decodeURIComponent(handle);
  } catch {
    return Response.json({ updated: false }, { status: 404 });
  }
  let [m] = await db
    .select({ id: users.id, hidden: users.hidden })
    .from(users)
    .where(and(eq(users.cfHandleLower, decoded.toLowerCase()), eq(users.banned, false)));
  if (!m) {
    const alias = await findMemberByHandleAlias(decoded);
    if (alias && !alias.banned) {
      m = { id: alias.id, hidden: alias.hidden };
    }
  }
  const soon = new URL(request.url).searchParams.get("soon") === "1";
  const me = m?.hidden || soon ? await currentUser() : null;
  // Hidden members look exactly like non-members to everyone but themselves.
  if (!m || (m.hidden && me?.id !== m.id)) return Response.json({ updated: false }, { status: 404 });
  // Someone else's refresh of this member is running: the caller re-renders once it's likely done.
  if (!(await tryLock(`refresh:${m.id}`, 60_000))) return Response.json({ updated: false, busy: true });
  try {
    const updated = await refreshMember(m.id, soon ? await refreshAge(me, m.id) : undefined);
    // A new coaching pair's trainee: their whole history, once (one more Codeforces call).
    const filled = await backfillCoachSubmissions({ traineeId: m.id });
    return Response.json({ updated: updated || filled > 0 });
  } catch (e) {
    console.error("[refresh] failed", e);
    return Response.json({ updated: false, error: "codeforces" }, { status: 502 });
  } finally {
    await unlock(`refresh:${m.id}`);
  }
}
