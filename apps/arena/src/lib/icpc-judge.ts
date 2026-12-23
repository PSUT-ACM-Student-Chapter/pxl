import "server-only";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import {
  db,
  icpcBalloons,
  icpcClarificationClaims,
  icpcClarifications,
  icpcJudgements,
  icpcProblems,
  icpcSubmissionReviews,
  icpcSubmissions,
  icpcTeams,
  users,
  type icpcContests,
} from "@/db";
import {
  groupJudgeClarifications,
  type ClarificationClaimInfo,
  type JudgeClarThread,
  type RawJudgeClarification,
} from "./icpc-clarifications";
import { DomjudgeApiError, getDomjudgeClient, latestJudgementsBySubmission } from "./icpc-client";
import { listRealJudgehosts } from "./icpc-health";
import { isNativeBackedContest } from "./icpc-native-judge";
import { evaluateNativeOpsAlerts } from "./icpc-native-ops";
import {
  analyzeProblemHealth,
  countPendingSubmissions,
  evaluateDomjudgeOpsAlerts,
  type DomjudgeOpsAlert,
  type DomjudgePressure,
  type ProblemHealthRow,
} from "./icpc-ops-alerts";
import {
  formatContestClock,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcJudgingMode,
  type IcpcManualVerdict,
} from "./icpc-rules";
import { getGlobalTtlCache, getIcpcCacheGen } from "./icpc-runtime-cache";
import { notifyIcpcStaffDomjudgeAlert } from "./icpc-staff-notify";
import { listContestWorkers } from "./icpc-worker-scheduler";

const JUDGE_CONSOLE_TTL_MS = 2_000;
type CachedJudgeConsoleData = Omit<JudgeConsoleData, "domjudgeError"> & {
  domjudgeErrorPair: { mgr: string; std: string } | null;
};
const judgeConsoleCache = getGlobalTtlCache<CachedJudgeConsoleData>("icpc:judge-console", 64);
const globalForJudgeBurst = globalThis as typeof globalThis & {
  __pxlJudgeSoftInvalidateAt?: Map<string, number>;
};
const softInvalidateAt = (globalForJudgeBurst.__pxlJudgeSoftInvalidateAt ??= new Map());

export function invalidateJudgeConsoleCache(contestId: string): void {
  softInvalidateAt.delete(contestId);
  judgeConsoleCache.deletePrefix(`${contestId}:`);
}

/**
 * Burst-safe invalidation for high-frequency events (e.g. team submissions):
 * invalidates immediately when quiet, but enforces a `floorMs` (default 1.5s)
 * coalescing window during bursts so 40 open Judge Consoles share 1 backend load.
 */
export function softInvalidateJudgeConsoleCache(contestId: string, floorMs = 1_500): void {
  const now = Date.now();
  const prev = softInvalidateAt.get(contestId) ?? 0;
  if (now - prev < floorMs) return;
  if (softInvalidateAt.size >= 128) {
    const oldest = softInvalidateAt.keys().next().value;
    if (oldest !== undefined) softInvalidateAt.delete(oldest);
  }
  softInvalidateAt.set(contestId, now);
  judgeConsoleCache.deletePrefix(`${contestId}:`);
}

export type JudgeSubRow = {
  id: string;
  problemId?: string | null;
  teamId: string | null;
  teamName: string;
  lab: string | null;
  seat: string | null;
  problemLetter: string;
  judgingMode: IcpcJudgingMode;
  language: string;
  verdict: string;
  autoVerdict: string;
  manualVerdict: IcpcManualVerdict | null;
  manualNote: string | null;
  reviewedByName: string | null;
  maxRunTimeMs: number | null;
  contestTime: string;
  time?: string | null;
};

export type JudgeTeamOption = {
  id: string;
  name: string;
  lab: string | null;
  seat: string | null;
  domjudgeTeamId: string | null;
};

