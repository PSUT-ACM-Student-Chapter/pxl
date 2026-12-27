import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { getTournamentMatchPollState } from "@/lib/problem-vault";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string; matchId: string }> },
) {
  const { id, matchId } = await ctx.params;
  if (!UUID_RE.test(id) || !UUID_RE.test(matchId)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }
  const user = await currentUser();
  const state = await getTournamentMatchPollState(id, matchId, user);
  if (!state) {
    return NextResponse.json({ error: "Match not found" }, { status: 404 });
  }
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
