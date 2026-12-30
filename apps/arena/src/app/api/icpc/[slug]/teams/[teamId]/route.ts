import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  db,
  icpcBalloons,
  icpcClarificationClaims,
  icpcClarifications,
  icpcProblems,
  icpcSubmissions,
  icpcTeamMembers,
  icpcTeams,
  users,
} from "@/db";
import { currentUser } from "@/lib/auth";
import { decryptPasscode, getIcpcContestBySlug, hasIcpcPermission, UUID_RE } from "@/lib/icpc";
import {
  groupJudgeClarifications,
  type ClarificationClaimInfo,
  type JudgeClarThread,
  type RawJudgeClarification,
} from "@/lib/icpc-clarifications";
import { getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { getActiveIcpcJudgeSeat } from "@/lib/icpc-judge-invite";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";
import { formatContestClock } from "@/lib/icpc-rules";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";

export type TeamDetailsPayload = {
  ok: true;
  serverNowMs: number;
  canManage: boolean;
  canJudge: boolean;
  contest: {
    id: string;
    slug: string;
    title: string;
    status: string;
    judgeBackend: "native" | "domjudge" | "shadow";
  };
  team: {
    id: string;
    name: string;
    affiliation: string | null;
    category: "official" | "unofficial" | "guest";
    lab: string | null;
    seat: string | null;
    loginUsername: string;
    passcode: string | null;
    domjudgeTeamId: string | null;
    penaltyAdjustmentMin: number;
    isDisqualified: boolean;
    lastSeenAt: string | null;
    createdAt: string;
  };
  members: Array<{
    id: string;
    displayName: string;
    email: string | null;
    userId: string | null;
    userName: string | null;
    cfHandle: string | null;
    cfRating: number | null;
  }>;
  problems: Array<{
    id: string;
    letter: string;
    title: string;
  }>;
  submissions: Array<{
    id: string;
    problemLetter: string;
    problemTitle: string | null;
    language: string;
    verdict: string;
    maxRunTimeMs: number | null;
    contestTime: string;
    time: string;
  }>;
  clarifications: JudgeClarThread[];
  balloons: Array<{
    id: string;
    problemLetter: string | null;
    problemTitle: string | null;
    balloonColor: string | null;
    balloonLabel: string | null;
    prizeLabel: string | null;
    status: "unclaimed" | "claimed" | "delivered";
    claimedByName: string | null;
    solvedAt: string;
    deliveredAt: string | null;
  }>;
  summary: {
    solvedCount: number;
    totalSubmissions: number;
    pendingCount: number;
    unansweredClarsCount: number;
    balloonsPendingCount: number;
  };
  domjudgeError: string | null;
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; teamId: string }> },
) {
  const { slug, teamId } = await context.params;
  if (!UUID_RE.test(teamId)) {
    return Response.json({ ok: false, error: "Invalid team ID." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const [user, labJudgeSeat] = await Promise.all([
    currentUser(),
    getActiveIcpcJudgeSeat(contest.id),
  ]);
  if (!user && !labJudgeSeat) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const [canManage, canJudge] = user
    ? await Promise.all([
        hasIcpcPermission(user, "icpc.manage", contest.id),
        hasIcpcPermission(user, "icpc.judge", contest.id),
      ])
    : [false, false];
  if (!canManage && !canJudge && !labJudgeSeat) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const [team] = await db
    .select()
    .from(icpcTeams)
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
    .limit(1);

  if (!team) {
    return Response.json({ ok: false, error: "Team not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const [memberRows, problemRows, balloonRows, claimRows] = await Promise.all([
    db
      .select({
        id: icpcTeamMembers.id,
        displayName: icpcTeamMembers.displayName,
        email: icpcTeamMembers.email,
        userId: icpcTeamMembers.userId,
        userName: users.name,
        cfHandle: users.cfHandle,
        cfRating: users.cfRating,
      })
      .from(icpcTeamMembers)
      .leftJoin(users, eq(icpcTeamMembers.userId, users.id))
      .where(eq(icpcTeamMembers.teamId, team.id))
      .orderBy(asc(icpcTeamMembers.displayName)),
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
        balloonColor: icpcProblems.balloonColor,
        balloonLabel: icpcProblems.balloonLabel,
      })
      .from(icpcProblems)
      .where(eq(icpcProblems.contestId, contest.id))
      .orderBy(asc(icpcProblems.letter)),
    db
      .select({
        id: icpcBalloons.id,
        problemId: icpcBalloons.problemId,
        prizeLabel: icpcBalloons.prizeLabel,
        status: icpcBalloons.status,
        solvedAt: icpcBalloons.solvedAt,
        deliveredAt: icpcBalloons.deliveredAt,
        claimedByName: users.name,
      })
      .from(icpcBalloons)
      .leftJoin(users, eq(icpcBalloons.claimedBy, users.id))
      .where(and(eq(icpcBalloons.contestId, contest.id), eq(icpcBalloons.teamId, team.id)))
      .orderBy(desc(icpcBalloons.solvedAt)),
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
  ]);

  const probById = new Map(problemRows.map((p) => [p.id, p]));
  const probByDjId = new Map(problemRows.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));
  const claimsByClarId = new Map<string, ClarificationClaimInfo>(
    claimRows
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

  let submissions: TeamDetailsPayload["submissions"] = [];
  let clarifications: JudgeClarThread[] = [];
  let domjudgeError: string | null = null;

  const nativeBacked = isNativeBackedContest(contest.judgeBackend);

  if (nativeBacked) {
    const [nativeSubRows, directClarRows] = await Promise.all([
      db
        .select({
          id: icpcSubmissions.id,
          problemId: icpcSubmissions.problemId,
          language: icpcSubmissions.language,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
          contestTimeMs: icpcSubmissions.contestTimeMs,
          submittedAt: icpcSubmissions.submittedAt,
        })
        .from(icpcSubmissions)
        .where(and(eq(icpcSubmissions.contestId, contest.id), eq(icpcSubmissions.teamId, team.id)))
        .orderBy(desc(icpcSubmissions.submittedAt))
        .limit(200),
      db
        .select({
          id: icpcClarifications.id,
          problemId: icpcClarifications.problemId,
          fromTeamId: icpcClarifications.fromTeamId,
          toTeamId: icpcClarifications.toTeamId,
          parentId: icpcClarifications.parentId,
          body: icpcClarifications.body,
          answered: icpcClarifications.answered,
          contestTime: icpcClarifications.contestTime,
          createdAt: icpcClarifications.createdAt,
        })
        .from(icpcClarifications)
        .where(
          and(
            eq(icpcClarifications.contestId, contest.id),
            isNull(icpcClarifications.archivedAt),
            or(eq(icpcClarifications.fromTeamId, team.id), eq(icpcClarifications.toTeamId, team.id)),
          ),
        )
        .orderBy(asc(icpcClarifications.createdAt))
        .limit(200),
    ]);

    submissions = nativeSubRows.map((s) => {
      const prob = probById.get(s.problemId);
      return {
        id: s.id,
        problemLetter: prob?.letter ?? "?",
        problemTitle: prob?.title ?? null,
        language: s.language,
        verdict: s.effectiveVerdict,
        maxRunTimeMs: s.maxRunTimeMs ?? null,
        contestTime: formatContestClock(s.contestTimeMs),
        time: s.submittedAt.toISOString(),
      };
    });

    const teamQuestionIds = directClarRows
      .filter((c) => c.fromTeamId === team.id)
      .map((c) => c.id);
    const replyRows =
      teamQuestionIds.length > 0
        ? await db
            .select({
              id: icpcClarifications.id,
              problemId: icpcClarifications.problemId,
              fromTeamId: icpcClarifications.fromTeamId,
              toTeamId: icpcClarifications.toTeamId,
              parentId: icpcClarifications.parentId,
              body: icpcClarifications.body,
              answered: icpcClarifications.answered,
              contestTime: icpcClarifications.contestTime,
              createdAt: icpcClarifications.createdAt,
            })
            .from(icpcClarifications)
            .where(
              and(
                eq(icpcClarifications.contestId, contest.id),
                isNull(icpcClarifications.archivedAt),
                inArray(icpcClarifications.parentId, teamQuestionIds),
              ),
            )
            .orderBy(asc(icpcClarifications.createdAt))
            .limit(200)
        : [];

    const clarMap = new Map(directClarRows.map((c) => [c.id, c]));
    for (const r of replyRows) {
      if (!clarMap.has(r.id)) clarMap.set(r.id, r);
    }
    const rawNative: RawJudgeClarification[] = Array.from(clarMap.values()).map((c) => {
      const prob = c.problemId ? probById.get(c.problemId) : null;
      return {
        id: c.id,
        fromTeamId: c.fromTeamId === team.id ? team.id : null,
        fromTeamDjId: c.fromTeamId,
        fromTeamName: c.fromTeamId === team.id ? team.name : null,
        fromTeamLab: c.fromTeamId === team.id ? team.lab : null,
        fromTeamSeat: c.fromTeamId === team.id ? team.seat : null,
        toTeamId: c.toTeamId === team.id ? team.id : null,
        toTeamDjId: c.toTeamId,
        toTeamName: c.toTeamId === team.id ? team.name : null,
        toTeamLab: c.toTeamId === team.id ? team.lab : null,
        toTeamSeat: c.toTeamId === team.id ? team.seat : null,
        replyToId: c.parentId,
        problemId: prob?.id ?? null,
        problemLetter: prob?.letter ?? null,
        text: c.body,
        time: c.createdAt.toISOString(),
        contestTime: c.contestTime,
        answered: Boolean(c.answered),
      };
    });
    clarifications = groupJudgeClarifications(rawNative, claimsByClarId);
  } else {
    const djContestId = effectiveDomjudgeContestId(contest);
    const dj = djContestId ? getDomjudgeClient() : null;
    if (dj && djContestId && team.domjudgeTeamId) {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), 4_000);
    });
    timeout.catch(() => {});

    let clarsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listClarificationsCached>>>;
    let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
    let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
    try {
      [clarsRes, subsRes, judgRes] = await Promise.allSettled([
        Promise.race([dj.listClarificationsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listSubmissionsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listJudgementsCached(djContestId, 3_000), timeout]),
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }

    if (subsRes.status === "fulfilled" && judgRes.status === "fulfilled") {
      const latestBySub = latestJudgementsBySubmission(judgRes.value);
      submissions = subsRes.value
        .filter((s) => s.team_id === team.domjudgeTeamId)
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .map((s) => {
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          return {
            id: s.id,
            problemLetter: prob?.letter ?? "?",
            problemTitle: prob?.title ?? null,
            language: s.language_id,
            verdict: j?.verdict ?? "PENDING",
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time,
            time: s.time,
          };
        });
    } else {
      domjudgeError = "Could not load live submissions and verdicts from DOMjudge.";
    }

    if (clarsRes.status === "fulfilled") {
      const teamDjId = team.domjudgeTeamId;
      // Include team's own questions, direct judge messages to this team, and replies attached to those questions.
      const teamQuestionIds = new Set(
        clarsRes.value.filter((c) => c.from_team_id === teamDjId).map((c) => c.id),
      );
      const relevant = clarsRes.value.filter(
        (c) =>
          c.from_team_id === teamDjId ||
          c.to_team_id === teamDjId ||
          (c.reply_to_id !== null && teamQuestionIds.has(c.reply_to_id)),
      );
      const raw: RawJudgeClarification[] = relevant.map((c) => {
        const prob = c.problem_id ? probByDjId.get(c.problem_id) : null;
        return {
          id: c.id,
          fromTeamId: c.from_team_id === teamDjId ? team.id : null,
          fromTeamDjId: c.from_team_id,
          fromTeamName: c.from_team_id === teamDjId ? team.name : null,
          fromTeamLab: c.from_team_id === teamDjId ? team.lab : null,
          fromTeamSeat: c.from_team_id === teamDjId ? team.seat : null,
          toTeamId: c.to_team_id === teamDjId ? team.id : null,
          toTeamDjId: c.to_team_id,
          toTeamName: c.to_team_id === teamDjId ? team.name : null,
          toTeamLab: c.to_team_id === teamDjId ? team.lab : null,
          toTeamSeat: c.to_team_id === teamDjId ? team.seat : null,
          replyToId: c.reply_to_id,
          problemId: prob?.id ?? null,
          problemLetter: prob?.letter ?? null,
          text: c.text,
          time: c.time,
          contestTime: c.contest_time,
          answered: Boolean(c.answered),
        };
      });
      clarifications = groupJudgeClarifications(raw, claimsByClarId);
    } else if (!domjudgeError) {
      domjudgeError = "Could not load clarifications from DOMjudge.";
    }
    } else if (!team.domjudgeTeamId) {
      domjudgeError = "Team is not synced to DOMjudge yet — no live submissions or clarifications.";
    } else if (!dj || !djContestId) {
      domjudgeError = "DOMjudge is not connected for this contest.";
    }
  }

  const solvedLetters = new Set(submissions.filter((s) => s.verdict === "AC").map((s) => s.problemLetter));
  const pendingCount = submissions.filter((s) => s.verdict === "PENDING").length;
  const unansweredClarsCount = clarifications.filter((c) => c.kind === "question" && !c.answered).length;
  const balloonsPendingCount = balloonRows.filter((b) => b.status !== "delivered").length;

  const payload: TeamDetailsPayload = {
    ok: true,
    serverNowMs: Date.now(),
    canManage,
    canJudge: canJudge || Boolean(labJudgeSeat),
    contest: {
      id: contest.id,
      slug: contest.slug,
      title: contest.title,
      status: contest.status,
      judgeBackend: contest.judgeBackend,
    },
    team: {
      id: team.id,
      name: team.name,
      affiliation: team.affiliation,
      category: team.category,
      lab: team.lab,
      seat: team.seat,
      loginUsername: team.loginUsername,
      passcode: canManage ? (decryptPasscode(team.passcodeEncrypted) ?? null) : null,
      domjudgeTeamId: team.domjudgeTeamId,
      penaltyAdjustmentMin: team.penaltyAdjustmentMin,
      isDisqualified: team.isDisqualified,
      lastSeenAt: team.lastSeenAt ? team.lastSeenAt.toISOString() : null,
      createdAt: team.createdAt.toISOString(),
    },
    members: memberRows,
    problems: problemRows.map((p) => ({ id: p.id, letter: p.letter, title: p.title })),
    submissions,
    clarifications,
    balloons: balloonRows.map((b) => {
      const prob = b.problemId ? probById.get(b.problemId) : null;
      return {
        id: b.id,
        problemLetter: prob?.letter ?? null,
        problemTitle: prob?.title ?? null,
        balloonColor: prob?.balloonColor ?? null,
        balloonLabel: prob?.balloonLabel ?? null,
        prizeLabel: b.prizeLabel,
        status: b.status,
        claimedByName: b.claimedByName ?? null,
        solvedAt: b.solvedAt.toISOString(),
        deliveredAt: b.deliveredAt ? b.deliveredAt.toISOString() : null,
      };
    }),
    summary: {
      solvedCount: solvedLetters.size,
      totalSubmissions: submissions.length,
      pendingCount,
      unansweredClarsCount,
      balloonsPendingCount,
    },
    domjudgeError,
  };

  return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
}
