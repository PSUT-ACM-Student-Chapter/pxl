import { blockDms, blockStartDms, renewalDms, ruleDms } from "@/lib/coaching";
import { sessionChecks } from "@/lib/coach-sessions";
import { discordTick, postRatedRound, warmDiscordNames } from "@/lib/discord";
import { pollAbandoned } from "@/lib/duels";
import { contestsState, sweepFinishedRounds } from "@/lib/live";
import { pollStaleMinidivs } from "@/lib/minidiv";
import { notifyDailyDrops } from "@/lib/notify";
import { runReminderAutomations } from "@/lib/reminders";
import { verifyCronBearerToken } from "@pxl/server/http";
import { newRatedRounds } from "@/lib/rated-rounds";
import { backfillCoachSubmissions, syncAll } from "@/lib/sync";
import { purgeExpiredArenaTrash } from "@/lib/arena-trash-server";
import { syncClosedFormsArenaTeams } from "@/lib/form-auto-teams-server";
import { purgeExpiredTrashedForms } from "@/lib/forms";
import { purgeExpiredTestAccounts } from "@/lib/test-accounts";
import { processDueTournamentSlots } from "@/lib/tournaments";
import { archiveExpiredContestSessions } from "@/lib/ide-contest";
import { autoSyncActiveWrapped } from "@/lib/wrapped";
import { isIcpcContestPriorityActive } from "@/lib/icpc";
import { getContestDayMode } from "@/lib/contest-lockdown";
import { syncJudgeAccessBestEffort } from "@/lib/judge-access";
import { getArenaRuntimeProfile } from "@/lib/lan-profile";

export const maxDuration = 120;

// Called by Coolify Scheduled Tasks every 30 minutes (light) and daily at 01:00 UTC
// (with ?daily=1). Sends `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  if (!verifyCronBearerToken(request.headers.get("authorization"), process.env.CRON_SECRET, 16)) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Dedicated Judge Portal & LAN profiles skip community syncs completely.
  const profile = getArenaRuntimeProfile();
  if (profile !== "full") {
    return Response.json({ ok: true, skipped: profile });
  }

  // Unified Contest Day Mode (#730): skip all non-ICPC syncs immediately.
  const dayMode = await getContestDayMode().catch(() => null);
  if (dayMode?.enabled && dayMode.pauseCrons) {
    return Response.json({ ok: true, skipped: "contest_day_mode" });
  }

  // Contest Priority Mode: defer heavy background syncs while an ICPC contest is live.
  if (await isIcpcContestPriorityActive().catch(() => false)) {
    return Response.json({ ok: true, deferred: "icpc_contest_priority" });
  }

  const started = Date.now();
  const daily = new URL(request.url).searchParams.get("daily") === "1";
  await purgeExpiredTestAccounts().catch((e) => console.error("[cron] test account cleanup failed", e));
  await archiveExpiredContestSessions().catch((e) => console.error("[cron] ide contest archival failed", e));
  await purgeExpiredTrashedForms().catch((e) => console.error("[cron] form trash cleanup failed", e));
  await purgeExpiredArenaTrash().catch((e) => console.error("[cron] arena trash cleanup failed", e));
  await syncJudgeAccessBestEffort().catch((e) => console.error("[cron] judge access sync failed", e));
  const report = await syncAll({ daily, budgetMs: 40_000 });
  // Independent sync follow-ups run concurrently (CF calls still serialize through the shared 2 s queue).
  await Promise.allSettled([
    // New coaching pairs nobody opened yet: their trainee's history (two per run, one call each).
    backfillCoachSubmissions({ until: started + 60_000 }).catch((e) => console.error("[cron] coaching backfill failed", e)),
    pollAbandoned().catch((e) => console.error("[cron] duel poll failed", e)),
    // Mini Divs nobody is watching still need to start and finish.
    pollStaleMinidivs().catch((e) => console.error("[cron] minidiv poll failed", e)),
    // Safety net for scheduled tournament registration closes and match slot spawns.
    processDueTournamentSlots().catch((e) => console.error("[cron] tournaments failed", e)),
    // Safety net for forms configured to auto-create Arena Teams on close.
    syncClosedFormsArenaTeams().catch((e) => console.error("[cron] form auto-teams failed", e)),
    // Keeps the LIVE badge current even when nobody opens /live, then fills in anyone /live missed.
    contestsState()
      .catch((e) => console.error("[cron] contest list failed", e))
      .then(() => sweepFinishedRounds().catch((e) => console.error("[cron] live sweep failed", e))),
    // A round's ratings came out: fill in every member, post the rank-ups.
    newRatedRounds(postRatedRound).catch((e) => console.error("[cron] rated rounds failed", e)),
    // Discord usernames for FIND A PLAYER (a few per run).
    warmDiscordNames().catch((e) => console.error("[cron] discord names failed", e)),
    // Active PXL Rewind editions: keep new Arena members synced & Club Wrapped fresh automatically.
    autoSyncActiveWrapped({ maxHandles: 4, until: started + 90_000 }).catch((e) => console.error("[cron] wrapped auto-sync failed", e)),
  ]);
  // Post new Daily Gud drops, first bloods, winners, duels and Mini Divs to Discord, plus coaching DMs & study checks.
  await Promise.allSettled([
    discordTick().catch((e) => console.error("[cron] discord failed", e)),
    notifyDailyDrops().catch((e) => console.error("[cron] daily drops notify failed", e)),
    runReminderAutomations().catch((e) => console.error("[cron] reminder automations failed", e)),
    // DM coaching pairs from last semester that the KEEP/END question is waiting (once per semester).
    renewalDms().catch((e) => console.error("[cron] coaching DMs failed", e)),
    blockStartDms().catch((e) => console.error("[cron] block start DMs failed", e)),
    blockDms().catch((e) => console.error("[cron] block DMs failed", e)),
    ruleDms().catch((e) => console.error("[cron] rule DMs failed", e)),
    // Study sessions: stop on a solve, ask "still there?" at 4 h, stop when unanswered (after the sync, so solves are in).
    sessionChecks().catch((e) => console.error("[cron] study sessions failed", e)),
  ]);
  return Response.json(report);
}
