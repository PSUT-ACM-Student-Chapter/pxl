import { and, asc, eq, gte, isNotNull, lte } from "drizzle-orm";
import { db, icpcJudgements, icpcSubmissions, icpcTeams, type icpcContests } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  getIcpcContestBySlug,
  getIcpcContestProblemsCached,
  hasAnyIcpcPermission,
} from "@/lib/icpc";
import {
  buildContestAnalyticsSummary,
  buildNativeAnalyticsEvents,
  MAX_ANALYTICS_EVENTS,
  MAX_ANALYTICS_JUDGE_MS,
  MAX_ANALYTICS_WAIT_MS,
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
import { isNativeBackedContest } from "@/lib/icpc-native-judge";
import {
  hasAnyManualJudgingProblem,
  resolveEffectiveVerdict,
  resolveProblemJudgingMode,
  type IcpcManualVerdict,
} from "@/lib/icpc-rules";
import {
  getGlobalTtlCache,
  getIcpcCacheGen,
  getIcpcConfigGen,
} from "@/lib/icpc-runtime-cache";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";

const ANALYTICS_TTL_MS = 10_000;
const ANALYTICS_IDLE_TTL_MS = 30_000;
const DOMJUDGE_TIMEOUT_MS = 4_000;

const RESPONSE_HEADERS = { "Cache-Control": "no-store" };
const JSON_RESPONSE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  ...RESPONSE_HEADERS,
};

type CachedAnalyticsEntry = {
  serializedJson: string;
  configGen: number;
  activityGen: number;
  fetchedAtMs: number;
  hasDomjudgeError: boolean;
};

// Bounded to 12 contests (pre-serialized JSON avoids re-stringifying 12k-25k events on every hit).
const analyticsCache = getGlobalTtlCache<CachedAnalyticsEntry>("icpc:analytics:v3", 12);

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
  | "judgeBackend"
>;

async function loadContestAnalytics(contest: ContestSlice): Promise<AnalyticsApiPayload> {
  const nowMs = Date.now();
  const isNative = isNativeBackedContest(contest.judgeBackend);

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

  let sortedEvents: AnalyticsSubmissionEvent[] = [];
  let domjudgeError: string | null = null;

  if (isNative) {
    // Compact scalar projection over icpc_submissions + latest icpc_judgements (no sourceCode / runsJson).
    // Scoped by contestId on BOTH tables so Postgres uses icpc_submissions_contest_time_idx and icpc_judgements_contest_idx.
    const nativeRows = await db
      .select({
        id: icpcSubmissions.id,
        problemId: icpcSubmissions.problemId,
        teamId: icpcSubmissions.teamId,
        language: icpcSubmissions.language,
        submittedAt: icpcSubmissions.submittedAt,
        effectiveVerdict: icpcSubmissions.effectiveVerdict,
        maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
        judgedAt: icpcJudgements.createdAt,
        judgementCpuMs: icpcJudgements.maxCpuMs,
        attemptEpoch: icpcJudgements.attemptEpoch,
      })
      .from(icpcSubmissions)
      .leftJoin(
        icpcJudgements,
        and(
          eq(icpcJudgements.id, icpcSubmissions.autoJudgementId),
          eq(icpcJudgements.contestId, contest.id),
        ),
      )
      .where(
        and(
          eq(icpcSubmissions.contestId, contest.id),
          isNotNull(icpcSubmissions.teamId),
          gte(icpcSubmissions.submittedAt, contest.startsAt),
          lte(icpcSubmissions.submittedAt, contest.endsAt),
        ),
      )
      .orderBy(asc(icpcSubmissions.submittedAt), asc(icpcSubmissions.id));

    sortedEvents = buildNativeAnalyticsEvents({
      rows: nativeRows.map((r) => ({
        id: r.id,
        problemId: r.problemId,
        teamId: r.teamId,
        language: r.language,
        submittedAtMs: r.submittedAt.getTime(),
        effectiveVerdict: r.effectiveVerdict,
        maxRunTimeMs: r.maxRunTimeMs,
        judgedAtMs: r.judgedAt ? r.judgedAt.getTime() : null,
        judgementCpuMs: r.judgementCpuMs ?? null,
        attemptEpoch: r.attemptEpoch ?? null,
      })),
      teams,
      problems,
      startsAtMs,
      endsAtMs,
    });
  } else {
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

    const allEvents: Array<{ subMs: number; event: AnalyticsSubmissionEvent }> = [];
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
              ? clampMs(j.startMs - subMs, MAX_ANALYTICS_WAIT_MS)
              : null;
          const judgeMs =
            j?.startMs !== null &&
            j?.startMs !== undefined &&
            j?.endMs !== null &&
            j?.endMs !== undefined
              ? clampMs(j.endMs - j.startMs, MAX_ANALYTICS_JUDGE_MS)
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
    sortedEvents = allEvents.map((e) => e.event);
  }

  // Summary aggregates ALWAYS run over 100% of submissions (uncapped).
  const summary = buildContestAnalyticsSummary({
    events: sortedEvents,
    problems,
    teams,
    contestStatus: contest.status,
    elapsedMin,
    nowMs,
  });

  const eventsTruncated = sortedEvents.length > MAX_ANALYTICS_EVENTS;
  const events = eventsTruncated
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
    totalEventsCount: sortedEvents.length,
    eventsTruncated,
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

  // Key directly by contest.id so configGen bumps replace in place (never leaking multi-MB old entries).
  // Keep this check-and-delete strictly synchronous before getOrLoad so concurrent callers coalesce onto one inflight load.
  const isNative = isNativeBackedContest(contest.judgeBackend);
  const configGen = getIcpcConfigGen();
  const activityGen = getIcpcCacheGen();
  const cacheKey = contest.id;
  const existing = analyticsCache.get(cacheKey);
  const nowMs = Date.now();
  if (existing) {
    const ageMs = nowMs - existing.fetchedAtMs;
    const fresh =
      existing.configGen === configGen &&
      !existing.hasDomjudgeError &&
      (ageMs < ANALYTICS_TTL_MS ||
        (isNative && existing.activityGen === activityGen && ageMs < ANALYTICS_IDLE_TTL_MS));
    if (fresh) {
      return new Response(existing.serializedJson, { headers: JSON_RESPONSE_HEADERS });
    }
    analyticsCache.delete(cacheKey);
  }

  const entry = await analyticsCache.getOrLoad(
    cacheKey,
    isNative ? ANALYTICS_IDLE_TTL_MS : ANALYTICS_TTL_MS,
    async () => {
      const cfgAtLoad = getIcpcConfigGen();
      const genAtLoad = getIcpcCacheGen();
      const payload = await loadContestAnalytics(contest);
      return {
        serializedJson: JSON.stringify(payload),
        configGen: cfgAtLoad,
        activityGen: genAtLoad,
        fetchedAtMs: Date.now(),
        hasDomjudgeError: Boolean(payload.domjudgeError),
      };
    },
    (loaded) => !loaded.hasDomjudgeError,
  );

  return new Response(entry.serializedJson, { headers: JSON_RESPONSE_HEADERS });
}
