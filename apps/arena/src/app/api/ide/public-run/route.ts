import { randomInt } from "node:crypto";
import { and, eq, gt, lt, lte, or } from "drizzle-orm";
import { after } from "next/server";
import { canonicalCfProblemKey, isCanonicalCfProblemKey, isIdeProblemSource } from "@pxl/ide-protocol/problem";
import { codeRuns, db, icpcContests, icpcTeamMembers, icpcTeams, publicRuns } from "@/db";
import { hmac } from "@/lib/crypto";
import { isIcpcContestPriorityActive, verifyTeamSessionToken } from "@/lib/icpc";
import { getGlobalTtlCache, getIcpcConfigGen } from "@/lib/icpc-runtime-cache";
import { getIcpcScalingSettings, getIcpcScalingSettingsSync } from "@/lib/icpc-scaling-settings";
import { LIMITS, type RunResult } from "@/lib/ide";
import { extractBearerToken, verifyIdeToken } from "@/lib/ide-contest";
import { getIdeContestFairnessGuard } from "@/lib/ide-contest-fairness";
import { ideCorsHeaders, ideOptionsResponse, isAllowedIdeOrigin } from "@/lib/ide-cors";
import { evaluateIdePolicyForLabTeam, evaluateIdePolicyForUser, idePolicyMessage } from "@/lib/ide-policy";
import { getSharedIdePublicRunRateLimiter } from "@/lib/ide-public-run-rate";
import { runBody, timedRun } from "@/lib/ide-runner";
import { dayKey } from "@/lib/scoring";

// POST /api/ide/public-run — the public online IDE (ide.psutacm.com, its own
// repo pxl-ide) runs code here, on the Arena's runner, without a login:
// { language, code, inputs: [{ input, expected? }] }. Only allowed origins can
// call it (CORS), but scripts can fake an Origin, so each network also gets
// LIMITS.publicRunsPerHour runs an hour (plus a global hourly cap).
// During a live ICPC contest, authenticated contestants (team Bearer token or
// Arena IDE token verified as active in a running contest) are rate-limited per
// team/user rather than by shared campus NAT IP so 150+ lab PCs never starve each other.

export const maxDuration = 60;
const GLOBAL_PUBLIC_RUNS_PER_HOUR = Math.max(
  100,
  Number(process.env.IDE_PUBLIC_RUN_GLOBAL_CAP) || 1200,
);
const CONTEST_PRIORITY_GLOBAL_CAP = 480;
const CONTEST_PRIORITY_NETWORK_CAP = 100;
const CONTEST_TEAM_RUNS_PER_HOUR = Math.max(
  20,
  Number(process.env.IDE_CONTEST_TEAM_RUNS_PER_HOUR) || 90,
);
const CONTEST_GLOBAL_RUNS_PER_HOUR = Math.max(
  500,
  Number(process.env.IDE_CONTEST_GLOBAL_RUNS_PER_HOUR) || 3600,
);

const ACTIVE_CONTESTANT_TTL_MS = 5_000;
const CONTEST_WARMUP_GRACE_MS = 15 * 60_000;
const activeContestantTeamCache = getGlobalTtlCache<boolean>("icpc:public-run-contestant", 2_000);
const activeContestantUserCache = getGlobalTtlCache<{ contestId: string; teamId: string } | null>(
  "icpc:public-run-contestant-user",
  2_000,
);

async function isActiveRunningTeam(contestId: string, teamId: string): Promise<boolean> {
  const key = `team:${contestId}:${teamId}:c${getIcpcConfigGen()}`;
  return activeContestantTeamCache.getOrLoad(key, ACTIVE_CONTESTANT_TTL_MS, async () => {
    const now = new Date();
    const warmupCutoff = new Date(now.getTime() + CONTEST_WARMUP_GRACE_MS);
    const [row] = await db
      .select({ id: icpcTeams.id })
      .from(icpcTeams)
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(
        and(
          eq(icpcTeams.id, teamId),
          eq(icpcTeams.contestId, contestId),
          eq(icpcTeams.isDisqualified, false),
          or(
            eq(icpcContests.status, "running"),
            and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, warmupCutoff)),
          ),
          gt(icpcContests.endsAt, now),
        ),
      )
      .limit(1);
    return Boolean(row);
  });
}

async function resolveActiveRunningUserTeam(
  userId: string,
): Promise<{ contestId: string; teamId: string } | null> {
  const key = `user:${userId}:c${getIcpcConfigGen()}`;
  return activeContestantUserCache.getOrLoad(key, ACTIVE_CONTESTANT_TTL_MS, async () => {
    const now = new Date();
    const warmupCutoff = new Date(now.getTime() + CONTEST_WARMUP_GRACE_MS);
    const [row] = await db
      .select({ teamId: icpcTeams.id, contestId: icpcTeams.contestId })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .innerJoin(icpcContests, eq(icpcTeams.contestId, icpcContests.id))
      .where(
        and(
          eq(icpcTeamMembers.userId, userId),
          eq(icpcTeams.isDisqualified, false),
          or(
            eq(icpcContests.status, "running"),
            and(eq(icpcContests.status, "scheduled"), lte(icpcContests.startsAt, warmupCutoff)),
          ),
          gt(icpcContests.endsAt, now),
        ),
      )
      .limit(1);
    return row ? { contestId: row.contestId, teamId: row.teamId } : null;
  });
}

