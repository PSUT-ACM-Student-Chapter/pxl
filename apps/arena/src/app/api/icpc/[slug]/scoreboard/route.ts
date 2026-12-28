import type { IcpcScoreboardData } from "@pxl/ide-protocol/icpc";
import { currentUser } from "@/lib/auth";
import { getIcpcContestBySlug, getIcpcRolePolicy, hasAnyIcpcPermission } from "@/lib/icpc";
import { computeEffectiveFreezeMinutes } from "@/lib/icpc-blind-hour";
import { computeCachedContestScoreboard, getEffectiveContestState } from "@/lib/icpc-control-plane";
import { jsonWithEtag, preSerializedJsonWithEtag } from "@/lib/icpc-etag";
import { resolveIcpcApiActor } from "@/lib/icpc-ide-auth";
import { verifyProjectorKey } from "@/lib/icpc-projector";
import { parseStandingsScopeParam, resolveEffectiveStandingsScope } from "@/lib/icpc-standings-policy";
import { extractBearerToken } from "@/lib/ide-contest";
import { ideCorsHeaders, ideOptionsResponse } from "@/lib/ide-cors";

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "GET, OPTIONS");
}

/**
 * GET /api/icpc/[slug]/scoreboard
 * Single-source singleflight-cached scoreboard (gated by auth OR private projector key).
 * Uses Arena's unified scoreboard engine for BOTH `auto` and `auto_manual` modes so
 * clock extensions, freeze duration changes, manual freeze, blind-hour approval,
 * disqualifications, and manual verdicts are 100% consistent everywhere.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const cors = ideCorsHeaders(request.headers.get("origin"), "GET, OPTIONS");
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { ...cors, "Cache-Control": "no-store" } });

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const url = new URL(request.url);
  const providedKey = request.headers.get("x-projector-key") ?? url.searchParams.get("key");

  let isStaff = false;
  let isVolunteerRunner = false;

  if (providedKey !== null) {
    // Key-authenticated projector requests ALWAYS run in public/frozen mode — never fall back to staff cookies.
    if (!verifyProjectorKey(contest.projectorKey, providedKey)) {
      return reply({ ok: false, error: "Unauthorized." }, 401);
    }
  } else {
    const actor = await resolveIcpcApiActor(request, contest.id);
    if (actor) {
      isStaff = actor.isStaff;
    } else if (!extractBearerToken(request)) {
      const user = await currentUser();
      const isBalloonStaff = await hasAnyIcpcPermission(
        user,
        ["icpc.balloons.run", "icpc.balloons.manage"],
        contest.id,
      );
      if (!isBalloonStaff) return reply({ ok: false, error: "Unauthorized." }, 401);
      // Balloon staff may view the scoreboard, but stay in public/frozen mode during Blind Hour.
      isVolunteerRunner = true;
    } else {
      return reply({ ok: false, error: "Unauthorized." }, 401);
    }
  }

  if (!isStaff && !isVolunteerRunner && providedKey === null) {
    const rolePolicy = await getIcpcRolePolicy(contest.id);
    if (!rolePolicy.contestantAccess.allowScoreboard) {
      return reply({ ok: false, error: "Scoreboard is disabled for contestants in this contest." }, 403);
    }
  }

  const effective = await getEffectiveContestState(contest);
  const standingsPolicy = effective.standingsPolicy;
  const requestedScope = parseStandingsScopeParam(url.searchParams.get("scope"));
  const effectiveScope = resolveEffectiveStandingsScope({
    policy: standingsPolicy,
    requestedScope,
    isStaff,
    isVolunteerRunner,
    isProjectorKey: providedKey !== null,
  });

  const effectiveFreezeMinutes = computeEffectiveFreezeMinutes(
    effective.endsAtMs,
    effective.freezeStartsAtMs,
  );

  const stableMeta = {
    status: effective.status,
    startsAt: contest.startsAt.toISOString(),
    endsAt: contest.endsAt.toISOString(),
    freezeMinutesBeforeEnd: effectiveFreezeMinutes,
    freezeStartsAt: effective.freezeStartsAtMs !== null ? new Date(effective.freezeStartsAtMs).toISOString() : null,
    requireUnfreezeApproval: effective.blindHourPolicy.requireUnfreezeApproval,
    awaitingUnfreezeApproval: effective.blindHour.awaitingUnfreezeApproval,
    scope: effectiveScope,
    standingsPolicy,
  };
  const meta = { serverNowMs: effective.nowMs, ...stableMeta };

  const scoreboardVary = "Origin, Authorization, Cookie, X-Projector-Key";

  const protectionMode = !isStaff
    ? await import("@/lib/contest-lockdown")
        .then((m) => m.getContestProtectionMode())
        .catch(() => false)
    : false;

  const applyProtectionCache = (resp: Response): Response => {
    if (protectionMode) {
      resp.headers.set("Cache-Control", "private, max-age=15, stale-while-revalidate=30");
    }
    return resp;
  };

  if (!isStaff && !effective.statementsOpen) {
    const hashPayload = {
      ok: true as const,
      ...stableMeta,
      isFrozen: effective.isEffectivelyFrozen,
      hasUnofficialTeams: false,
      problems: [],
      rows: [],
    };
    const fullPayload = { ...hashPayload, serverNowMs: effective.nowMs } satisfies IcpcScoreboardData;
    return applyProtectionCache(
      jsonWithEtag(
        request,
        fullPayload,
        { cors, hashPayload, serverNowMs: effective.nowMs, vary: scoreboardVary },
      ),
    );
  }

  const requestedView = url.searchParams.get("view");
  const publicOnly = !isStaff || requestedView === "frozen";

  try {
    // Pass actorTeamId: null so all 300+ teams share one pre-serialized JSON body & ETag
    // (zero per-team row cloning and zero JSON.stringify / SHA-1 work on cache hit).
    // Clients highlight their own team locally via `myTeamId` from SSR / `/state`.
    const board = await computeCachedContestScoreboard(contest, effective, {
      publicOnly,
      actorTeamId: null,
      scope: effectiveScope,
      ttlMs: protectionMode ? 15_000 : undefined,
    });
    const variantKey = [
      effectiveScope,
      publicOnly ? "pub" : "staff",
      effective.status,
      stableMeta.startsAt,
      stableMeta.endsAt,
      effective.isEffectivelyFrozen ? "1" : "0",
      effectiveFreezeMinutes ?? "",
      stableMeta.freezeStartsAt ?? "",
      stableMeta.requireUnfreezeApproval ? "1" : "0",
      stableMeta.awaitingUnfreezeApproval ? "1" : "0",
      standingsPolicy.hubDefaultScope,
      standingsPolicy.hubAllowToggle ? "1" : "0",
      standingsPolicy.projectorDefaultScope,
      standingsPolicy.resolverDefaultScope,
    ].join("|");
    const pre = board.getOrBuildPreSerialized(variantKey, () => {
      const hashPayload = {
        ok: true as const,
        degraded: false,
        ...stableMeta,
        isFrozen: effective.isEffectivelyFrozen,
        hasUnofficialTeams: board.hasUnofficialTeams,
        problems: board.problems.map((p) => ({ id: p.id, letter: p.letter, balloonColor: p.balloonColor })),
        rows: board.rows,
      };
      // Type-check shape against IcpcScoreboardData without runtime allocation.
      const _check: Omit<IcpcScoreboardData, "serverNowMs"> = hashPayload;
      return _check;
    });
    return applyProtectionCache(
      preSerializedJsonWithEtag(request, pre, {
        cors,
        serverNowMs: effective.nowMs,
        vary: scoreboardVary,
      }),
    );
  } catch {
    return reply({
      ok: true as const,
      degraded: true,
      ...meta,
      isFrozen: effective.isEffectivelyFrozen,
      hasUnofficialTeams: false,
      problems: [],
      rows: [],
    } satisfies IcpcScoreboardData);
  }
}
