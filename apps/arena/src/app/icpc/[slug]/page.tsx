import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { teamLogoutAction } from "@/app/c/[shortCode]/actions";
import { dateTimeFmt } from "@/components/format";
import { Badge, ButtonLink, Card, PageHeader, type BadgeTone } from "@/components/ui";
import { db, icpcProblems, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  getIcpcRolePolicy,
  hasAnyIcpcPermission,
  hasIcpcPermission,
  hasProblemStatement,
} from "@/lib/icpc";
import { computeCachedContestScoreboard, getEffectiveContestState } from "@/lib/icpc-control-plane";
import type { ProblemSolveStats } from "@/lib/icpc-hub-problems";
import { resolveProblemJudgingMode } from "@/lib/icpc-rules";
import { vapidPublicKey } from "@/lib/web-push";
import { PublicSolutionsPanel } from "./_components/PublicSolutionsPanel";
import { ContestHubClient } from "./ContestHubClient";

export const metadata: Metadata = { title: "ICPC Contest · PXL Arena" };

const HUB_STATUS_TONE: Record<string, BadgeTone> = {
  draft: "neutral",
  scheduled: "info",
  running: "live",
  ended: "warning",
  archived: "neutral",
};

export default async function IcpcContestHubPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const [user, teamSession, effective, rolePolicy] = await Promise.all([
    currentUser(),
    getCurrentIcpcTeamSession(),
    getEffectiveContestState(contest),
    getIcpcRolePolicy(contest.id),
  ]);

  const [canManage, canJudge, canBalloons, isStaff] = await Promise.all([
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasIcpcPermission(user, "icpc.judge", contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id),
  ]);

  let activeTeam: { id: string; name: string; lab: string | null; seat: string | null } | null = null;
  let hasTeamCookie = false;

  if (teamSession && teamSession.contestId === contest.id) {
    const [team] = await db
      .select({ id: icpcTeams.id, name: icpcTeams.name, lab: icpcTeams.lab, seat: icpcTeams.seat })
      .from(icpcTeams)
      .where(eq(icpcTeams.id, teamSession.teamId))
      .limit(1);
    if (team) {
      activeTeam = team;
      hasTeamCookie = true;
    }
  } else if (user) {
    activeTeam = await findOrLinkIcpcTeamForUser(contest.id, user);
  }

  // When an admin signs in via /c/[shortCode] (team cookie) to test, respect the contestant view.
  const effectiveStaff = isStaff && !hasTeamCookie;
  const contestStarted = effective.statementsOpen;
  const statementsOpen = effectiveStaff || (contestStarted && Boolean(activeTeam));
  const canSeeSolveCounts = effectiveStaff || rolePolicy.contestantAccess.allowScoreboard;

  const problems = statementsOpen
    ? await db
        .select({
          id: icpcProblems.id,
          letter: icpcProblems.letter,
          title: icpcProblems.title,
          balloonColor: icpcProblems.balloonColor,
          balloonLabel: icpcProblems.balloonLabel,
          timeLimitMs: icpcProblems.timeLimitMs,
          memoryLimitMb: icpcProblems.memoryLimitMb,
          judgingMode: icpcProblems.judgingMode,
          samples: icpcProblems.samples,
          statementPath: icpcProblems.statementPath,
          statementVersion: icpcProblems.statementVersion,
        })
        .from(icpcProblems)
        .where(eq(icpcProblems.contestId, contest.id))
        .orderBy(asc(icpcProblems.letter))
    : [];

  const [statementAvail, solveStatsByProblemId] = await Promise.all([
    problems.length > 0
      ? Promise.all(problems.map((p) => hasProblemStatement(contest.id, p.id, p.statementVersion)))
      : Promise.resolve([] as boolean[]),
    contestStarted && canSeeSolveCounts && contest.domjudgeContestId && problems.length > 0
      ? computeCachedContestScoreboard(contest, effective, {
          publicOnly: !effectiveStaff,
          actorTeamId: activeTeam?.id ?? null,
          scope: effective.standingsPolicy.hubDefaultScope,
        })
          .then((board): Record<string, ProblemSolveStats> | null =>
            board.domjudgeConnected ? board.solveStatsByProblemId : null,
          )
          .catch(() => null)
      : Promise.resolve(null as Record<string, ProblemSolveStats> | null),
  ]);
  const initialUpsolving = {
    active: effective.upsolvingActive,
    codeforcesUrl: effective.upsolvingPolicy.codeforcesUrl,
    note: effective.upsolvingPolicy.note,
  };
  const encodedSlug = encodeURIComponent(contest.slug);
  const encodedShortCode = encodeURIComponent(contest.shortCode);
  const ideLaunchHref = `/api/ide/launch?icpc=${encodedSlug}`;
  const showStrictIdeHero = Boolean(
    activeTeam &&
      !effectiveStaff &&
      contest.idePolicy === "strict_ide" &&
      (effective.status === "running" || initialUpsolving.active),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={contest.title}
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={HUB_STATUS_TONE[effective.status] ?? "neutral"} className="uppercase">
              {effective.status === "running" ? "● LIVE" : effective.status}
            </Badge>
            {effective.isEffectivelyFrozen && <Badge tone="info">❄ Frozen</Badge>}
            {initialUpsolving.active && <Badge tone="success">🎓 Upsolving</Badge>}
          </div>
        }
        subtitle={
          <span className="font-mono text-xs text-ink/70">
            {dateTimeFmt.format(contest.startsAt)} → {dateTimeFmt.format(contest.endsAt)}
          </span>
        }
        actions={
          <>
            {activeTeam ? (
              <div className="flex flex-wrap items-center gap-2 rounded-[2px] border-2 border-acm/75 bg-acm/10 px-2.5 py-1 text-xs">
                <span>
                  <strong className="text-title">{activeTeam.name}</strong>
                  {activeTeam.lab ? ` · ${activeTeam.lab}` : ""}
                  {activeTeam.seat ? ` / ${activeTeam.seat}` : ""}
                </span>
                <Link
                  href={`/icpc/${encodedSlug}/seat-map`}
                  className="font-mono text-[11px] font-bold text-acm-dark underline hover:text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:px-2"
                  title="Open Lab Seat Map"
                >
                  🗺 Seat
                </Link>
                {hasTeamCookie && (
                  <form action={teamLogoutAction.bind(null, `/c/${encodedShortCode}`)}>
                    <button
                      type="submit"
                      className="cursor-pointer font-mono text-[11px] text-ink/70 underline hover:text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:px-2"
                    >
                      Sign out
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <ButtonLink href={`/c/${encodedShortCode}`} variant="primary" size="sm">
                Team login
              </ButtonLink>
            )}
            {(activeTeam || effectiveStaff) && !showStrictIdeHero && (
              <ButtonLink
                href={ideLaunchHref}
                external
                variant={activeTeam ? "primary" : "secondary"}
                size="sm"
              >
                Open PXL IDE ↗
              </ButtonLink>
            )}
            {canBalloons && (
              <ButtonLink href={`/icpc/${encodedSlug}/balloons`} variant="ghost" size="sm">
                Balloons
              </ButtonLink>
            )}
            {canJudge && (
              <ButtonLink href={`/icpc/${encodedSlug}/judge`} variant="ghost" size="sm">
                Judge
              </ButtonLink>
            )}
            {canManage && (
              <ButtonLink href={`/icpc/${encodedSlug}/admin`} variant="ghost" size="sm">
                Studio
              </ButtonLink>
            )}
          </>
        }
      />

      {/* Compact 1-click Contest IDE Entry for strict_ide teams */}
      {showStrictIdeHero && (
        <Card tone="highlight" padding="sm" className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Badge tone="info">Strict PXL IDE</Badge>
            <p className="text-sm text-ink/85">
              Submit solutions and test samples directly inside PXL IDE.
            </p>
          </div>
          <ButtonLink href={ideLaunchHref} external variant="primary" size="sm">
            Enter Contest IDE ▶
          </ButtonLink>
        </Card>
      )}

      {effectiveStaff && !contestStarted && (
        <div className="rounded-[2px] border-2 border-amber bg-amber/15 px-4 py-2 text-sm text-ink">
          <Badge tone="warning" className="mr-2 uppercase">
            Staff preview
          </Badge>
          Contest status is <strong className="uppercase">{effective.status}</strong> — problem statements and samples are hidden from teams until the contest is running.
        </div>
      )}

      {!activeTeam && !effectiveStaff ? (
        <div className="space-y-4">
          <Card padding="none" className="space-y-2.5 p-6 text-center sm:p-8">
            <p className="font-pixel text-sm text-title">
              {effective.publicAcceptedAvailable
                ? "Contest Ended · Public Accepted Solutions"
                : effective.ownTeamCodeAvailable
                  ? "Contest Ended · Team Code Archive Ready"
                  : contestStarted
                    ? "Sign in with your team to participate"
                    : "Contest has not started yet"}
            </p>
            <p className="mx-auto max-w-2xl text-sm text-ink/80">
              {effective.publicAcceptedAvailable
                ? effective.ownTeamCodeAvailable
                  ? "Browse Accepted (AC) solutions below, or sign in via Team Login above to view, download, or import your team's private IDE files and submissions."
                  : "Browse Accepted (AC) solutions from participating teams below for post-contest learning."
                : effective.ownTeamCodeAvailable
                  ? "Sign in with your team credentials or linked Arena account via Team Login above to view, download (.zip), or import your team's contest code."
                  : contestStarted
                    ? "Use your desk credentials or linked Arena account via Team Login above to view problems, scoreboard, and clarifications."
                    : "Sign in with your team credentials above. Problem statements and sample test cases will unlock automatically when the contest begins."}
            </p>
          </Card>
          {effective.publicAcceptedAvailable && <PublicSolutionsPanel slug={contest.slug} />}
        </div>
      ) : (
        <ContestHubClient
          slug={contest.slug}
          idePolicy={contest.idePolicy}
          contestStatus={effective.status}
          initialFrozen={effective.isEffectivelyFrozen}
          initialAnnouncements={contest.announcements ?? []}
          initialUpsolving={initialUpsolving}
          initialCodeArchive={{
            ownTeamCodeAvailable: effective.ownTeamCodeAvailable,
            publicAcceptedAvailable: effective.publicAcceptedAvailable,
          }}
          initialStandingsPolicy={effective.standingsPolicy}
          isStaff={effectiveStaff}
          canSubmit={Boolean(activeTeam)}
          blockPostAcSubmissions={contest.blockPostAcSubmissions}
          contestantAccess={rolePolicy.contestantAccess}
          contestantAlertsEnabled={rolePolicy.notifications.contest_announcements.includes("contestant")}
          pushPublicKey={vapidPublicKey()}
          isSignedInUser={Boolean(user)}
          problems={problems.map((p, idx) => {
            const stats = canSeeSolveCounts && solveStatsByProblemId ? solveStatsByProblemId[p.id] : null;
            return {
              id: p.id,
              letter: p.letter,
              title: p.title,
              balloonColor: p.balloonColor,
              balloonLabel: p.balloonLabel,
              timeLimitMs: p.timeLimitMs,
              memoryLimitMb: p.memoryLimitMb,
              judgingMode: resolveProblemJudgingMode(contest.judgingMode, p.judgingMode),
              sampleCount: p.samples.length,
              samples: p.samples,
              hasStatementPdf: Boolean(p.statementPath),
              hasStatementText: Boolean(statementAvail[idx]),
              statementVersion: p.statementVersion,
              ...(stats
                ? {
                    solvedCount: stats.solvedCount,
                    attemptedCount: stats.attemptedCount,
                  }
                : {}),
            };
          })}
        />
      )}
    </div>
  );
}
