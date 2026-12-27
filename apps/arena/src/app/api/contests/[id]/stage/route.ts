import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { loadContestStageData } from "@/lib/stage-mode";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const user = await currentUser();
  const data = await loadContestStageData(id, user);
  if (!data) {
    return NextResponse.json({ error: "Contest not found" }, { status: 404 });
  }
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
