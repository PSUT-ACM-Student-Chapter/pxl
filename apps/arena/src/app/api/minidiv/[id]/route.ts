import { currentUser } from "@/lib/auth";
import { minidivView, pollMinidiv } from "@/lib/minidiv";

// The live Mini Div page polls this every few seconds; each call may advance
// the poller (a few players at a time, at most every ~5 s per round).
export async function GET(_request: Request, ctx: RouteContext<"/api/minidiv/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "not found" }, { status: 404 });
  const user = await currentUser();
  let preloaded = null;
  try {
    preloaded = await pollMinidiv(id);
  } catch (e) {
    console.error("[minidiv] poll failed", e);
  }
  const view = await minidivView(id, user?.id, preloaded);
  if (!view) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(view, { headers: { "cache-control": "no-store" } });
}
