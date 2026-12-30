import { and, count, eq, gt, inArray, isNull } from "drizzle-orm";
import {
  db,
  icpcBalloons,
  icpcClarificationClaims,
  icpcClarifications,
  icpcJudgeAuditLog,
  icpcPrintJobs,
  icpcTeams,
} from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { computeWeakEtag, matchesIfNoneMatch } from "@/lib/icpc-etag";
import { listRealJudgehosts } from "@/lib/icpc-health";
import { countPendingSubmissions, evaluateDomjudgeOpsAlerts } from "@/lib/icpc-ops-alerts";
import { listPendingJudgeRequests } from "@/lib/icpc-judge-invite";
import { getGlobalTtlCache, getIcpcCacheTelemetry, getIcpcConfigGen } from "@/lib/icpc-runtime-cache";
import { notifyIcpcStaffDomjudgeAlert } from "@/lib/icpc-staff-notify";
import { shouldPollDomjudgeForBackend } from "@/lib/icpc-studio-sections";

const ADMIN_LIVE_TTL_MS = 2_500;
type CachedAdminLiveEntry = {
  basePayload: Record<string, unknown>;
  seenTeamIds: string[];
  baseEtag: string;
  withSeenEtag: string;
};
const adminLiveCache = getGlobalTtlCache<CachedAdminLiveEntry>("icpc:admin-live-v2", 100);

