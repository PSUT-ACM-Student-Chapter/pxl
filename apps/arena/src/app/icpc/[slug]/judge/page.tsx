import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcSubmissionReviews, icpcTeams, users } from "@/db";
import { requireUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { DomjudgeApiError, getDomjudgeClient, latestJudgementsBySubmission } from "@/lib/icpc-client";
import { resolveEffectiveVerdict, type IcpcManualVerdict } from "@/lib/icpc-rules";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { JudgeConsoleClient, type JudgeClarRow, type JudgeSubRow } from "./JudgeConsoleClient";

export const metadata: Metadata = { title: "ICPC Judge Console · PXL Arena" };

export default async function IcpcJudgePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.judge", contest.id))) notFound();

  const [problems, teams, canManage, canBalloons, manualReviewRows] = await Promise.all([
    db
      .select({
        id: icpcProblems.id,
        letter: icpcProblems.letter,
        title: icpcProblems.title,
        domjudgeProblemId: icpcProblems.domjudgeProblemId,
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
      .where(eq(icpcTeams.contestId, contest.id)),
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
    db
      .select({
        domjudgeSubmissionId: icpcSubmissionReviews.domjudgeSubmissionId,
        verdict: icpcSubmissionReviews.verdict,
        note: icpcSubmissionReviews.note,
        reviewerName: users.name,
      })
      .from(icpcSubmissionReviews)
      .leftJoin(users, eq(icpcSubmissionReviews.reviewedBy, users.id))
      .where(eq(icpcSubmissionReviews.contestId, contest.id)),
  ]);

  const teamByDjId = new Map(teams.filter((t) => t.domjudgeTeamId).map((t) => [t.domjudgeTeamId!, t]));
  const probByDjId = new Map(problems.filter((p) => p.domjudgeProblemId).map((p) => [p.domjudgeProblemId!, p]));
  const reviewBySubId = new Map(
    manualReviewRows.map((r) => [
      r.domjudgeSubmissionId,
      { verdict: r.verdict as IcpcManualVerdict, note: r.note, reviewerName: r.reviewerName ?? null },
    ]),
  );

  let clarifications: JudgeClarRow[] = [];
  let submissions: JudgeSubRow[] = [];
  let domjudgeError: string | null = null;

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  if (!dj) {
    domjudgeError = canManage
      ? "Server integration is not configured yet. Ask an infrastructure admin to configure DOMjudge."
      : "Server integration is not configured yet. Contact a contest admin.";
  } else if (!djContestId) {
    domjudgeError = canManage
      ? "This contest is not linked to a DOMjudge contest yet. Link or create one in Admin Studio → Overview."
      : "This contest is not linked to a DOMjudge contest yet. Ask a contest admin to link it.";
  } else {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), 4_000);
    });
    // Prevent unhandled rejection if the timer fires after allSettled or unused.
    timeout.catch(() => {});

    let clarsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listClarificationsCached>>>;
    let subsRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listSubmissionsCached>>>;
    let judgRes: PromiseSettledResult<Awaited<ReturnType<typeof dj.listJudgementsCached>>>;
    try {
      [clarsRes, subsRes, judgRes] = await Promise.allSettled([
        Promise.race([dj.listClarificationsCached(djContestId, 4_000), timeout]),
        Promise.race([dj.listSubmissionsCached(djContestId, 3_000), timeout]),
        Promise.race([dj.listJudgementsCached(djContestId, 3_000), timeout]),
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }

    if (clarsRes.status === "fulfilled") {
      const clars = clarsRes.value;
      const repliedToIds = new Set(
        clars
          .filter((x) => x.from_team_id === null && x.reply_to_id)
          .map((x) => x.reply_to_id!),
      );

      clarifications = [...clars]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .map((c) => {
          const prob = c.problem_id ? probByDjId.get(c.problem_id) : null;
          return {
            id: c.id,
            fromTeamDjId: c.from_team_id,
            fromTeamName: c.from_team_id ? (teamByDjId.get(c.from_team_id)?.name ?? `Team ${c.from_team_id}`) : null,
            toTeamDjId: c.to_team_id,
            toTeamName: c.to_team_id ? (teamByDjId.get(c.to_team_id)?.name ?? `Team ${c.to_team_id}`) : null,
            problemId: prob?.id ?? null,
            problemLetter: prob?.letter ?? null,
            text: c.text,
            contestTime: c.contest_time,
            answered: Boolean(c.answered) || repliedToIds.has(c.id),
          };
        });
    }

    if (subsRes.status === "fulfilled") {
      const latestBySub = latestJudgementsBySubmission(judgRes.status === "fulfilled" ? judgRes.value : []);
      submissions = [...subsRes.value]
        .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
        .slice(0, 150)
        .map((s) => {
          const team = teamByDjId.get(s.team_id);
          const prob = probByDjId.get(s.problem_id);
          const j = latestBySub.get(s.id);
          const autoVerdict = j?.verdict ?? "PENDING";
          const rev = reviewBySubId.get(s.id) ?? null;
          const verdict = resolveEffectiveVerdict(contest.judgingMode, autoVerdict, rev?.verdict ?? null);
          return {
            id: s.id,
            teamName: team?.name ?? `Team ${s.team_id}`,
            lab: team?.lab ?? null,
            seat: team?.seat ?? null,
            problemLetter: prob?.letter ?? "?",
            language: s.language_id,
            autoVerdict,
            manualVerdict: rev?.verdict ?? null,
            reviewNote: rev?.note ?? null,
            reviewedByName: rev?.reviewerName ?? null,
            verdict,
            maxRunTimeMs: j?.maxRunTimeMs ?? null,
            contestTime: s.contest_time,
          };
        });
    }

    const firstRejected = [clarsRes, subsRes, judgRes].find(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    if (firstRejected) {
      const err = firstRejected.reason;
      console.error("[icpc/judge] DOMjudge fetch failed", {
        slug: contest.slug,
        domjudgeContestId: djContestId,
        error: err instanceof Error ? { name: err.name, message: err.message, cause: err.cause } : String(err),
      });
      const linkHint = canManage
        ? "Check the linked DOMjudge Contest ID in Admin Studio → Overview."
        : "Ask a contest admin to check the DOMjudge link.";
      if (err instanceof RangeError) {
        domjudgeError = `Linked contest ID "${djContestId}" is invalid. ${linkHint}`;
      } else if (err instanceof DomjudgeApiError) {
        if (err.status === 404) {
          domjudgeError = `Contest "${djContestId}" was not found (HTTP 404). ${linkHint}`;
        } else if (err.status === 401 || err.status === 403) {
          domjudgeError = canManage
            ? `API credentials were rejected (HTTP ${err.status}). Check DOMjudge API user permissions.`
            : `API credentials were rejected (HTTP ${err.status}). Ask a contest admin to check DOMjudge access.`;
        } else {
          domjudgeError = `Upstream returned HTTP ${err.status} for contest "${djContestId}".`;
        }
      } else if (err instanceof SyntaxError) {
        domjudgeError = "Received an unexpected non-JSON response from the judge server.";
      } else {
        domjudgeError = "Unreachable (network error or timeout). Click Refresh once it is back online.";
      }
    }
  }

  return (
    <JudgeConsoleClient
      contest={{
        slug: contest.slug,
        title: contest.title,
        judgingMode: contest.judgingMode,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
      }}
      canManage={canManage}
      canBalloons={canBalloons}
      domjudgeError={domjudgeError}
      problems={problems.map((p) => ({ id: p.id, letter: p.letter, title: p.title }))}
      clarifications={clarifications}
      submissions={submissions}
    />
  );
}