export type JudgeDomjudgeHealth = {
  configured: boolean;
  ok: boolean;
  hostsOk: boolean;
  activeJudgehosts: number;
  totalJudgehosts: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  telemetryError: boolean;
  pressure: DomjudgePressure;
  alerts: DomjudgeOpsAlert[];
};

export type JudgeConsoleData = {
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    judgingMode: IcpcJudgingMode;
    statementVersion: number;
  }>;
  teams: JudgeTeamOption[];
  threads: JudgeClarThread[];
  submissions: JudgeSubRow[];
  problemHealth: ProblemHealthRow[];
  domjudgeHealth: JudgeDomjudgeHealth;
  unclaimedBalloonsCount: number;
  domjudgeError: string | null;
  clarificationsOk: boolean;
  submissionsOk: boolean;
};

export async function loadJudgeConsoleData(
  contest: Pick<
    typeof icpcContests.$inferSelect,
    "id" | "slug" | "title" | "status" | "domjudgeContestId" | "judgingMode"
  > & { judgeBackend?: typeof icpcContests.$inferSelect.judgeBackend },
  opts: { canManage: boolean; notifyCritical?: boolean },
): Promise<JudgeConsoleData> {
  // Admins and judges share one unified cache entry per contest, halving Postgres + DOMjudge reads.
  const cacheKey = `${contest.id}:g${getIcpcCacheGen()}`;
  const cached = await judgeConsoleCache.getOrLoad(cacheKey, JUDGE_CONSOLE_TTL_MS, () =>
    loadJudgeConsoleDataUncached(contest, { notifyCritical: opts.notifyCritical }),
  );
  const { domjudgeErrorPair, ...rest } = cached;
  return {
    ...rest,
    domjudgeError: domjudgeErrorPair ? (opts.canManage ? domjudgeErrorPair.mgr : domjudgeErrorPair.std) : null,
  };
}