export async function GET(
  request: Request,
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

  const includeSeenTeamIds = new URL(request.url).searchParams.get("includeSeenTeamIds") === "1";
  const cacheKey = `${contest.id}:c${getIcpcConfigGen()}`;
  const cached = await adminLiveCache.getOrLoad(cacheKey, ADMIN_LIVE_TTL_MS, async () => {
    const nowMs = Date.now();
    const effective = await getEffectiveContestState(contest, nowMs);
    const isEffectivelyRunning = effective.status === "running";
    const useDomjudge = shouldPollDomjudgeForBackend(contest.judgeBackend);

    if (isEffectivelyRunning && useDomjudge) {
      await syncBalloonsFromDomjudge(contest.id).catch(() => {});
    }

    const onlineCutoffMs = nowMs - 3 * 60_000;
    const lockoutCutoff = new Date(nowMs - 30 * 60_000);

    const [balloonGroups, claimsRows, teamRows, printRows, lockoutRows, pendingJudgeRequests, nativeUnansweredRows] =
      await Promise.all([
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
          .select({
            id: icpcTeams.id,
            lastSeenAt: icpcTeams.lastSeenAt,
            domjudgeTeamId: icpcTeams.domjudgeTeamId,
            isDisqualified: icpcTeams.isDisqualified,
          })
          .from(icpcTeams)
          .where(eq(icpcTeams.contestId, contest.id)),
        db
          .select({ n: count() })
          .from(icpcPrintJobs)
          .where(
            and(
              eq(icpcPrintJobs.contestId, contest.id),
              inArray(icpcPrintJobs.status, ["queued", "printing"]),
            ),
          ),
        db
          .select({ n: count() })
          .from(icpcJudgeAuditLog)
          .where(
            and(
              eq(icpcJudgeAuditLog.contestId, contest.id),
              eq(icpcJudgeAuditLog.action, "contest_lockout_attempt"),
              gt(icpcJudgeAuditLog.createdAt, lockoutCutoff),
            ),
          ),
        listPendingJudgeRequests(contest.id),
        !useDomjudge
          ? db
              .select({ id: icpcClarifications.id })
              .from(icpcClarifications)
              .where(
                and(
                  eq(icpcClarifications.contestId, contest.id),
                  eq(icpcClarifications.authorRole, "team"),
                  eq(icpcClarifications.answered, false),
                  isNull(icpcClarifications.archivedAt),
                ),
              )
          : Promise.resolve([]),
      ]);

    const countByStatus = new Map(balloonGroups.map((g) => [g.status, Number(g.n)]));
    const claimedClarIds = new Set(claimsRows.map((c) => c.clarificationId));
    const activeTeamRows = teamRows.filter((r) => !r.isDisqualified);
    const seenTeamRows = activeTeamRows.filter((r) => r.lastSeenAt !== null);
    const seenTeamIds = seenTeamRows.map((r) => r.id);
    const signedInCount = seenTeamRows.length;
    const totalTeams = activeTeamRows.length;
    const teamsOnlineCount = seenTeamRows.filter(
      (r) => r.lastSeenAt !== null && r.lastSeenAt.getTime() > onlineCutoffMs,
    ).length;
    const contestantDjTeamIds = new Set(
      teamRows
        .map((r) => r.domjudgeTeamId?.trim())
        .filter((id): id is string => Boolean(id)),
    );
    const pendingPrintJobs = Number(printRows[0]?.n ?? 0);
    const lockoutAttemptsRecent = Number(lockoutRows[0]?.n ?? 0);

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

    if (!useDomjudge) {
      clarsOk = true;
      unansweredClars = nativeUnansweredRows.length;
      for (const row of nativeUnansweredRows) {
        if (!claimedClarIds.has(row.id)) unclaimedClars++;
      }
    } else if (dj && djContestId) {
      const [hostsRes, clarsRes, subsRes, judgRes] = await Promise.allSettled([
        dj.getJudgehostsCached(3_000, 2_500),
        dj.listClarificationsCached(djContestId, 3_000),
        isEffectivelyRunning ? dj.listSubmissionsCached(djContestId, 3_000) : Promise.resolve([]),
        isEffectivelyRunning ? dj.listJudgementsCached(djContestId, 3_000) : Promise.resolve([]),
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
        const contestantSubs = subsRes.value.filter((s) => contestantDjTeamIds.has(s.team_id));
        const counts = countPendingSubmissions(contestantSubs, latest, nowMs);
        pendingSubmissions = counts.pendingSubmissions;
        oldestPendingSec = counts.oldestPendingSec;
      } else if (isEffectivelyRunning) {
        telemetryError = true;
      }
    }

    const evalRes = useDomjudge
      ? evaluateDomjudgeOpsAlerts({
          configured: Boolean(dj),
          ok: domjudgeOk,
          hostsOk,
          activeJudgehosts,
          totalJudgehosts,
          pendingSubmissions,
          oldestPendingSec,
          contestStatus: effective.status,
          telemetryError,
          domjudgeContestLinked: Boolean(djContestId),
        })
      : { pressure: "ok" as const, alerts: [] };

    if (useDomjudge && evalRes.alerts.some((a) => a.severity === "critical")) {
      void notifyIcpcStaffDomjudgeAlert({
        contestId: contest.id,
        slug: contest.slug,
        contestTitle: contest.title,
        alerts: evalRes.alerts,
      });
    }

    const basePayload: Record<string, unknown> = {
      ok: true,
      contest: {
        status: effective.status,
        isFrozen: effective.isEffectivelyFrozen,
        freezeStartsAtIso:
          effective.freezeStartsAtMs !== null ? new Date(effective.freezeStartsAtMs).toISOString() : null,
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
      signedInCount,
      totalTeams,
      pendingPrintJobs,
      lockoutAttemptsRecent,
      pendingJudgeRequests,
      domjudge: {
        configured: Boolean(dj),
        ok: domjudgeOk,
        hostsOk,
        skipped: !useDomjudge,
        activeJudgehosts,
        totalJudgehosts,
        pendingSubmissions,
        oldestPendingSec,
        telemetryError,
        pressure: evalRes.pressure,
        alerts: evalRes.alerts,
      },
    };

    const baseEtag = computeWeakEtag(basePayload);
    const withSeenEtag = computeWeakEtag({ ...basePayload, seenTeamIds });
    return {
      basePayload,
      seenTeamIds,
      baseEtag,
      withSeenEtag,
    };
  });

  const nowMs = Date.now();
  const etag = includeSeenTeamIds ? cached.withSeenEtag : cached.baseEtag;
  const headers: Record<string, string> = {
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: "Origin, Authorization, Cookie",
    "X-Server-Now-Ms": String(Math.round(nowMs)),
  };

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  const cacheStats = getIcpcCacheTelemetry();

  const fullPayload = {
    ...cached.basePayload,
    ...(includeSeenTeamIds ? { seenTeamIds: cached.seenTeamIds } : {}),
    serverNowMs: nowMs,
    runtime: {
      rssMb: toMb(mem.rss),
      heapUsedMb: toMb(mem.heapUsed),
      heapTotalMb: toMb(mem.heapTotal),
      cacheHitRatePct: cacheStats.hitRatePct,
      cacheEntries: cacheStats.totalEntries,
      cacheMb: cacheStats.totalTrackedMb,
      configGen: cacheStats.configGen,
      activityGen: cacheStats.activityGen,
    },
  };

  return Response.json(fullPayload, { status: 200, headers });
}
