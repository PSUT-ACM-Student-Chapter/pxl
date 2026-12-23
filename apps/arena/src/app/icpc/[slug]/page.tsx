import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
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
import { getEffectiveContestState, computeCachedContestScoreboard } from "@/lib/icpc-control-plane";
import type { ProblemSolveStats } from "@/lib/icpc-hub-problems";
import { resolveProblemJudgingMode } from "@/lib/icpc-rules";
import { vapidPublicKey } from "@/lib/web-push";
import { dateTimeFmt } from "@/components/format";
import { teamLogoutAction } from "@/app/c/[shortCode]/actions";
import { ContestHubClient } from "./ContestHubClient";
import { PublicSolutionsPanel } from "./_components/PublicSolutionsPanel";

export const metadata: Metadata = { title: "ICPC Contest · PXL Arena" };

const HUB_STATUS_STYLE: Record<string, string> = {
  draft: "border-line/50 bg-ink/10 text-ink/75",
  scheduled: "border-sky bg-sky/20 text-ink",
  running: "border-line bg-phosphor text-console",
  ended: "border-amber bg-amber/25 text-ink",
  archived: "border-line/50 bg-console text-paper/80",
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
  const ideLaunchHref = `/api/ide/launch?icpc=${encodeURIComponent(contest.slug)}`;
  const showStrictIdeHero = Boolean(
    activeTeam &&
      !effectiveStaff &&
      contest.idePolicy === "strict_ide" &&
      (effective.status === "running" || initialUpsolving.active),
  );

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/30 pb-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-pixel text-base text-title sm:text-lg truncate">{contest.title}</h1>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase ${HUB_STATUS_STYLE[effective.status] ?? "border-line/50 bg-surface"}`}
            >
              {effective.status}
            </span>
            {effective.isEffectivelyFrozen && (
              <span className="border border-sky-500/70 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-900 dark:text-sky-200">
                ❄ FROZEN
              </span>
            )}
            {initialUpsolving.active && (
              <span className="border border-emerald-600 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                🎓 UPSOLVING
              </span>
            )}
          </div>
          <p className="font-mono text-xs text-ink/65">
            {dateTimeFmt.format(contest.startsAt)} → {dateTimeFmt.format(contest.endsAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTeam ? (
            <div className="flex flex-wrap items-center gap-2 border-2 border-acm/80 bg-acm/10 px-2.5 py-1 font-term text-sm">
              <span>
                <strong>{activeTeam.name}</strong>
                {activeTeam.lab ? ` · ${activeTeam.lab}` : ""}
                {activeTeam.seat ? ` / ${activeTeam.seat}` : ""}
              </span>
              <Link
                href={`/icpc/${contest.slug}/seat-map`}
                className="font-mono text-[11px] font-bold text-acm-dark underline hover:text-title"
                title="Open Lab Seat Map"
              >
                🗺 Seat
              </Link>
              {hasTeamCookie && (
                <form action={teamLogoutAction.bind(null, `/c/${contest.shortCode}`)}>
                  <button type="submit" className="font-mono text-[11px] underline text-ink/70 hover:text-ink">
                    Sign out
                  </button>
                </form>
              )}
            </div>
          ) : (
            <Link href={`/c/${contest.shortCode}`} className="btn btn-primary text-xs">
              TEAM LOGIN
            </Link>
          )}
          {(activeTeam || effectiveStaff) && !showStrictIdeHero && (
            <a
              href={ideLaunchHref}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary text-xs"
            >
              OPEN PXL IDE ↗
            </a>
          )}
          {canBalloons && (
            <Link href={`/icpc/${contest.slug}/balloons`} className="btn btn-ghost text-xs">
              BALLOONS
            </Link>
          )}
          {canJudge && (
            <Link href={`/icpc/${contest.slug}/judge`} className="btn btn-ghost text-xs">
              JUDGE
            </Link>
          )}
          {canManage && (
            <Link href={`/icpc/${contest.slug}/admin`} className="btn btn-ghost text-xs">
              STUDIO
            </Link>
          )}
        </div>
      </header>

      {/* Compact 1-click Contest IDE Entry for strict_ide teams */}
      {showStrictIdeHero && (
        <section className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-2.5 shadow-hard">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0">
            <span className="border border-acm/70 bg-acm/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-acm-dark shrink-0">
              STRICT PXL IDE
            </span>
            <p className="font-term text-sm text-ink/85">
              Submit solutions and test samples directly inside PXL IDE.
            </p>
          </div>
          <a
            href={ideLaunchHref}
            target="_blank"
            rel="noreferrer"
            className="border-2 border-line bg-acm px-4 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110 shrink-0"
          >
            ENTER CONTEST IDE ▶
          </a>
        </section>
      )}

      {effectiveStaff && !contestStarted && (
        <div className="border-2 border-amber bg-amber/15 px-4 py-2 font-term text-sm text-ink">
          <span className="mr-2 font-mono text-xs font-bold uppercase text-amber-900 dark:text-amber-200">STAFF PREVIEW</span>
          Contest status is <strong className="uppercase">{effective.status}</strong> — problem statements and samples are hidden from teams until the contest is running.
        </div>
      )}

      {!activeTeam && !effectiveStaff ? (
        <div className="space-y-4">
          <div className="border-2 border-line bg-panel p-6 sm:p-8 text-center space-y-2.5">
            <p className="font-pixel text-sm text-title">
              {effective.publicAcceptedAvailable
                ? "CONTEST ENDED · PUBLIC ACCEPTED SOLUTIONS"
                : effective.ownTeamCodeAvailable
                  ? "CONTEST ENDED · TEAM CODE ARCHIVE READY"
                  : contestStarted
                    ? "SIGN IN WITH YOUR TEAM TO PARTICIPATE"
                    : "CONTEST HAS NOT STARTED YET"}
            </p>
            <p className="font-term text-base text-ink/75 max-w-2xl mx-auto">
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
          </div>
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
