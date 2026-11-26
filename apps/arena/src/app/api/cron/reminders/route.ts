import { safeEqual } from "@/lib/crypto";
import { checkRoundReminders } from "@/lib/discord";
import { processDueTournamentSlots } from "@/lib/tournaments";

export const dynamic = "force-dynamic";

// Lightweight 5-minute scheduler (replaces Vercel Workflow for 1-hour contest
// reminders and scheduled tournament slots). Hit by a Coolify scheduled task
// with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });

  const [checked] = await Promise.all([
    checkRoundReminders(),
    processDueTournamentSlots().catch((e) => console.error("[cron] tournaments failed", e)),
  ]);
  return Response.json({ ok: true, checked });
}
