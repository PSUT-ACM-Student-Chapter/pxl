import { blockDms, renewalDms, ruleDms } from "@/lib/coaching";
import { sessionChecks } from "@/lib/coach-sessions";
import { discordTick, postRatedRound, warmDiscordNames } from "@/lib/discord";
import { pollAbandoned } from "@/lib/duels";
import { contestsState, sweepFinishedRounds } from "@/lib/live";
import { pollStaleMinidivs } from "@/lib/minidiv";
import { safeEqual } from "@/lib/crypto";
import { newRatedRounds } from "@/lib/rated-rounds";
import { backfillCoachSubmissions, syncAll } from "@/lib/sync";
import { processDueTournamentSlots } from "@/lib/tournaments";

export const maxDuration = 120;

// Called by Vercel Cron once a day (with ?daily=1) and by the free GitHub
// Actions schedule every 30 minutes. Both send `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });

  const started = Date.now();
  const daily = new URL(request.url).searchParams.get("daily") === "1";
  const report = await syncAll({ daily, budgetMs: 40_000 });
  // New coaching pairs nobody opened yet: their trainee's history (two per run, one call each).
  await backfillCoachSubmissions({ until: started + 60_000 }).catch((e) => console.error("[cron] coaching backfill failed", e));
  await pollAbandoned().catch((e) => console.error("[cron] duel poll failed", e));
  // Mini Divs nobody is watching still need to start and finish.
  await pollStaleMinidivs().catch((e) => console.error("[cron] minidiv poll failed", e));
  // Safety net for scheduled tournament registration closes and match slot spawns.
  await processDueTournamentSlots().catch((e) => console.error("[cron] tournaments failed", e));
  // Keeps the LIVE badge current even when nobody opens /live.
  await contestsState().catch((e) => console.error("[cron] contest list failed", e));
  // Fill in anyone /live missed during the last round.
  await sweepFinishedRounds().catch((e) => console.error("[cron] live sweep failed", e));
  // A round's ratings came out: fill in every member, post the rank-ups.
  await newRatedRounds(postRatedRound).catch((e) => console.error("[cron] rated rounds failed", e));
  // Post new Daily Gud drops, first bloods, winners, duels and Mini Divs to Discord.
  await discordTick().catch((e) => console.error("[cron] discord failed", e));
  // DM coaching pairs from last semester that the KEEP/END question is waiting (once per semester).
  await renewalDms().catch((e) => console.error("[cron] coaching DMs failed", e));
  await blockDms().catch((e) => console.error("[cron] block DMs failed", e));
  await ruleDms().catch((e) => console.error("[cron] rule DMs failed", e));
  // Study sessions: stop on a solve, ask "still there?" at 4 h, stop when unanswered (after the sync, so solves are in).
  await sessionChecks().catch((e) => console.error("[cron] study sessions failed", e));
  // Discord usernames for FIND A PLAYER (a few per run).
  await warmDiscordNames().catch((e) => console.error("[cron] discord names failed", e));
  return Response.json(report);
}