const body = runBody(LIMITS.tests);

export function OPTIONS(request: Request) {
  return ideOptionsResponse(request, "POST, OPTIONS");
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const baseCors = ideCorsHeaders(origin, "POST, OPTIONS");
  const headers: Record<string, string> =
    "Access-Control-Allow-Origin" in baseCors
      ? { ...baseCors, "Access-Control-Expose-Headers": "Retry-After" }
      : baseCors;
  const reply = (data: RunResult, status = 200, extraHeaders?: Record<string, string>) =>
    Response.json(data, {
      status,
      headers: extraHeaders ? { ...headers, ...extraHeaders } : headers,
    });
  if (!isAllowedIdeOrigin(origin)) return reply({ ok: false, error: "Forbidden." }, 403);

  // The visitor: their network address mixed with the day and the app secret, one way.
  // Prefer headers set by Cloudflare/Traefik (x-forwarded-for is appended to on the right).
  const ip = (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",").at(-1) ??
    "unknown"
  ).trim();
  const today = dayKey(new Date());

  const bearer = extractBearerToken(request);
  const teamSession = bearer ? verifyTeamSessionToken(bearer) : null;
  let visitor = hmac(`public-ide:${today}:${ip}`);
  let authenticatedContestant = false;
  let activeContestId: string | null = null;
  let activeTeamId: string | null = null;
  let ideUser: Awaited<ReturnType<typeof verifyIdeToken>> = null;

  if (teamSession) {
    if (await isActiveRunningTeam(teamSession.contestId, teamSession.teamId).catch(() => false)) {
      visitor = hmac(`icpc-team-run:${today}:${teamSession.contestId}:${teamSession.teamId}`);
      authenticatedContestant = true;
      activeContestId = teamSession.contestId;
      activeTeamId = teamSession.teamId;
    }
  } else if (bearer) {
    ideUser = await verifyIdeToken(bearer).catch(() => null);
    const activeTeam = ideUser?.id
      ? await resolveActiveRunningUserTeam(ideUser.id).catch(() => null)
      : null;
    if (activeTeam) {
      visitor = hmac(`icpc-team-run:${today}:${activeTeam.contestId}:${activeTeam.teamId}`);
      authenticatedContestant = true;
      activeContestId = activeTeam.contestId;
      activeTeamId = activeTeam.teamId;
    }
  }

  // Enforce central IDE policy gate (`ide.public_run`) before parsing request body.
  // Authenticated standalone lab-PC teams evaluate as `signedIn: true` (matching /api/ide/contest/active)
  // while still honoring global `disabled`, closed schedule windows, and per-user overrides.
  const idePolicy =
    teamSession && authenticatedContestant
      ? await evaluateIdePolicyForLabTeam()
      : await evaluateIdePolicyForUser(ideUser);
  const runGate = idePolicy.feature("ide.public_run");
  if (!runGate.visible) {
    return reply(
      {
        ok: false,
        error: idePolicyMessage(runGate, "IDE code execution is temporarily paused."),
      },
      503,
    );
  }
  const hasUnlimitedRuns = idePolicy.can("ide.unlimited_runs");

  // Enforce Slim LAN Profile & Contest Protection Mode BEFORE parsing the request body so
  // unauthenticated or invalid-bearer traffic is shed with near-zero CPU/RAM overhead.
  if (!authenticatedContestant && !hasUnlimitedRuns) {
    const [{ getContestProtectionMode }, { isLanContestProfile }] = await Promise.all([
      import("@/lib/contest-lockdown"),
      import("@/lib/lan-profile"),
    ]);
    if (isLanContestProfile()) {
      return reply(
        {
          ok: false,
          error: "Public IDE runs are disabled on this LAN Contest Arena. Sign in as a contest team to run code.",
        },
        403,
      );
    }
    if (await getContestProtectionMode().catch(() => false)) {
      return reply(
        {
          ok: false,
          error:
            "Contest Protection Mode is active while a live ICPC contest is running. Public IDE execution is temporarily paused.",
          retryAfterSec: 60,
        },
        503,
        { "Retry-After": "60" },
      );
    }
  }

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: "That code or input is too big, or something's missing." }, 400);

  // Enforce per-team 1-in-flight / 2s cooldown / 3x-TLE backoff only on authenticated contest teams,
  // never on unauthenticated shared-NAT IP buckets (which already use tighter Contest Priority hourly caps).
  const fairness = authenticatedContestant ? getIdeContestFairnessGuard() : null;

  // Short-circuit in-flight overlaps, 2s cooldowns, and TLE/OOM backoffs before hitting Postgres.
  if (fairness) {
    const blocked = fairness.check(visitor);
    if (blocked) {
      return reply(
        { ok: false, error: blocked.message, retryAfterSec: blocked.retryAfterSec },
        429,
        { "Retry-After": String(blocked.retryAfterSec) },
      );
    }
  }

  const [priorityActive, scaling] = await Promise.all([
    isIcpcContestPriorityActive().catch(() => false),
    getIcpcScalingSettings().catch(() => getIcpcScalingSettingsSync()),
  ]);

  const netCap = authenticatedContestant
    ? (scaling.ideTeamRunsPerHour || CONTEST_TEAM_RUNS_PER_HOUR)
    : priorityActive
      ? CONTEST_PRIORITY_NETWORK_CAP
      : LIMITS.publicRunsPerHour;
  const globalCap = authenticatedContestant
    ? (scaling.ideGlobalRunsPerHour || CONTEST_GLOBAL_RUNS_PER_HOUR)
    : priorityActive
      ? CONTEST_PRIORITY_GLOBAL_CAP
      : GLOBAL_PUBLIC_RUNS_PER_HOUR;

  let fairnessToken: symbol | null = null;
  if (fairness) {
    const acquired = fairness.acquire(visitor);
    if (!acquired.ok) {
      return reply(
        { ok: false, error: acquired.message, retryAfterSec: acquired.retryAfterSec },
        429,
        { "Retry-After": String(acquired.retryAfterSec) },
      );
    }
    fairnessToken = acquired.token;
  }

  const { language, code, inputs, problemKey, problemSource } = parsed.data;
  const normalizedSource = isIdeProblemSource(problemSource) ? problemSource : null;
  const canonicalKey =
    normalizedSource && normalizedSource !== "coach" && problemKey ? canonicalCfProblemKey(problemKey) : null;
  const attributedProblemKey = isCanonicalCfProblemKey(canonicalKey) ? canonicalKey : null;
  let runResult: Awaited<ReturnType<typeof timedRun>>["result"] | undefined;
  try {
    // Enforce per-visitor and global hourly budgets purely in RAM (0 synchronous Postgres COUNT(*) queries).
    // Contest and public global budgets are tracked separately so contest traffic never locks out public IDE afterward.
    const rate = getSharedIdePublicRunRateLimiter(
      authenticatedContestant ? "contest" : "public",
    ).tryConsume({
      visitor,
      visitorCap: netCap,
      globalCap,
      unlimitedVisitor: hasUnlimitedRuns,
      unlimitedGlobal: hasUnlimitedRuns,
    });
    if (!rate.allowed) {
      const retryAfterSec = 60;
      if (rate.reason === "visitor") {
        return reply(
          {
            ok: false,
            error: authenticatedContestant
              ? "Your team hit the hourly IDE run limit — wait a moment before running again."
              : priorityActive
                ? "An ICPC contest is live right now — public runner capacity is temporarily reduced. Try again in a bit."
                : "Too many runs from this network in the last hour. Try again in a bit.",
            retryAfterSec,
          },
          429,
          { "Retry-After": String(retryAfterSec) },
        );
      }
      return reply(
        {
          ok: false,
          error: priorityActive
            ? "An ICPC contest is live right now — public runner is prioritizing contest traffic. Try again soon."
            : "The public runner is at capacity right now. Try again in a bit.",
          retryAfterSec,
        },
        429,
        { "Retry-After": String(retryAfterSec) },
      );
    }

    const { result, ok, ms } = await timedRun(language, code, inputs, {
      maxInputConcurrency: priorityActive || authenticatedContestant ? 1 : undefined,
      tier: authenticatedContestant ? "contest_ide" : "public_ide",
      actorKey: visitor,
      contestId: activeContestId,
      teamId: activeTeamId,
    });
    runResult = result;
    // Persist telemetry + occasional 30-day pruning asynchronously inside after() sequentially (1 pool conn max).
    const signedInUserId = ideUser?.id && !ideUser.testExpiresAt ? ideUser.id : null;
    const persistTelemetry = async () => {
      await db.insert(publicRuns).values({ visitor, language, ok, ms }).catch(() => {});
      if (signedInUserId) {
        await db
          .insert(codeRuns)
          .values({
            userId: signedInUserId,
            language,
            tests: inputs.length,
            ok,
            ms,
            problemKey: attributedProblemKey,
            source: normalizedSource,
          })
          .catch(() => {});
      }
      if (randomInt(50) === 0) {
        await db.delete(publicRuns).where(lt(publicRuns.at, new Date(Date.now() - 31 * 86400_000))).catch(() => {});
      }
    };
    try {
      after(persistTelemetry);
    } catch {
      void persistTelemetry();
    }
    return reply(result);
  } finally {
    if (fairness && fairnessToken !== null) {
      fairness.release(visitor, fairnessToken, {
        applyCooldown: runResult !== undefined,
        result: runResult,
      });
    }
  }
}