async function loadJudgeConsoleDataUncached(
  contest: Pick<
    typeof icpcContests.$inferSelect,
    "id" | "slug" | "title" | "status" | "domjudgeContestId" | "judgingMode"
  > & { judgeBackend?: typeof icpcContests.$inferSelect.judgeBackend },
  opts: { notifyCritical?: boolean },
): Promise<CachedJudgeConsoleData> {
  const [problems, teams, claims, balloonRows, manualReviewRows] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        judgingMode: icpcProblems.judgingMode,
        statementVersion: icpcProblems.statementVersion,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id))
      .orderBy(asc(icpcTeams.name)),
    db
      .select({
        clarificationId: icpcClarificationClaims.clarificationId,
        claimedByUserId: icpcClarificationClaims.claimedBy,
        claimedBySeatId: icpcClarificationClaims.claimedBySeatId,
        claimedByStoredName: icpcClarificationClaims.claimedByName,
        claimedAt: icpcClarificationClaims.claimedAt,
        userName: users.name,
      })
      .from(icpcClarificationClaims)
      .leftJoin(users, eq(icpcClarificationClaims.claimedBy, users.id))
      .where(eq(icpcClarificationClaims.contestId, contest.id)),
    db
      .select({ n: count() })
      .from(icpcBalloons)
      .where(and(eq(icpcBalloons.contestId, contest.id), eq(icpcBalloons.status, "unclaimed"))),
    isNativeBackedContest(contest.judgeBackend)
      ? Promise.resolve([])
      : db
          .select({
            domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
            verdict: icpcSubmissionReviews.verdict,
            note: icpcSubmissionReviews.note,
            reviewerName: users.name,
            reviewedByStoredName: icpcSubmissionReviews.reviewedByName,
          })
          .from(icpcSubmissionReviews)
          .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
          .where(eq(icpcSubmissionReviews.contestId, contest.id)),
  ]);

  const unclaimedBalloonsCount = Number(balloonRows[0]?.n ?? 0);
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const probById = new Map(problems.map((p) => [p.id, p]));
  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));
  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));
  const reviewBySubId = new Map(
    manualReviewRows.map((r) => [
      r.domjudgeSubmissionId,
      { verdict: r.verdict, note: r.note ?? null, reviewerName: r.reviewerName ?? r.reviewedByStoredName ?? null },
    ]),
  );
  const claimsByClarId = new Map<string, ClarificationClaimInfo>(
    claims
      .filter((c) => Boolean(c.claimedByUserId || c.claimedBySeatId))
      .map((c) => [
        c.clarificationId,
        {
          claimedByUserId: c.claimedByUserId ?? `seat:${c.claimedBySeatId}`,
          claimedByName: c.userName ?? c.claimedByStoredName ?? "Judge",
          claimedAt: c.claimedAt.toISOString(),
        },
      ]),
  );

  // Native / Shadow contest path: read directly from Arena's Postgres tables & native worker fleet!
  if (isNativeBackedContest(contest.judgeBackend)) {
    const nowMs = Date.now();
    const [nativeSubs, allSubHealthRows, nativeClars, fleet, judgementStats] = await Promise.all([
      db
        .select({
          id: icpcSubmissions.id,
          problemId: icpcSubmissions.problemId,
          teamId: icpcSubmissions.teamId,
          language: icpcSubmissions.language,
          submittedAt: icpcSubmissions.submittedAt,
          contestTimeMs: icpcSubmissions.contestTimeMs,
          autoVerdict: icpcSubmissions.autoVerdict,
          manualVerdict: icpcSubmissions.manualVerdict,
          manualNote: icpcSubmissions.manualNote,
          manualByName: icpcSubmissions.manualByName,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
        })
        .from(icpcSubmissions)
        .where(eq(icpcSubmissions.contestId, contest.id))
        .orderBy(desc(icpcSubmissions.submittedAt))
        .limit(150),
      // Compact projection across all contest submissions for accurate problem health & oldest pending.
      db
        .select({
          id: icpcSubmissions.id,
          problemId: icpcSubmissions.problemId,
          teamId: icpcSubmissions.teamId,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          submittedAt: icpcSubmissions.submittedAt,
        })
        .from(icpcSubmissions)
        .where(eq(icpcSubmissions.contestId, contest.id)),
      db
        .select()
        .from(icpcClarifications)
        .where(eq(icpcClarifications.contestId, contest.id))
        .orderBy(asc(icpcClarifications.createdAt))
        .limit(500),
      listContestWorkers(contest.id),
      db
        .select({
          total: sql<number>`count(*)::int`,
          grayZone: sql<number>`count(*) FILTER (WHERE ${icpcJudgements.needsReferenceVerify} = true)::int`,
        })
        .from(icpcJudgements)
        .where(eq(icpcJudgements.contestId, contest.id))
        .then((r) => r[0] ?? { total: 0, grayZone: 0 }),
    ]);

    const rawClars: RawJudgeClarification[] = nativeClars.map((c) => {
      const prob = c.problemId ? probById.get(c.problemId) : null;
      const fromTeam = c.fromTeamId ? teamById.get(c.fromTeamId) : null;
      const toTeam = c.toTeamId ? teamById.get(c.toTeamId) : null;
      return {
        id: c.id,
        fromTeamId: fromTeam?.id ?? null,
        fromTeamDjId: fromTeam?.domjudgeTeamId ?? fromTeam?.id ?? null,
        fromTeamName: fromTeam?.name ?? null,
        fromTeamLab: fromTeam?.lab ?? null,
        fromTeamSeat: fromTeam?.seat ?? null,
        toTeamId: toTeam?.id ?? null,
        toTeamDjId: toTeam?.domjudgeTeamId ?? toTeam?.id ?? null,
        toTeamName: toTeam?.name ?? null,
        toTeamLab: toTeam?.lab ?? null,
        toTeamSeat: toTeam?.seat ?? null,
        replyToId: c.parentId,
        problemId: prob?.id ?? null,
        problemLetter: prob?.letter ?? null,
        text: c.body,
        time: c.createdAt.toISOString(),
        contestTime: c.contestTime,
        answered: c.answered,
      };
    });

    const threads = groupJudgeClarifications(rawClars, claimsByClarId);
    const problemHealth = analyzeProblemHealth(
      problems,
      allSubHealthRows.map((s) => ({
        problemLetter: probById.get(s.problemId)?.letter ?? "?",
        teamKey: s.teamId ?? s.id,
        verdict: s.effectiveVerdict,
      })),
    );

    let pendingSubmissions = 0;
    let oldestPendingSec = 0;
    let judgeErrorCount = 0;

    for (const s of allSubHealthRows) {
      const v = s.effectiveVerdict.toUpperCase();
      if (v === "PENDING" || v === "QUEUED" || v === "RUNNING") {
        pendingSubmissions += 1;
        const ageSec = Math.max(0, Math.round((nowMs - s.submittedAt.getTime()) / 1000));
        if (ageSec > oldestPendingSec) oldestPendingSec = ageSec;
      } else if (v === "JUDGE_ERROR") {
        judgeErrorCount += 1;
      }
    }

    const submissions: JudgeSubRow[] = nativeSubs.map((s) => {
      const team = s.teamId ? teamById.get(s.teamId) : null;
      const prob = probById.get(s.problemId);
      const problemMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
      return {
        id: s.id,
        problemId: s.problemId,
        teamId: team?.id ?? null,
        teamName: team?.name ?? "Staff / Solo",
        lab: team?.lab ?? null,
        seat: team?.seat ?? null,
        problemLetter: prob?.letter ?? "?",
        judgingMode: problemMode,
        language: s.language,
        verdict: s.effectiveVerdict,
        autoVerdict: s.autoVerdict ?? "PENDING",
        manualVerdict: (s.manualVerdict as IcpcManualVerdict | null) ?? null,
        manualNote: s.manualNote ?? null,
        reviewedByName: s.manualByName ?? null,
        maxRunTimeMs: s.maxRunTimeMs ?? null,
        contestTime: formatContestClock(s.contestTimeMs),
        time: s.submittedAt.toISOString(),
      };
    });

    const evalRes = evaluateNativeOpsAlerts({
      contestStatus: contest.status,
      onlineWorkers: fleet.onlineCount,
      totalWorkers: fleet.workers.length,
      pendingSubmissions,
      oldestPendingSec,
      judgeErrorCount,
      totalJudgedCount: Number(judgementStats.total ?? 0),
      grayZoneEscalatedCount: Number(judgementStats.grayZone ?? 0),
    });

    if (opts.notifyCritical && evalRes.alerts.some((a) => a.severity === "critical")) {
      void notifyIcpcStaffDomjudgeAlert({
        contestId: contest.id,
        slug: contest.slug,
        contestTitle: contest.title,
        alerts: evalRes.alerts,
      });
    }

    return {
      problems: problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
        statementVersion: p.statementVersion,
      })),
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        lab: t.lab,
        seat: t.seat,
        domjudgeTeamId: t.domjudgeTeamId ?? t.id,
      })),
      threads,
      submissions,
      problemHealth,
      domjudgeHealth: {
        configured: true,
        ok: true,
        hostsOk: true,
        activeJudgehosts: fleet.onlineCount,
        totalJudgehosts: fleet.workers.length,
        pendingSubmissions,
        oldestPendingSec,
        telemetryError: false,
        pressure: evalRes.pressure,
        alerts: evalRes.alerts,
      },
      unclaimedBalloonsCount,
      domjudgeErrorPair: null,
      clarificationsOk: true,
      submissionsOk: true,
    };
  }

  let threads: JudgeClarThread[] = [];
  let submissions: JudgeSubRow[] = [];
  let problemHealth: ProblemHealthRow[] = analyzeProblemHealth(problems, []);
  let domjudgeErrorPair: { mgr: string; std: string } | null = null;
  let clarificationsOk = false;
  let submissionsOk = false;
  let domjudgeOk = false;
  let hostsOk = false;
  let activeJudgehosts = 0;
  let totalJudgehosts = 0;
  let pendingSubmissions = 0;
  let oldestPendingSec = 0;
  let telemetryError = false;

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  if (!dj) {
    domjudgeErrorPair = {
      mgr: "Server integration is not configured yet. Ask an infrastructure admin to configure DOMjudge.",
      std: "Server integration is not configured yet. Contact a contest admin.",
    };
  } else if (!djContestId) {
    domjudgeErrorPair = {
      mgr: "This contest is not linked to a DOMjudge contest yet. Link or create one in Admin Studio → Overview.",
      std: "This contest is not linked to a DOMjudge contest yet. Ask a contest admin to link it.",
    };
  } else {
    const nowMs = Date.now();
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), 4_000);
    });
    timeout.catch(() => {});

    let clarsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listClarificationsCached>>>;
    let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
    let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
    let hostsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.getJudgehostsCached>>>;
    try {
      [clarsRes, subsRes, judgRes, hostsRes] = await Promise.allSettled([
        Promise.race([dj.listClarificationsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listSubmissionsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listJudgementsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.getJudgehostsCached(3_000, 2_500), timeout]),
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }

    if (hostsRes.status === "fulfilled") {
      domjudgeOk = true;
      hostsOk = true;
      const realHosts = listRealJudgehosts(hostsRes.value, nowMs / 1000);
      activeJudgehosts = realHosts.filter((h) => h.online).length;
      totalJudgehosts = realHosts.length;
    } else {
      telemetryError = true;
    }

    if (clarsRes.status === "fulfilled") {
      domjudgeOk = true;
      clarificationsOk = true;
      const raw: RawJudgeClarification[] = clarsRes.value.map((c) => {
        const prob = c.problem_id ? probByDjId.get(c.problem_id) : null;
        const fromTeam = c.from_team_id ? teamByDjId.get(c.from_team_id) : null;
        const toTeam = c.to_team_id ? teamByDjId.get(c.to_team_id) : null;
        return {
          id: c.id,
          fromTeamId: fromTeam?.id ?? null,
          fromTeamDjId: c.from_team_id,
          fromTeamName: c.from_team_id ? (fromTeam?.name ?? `Team ${c.from_team_id}`) : null,
          fromTeamLab: fromTeam?.lab ?? null,
          fromTeamSeat: fromTeam?.seat ?? null,
          toTeamId: toTeam?.id ?? null,
          toTeamDjId: c.to_team_id,
          toTeamName: c.to_team_id ? (toTeam?.name ?? `Team ${c.to_team_id}`) : null,
          toTeamLab: toTeam?.lab ?? null,
          toTeamSeat: toTeam?.seat ?? null,
          replyToId: c.reply_to_id,
          problemId: prob?.id ?? null,
          problemLetter: prob?.letter ?? null,
          text: c.text,
          time: c.time,
          contestTime: c.contest_time,
          answered: Boolean(c.answered),
        };
      });
      threads = groupJudgeClarifications(raw, claimsByClarId);
    }

    if (subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
      domjudgeOk = true;
      submissionsOk = true;
      const latestBySub = latestJudgementsBySubmission(judgRes.value);
      // Exclude hidden/system DOMjudge teams (e.g. PXL Jury Verification model-solution runs)
      // so problem sync verification never pollutes problemHealth or requires manual approval.
      const contestantSubs = subsRes.value.filter((s) => teamByDjId.has(s.team_id));
      const counts = countPendingSubmissions(contestantSubs, latestBySub, nowMs);
      pendingSubmissions = counts.pendingSubmissions;
      oldestPendingSec = counts.oldestPendingSec;

      const allMappedForHealth: Array<{ problemLetter: string; teamKey: string; verdict: string }> = contestantSubs.map(
        (s) => {
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          return {
            problemLetter: prob?.letter ?? "?",
            teamKey: s.team_id,
            verdict: j?.verdict ?? "PENDING",
          };
        },
      );

      problemHealth = analyzeProblemHealth(problems, allMappedForHealth);

      submissions = [...contestantSubs]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .slice(0, 150)
        .map((s) => {
          const team = teamByDjId.get(s.team_id);
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          const autoVerdict = j?.verdict ?? "PENDING";
          const rev = reviewBySubId.get(s.id);
          const problemMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
          const verdict = resolveEffectiveVerdict(problemMode, autoVerdict, rev?.verdict ?? null);
          return {
            id: s.id,
            problemId: prob?.id ?? null,
            teamId: team?.id ?? null,
            teamName: team?.name ?? `Team ${s.team_id}`,
            lab: team?.lab ?? null,
            seat: team?.seat ?? null,
            problemLetter: prob?.letter ?? "?",
            judgingMode: problemMode,
            language: s.language_id,
            verdict,
            autoVerdict,
            manualVerdict: (rev?.verdict as IcpcManualVerdict | undefined) ?? null,
            manualNote: rev?.note ?? null,
            reviewedByName: rev?.reviewerName ?? null,
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time,
            time: s.time ?? null,
          };
        });
    } else if (subsRes.status === "fulfilled" || judgRes.status === "fulfilled") {
      domjudgeOk = true;
      telemetryError = true;
    }

    const firstRejected = [clarsRes, subsRes, judgRes].find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      telemetryError = true;
      const err = firstRejected.reason;
      console.error("[icpc/judge] DOMjudge fetch failed", {
        slug: contest.slug,
        domjudgeContestId: djContestId,
        error: err instanceof Error ? { name: err.name, message: err.message, cause: err.cause } : String(err),
      });
      const mgrHint = "Check the linked DOMjudge Contest ID in Admin Studio → Overview.";
      const stdHint = "Ask a contest admin to check the DOMjudge link.";
      if (err instanceof RangeError) {
        domjudgeErrorPair = {
          mgr: `Linked contest ID "${djContestId}" is invalid. ${mgrHint}`,
          std: `Linked contest ID "${djContestId}" is invalid. ${stdHint}`,
        };
      } else if (err instanceof DomjudgeApiError) {
        if (err.status === 404) {
          domjudgeErrorPair = {
            mgr: `Contest "${djContestId}" was not found (HTTP 404). ${mgrHint}`,
            std: `Contest "${djContestId}" was not found (HTTP 404). ${stdHint}`,
          };
        } else if (err.status === 401 || err.status === 403) {
          domjudgeErrorPair = {
            mgr: `API credentials were rejected (HTTP ${err.status}). Check DOMjudge API user permissions.`,
            std: `API credentials were rejected (HTTP ${err.status}). Ask a contest admin to check DOMjudge access.`,
          };
        } else {
          const msg = `Upstream returned HTTP ${err.status} for contest "${djContestId}".`;
          domjudgeErrorPair = { mgr: msg, std: msg };
        }
      } else if (err instanceof SyntaxError) {
        const msg = "Received an unexpected non-JSON response from the judge server.";
        domjudgeErrorPair = { mgr: msg, std: msg };
      } else {
        const msg = "Unreachable (network error or timeout). Auto-retrying…";
        domjudgeErrorPair = { mgr: msg, std: msg };
      }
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

  if (opts.notifyCritical && evalRes.alerts.some((a) => a.severity === "critical")) {
    void notifyIcpcStaffDomjudgeAlert({
      contestId: contest.id,
      slug: contest.slug,
      contestTitle: contest.title,
      alerts: evalRes.alerts,
    });
  }

  return {
    problems: problems.map((p) => ({
      id: p.id,
      letter: p.letter,
      title: p.title,
      judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
      statementVersion: p.statementVersion,
    })),
    teams: teams.map((t) => ({
      id: t.id,
      name: t.name,
      lab: t.lab,
      seat: t.seat,
      domjudgeTeamId: t.domjudgeTeamId,
    })),
    threads,
    submissions,
    problemHealth,
    domjudgeHealth: {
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
    unclaimedBalloonsCount,
    domjudgeErrorPair,
    clarificationsOk,
    submissionsOk,
  };
}

export type ClarificationJudgeActor = {
  userId: string | null;
  seatId: string | null;
  displayName: string;
};

/**
 * Atomically claim a clarification for a judge (Arena user or Lab PC temporary pass)
 * so other judges immediately see who is handling it and stop receiving unhandled alerts.
 */
export async function claimClarificationAtomic(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
): Promise<{ ok: true; newlyClaimed: boolean } | { ok: false; error: string }> {
  const inserted = await db
    .insert(icpcClarificationClaims)
    .values({
      contestId,
      clarificationId,
      claimedBy: actor.userId,
      claimedBySeatId: actor.seatId,
      claimedByName: actor.displayName.slice(0, 80),
    })
    .onConflictDoNothing()
    .returning({ id: icpcClarificationClaims.id });

  if (inserted.length > 0) {
    invalidateJudgeConsoleCache(contestId);
    return { ok: true, newlyClaimed: true };
  }

  const [existing] = await db
    .select({
      claimedBy: icpcClarificationClaims.claimedBy,
      claimedBySeatId: icpcClarificationClaims.claimedBySeatId,
      claimedByName: icpcClarificationClaims.claimedByName,
      userName: users.name,
    })
    .from(icpcClarificationClaims)
    .leftJoin(users, eq(icpcClarificationClaims.claimedBy, users.id))
    .where(
      and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
      ),
    )
    .limit(1);

  if (
    (actor.userId && existing?.claimedBy === actor.userId) ||
    (actor.seatId && existing?.claimedBySeatId === actor.seatId)
  ) {
    return { ok: true, newlyClaimed: false };
  }
  const holderName = existing?.userName ?? existing?.claimedByName;
  return {
    ok: false,
    error: holderName ? `Already being handled by ${holderName}.` : "Already taken by another judge.",
  };
}

/** Record (upsert) which judge actually answered a clarification so attribution matches the responder. */
export async function recordClarificationHandler(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
): Promise<void> {
  const now = new Date();
  await db
    .insert(icpcClarificationClaims)
    .values({
      contestId,
      clarificationId,
      claimedBy: actor.userId,
      claimedBySeatId: actor.seatId,
      claimedByName: actor.displayName.slice(0, 80),
    })
    .onConflictDoUpdate({
      target: [icpcClarificationClaims.contestId, icpcClarificationClaims.clarificationId],
      set: {
        claimedBy: actor.userId,
        claimedBySeatId: actor.seatId,
        claimedByName: actor.displayName.slice(0, 80),
        claimedAt: now,
      },
    });
  invalidateJudgeConsoleCache(contestId);
}

export async function releaseClarificationClaim(
  contestId: string,
  clarificationId: string,
  actor: ClarificationJudgeActor,
  isManager: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ownerClause = actor.userId
    ? eq(icpcClarificationClaims.claimedBy, actor.userId)
    : actor.seatId
      ? eq(icpcClarificationClaims.claimedBySeatId, actor.seatId)
      : null;

  if (!isManager && !ownerClause) {
    return { ok: false, error: "Claim not found or held by another judge." };
  }

  const whereClause = isManager
    ? and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
      )
    : and(
        eq(icpcClarificationClaims.contestId, contestId),
        eq(icpcClarificationClaims.clarificationId, clarificationId),
        ownerClause!,
      );

  const deleted = await db
    .delete(icpcClarificationClaims)
    .where(whereClause)
    .returning({ id: icpcClarificationClaims.id });

  if (deleted.length === 0) {
    return { ok: false, error: "Claim not found or held by another judge." };
  }
  invalidateJudgeConsoleCache(contestId);
  return { ok: true };
}
