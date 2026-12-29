import { currentUser } from "@/lib/auth";
import { duelView, pollDuel } from "@/lib/duels";

// The live duel view polls this every few seconds. Each call may (at most once
// per ~6 s per duel, whoever asks) fetch the players' latest Codeforces submissions.
export async function GET(_request: Request, ctx: RouteContext<"/api/duels/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "not found" }, { status: 404 });
  const viewer = await currentUser();
  if (!viewer) return Response.json({ error: "sign in" }, { status: 401 });
  try {
    await pollDuel(id);
  } catch (e) {
    console.error("[duels] poll failed", e);
  }
  const view = await duelView(id, viewer.id);
  if (!view) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(view, { headers: { "cache-control": "no-store" } });
}
