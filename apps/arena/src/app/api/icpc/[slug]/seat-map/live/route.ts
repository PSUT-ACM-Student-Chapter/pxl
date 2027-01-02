import { and, asc, eq, inArray } from "drizzle-orm";
import { db, icpcBalloons, icpcPrintJobs, icpcProblems, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { syncBalloonsFromDomjudge } from "@/lib/icpc-balloons";
import { jsonWithEtag } from "@/lib/icpc-etag";
import { getGlobalTtlCache, getIcpcCacheGen } from "@/lib/icpc-runtime-cache";

export const dynamic = "force-dynamic";

const SEAT_MAP_CACHE_TTL_MS = 3_000;
const DOMJUDGE_BALLOON_SYNC_TTL_MS = 15_000;
const seatMapCache = getGlobalTtlCache<Record<string, unknown>>("icpc:seat-map-live", 32);
const domjudgeBalloonSyncGate = getGlobalTtlCache<boolean>("icpc:seat-map-dj-sync", 32);

/**
 * GET /api/icpc/[slug]/seat-map/live
 * Staff & runner live telemetry for the Visual Lab Seat Map:
 * team seat/online status, pending balloons per team, and active print-job counts.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const user = await currentUser();
  const allowed = await hasAnyIcpcPermission(
    user,
    ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
    contest.id,
  );
  if (!allowed) return reply({ ok: false, error: "Forbidden." }, 403);

  const cacheKey = `${contest.id}:g${getIcpcCacheGen()}`;
  const payload = await seatMapCache.getOrLoad(cacheKey, SEAT_MAP_CACHE_TTL_MS, async () => {
    if (contest.domjudgeContestId && contest.judgeBackend !== "native") {
      await domjudgeBalloonSyncGate.getOrLoad(
        contest.id,
        DOMJUDGE_BALLOON_SYNC_TTL_MS,
        async () => {
          await syncBalloonsFromDomjudge(contest.id).catch(() => {});
          return true;
        },
      );
    }

    const [teams, balloons, activePrints] = await Promise.all([
      db
        .select({
          id: icpcTeams.id,
          name: icpcTeams.name,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
          category: icpcTeams.category,
          lastSeenAt: icpcTeams.lastSeenAt,
        })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contest.id))
        .orderBy(asc(icpcTeams.name)),
      db
        .select({
          id: icpcBalloons.id,
          teamId: icpcBalloons.teamId,
          status: icpcBalloons.status,
          claimedBy: icpcBalloons.claimedBy,
          balloonCount: icpcBalloons.balloonCount,
          isFirstSolve: icpcBalloons.isFirstSolve,
          isFirstEverSolve: icpcBalloons.isFirstEverSolve,
          prizeLabel: icpcBalloons.prizeLabel,
          problemLetter: icpcProblems.letter,
          balloonColor: icpcProblems.balloonColor,
          balloonLabel: icpcProblems.balloonLabel,
        })
        .from(icpcBalloons)
        .leftJoin(icpcProblems, eq(icpcProblems.id, icpcBalloons.problemId))
        .where(
          and(
            eq(icpcBalloons.contestId, contest.id),
            inArray(icpcBalloons.status, ["unclaimed", "claimed"]),
          ),
        )
        .orderBy(asc(icpcBalloons.solvedAt)),
      db
        .select({ teamId: icpcPrintJobs.teamId })
        .from(icpcPrintJobs)
        .where(
          and(
            eq(icpcPrintJobs.contestId, contest.id),
            inArray(icpcPrintJobs.status, ["queued", "printing"]),
          ),
        ),
    ]);

    const membersByTeam = new Map<string, string[]>();
    if (teams.length > 0) {
      const memberRows = await db
        .select({
          teamId: icpcTeamMembers.teamId,
          displayName: icpcTeamMembers.displayName,
        })
        .from(icpcTeamMembers)
        .where(inArray(icpcTeamMembers.teamId, teams.map((t) => t.id)))
        .orderBy(asc(icpcTeamMembers.displayName));
      for (const m of memberRows) {
        const list = membersByTeam.get(m.teamId) ?? [];
        list.push(m.displayName);
        membersByTeam.set(m.teamId, list);
      }
    }

    const printCountsByTeam: Record<string, number> = {};
    for (const p of activePrints) {
      printCountsByTeam[p.teamId] = (printCountsByTeam[p.teamId] ?? 0) + 1;
    }

    return {
      ok: true,
      teams: teams.map((t) => {
        const names = membersByTeam.get(t.id) ?? [];
        return {
          ...t,
          lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
          memberCount: Math.max(1, names.length),
          memberNames: names,
        };
      }),
      balloons: balloons.map((b) => ({
        id: b.id,
        teamId: b.teamId,
        status: b.status,
        claimedBy: b.claimedBy,
        balloonCount: b.balloonCount,
        isFirstSolve: b.isFirstSolve,
        isFirstEverSolve: b.isFirstEverSolve,
        prizeLabel: b.prizeLabel,
        problemLetter: b.problemLetter ?? "★",
        balloonColor: b.balloonColor ?? "#FACC15",
        balloonLabel: b.balloonLabel ?? "Special",
      })),
      printCountsByTeam,
    };
  });

  const nowMs = Date.now();
  return jsonWithEtag(
    request,
    { ...payload, serverNowMs: nowMs },
    { hashPayload: payload, serverNowMs: nowMs },
  );
}
