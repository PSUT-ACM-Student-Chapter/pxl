import { eq, inArray } from "drizzle-orm";
import { db, icpcTeamMembers, icpcTeams } from "@/db";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { computeEffectiveFreezeMinutes } from "@/lib/icpc-blind-hour";
import { ceremonyConfigKvKey, parseCeremonyConfig } from "@/lib/icpc-ceremony";
import { computeContestResolverData, getEffectiveContestState } from "@/lib/icpc-control-plane";
import { getKv } from "@/lib/kv";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/resolver
 * Strictly staff-only (`icpc.manage` or `icpc.judge`): returns both frozen and unfrozen
 * standings snapshots computed via Arena's unified scoreboard engine (strictly scoped to
 * teams registered in this contest, working identically for `auto` and `auto_manual` modes,
 * extensions, and freeze duration changes), plus saved closing-ceremony medal & prize settings.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const user = await currentUser();
  const allowed = await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id);
  if (!allowed) return reply({ ok: false, error: "Forbidden." }, 403);

  const [effective, teams, rawCeremony] = await Promise.all([
    getEffectiveContestState(contest),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        affiliation: icpcTeams.affiliation,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id)),
    getKv(ceremonyConfigKvKey(contest.id)),
  ]);

  const ceremony = parseCeremonyConfig(rawCeremony);

  const teamIds = teams.map((t) => t.id);
  const memberRows =
    teamIds.length > 0
      ? await db
          .select({
            teamId: icpcTeamMembers.teamId,
            displayName: icpcTeamMembers.displayName,
          })
          .from(icpcTeamMembers)
          .where(inArray(icpcTeamMembers.teamId, teamIds))
      : [];

  const membersByTeamId = new Map<string, string[]>();
  for (const m of memberRows) {
    const list = membersByTeamId.get(m.teamId) ?? [];
    list.push(m.displayName);
    membersByTeamId.set(m.teamId, list);
  }

  const contestTeams = teams
    .filter((t) => !t.isDisqualified)
    .map((t) => ({
      id: t.id,
      name: t.name,
      affiliation: t.affiliation,
      members: membersByTeamId.get(t.id) ?? [],
    }));

  const durationMin = Math.max(
    1,
    Math.round((effective.endsAtMs - effective.startsAtMs) / 60_000),
  );
  const effectiveFreezeMinutes = computeEffectiveFreezeMinutes(
    effective.endsAtMs,
    effective.freezeStartsAtMs,
  );
  const meta = {
    slug: contest.slug,
    title: contest.title,
    status: effective.status,
    isFrozen: effective.isEffectivelyFrozen,
    durationMin,
    freezeMinutes: effectiveFreezeMinutes,
  };

  try {
    const data = await computeContestResolverData(contest, effective);
    const withMembers = <T extends { teamId: string }>(rows: T[]) =>
      rows.map((r) => ({ ...r, members: membersByTeamId.get(r.teamId) ?? [] }));

    return reply({
      ok: true,
      contest: meta,
      domjudgeConnected: data.domjudgeConnected,
      problems: data.problems,
      frozenRows: withMembers(data.frozenRows),
      finalRows: withMembers(data.finalRows),
      hasFrozenPending: data.hasFrozenPending,
      ceremony,
      standingsPolicy: effective.standingsPolicy,
      contestTeams,
    });
  } catch (err) {
    console.error("[icpc/resolver] failed to compute frozen & final standings:", (err as Error).message);
    return reply(
      {
        ok: false,
        error: "Could not load frozen & final standings from DOMjudge.",
      },
      502,
    );
  }
}
