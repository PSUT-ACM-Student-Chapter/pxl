import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  hasIcpcPermission,
} from "@/lib/icpc";
import type { IcpcApiActor } from "@/lib/icpc-ide-auth";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { getActiveIcpcJudgeSeat } from "@/lib/icpc-judge-invite";
import { loadIcpcSubmissionDetail } from "@/lib/icpc-submissions";
import { SubmissionDetailClient, SubmissionTokenLoader } from "./SubmissionDetailClient";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; submissionId: string }>;
}): Promise<Metadata> {
  const { submissionId } = await params;
  return { title: `Submission #${submissionId} · ICPC · PXL Arena` };
}

export default async function IcpcSubmissionDetailPage({
  params,
}: {
  params: Promise<{ slug: string; submissionId: string }>;
}) {
  const { slug, submissionId } = await params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const [user, teamSession, labJudgeSeat, effective] = await Promise.all([
    currentUser(),
    getCurrentIcpcTeamSession(),
    getActiveIcpcJudgeSeat(contest.id),
    getEffectiveContestState(contest),
  ]);
  const [userIsStaff, userCanJudge] = user
    ? await Promise.all([
        hasAnyIcpcPermission(user, ["icpc.judge", "icpc.manage", "icpc.problems.edit"], contest.id),
        hasIcpcPermission(user, "icpc.judge", contest.id),
      ])
    : [false, false];

  const isStaff = userIsStaff || Boolean(labJudgeSeat);
  const canJudge = userCanJudge || Boolean(labJudgeSeat);

  let actor: IcpcApiActor | null = null;

  // Match ContestHub & icpc-ide-auth precedence: an active team cookie (/c/[shortCode])
  // takes priority so staff testing contestant view see the contestant experience.
  if (teamSession && teamSession.contestId === contest.id) {
    const [team] = await db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
      })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamSession.teamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    if (team) {
      actor = {
        teamId: team.id,
        teamName: team.name,
        domjudgeTeamId: team.domjudgeTeamId,
        lab: team.lab,
        seat: team.seat,
        isStaff: false,
        userId: user?.id ?? null,
      };
    }
  } else if (isStaff && (user || labJudgeSeat)) {
    actor = {
      teamId: null,
      teamName: null,
      domjudgeTeamId: null,
      lab: null,
      seat: null,
      isStaff: true,
      userId: user?.id ?? null,
      isLabJudgeSeat: !userIsStaff && Boolean(labJudgeSeat),
    };
  } else if (user) {
    const linked = await findOrLinkIcpcTeamForUser(contest.id, user);
    if (linked) {
      actor = {
        teamId: linked.id,
        teamName: linked.name,
        domjudgeTeamId: linked.domjudgeTeamId,
        lab: linked.lab,
        seat: linked.seat,
        isStaff: false,
        userId: user.id,
      };
    }
  }

  if (!actor && !effective.publicAcceptedAvailable) {
    return (
      <SubmissionTokenLoader
        slug={contest.slug}
        shortCode={contest.shortCode}
        submissionId={submissionId}
      />
    );
  }

  const result = await loadIcpcSubmissionDetail(contest, actor, submissionId, {
    user,
    canJudge: actor?.isStaff ? canJudge : false,
  });

  if (!result.ok) {
    return (
      <div className="mx-auto max-w-xl border-2 border-line bg-panel p-8 text-center space-y-4">
        <p className="font-pixel text-sm text-signal">
          {result.status === 403 ? "ACCESS RESTRICTED" : "SUBMISSION UNAVAILABLE"}
        </p>
        <p className="font-term text-base text-ink/80">{result.error}</p>
        <div className="flex flex-wrap justify-center gap-2">
          {actor?.isStaff ? (
            <Link href={`/icpc/${contest.slug}/judge`} className="btn btn-primary text-xs">
              ← JUDGE CONSOLE
            </Link>
          ) : (
            <Link href={`/icpc/${contest.slug}`} className="btn btn-primary text-xs">
              ← CONTEST HUB
            </Link>
          )}
        </div>
      </div>
    );
  }

  return <SubmissionDetailClient initialData={result.data} />;
}
