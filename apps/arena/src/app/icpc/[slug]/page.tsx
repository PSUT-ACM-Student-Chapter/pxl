import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, icpcProblems, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getCurrentIcpcTeamSession, getIcpcContestBySlug, hasAnyIcpcPermission, hasIcpcPermission } from "@/lib/icpc";
import { dateTimeFmt } from "@/components/format";
import { teamLogoutAction } from "@/app/c/[shortCode]/actions";

export const metadata: Metadata = { title: "ICPC Contest · PXL Arena" };

export default async function IcpcContestHubPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const [user, teamSession, problems] = await Promise.all([
    currentUser(),
    getCurrentIcpcTeamSession(),
    db.select().from(icpcProblems).where(eq(icpcProblems.contestId, contest.id)).orderBy(asc(icpcProblems.letter)),
  ]);

  const [canManage, isStaff] = await Promise.all([
    hasIcpcPermission(user, "icpc.manage", contest.id),
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id),
  ]);
  const activeTeam =
    teamSession && teamSession.contestId === contest.id
      ? (await db.select().from(icpcTeams).where(eq(icpcTeams.id, teamSession.teamId)).limit(1))[0] ?? null
      : null;

  const contestStarted = contest.status === "running" || contest.status === "ended" || contest.status === "archived";
  const statementsOpen = isStaff || (contestStarted && Boolean(activeTeam));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs uppercase border border-line/50 bg-paper px-2 py-0.5">
              {contest.status}
            </span>
            {contest.isFrozen && (
              <span className="border border-line bg-sky px-2 py-0.5 font-mono text-xs font-bold text-console">
                SCOREBOARD FROZEN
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
              <form action={teamLogoutAction.bind(null, `/c/${contest.shortCode}`)}>
                <button type="submit" className="font-mono text-xs underline text-ink/70 hover:text-ink">
                  SIGN OUT
                </button>
              </form>
            </div>
          ) : (
            <Link href={`/c/${contest.shortCode}`} className="btn btn-primary text-xs">
              TEAM LOGIN
            </Link>
          )}
          <a
            href={`/api/ide/launch?icpc=${encodeURIComponent(contest.slug)}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary text-xs"
          >
            OPEN PXL IDE ↗
          </a>
          {canManage && (
            <Link href={`/icpc/${contest.slug}/admin`} className="btn btn-ghost text-xs">
              ADMIN STUDIO
            </Link>
          )}
        </div>
      </div>

      {!statementsOpen ? (
        <div className="border-2 border-line bg-panel p-8 text-center space-y-2">
          <p className="font-pixel text-sm text-title">CONTEST HAS NOT STARTED YET</p>
          <p className="font-term text-base text-ink/70">
            Problem statements and sample test cases will unlock automatically when the contest begins.
          </p>
        </div>
      ) : problems.length === 0 ? (
        <div className="border-2 border-line bg-panel p-8 text-center space-y-2">
          <p className="font-pixel text-sm text-title">NO PROBLEMS PUBLISHED YET</p>
          <p className="font-term text-base text-ink/70">Problems will appear here once uploaded by the judges.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {problems.map((p) => (
            <div key={p.id} className="border-2 border-line bg-panel p-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span
                  className="flex h-10 w-10 items-center justify-center border-2 border-line font-pixel text-sm text-white"
                  style={{ backgroundColor: p.balloonColor }}
                >
                  {p.letter}
                </span>
                <div>
                  <h2 className="font-pixel text-sm text-title">{p.title}</h2>
                  <p className="font-term text-sm text-ink/70">
                    {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.samples.length} sample(s)
                  </p>
                </div>
              </div>
              {p.statementPath && (
                <a
                  href={`/api/icpc/${contest.slug}/problems/${p.id}/statement`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-ghost text-xs"
                >
                  STATEMENT PDF ↗
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
