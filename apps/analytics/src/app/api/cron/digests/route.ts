import { NextResponse } from "next/server";
import { runScheduledDigests } from "@/lib/digests";
import { verifyCronBearerToken } from "@/lib/digests-core";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/cron/digests
 * Triggered hourly by Coolify Scheduled Task with `Authorization: Bearer <CRON_SECRET>`.
 * Sends weekly Discord embeds only for dashboards whose UTC day+hour match and haven't sent within 20h.
 */
export async function POST(request: Request) {
  const ok = verifyCronBearerToken(request.headers.get("authorization"), process.env.CRON_SECRET);
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const summary = await runScheduledDigests(new Date());
  return NextResponse.json({ ok: true, ...summary }, { headers: NO_STORE });
}
