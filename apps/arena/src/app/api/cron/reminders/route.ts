import { verifyCronBearerToken } from "@pxl/server/http";
import { checkHiitDiscordDrops, checkRoundReminders } from "@/lib/discord";
import { syncClosedFormsArenaTeams } from "@/lib/form-auto-teams-server";
import { isIcpcContestPriorityActive } from "@/lib/icpc";
import { getContestDayMode } from "@/lib/contest-lockdown";
import { syncDueIcpcContests } from "@/lib/ide-contest";
import { getArenaRuntimeProfile } from "@/lib/lan-profile";
import { policyForUser } from "@/lib/policy";
import { todoReminders } from "@/lib/todo";
import { processDueTournamentSlots } from "@/lib/tournaments";

export const dynamic = "force-dynamic";

// Lightweight 5-minute scheduler for 1-hour contest reminders, HIIT custom-time
// Discord drops, scheduled tournament slots, ICPC contest auto-start/end + IDE
// Contest Mode, auto-creating Arena Teams for closed forms, and To-do exam reminders.
// Hit by a Coolify scheduled task with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  if (!verifyCronBearerToken(request.headers.get("authorization"), process.env.CRON_SECRET, 16)) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Dedicated Judge Portal (isolated or colocated) & LAN profiles tick ICPC contest lifecycle only.
  const profile = getArenaRuntimeProfile();
  const isPortalReq = request.headers.get("x-pxl-portal") === "judge";
  if (profile !== "full" || isPortalReq) {
    await syncDueIcpcContests().catch((e) => console.error("[cron] icpc lifecycle failed", e));
    return Response.json({ ok: true, mode: isPortalReq ? "judge-portal" : profile });
  }

  // Unified Contest Day Mode (#730): keep ICPC auto-start/end ticking while skipping non-ICPC reminders.
  const dayMode = await getContestDayMode().catch(() => null);
  if (dayMode?.enabled && dayMode.pauseCrons) {
    await syncDueIcpcContests().catch((e) => console.error("[cron] icpc lifecycle failed", e));
    return Response.json({ ok: true, skipped: "contest_day_mode" });
  }

  // Contest Priority Mode: keep ICPC lifecycle ticking while deferring non-contest DB queries.
  if (await isIcpcContestPriorityActive().catch(() => false)) {
    await syncDueIcpcContests().catch((e) => console.error("[cron] icpc lifecycle failed", e));
    return Response.json({ ok: true, deferred: "icpc_contest_priority" });
  }

  const [checked] = await Promise.all([
    checkRoundReminders(),
    checkHiitDiscordDrops().catch((e) => console.error("[cron] hiit discord drops failed", e)),
    processDueTournamentSlots().catch((e) => console.error("[cron] tournaments failed", e)),
    syncDueIcpcContests().catch((e) => console.error("[cron] icpc lifecycle failed", e)),
    syncClosedFormsArenaTeams().catch((e) => console.error("[cron] form auto-teams failed", e)),
    todoReminders(new Date(), async (u) => (await policyForUser(u)).feature("todo").visible).catch((e) => console.error("[cron] todo reminders failed", e)),
  ]);
  return Response.json({ ok: true, checked });
}
