import { currentUser } from "@/lib/auth";
import { getTournamentView } from "@/lib/tournaments";

// Polled by LiveBracket.tsx so viewers see matches spawn, live duel scores,
// and bracket advancements without refreshing. Pure read — scheduled slots are
// triggered by the durable Vercel Workflow and cron.
export async function GET(_request: Request, ctx: RouteContext<"/api/tournaments/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "not found" }, { status: 404 });
  const viewer = await currentUser();
  const view = await getTournamentView(id, viewer);
  if (!view) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(view, { headers: { "cache-control": "no-store" } });
}
