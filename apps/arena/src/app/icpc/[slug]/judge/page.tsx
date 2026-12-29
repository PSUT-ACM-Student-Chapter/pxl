import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, icpcStaff, users } from "@/db";
import { baseUrl } from "@/lib/base-url";
import { serverNow } from "@/lib/clock";
import { getIcpcContestBySlug, getIcpcRolePolicy } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";
import { resolveIcpcJudgeActor } from "@/lib/icpc-judge-auth";
import {
  getContestJudgeInviteConfig,
  listContestJudgeRequests,
  listPendingJudgeRequests,
  toJudgeInviteAdminView,
} from "@/lib/icpc-judge-invite";
import { maskEmailForDelegator } from "@/lib/icpc-judge-invite-utils";
import {
  getContestSubmissionHandlers,
  judgeNotesKvKey,
  parseJudgeHandoffNotes,
} from "@/lib/icpc-judge-presence";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { getKv } from "@/lib/kv";
import { currentTheme } from "@/lib/theme";
import { vapidPublicKey } from "@/lib/web-push";
import { JudgeConsoleClient } from "./JudgeConsoleClient";

export const metadata: Metadata = { title: "ICPC Judge Console · PXL Arena" };

export default async function IcpcJudgePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ panel?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();

  const actor = await resolveIcpcJudgeActor(contest.id, { mode: "full" });
  if (!actor) notFound();

  const [data, serverNowMs, rawJudgeNotes, judgeReqBundle, inviteCfg, rolePolicy, judgeStaffRows, appBaseUrl, theme] =
    await Promise.all([
      loadJudgeConsoleData(contest, { canManage: actor.canManage }),
      serverNow(),
      getKv(judgeNotesKvKey(contest.id)),
      actor.canDelegateJudges
        ? listContestJudgeRequests(contest.id)
        : actor.canApproveJudges
          ? listPendingJudgeRequests(contest.id).then((pending) => ({
              pending,
              activeLabPasses: [],
              activeDomjudgeGrants: [],
            }))
          : Promise.resolve({ pending: [], activeLabPasses: [], activeDomjudgeGrants: [] }),
      actor.canDelegateJudges ? getContestJudgeInviteConfig(contest.id) : Promise.resolve(null),
      actor.canManage || actor.canDelegateJudges ? getIcpcRolePolicy(contest.id) : Promise.resolve(null),
      actor.canDelegateJudges
        ? db
            .select({
              userId: icpcStaff.userId,
              name: users.name,
              email: users.email,
            })
            .from(icpcStaff)
            .innerJoin(users, eq(icpcStaff.userId, users.id))
            .where(and(eq(icpcStaff.contestId, contest.id), eq(icpcStaff.role, "judge")))
            .orderBy(asc(users.name))
        : Promise.resolve([]),
      actor.canDelegateJudges ? baseUrl() : Promise.resolve(""),
      currentTheme(),
    ]);

  const initialOpenSharePanel =
    query.panel === "share" && (actor.canDelegateJudges || actor.canApproveJudges);

  return (
    <JudgeConsoleClient
      contest={{
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        status: contest.status,
        judgingMode: contest.judgingMode,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
      }}
      baseUrl={appBaseUrl}
      initialTheme={theme}
      currentUserId={actor.actorId}
      canManage={actor.canManage}
      canDelegateJudges={actor.canDelegateJudges}
      canManagePolicy={actor.canManagePolicy}
      canBalloons={actor.canBalloons}
      canApproveJudges={actor.canApproveJudges}
      canGrantDomjudge={actor.canGrantDomjudge}
      canOpenDomjudge={actor.canOpenDomjudge}
      isLabJudgePass={actor.kind === "seat"}
      judgeDisplayName={actor.displayName}
      initialOpenSharePanel={initialOpenSharePanel}
      initialJudgesCanDelegatePolicy={Boolean(
        rolePolicy?.roleCapabilities.judge.includes("icpc.judge.delegate"),
      )}
      initialJudgeInvite={toJudgeInviteAdminView(inviteCfg)}
      initialPendingJudgeRequests={judgeReqBundle.pending}
      initialActiveLabPasses={judgeReqBundle.activeLabPasses}
      initialJudgeStaff={
        actor.canManage
          ? judgeStaffRows
          : judgeStaffRows.map((m) => ({ ...m, email: maskEmailForDelegator(m.email) }))
      }
      pushPublicKey={actor.kind === "user" ? vapidPublicKey() : null}
      initialServerNowMs={serverNowMs}
      initialDomjudgeError={data.domjudgeError}
      isNativeBackend={data.isNativeBackend}
      initialClarAutoArchiveMinutes={data.clarAutoArchiveMinutes}
      initialClarificationCounts={data.clarificationCounts}
      initialHasMoreClarifications={data.hasMoreClarifications}
      initialTotalSubmissionsCount={data.totalSubmissionsCount}
      problems={data.problems}
      teams={data.teams}
      initialThreads={data.threads}
      initialSubmissions={data.submissions}
      initialSubmissionHandlers={getContestSubmissionHandlers(contest.id)}
      initialJudgeNotes={parseJudgeHandoffNotes(rawJudgeNotes)}
      initialProblemHealth={data.problemHealth}
      initialDomjudgeHealth={data.domjudgeHealth}
      initialUnclaimedBalloonsCount={data.unclaimedBalloonsCount}
    />
  );
}
