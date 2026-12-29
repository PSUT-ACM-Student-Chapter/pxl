import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { checkRatedEligibility } from "@pxl/rating";
import { teamLogoutAction } from "@/app/c/[shortCode]/actions";
import { ContestClassBadge } from "@/components/ArenaRatingUi";
import { ArenaRatingChangesView } from "@/components/ArenaRatingWidgets";
import { dateTimeFmt } from "@/components/format";
import { Badge, ButtonLink, Card, PageHeader, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { db, forms, icpcProblems, icpcTeams } from "@/db";
import { getArenaRatingConfig, getPublishedSourceRatingChanges } from "@/lib/arena-rating";
import { currentUser, isTestUser } from "@/lib/auth";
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
import {
  formatParticipantModeLabel,
  normalizeParticipantMode,
  normalizeRegistrationMode,
  supportsSoloSelfRegister,
} from "@/lib/icpc-registration";
import { resolveProblemJudgingMode } from "@/lib/icpc-rules";
import { computeProblemsetBookletVersion } from "@/lib/icpc-problemset-booklet";
import {
  buildSignedProblemsetPdfPath,
  buildSignedStatementPdfPath,
  mintStatementPdfToken,
} from "@/lib/icpc-statement-token";
import { checkFeature } from "@/lib/policy";
import { vapidPublicKey } from "@/lib/web-push";
import { ContestRegisterCard } from "./_components/ContestRegisterCard";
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

  const participantMode = normalizeParticipantMode(contest.participantMode);
  const registrationMode = normalizeRegistrationMode(contest.registrationMode);
  const isOpenRegistration = registrationMode === "self_register";

  const [user, teamSession, effective, rolePolicy, arenaRatingsGate] = await Promise.all([
    currentUser(),
    getCurrentIcpcTeamSession(),
    getEffectiveContestState(contest),
    getIcpcRolePolicy(contest.id),
    checkFeature("arena_ratings"),
  ]);

  const ratingsVisible = arenaRatingsGate.visible;
  const [
    canManage,
    canJudge,
    canBalloons,
    isStaff,
    teamLookup,
    arenaRatingConfig,
    publishedRatings,
    linkedForm,
  ] = await Promise.all([
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasIcpcPermission(user, "icpc.judge", contest.id),
    hasAnyIcpcPermission(user, ["icpc.balloons.run", "icpc.balloons.manage"], contest.id),
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id),
    teamSession && teamSession.contestId === contest.id
      ? db
          .select({
            id: icpcTeams.id,
            name: icpcTeams.name,
            lab: icpcTeams.lab,
            seat: icpcTeams.seat,
            category: icpcTeams.category,
            loginUsername: icpcTeams.loginUsername,
          })
          .from(icpcTeams)
          .where(eq(icpcTeams.id, teamSession.teamId))
          .limit(1)
          .then((rows) => (rows[0] ? { team: rows[0], hasCookie: true } : { team: null, hasCookie: false }))
      : user
        ? findOrLinkIcpcTeamForUser(contest.id, user).then((team) => ({ team, hasCookie: false }))
        : Promise.resolve({ team: null, hasCookie: false }),
    participantMode === "solo" ? getArenaRatingConfig() : Promise.resolve(null),
    ratingsVisible && participantMode === "solo" && contest.arenaRated
      ? getPublishedSourceRatingChanges("icpc", contest.id)
      : Promise.resolve(null),
    contest.sourceFormId
      ? db
          .select({ slug: forms.slug, status: forms.status })
          .from(forms)
          .where(and(eq(forms.id, contest.sourceFormId), isNull(forms.deletedAt), ne(forms.status, "draft")))
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
  ]);

  const isSoloSelfRegister = supportsSoloSelfRegister(
    participantMode,
    registrationMode,
    Boolean(linkedForm),
  );
  const activeTeam = teamLookup.team;
  const hasTeamCookie = teamLookup.hasCookie;

  const showArenaRated = participantMode === "solo" && contest.arenaRated && ratingsVisible;
  const soloEligibility =
    isSoloSelfRegister && showArenaRated && user
      ? isTestUser(user)
        ? ({ eligible: false as const, reason: "Ephemeral sandbox test accounts join Out of Competition (Unrated)." })
        : checkRatedEligibility(user.arenaRating, {
            ratedMinRating: contest.ratedMinRating,
            ratedMaxRating: contest.ratedMaxRating,
            allowUnrated: contest.allowUnrated,
          })
      : { eligible: true as const };

  const registeredEntry =
    activeTeam && user
      ? {
          teamName: activeTeam.name,
          category: activeTeam.category,
          isSoloSelfRegistered: activeTeam.loginUsername === `solo-${user.id}`,
        }
      : null;

  const isEndedOrArchived = effective.status === "ended" || effective.status === "archived";
  const isLabPasscodeOnlySession = Boolean(activeTeam && !user);
  const showRegistrationCard =
    !isEndedOrArchived &&
    !isLabPasscodeOnlySession &&
    (isOpenRegistration || Boolean(linkedForm && linkedForm.status === "open"));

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
          actorTeamId: null,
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
            <Badge tone="neutral">{formatParticipantModeLabel(participantMode)}</Badge>
            {participantMode === "solo" && (
              <ContestClassBadge contestClass={contest.contestClass ?? "bo"} rated={showArenaRated} />
            )}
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
                {participantMode !== "solo" && (
                  <Link
                    href={`/icpc/${encodedSlug}/seat-map`}
                    className="font-mono text-[11px] font-bold text-acm-dark underline hover:text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center pointer-coarse:px-2"
                    title="Open Lab Seat Map"
                  >
                    🗺 Seat
                  </Link>
                )}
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
            ) : participantMode === "solo" && isOpenRegistration ? null : (
              <ButtonLink
                href={`/c/${encodedShortCode}`}
                variant={showRegistrationCard ? "secondary" : "primary"}
                size="sm"
              >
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
            <ButtonLink href={`/contests/${contest.id}/stage`} variant="ghost" size="sm">
              🎬 Stage
            </ButtonLink>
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

      {showRegistrationCard && (
        <ContestRegisterCard
          slug={contest.slug}
          participantMode={participantMode}
          canSoloOneClick={isSoloSelfRegister}
          contestClass={contest.contestClass ?? null}
          arenaRated={showArenaRated}
          contestStatus={effective.status}
          ratedMinRating={contest.ratedMinRating}
          ratedMaxRating={contest.ratedMaxRating}
          allowUnrated={contest.allowUnrated}
          signedIn={Boolean(user)}
          userArenaRating={user?.arenaRating ?? null}
          rankLadder={arenaRatingConfig?.rankLadder ?? null}
          registeredEntry={registeredEntry}
          eligibilityReason={soloEligibility.eligible ? null : soloEligibility.reason}
          linkedForm={linkedForm}
        />
      )}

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
                    ? showRegistrationCard
                      ? "Register above to jump straight into the round"
                      : "Sign in with your team to participate"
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
                    ? showRegistrationCard
                      ? "Register above with your Arena account (or sign in via Team Login) to unlock problem statements, live scoreboard, and submissions immediately."
                      : "Use your desk credentials or linked Arena account via Team Login above to view problems, scoreboard, and clarifications."
                    : showRegistrationCard
                      ? "Register above before the round begins. Problem statements and samples will unlock automatically when the contest starts."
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
          initialTeamId={activeTeam?.id ?? null}
          blockPostAcSubmissions={contest.blockPostAcSubmissions}
          contestantAccess={rolePolicy.contestantAccess}
          contestantAlertsEnabled={rolePolicy.notifications.contest_announcements.includes("contestant")}
          pushPublicKey={vapidPublicKey()}
          isSignedInUser={Boolean(user)}
          initialProblemsetPdfUrl={
            contestStarted && problems.length > 0
              ? (() => {
                  const tok = mintStatementPdfToken({
                    contestId: contest.id,
                    target: "booklet",
                    version: computeProblemsetBookletVersion(problems, contest),
                    nowSec: Math.floor(effective.nowMs / 1000),
                  });
                  return tok ? buildSignedProblemsetPdfPath(contest.slug, tok) : null;
                })()
              : null
          }
          problems={problems.map((p, idx) => {
            const stats = canSeeSolveCounts && solveStatsByProblemId ? solveStatsByProblemId[p.id] : null;
            const pdfTok =
              contestStarted && p.statementPath
                ? mintStatementPdfToken({
                    contestId: contest.id,
                    target: p.id,
                    version: String(p.statementVersion),
                    nowSec: Math.floor(effective.nowMs / 1000),
                  })
                : null;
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
              ...(pdfTok
                ? { statementPdfUrl: buildSignedStatementPdfPath(contest.slug, p.id, pdfTok) }
                : {}),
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

      {publishedRatings?.event?.status === "finalized" && arenaRatingConfig ? (
        <Window title="ARENA RATING CHANGES">
          <ArenaRatingChangesView
            sourceType="icpc"
            semesterName={publishedRatings.semesterName}
            rankLadder={arenaRatingConfig.rankLadder}
            provisionalCount={arenaRatingConfig.provisionalCount}
            allTime={publishedRatings.allTime}
            semester={publishedRatings.semester}
          />
        </Window>
      ) : null}
    </div>
  );
}
