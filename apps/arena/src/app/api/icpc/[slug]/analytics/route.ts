import { asc, eq } from "drizzle-orm";
import { db, icpcTeams, type icpcContests } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  hasAnyIcpcPermission,
} from "@/lib/icpc";
import {
  buildContestAnalyticsSummary,
  type AnalyticsApiPayload,
  type AnalyticsProblemInfo,
  type AnalyticsSubmissionEvent,
  type AnalyticsTeamInfo,
} from "@/lib/icpc-analytics";
import {
  DomjudgeApiError,
  getDomjudgeClient,
  isCurrentJudgement,
  type ClicsJudgement,
} from "@/lib/icpc-client";
import { getCachedContestReviewsBySub } from "@/lib/icpc-control-plane";
import { getActiveIcpcJudgeSeat } from "@/lib/icpc-judge-invite";
import {
  hasAnyManualJudgingProblem,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "@/lib/icpc-rules";
import { getGlobalTtlCache, getIcpcCacheGen } from "@/lib/icpc-runtime-cache";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";

const ANALYTICS_TTL_MS = 5_000;
const DOMJUDGE_TIMEOUT_MS = 4_000;
const MAX_ANALYTICS_EVENTS = 5_000;
const MAX_WAIT_MS = 3_600_000;
const MAX_JUDGE_MS = 600_000;

const RESPONSE_HEADERS = { "Cache-Control": "no-store" };

const analyticsCache = getGlobalTtlCache<AnalyticsApiPayload>("icpc:analytics", 50);

type LatestJudgementTiming = {
  verdict: string;
  startMs: number | null;
  endMs: number | null;
};

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function clampMs(value: number, maxMs: number): number {
  return Math.min(maxMs, Math.max(0, Math.round(value)));
}

function latestJudgementsWithTiming(
  judgements: readonly ClicsJudgement[],
): Map<string, LatestJudgementTiming> {
  const map = new Map<string, LatestJudgementTiming>();
  for (const j of judgements) {
    if (!isCurrentJudgement(j)) continue;
    const startMs = parseIsoMs(j.start_time);
    const prev = map.get(j.submission_id);
    if (prev && (startMs ?? 0) < (prev.startMs ?? 0)) continue;
    map.set(j.submission_id, {
      verdict: j.judgement_type_id ?? "PENDING",
      startMs,
      endMs: parseIsoMs(j.end_time),
    });
  }
  return map;
}

type ContestSlice = Pick<
  typeof icpcContests.$inferSelect,
  | "id"
  | "slug"
  | "title"
  | "status"
  | "startsAt"
  | "endsAt"
  | "freezeMinutesBeforeEnd"
  | "domjudgeContestId"
  | "judgingMode"
>;

async function loadContestAnalytics(contest: ContestSlice): Promise<AnalyticsApiPayload> {
  const nowMs = Date.now();

  const [problemRows, teamRows] = await Promise.all([
    getIcpcContestProblemsCached(contest.id),
    db
      .select({
        id: icpcTeams.id,
        name: icpcTeams.name,
        lab: icpcTeams.lab,
        seat: icpcTeams.seat,
        domjudgeTeamId: icpcTeams.domjudgeTeamId,
        lastSeenAt: icpcTeams.lastSeenAt,
        isDisqualified: icpcTeams.isDisqualified,
      })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contest.id))
      .orderBy(asc(icpcTeams.name)),
  ]);
  const needManualReviews =
    contest.judgingMode === "auto_manual" || hasAnyManualJudgingProblem(contest.judgingMode, problemRows);
  const reviewBySubId = needManualReviews
    ? await getCachedContestReviewsBySub(contest.id)
    : new Map<string, IcpcManualVerdict>();

  const teamByDjId = new Map(
    teamRows
      .filter((t) => Boolean(t.domjudgeTeamId?.trim()))
      .map((t) => [t.domjudgeTeamId!.trim(), t]),
  );
  const probByDjId = new Map(
    problemRows
      .filter((p) => Boolean(p.domjudgeProblemId?.trim()))
      .map((p) => [p.domjudgeProblemId!.trim(), p]),
  );

  const teams: AnalyticsTeamInfo[] = teamRows.map((t) => ({
    id: t.id,
    name: t.name,
    lab: t.lab,
    seat: t.seat,
    lastSeenAtMs: t.lastSeenAt ? t.lastSeenAt.getTime() : null,
    isDisqualified: t.isDisqualified,
  }));

  const problems: AnalyticsProblemInfo[] = problemRows.map((p) => ({
    id: p.id,
    letter: p.letter,
    title: p.title,
    balloonColor: p.balloonColor,
  }));

  const startsAtMs = contest.startsAt.getTime();
  const endsAtMs = contest.endsAt.getTime();
  const durationMin = Math.max(1, Math.round((endsAtMs - startsAtMs) / 60_000));
  const elapsedMin =
    contest.status === "draft" || contest.status === "scheduled" || nowMs <= startsAtMs
      ? 0
      : Math.max(0, Math.min(durationMin, Math.floor((nowMs - startsAtMs) / 60_000)));

  const allEvents: Array<{ subMs: number; event: AnalyticsSubmissionEvent }> = [];
  let domjudgeError: string | null = null;

  const dj = getDomjudgeClient();
  const djContestId = contest.domjudgeContestId?.trim() || null;

  if (!dj) {
    domjudgeError = "DOMjudge integration is not configured.";
  } else if (!djContestId) {
    domjudgeError = "Contest is not linked to a DOMjudge contest yet.";
  } else {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), DOMJUDGE_TIMEOUT_MS);
    });
    timeout.catch(() => {});

    try {
      const [subs, judgements] = await Promise.race([
        Promise.all([
          dj.listSubmissionsCached(djContestId, ANALYTICS_TTL_MS),
          dj.listJudgementsCached(djContestId, ANALYTICS_TTL_MS),
        ]),
        timeout,
      ]);

      const latestBySub = latestJudgementsWithTiming(judgements);

      for (const s of subs) {
        // Exclude non-contestant / hidden jury teams (e.g. model-solution verification runs).
        const team = teamByDjId.get(s.team_id);
        if (!team) continue;

        const subMs = parseIsoMs(s.time);
        // Ignore pre-contest test submissions recorded before contest start so they cannot steal minute-0 First Blood.
        if (subMs !== null && subMs < startsAtMs) continue;

        const prob = probByDjId.get(s.problem_id);
        const j = latestBySub.get(s.id);
        const minuteOffset =
          subMs !== null ? Math.max(0, Math.floor((subMs - startsAtMs) / 60_000)) : 0;

        const waitMs =
          subMs !== null && j?.startMs !== null && j?.startMs !== undefined
            ? clampMs(j.startMs - subMs, MAX_WAIT_MS)
            : null;
        const judgeMs =
          j?.startMs !== null &&
          j?.startMs !== undefined &&
          j?.endMs !== null &&
          j?.endMs !== undefined
            ? clampMs(j.endMs - j.startMs, MAX_JUDGE_MS)
            : null;

        const autoVerdict = j?.verdict ?? "PENDING";
        const manualVerdict = reviewBySubId.get(s.id) ?? null;
        const probMode = resolveProblemJudgingMode(contest.judgingMode, prob?.judgingMode);
        const verdict = resolveEffectiveVerdict(probMode, autoVerdict, manualVerdict);

        allEvents.push({
          subMs: subMs ?? 0,
          event: {
            id: s.id,
            minuteOffset,
            problemId: prob?.id ?? s.problem_id,
            problemLetter: prob?.letter ?? "?",
            teamId: team.id,
            teamName: team.name,
            verdict,
            language: s.language_id,
            waitMs,
            judgeMs,
          },
        });
      }
    } catch (err) {
      console.error("[icpc/analytics] DOMjudge fetch failed", {
        slug: contest.slug,
        domjudgeContestId: djContestId,
        error: err instanceof Error ? { name: err.name, message: err.message } : String(err),
      });
      if (err instanceof DomjudgeApiError) {
        domjudgeError = `DOMjudge returned HTTP ${err.status}.`;
      } else {
        domjudgeError = "DOMjudge temporarily unreachable.";
      }
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }

  allEvents.sort((a, b) => a.subMs - b.subMs || a.event.id.localeCompare(b.event.id));
  const sortedEvents = allEvents.map((e) => e.event);

  const summary = buildContestAnalyticsSummary({
    events: sortedEvents,
    problems,
    teams,
    contestStatus: contest.status,
    elapsedMin,
    nowMs,
  });

  const events =
    sortedEvents.length > MAX_ANALYTICS_EVENTS
      ? sortedEvents.slice(-MAX_ANALYTICS_EVENTS)
      : sortedEvents;

  return {
    ok: true,
    generatedAtMs: nowMs,
    contest: {
      id: contest.id,
      slug: contest.slug,
      title: contest.title,
      status: contest.status,
      startsAt: contest.startsAt.toISOString(),
      endsAt: contest.endsAt.toISOString(),
      durationMin,
      elapsedMin,
      freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
    },
    teams,
    problems,
    events,
    summary,
    domjudgeError,
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json(
      { ok: false, error: "Contest not found." },
      { status: 404, headers: RESPONSE_HEADERS },
    );
  }

  const rawAuthHeader = request.headers.get("authorization");
  if (rawAuthHeader !== null) {
    // Strict Bearer auth when Authorization header is present (never fall back to cookies).
    const bearer = extractBearerToken(request);
    if (!bearer) {
      return Response.json(
        { ok: false, error: "Unauthorized." },
        { status: 401, headers: RESPONSE_HEADERS },
      );
    }
    const ideUser = await verifyIdeToken(bearer).catch(() => null);
    if (!ideUser) {
      return Response.json(
        { ok: false, error: "Unauthorized." },
        { status: 401, headers: RESPONSE_HEADERS },
      );
    }
    const allowed = await hasAnyIcpcPermission(ideUser, ["icpc.manage", "icpc.judge"], contest.id);
    if (!allowed) {
      return Response.json(
        { ok: false, error: "Forbidden." },
        { status: 403, headers: RESPONSE_HEADERS },
      );
    }
  } else {
    const user = await currentUser();
    const hasStaffPerm = user
      ? await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.judge"], contest.id)
      : false;
    if (!hasStaffPerm) {
      const labJudgeSeat = await getActiveIcpcJudgeSeat(contest.id);
      if (!labJudgeSeat) {
        if (user) {
          return Response.json(
            { ok: false, error: "Forbidden." },
            { status: 403, headers: RESPONSE_HEADERS },
          );
        }
        return Response.json(
          { ok: false, error: "Unauthorized." },
          { status: 401, headers: RESPONSE_HEADERS },
        );
      }
    }
  }

  const cacheKey = `${contest.id}:g${getIcpcCacheGen()}`;
  const payload = await analyticsCache.getOrLoad(cacheKey, ANALYTICS_TTL_MS, () =>
    loadContestAnalytics(contest),
  );

  return Response.json(payload, { headers: RESPONSE_HEADERS });
}
