import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  hasIcpcPermission,
  hasProblemStatement,
} from "@/lib/icpc";
import { areIcpcStatementsOpen } from "@/lib/icpc-rules";
import { isUpsolvingActive, parseUpsolvingPolicy, upsolvingPolicyKvKey } from "@/lib/icpc-upsolving";
import { getKv } from "@/lib/kv";
import { dateTimeFmt } from "@/components/format";
import { teamLogoutAction } from "@/app/c/[shortCode]/actions";
import { ContestHubClient } from "./ContestHubClient";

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

  const [user, teamSession] = await Promise.all([currentUser(), getCurrentIcpcTeamSession()]);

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
    const [linked] = await db
      .select({ id: icpcTeams.id, name: icpcTeams.name, lab: icpcTeams.lab, seat: icpcTeams.seat })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(and(eq(icpcTeamMembers.userId, user.id), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    if (linked) activeTeam = linked;
  }

  // When an admin signs in via /c/[shortCode] (team cookie) to test, respect the contestant view.
  const effectiveStaff = isStaff && !hasTeamCookie;
  const contestStarted = areIcpcStatementsOpen(contest.status, contest.startsAt, contest.endsAt);
  const statementsOpen = effectiveStaff || (contestStarted && Boolean(activeTeam));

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
          samples: icpcProblems.samples,
          statementPath: icpcProblems.statementPath,
          statementVersion: icpcProblems.statementVersion,
        })
        .from(icpcProblems)
        .where(eq(icpcProblems.contestId, contest.id))
        .orderBy(asc(icpcProblems.letter))
    : [];

  const canHaveUpsolving = contest.status === "ended" || contest.status === "archived";
  const [statementAvail, rawUpsolving] = await Promise.all([
    problems.length > 0
      ? Promise.all(problems.map((p) => hasProblemStatement(contest.id, p.id, p.statementVersion)))
      : Promise.resolve([]),
    canHaveUpsolving ? getKv(upsolvingPolicyKvKey(contest.id)) : Promise.resolve(null),
  ]);
  const upsolvingPolicy = parseUpsolvingPolicy(rawUpsolving);
  const initialUpsolving = {
    active: isUpsolvingActive(contest.status, upsolvingPolicy),
    codeforcesUrl: upsolvingPolicy.codeforcesUrl,
    note: upsolvingPolicy.note,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`border px-2 py-0.5 font-mono text-xs font-bold uppercase ${HUB_STATUS_STYLE[contest.status] ?? "border-line/50 bg-surface"}`}
            >
              {contest.status}
            </span>
            {contest.isFrozen && (
              <span className="border border-line bg-sky px-2 py-0.5 font-mono text-xs font-bold text-ink">
                SCOREBOARD FROZEN
              </span>
            )}
            {initialUpsolving.active && (
              <span className="border border-emerald-600 bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
                🎓 UPSOLVING OPEN
              </span>
            )}
          </div>
          <h1 className="font-pixel text-lg text-title sm:text-xl">{contest.title}</h1>
          <p className="font-term text-base text-ink/70">
            {dateTimeFmt.format(contest.startsAt)} → {dateTimeFmt.format(contest.endsAt)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTeam ? (
            <div className="flex items-center gap-2 border-2 border-acm bg-acm/10 px-3 py-1 font-term text-sm">
              <span>
                Team: <strong>{activeTeam.name}</strong>
                {activeTeam.lab ? ` · ${activeTeam.lab}` : ""}
                {activeTeam.seat ? ` / ${activeTeam.seat}` : ""}
              </span>
              {hasTeamCookie && (
                <form action={teamLogoutAction.bind(null, `/c/${contest.shortCode}`)}>
                  <button type="submit" className="font-mono text-xs underline text-ink/70 hover:text-ink">
                    SIGN OUT
                  </button>
                </form>
              )}
            </div>
          ) : (
            <Link href={`/c/${contest.shortCode}`} className="btn btn-primary text-xs">
              TEAM LOGIN
            </Link>
          )}
          {(activeTeam || effectiveStaff) && (
            <a
              href={`/api/ide/launch?icpc=${encodeURIComponent(contest.slug)}`}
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
              JUDGE CONSOLE
            </Link>
          )}
          {canManage && (
            <Link href={`/icpc/${contest.slug}/admin`} className="btn btn-ghost text-xs">
              ADMIN STUDIO
            </Link>
          )}
        </div>
      </div>

      {effectiveStaff && !contestStarted && (
        <div className="border-2 border-amber bg-amber/15 px-4 py-2.5 font-term text-base text-ink">
          <span className="mr-2 font-mono text-xs font-bold uppercase text-amber">STAFF PREVIEW</span>
          Contest status is <strong className="uppercase">{contest.status}</strong> — problem statements and samples are hidden from teams until the contest is running.
        </div>
      )}

      {!activeTeam && !effectiveStaff ? (
        <div className="border-2 border-line bg-panel p-8 text-center space-y-2">
          <p className="font-pixel text-sm text-title">
            {contestStarted ? "SIGN IN WITH YOUR TEAM TO PARTICIPATE" : "CONTEST HAS NOT STARTED YET"}
          </p>
          <p className="font-term text-base text-ink/70">
            {contestStarted
              ? "Use your desk credentials or linked Arena account via Team Login above to view problems, scoreboard, and clarifications."
              : "Sign in with your team credentials above. Problem statements and sample test cases will unlock automatically when the contest begins."}
          </p>
        </div>
      ) : (
        <ContestHubClient
          slug={contest.slug}
          idePolicy={contest.idePolicy}
          contestStatus={contest.status}
          initialFrozen={contest.isFrozen}
          initialAnnouncements={contest.announcements ?? []}
          initialUpsolving={initialUpsolving}
          isStaff={effectiveStaff}
          canSubmit={Boolean(activeTeam)}
          blockPostAcSubmissions={contest.blockPostAcSubmissions}
          problems={problems.map((p, idx) => ({
            id: p.id,
            letter: p.letter,
            title: p.title,
            balloonColor: p.balloonColor,
            balloonLabel: p.balloonLabel,
            timeLimitMs: p.timeLimitMs,
            memoryLimitMb: p.memoryLimitMb,
            sampleCount: p.samples.length,
            hasStatementPdf: Boolean(p.statementPath),
            hasStatementText: Boolean(statementAvail[idx]),
          }))}
        />
      )}
    </div>
  );
}
