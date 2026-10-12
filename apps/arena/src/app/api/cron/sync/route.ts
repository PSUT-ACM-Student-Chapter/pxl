import { pollAbandoned } from "@/lib/duels";
import { contestsState } from "@/lib/live";
import { pollStaleMinidivs } from "@/lib/minidiv";
import { safeEqual } from "@/lib/crypto";
import { syncAll } from "@/lib/sync";

export const maxDuration = 60;

// Called by Vercel Cron once a day (with ?daily=1) and by the free GitHub
// Actions schedule every 30 minutes. Both send `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });

  const daily = new URL(request.url).searchParams.get("daily") === "1";
  const report = await syncAll({ daily, budgetMs: 40_000 });
  await pollAbandoned().catch((e) => console.error("[cron] duel poll failed", e));
  // Mini Divs nobody is watching still need to start and finish.
  await pollStaleMinidivs().catch((e) => console.error("[cron] minidiv poll failed", e));
  // Keeps the LIVE badge current even when nobody opens /live.
  await contestsState().catch((e) => console.error("[cron] contest list failed", e));
  return Response.json(report);
}
