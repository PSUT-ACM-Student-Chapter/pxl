import { safeEqual } from "@/lib/crypto";
import { discordTick } from "@/lib/discord";
import { contestsState } from "@/lib/live";
import { setKv } from "@/lib/sync";

export const maxDuration = 30;

// GET /api/cron/tick — the light, frequent heartbeat for the PXL bot: contest
// reminders (1 hour before must be on time), the Daily Gud drop right after
// midnight, first bloods. Meant for a free external scheduler every 5-10
// minutes (GitHub's schedule is too irregular for this). Accepts
// `Authorization: Bearer $TICK_SECRET` (a secret only for this endpoint, safe
// to give the scheduler) or the main CRON_SECRET.
export async function GET(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const ok = [process.env.TICK_SECRET, process.env.CRON_SECRET].some((s) => s && safeEqual(auth, `Bearer ${s}`));
  if (!ok) return new Response("Unauthorized", { status: 401 });
  await setKv("cron:tick-at", String(Date.now()));
  await contestsState().catch((e) => console.error("[tick] contest list failed", e));
  await discordTick().catch((e) => console.error("[tick] discord failed", e));
  return Response.json({ ok: true });
}
