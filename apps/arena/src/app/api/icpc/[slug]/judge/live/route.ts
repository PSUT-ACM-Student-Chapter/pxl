import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasIcpcPermission } from "@/lib/icpc";
import { loadJudgeConsoleData } from "@/lib/icpc-judge";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const [canJudge, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.judge", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canJudge) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const data = await loadJudgeConsoleData(contest, { canManage, notifyCritical: true });
  return Response.json(
    {
      ok: true,
      serverNowMs: Date.now(),
      contest: {
        status: contest.status,
        isFrozen: contest.isFrozen,
        startsAt: contest.startsAt.toISOString(),
        endsAt: contest.endsAt.toISOString(),
      },
      threads: data.threads,
      submissions: data.submissions,
      problemHealth: data.problemHealth,
      domjudgeHealth: data.domjudgeHealth,
      unclaimedBalloonsCount: data.unclaimedBalloonsCount,
      domjudgeError: data.domjudgeError,
      clarificationsOk: data.clarificationsOk,
      submissionsOk: data.submissionsOk,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
