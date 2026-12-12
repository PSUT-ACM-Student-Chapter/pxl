import { and, count, eq, gt } from "drizzle-orm";
import { db, icpcBalloons, icpcClarificationClaims, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { listRealJudgehosts } from "@/lib/icpc-health";
import { evaluateDomjudgeOpsAlerts } from "@/lib/icpc-ops-alerts";
import { notifyIcpcStaffDomjudgeAlert } from "@/lib/icpc-staff-notify";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  if (contest.status === "running") {
    await syncBalloonsFromDomjudge(contest.id).catch(() => {});
  }

  const nowMs = Date.now();
  const onlineCutoff = new Date(nowMs - 3 * 60_000);

  const [balloonGroups, claimsRows, onlineRows] = await Promise.all([
    db
      .select({ status: icpcBalloons.status, n: count() })
      .from(icpcBalloons)
      .where(eq(icpcBalloons.contestId, contest.id))
      .groupBy(icpcBalloons.status),
    db
      .select({ clarificationId: icpcClarificationClaims.clarificationId })
      .from(icpcClarificationClaims)
      .where(eq(icpcClarificationClaims.contestId, contest.id)),
    db
      .select({ n: count() })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.contestId, contest.id), gt(icpcTeams.lastSeenAt, onlineCutoff))),
  ]);

  const countByStatus = new Map(balloonGroups.map((g) => [g.status, Number(g.n)]));
  const claimedClarIds = new Set(claimsRows.map((c) => c.clarificationId));
  const teamsOnlineCount = Number(onlineRows[0]?.n ?? 0);

  let unansweredClars = 0;
  let unclaimedClars = 0;
  let activeJudgehosts = 0;
  let totalJudgehosts = 0;
  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  let domjudgeOk = false;
  let clarsOk = false;
  let hostsOk = false;
  let telemetryError = false;

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  if (dj && djContestId) {
    const [hostsRes, clarsRes, subsRes, judgRes] = await Promise.allSettled([
      dj.getJudgehosts(2_500),
      dj.listClarificationsCached(djContestId, 3_000),
      contest.status === "running" ? dj.listSubmissionsCached(djContestId, 3_000) : Promise.resolve([]),
      contest.status === "running" ? dj.listJudgementsCached(djContestId, 3_000) : Promise.resolve([]),
    ]);

    if (hostsRes.status === "fulfilled") {
      domjudgeOk = true;
      hostsOk = true;
      const real = listRealJudgehosts(hostsRes.value, nowMs / 1000);
      activeJudgehosts = real.filter((h) => h.online).length;
      totalJudgehosts = real.length;
    } else {
      telemetryError = true;
    }

    if (clarsRes.status === "fulfilled") {
      domjudgeOk = true;
      clarsOk = true;
      const all = clarsRes.value;
      const repliedTo = new Set(all.filter((c) => c.from_team_id === null && c.reply_to_id).map((c) => c.reply_to_id!));
      for (const c of all) {
        if (c.from_team_id && !c.answered && !repliedTo.has(c.id)) {
          unansweredClars++;
          if (!claimedClarIds.has(c.id)) unclaimedClars++;
        }
      }
    } else {
      telemetryError = true;
    }

    if (subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
      const latest = latestJudgementsBySubmission(judgRes.value);
      for (const s of subsRes.value) {
        const j = latest.get(s.id);
        if (!j || j.verdict === "PENDING") {
          pendingSubmissions++;
          const subMs = Date.parse(s.time);
          const refMs = j && j.startMs > 0 ? Math.max(Number.isFinite(subMs) ? subMs : 0, j.startMs) : subMs;
          if (Number.isFinite(refMs) && refMs > 0) {
            const ageSec = Math.max(0, Math.round((nowMs - refMs) / 1000));
            if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
          }
        }
      }
    } else if (contest.status === "running") {
      telemetryError = true;
    }
  }

  const evalRes = evaluateDomjudgeOpsAlerts({
    configured: Boolean(dj),
    ok: domjudgeOk,
    hostsOk,
    activeJudgehosts,
    totalJudgehosts,
    pendingSubmissions,
    oldestPendingSec,
    contestStatus: contest.status,
    telemetryError,
    domjudgeContestLinked: Boolean(djContestId),
  });

  if (evalRes.alerts.some((a) => a.severity === "critical")) {
    void notifyIcpcStaffDomjudgeAlert({
      contestId: contest.id,
      slug: contest.slug,
      contestTitle: contest.title,
      alerts: evalRes.alerts,
    });
  }

  return Response.json(
    {
      ok: true,
      serverNowMs: nowMs,
      contest: {
        status: contest.status,
        isFrozen: contest.isFrozen,
      },
      clarsOk,
      unansweredClars,
      unclaimedClars,
      balloonSummary: {
        unclaimed: countByStatus.get("unclaimed") ?? 0,
        claimed: countByStatus.get("claimed") ?? 0,
        delivered: countByStatus.get("delivered") ?? 0,
      },
      teamsOnlineCount,
      domjudge: {
        configured: Boolean(dj),
        ok: domjudgeOk,
        hostsOk,
        activeJudgehosts,
        totalJudgehosts,
        pendingSubmissions,
        oldestPendingSec,
        telemetryError,
        pressure: evalRes.pressure,
        alerts: evalRes.alerts,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
