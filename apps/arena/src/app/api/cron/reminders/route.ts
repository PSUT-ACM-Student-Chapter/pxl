import { safeEqual } from "@/lib/crypto";
import { checkRoundReminders } from "@/lib/discord";

export const dynamic = "force-dynamic";

// Lightweight 1-hour contest reminder check (replaces Vercel Workflow).
// Hit every 5 minutes by a Coolify scheduled task with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });

  const checked = await checkRoundReminders();
  return Response.json({ ok: true, checked });
}
