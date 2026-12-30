import "server-only";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { after } from "next/server";
import { db, duelEvents, duels, problems, problemTries, solves, tournamentMatches, users } from "@/db";
import { getContestFilter } from "./admin";
import * as cf from "./cf";
import { resolveUserByHandle, resolveUsersByHandles } from "./cf-handles";
import { evaluateBadges } from "./badges";
import { isContestHidden } from "./contest-filter";
import {
  canHostRatedBlindDuel,
  canViewDuelProblem,
  createBoundedRateLimiter,
  duelProblemHref,
  formatDuelProblemBadge,
  formatPriorAttemptError,
  hasProblemAttemptInSubmissions,
  isHostBlindDuel,
  parseDuelProblemInput,
  redactDuelProblemForViewer,
  shouldUseContestStatusPolling,
  validateHostDuelParticipants,
} from "./duel-problems";
import { decideDuel, elo, isFreeVerdict, PENALTY_SEC } from "./scoring";
import { memberAuth, syncProblems } from "./sync";
import { normalProblem } from "./filters";
import { hiddenRoundIds } from "./live";
import { notifyUser } from "./notify";
import { policyForUser } from "./policy";

/** Run non-critical notification delivery after the response so duel actions/countdowns never stall. */
function defer(fn: () => Promise<unknown>) {
  try {
    after(fn);
  } catch {
    void fn();
  }
}

export const DURATIONS = [30, 45, 60, 90] as const;
export const PENDING_MINUTES = 15;
export const COUNTDOWN_SEC = 20;
// After time is up, keep waiting this long for submissions still being judged.
export const JUDGING_GRACE_MIN = 10;
const POLL_EVERY_MS = 6000;
const RATED_PER_PAIR_PER_WEEK = 3;
const DEFAULT_UNRATED_TARGET_RATING = 1200;

const allowCustomValidation = createBoundedRateLimiter({
  maxPerWindow: 6,
  windowMs: 60_000,
  maxTracked: 512,
});

const allowDuelAccept = createBoundedRateLimiter({
  maxPerWindow: 6,
  windowMs: 60_000,
  maxTracked: 512,
});

const allowHostBlindCreate = createBoundedRateLimiter({
  maxPerWindow: 8,
  windowMs: 60_000,
  maxTracked: 512,
});

/** Coalesces duplicate concurrent accept-to-start calls for the same duelId so cfQueue isn't hit twice. */
const inFlightDuelStarts = new Map<string, Promise<Result<{ started?: boolean }>>>();

export type Duel = typeof duels.$inferSelect;
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type DuelPlayerRef = {
  id: string;
  handle: string;
  cfApiKeyEnc: string | null;
};

export type ResolvedDuelProblem = {
  key: string;
  contestId: number;
  index: string;
  name: string;
  rating: number | null;
  url: string;
  isGym: boolean;
  isGroup: boolean;
};

function involves(userId: string) {
  return or(eq(duels.challengerId, userId), eq(duels.opponentId, userId));
}

/** Mark challenges nobody answered as expired. */
export async function expireStale() {
  await db
    .update(duels)
    .set({ status: "expired" })
    .where(and(eq(duels.status, "pending"), lt(duels.createdAt, new Date(Date.now() - PENDING_MINUTES * 60_000))));
}

async function activeDuelOf(userId: string) {
  const [d] = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, "active"), involves(userId)))
    .limit(1);
  return d?.id ?? null;
}

/** True when a pair of players has already hit the rolling 7-day rated duel cap. */
async function hasHitWeeklyRatedCap(playerAId: string, playerBId: string): Promise<boolean> {
  const [{ n: recent }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(
      and(
        eq(duels.rated, true),
        inArray(duels.status, ["active", "finished"]),
        gte(duels.createdAt, new Date(Date.now() - 7 * 86400_000)),
        or(
          and(eq(duels.challengerId, playerAId), eq(duels.opponentId, playerBId)),
          and(eq(duels.challengerId, playerBId), eq(duels.opponentId, playerAId)),
        ),
      ),
    );
  return recent >= RATED_PER_PAIR_PER_WEEK;
}

/** Build deduplicated CF API auth candidates (player's own key first, then club key if different). */
function groupAuthCandidates(primary: cf.ApiKey | undefined, fallback: cf.ApiKey | undefined): cf.ApiKey[] {
  const out: cf.ApiKey[] = [];
  if (primary) out.push(primary);
  if (fallback && fallback.key !== primary?.key) out.push(fallback);
  return out;
}

/** Try `contestStatus` across candidate auth keys (handles club key not in a 3rd-party private group). */
async function fetchContestStatusWithFallback(
  contestId: number,
  opts: { handle?: string; from?: number; count?: number },
  candidates: readonly cf.ApiKey[],
): Promise<cf.CfSubmission[]> {
  if (candidates.length === 0) {
    return cf.contestStatus(contestId, opts);
  }
  let lastErr: unknown;
  for (const auth of candidates) {
    try {
      return await cf.contestStatus(contestId, opts, auth);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

/**
 * Parse and validate a custom Codeforces problem (problemset, recent unrated contest,
 * public Gym, or readable private CF Group). Falls back to live `cf.contestStandings`
 * when the problem isn't in the synced `problems` table.
 *
 * Security: for private CF Groups, NEVER invokes an opponent's CF API key to read
 * `contest.standings` (prevents confused-deputy probing of another player's private groups).
 */
export async function resolveCustomDuelProblem(
  rawInput: string,
  players: readonly DuelPlayerRef[],
  callerRef?: DuelPlayerRef | null,
): Promise<Result<{ problem: ResolvedDuelProblem }>> {
  const parsed = parseDuelProblemInput(rawInput);
  if (!parsed) {
    return {
      ok: false,
      error: "Enter a valid Codeforces problem ID (e.g. 1950C) or URL (problemset, contest, Gym, or Group).",
    };
  }

  const isGroup = Boolean(parsed.groupCode);
  const clubAuth = cf.clubCfAuth();

  if (isGroup) {
    const caller = callerRef ?? players[0] ?? null;
    const callerAuth = caller ? memberAuth(caller) : undefined;
    const playerAuths = players.map((p) => memberAuth(p));

    // Upfront auth gate before touching Codeforces: if there's no club key, every player
    // MUST have a linked CF API key so we can verify attempts and poll both sides.
    if (!clubAuth && (!callerAuth || playerAuths.some((a) => !a))) {
      return {
        ok: false,
        error: "Private Codeforces Group duels require the club CF API key or both players to link a CF API key in Settings → Accounts.",
      };
    }

    // Never pass another player's API key to contest.standings: use only the caller's own key
    // (if linked) or the club key (only when the caller hasn't linked a personal key).
    const standingsAuth = callerAuth ?? clubAuth;
    if (!standingsAuth) {
      return {
        ok: false,
        error: "Private Codeforces Group duels require a linked CF API key in Settings → Accounts.",
      };
    }

    let standings: { contest: cf.CfContest; problems: cf.CfProblem[] };
    try {
      standings = await cf.contestStandings(parsed.contestId, { from: 1, count: 1 }, standingsAuth);
    } catch {
      return {
        ok: false,
        error: callerAuth
          ? "Your linked CF API key can't read that private Codeforces Group contest."
          : "Arena's club CF API key can't read that private Codeforces Group contest. Link your own CF API key in Settings → Accounts.",
      };
    }
    if (standings.contest.phase === "BEFORE" || standings.contest.phase === "CODING") {
      return {
        ok: false,
        error: "That group contest hasn't finished yet. Wait until it ends before dueling on its problems.",
      };
    }
    const match = standings.problems.find((p) => p.index.toUpperCase() === parsed.problemIndex);
    if (!match) {
      return { ok: false, error: `Problem ${parsed.problemIndex} wasn't found in group contest ${parsed.contestId}.` };
    }
    return {
      ok: true,
      problem: {
        key: parsed.problemKey,
        contestId: parsed.contestId,
        index: parsed.problemIndex,
        name: match.name,
        rating: match.rating ?? null,
        url: parsed.problemUrl,
        isGym: true,
        isGroup: true,
      },
    };
  }

  // Fast path: synced Codeforces problem table (covers rated & synced unrated problems).
  const [local] = await db
    .select({ key: problems.key, name: problems.name, rating: problems.rating })
    .from(problems)
    .where(eq(problems.key, parsed.problemKey))
    .limit(1);

  if (local) {
    return {
      ok: true,
      problem: {
        key: local.key,
        contestId: parsed.contestId,
        index: parsed.problemIndex,
        name: local.name,
        rating: local.rating ?? null,
        url: parsed.problemUrl,
        isGym: parsed.isGym,
        isGroup: false,
      },
    };
  }

  // Fallback for recent unrated contests & public Gyms via live Codeforces contest.standings.
  try {
    const standings = await cf.contestStandings(parsed.contestId, { from: 1, count: 1 });
    if (standings.contest.phase === "BEFORE" || standings.contest.phase === "CODING") {
      return {
        ok: false,
        error: "That contest hasn't finished yet. Wait until it ends before dueling on its problems.",
      };
    }
    const match = standings.problems.find((p) => p.index.toUpperCase() === parsed.problemIndex);
    if (!match) {
      return {
        ok: false,
        error: `Problem ${parsed.problemIndex} wasn't found in Codeforces contest ${parsed.contestId}.`,
      };
    }
    // Recent/unrated non-Gym contests not yet in the global problemset must link to /contest/<id>/problem/<idx>.
    const fallbackUrl = parsed.isGym
      ? parsed.problemUrl
      : `https://codeforces.com/contest/${parsed.contestId}/problem/${parsed.problemIndex}`;
    return {
      ok: true,
      problem: {
        key: parsed.problemKey,
        contestId: parsed.contestId,
        index: parsed.problemIndex,
        name: match.name,
        rating: match.rating ?? null,
        url: fallbackUrl,
        isGym: parsed.isGym,
        isGroup: false,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/not found|contestId/i.test(msg)) {
      return {
        ok: false,
        error: `Codeforces contest ${parsed.contestId} wasn't found or isn't public.`,
      };
    }
    return {
      ok: false,
      error: "Couldn't verify that problem on Codeforces right now. Check the link/ID or try again in a moment.",
    };
  }
}

/**
 * Check whether any of `players` has ever submitted to `problem`:
 * 1) Fast local DB check across `solves` and `problem_tries` (short-circuits immediately on hit)
 * 2) Live Codeforces `contest.status` verification (unsigned for public contests/Gyms so
 *    revoked personal API keys never break public duels; sequential to protect `cfQueue`)
 * Blocks with a clear error identifying who already attempted it.
 */
export async function checkPriorAttemptsForProblem(
  problem: { key: string; contestId: number; index: string; isGroup: boolean },
  players: readonly DuelPlayerRef[],
  viewerId?: string | null,
): Promise<{ ok: true } | { ok: false; error: string; reason: "attempted" | "cf_error" }> {
  const playerIds = players.map((p) => p.id);
  const [localSolves, localTries] = await Promise.all([
    db
      .select({ userId: solves.userId })
      .from(solves)
      .where(and(inArray(solves.userId, playerIds), eq(solves.problemKey, problem.key))),
    db
      .select({ userId: problemTries.userId })
      .from(problemTries)
      .where(and(inArray(problemTries.userId, playerIds), eq(problemTries.problemKey, problem.key))),
  ]);

  const attemptedIds = new Set<string>([
    ...localSolves.map((r) => r.userId),
    ...localTries.map((r) => r.userId),
  ]);

  // Short-circuit before calling Codeforces if local DB already proves the duel can't start.
  if (attemptedIds.size === 0) {
    const clubAuth = problem.isGroup ? cf.clubCfAuth() : undefined;
    for (const p of players) {
      try {
        const candidates = problem.isGroup ? groupAuthCandidates(memberAuth(p), clubAuth) : [];
        const subs = await fetchContestStatusWithFallback(problem.contestId, { handle: p.handle }, candidates);
        if (hasProblemAttemptInSubmissions(subs, problem.contestId, problem.index)) {
          attemptedIds.add(p.id);
        }
      } catch {
        return {
          ok: false,
          reason: "cf_error",
          error: problem.isGroup
            ? `Could not verify ${p.handle}'s submissions in that private CF Group. Check that the club or ${p.handle}'s CF API key has access.`
            : "Could not verify prior attempts on Codeforces right now. Try again in a moment.",
        };
      }
    }
  }

  if (attemptedIds.size > 0) {
    const attemptors = players
      .filter((p) => attemptedIds.has(p.id))
      .map((p) => ({ handle: p.handle, isViewer: viewerId != null && p.id === viewerId }));
    return {
      ok: false,
      reason: "attempted",
      error: formatPriorAttemptError(attemptors),
    };
  }

  return { ok: true };
}

async function apiKeysByUserId(userIds: readonly string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, cfApiKeyEnc: users.cfApiKeyEnc })
    .from(users)
    .where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, r.cfApiKeyEnc]));
}

/** Challenge another member. Rated duels fall back to unrated past the weekly per-pair limit. */
export async function createChallenge(
  challengerId: string,
  input: {
    opponentHandle: string;
    targetRating?: number;
    durationMin: number;
    rated: boolean;
    problemKey?: string;
    problemInput?: string;
    ideContestMode?: boolean;
    ideStrictMode?: boolean;
  },
): Promise<Result<{ id: string; note?: string }>> {
  const [challenger] = await db
    .select({
      id: users.id,
      handle: users.cfHandle,
      name: users.name,
      cfApiKeyEnc: users.cfApiKeyEnc,
    })
    .from(users)
    .where(eq(users.id, challengerId));
  if (!challenger?.handle) return { ok: false, error: "Link your Codeforces handle first." };

  const opponentFound = await resolveUserByHandle(input.opponentHandle);
  const opponent =
    opponentFound && !opponentFound.user.banned && !(opponentFound.viaAlias && opponentFound.user.hidden)
      ? {
          id: opponentFound.user.id,
          handle: opponentFound.user.cfHandle,
          name: opponentFound.user.name,
        }
      : null;
  if (!opponent) return { ok: false, error: "No Arena member with that handle." };
  if (opponent.id === challengerId) return { ok: false, error: "You can't duel yourself (nice try)." };
  if (await activeDuelOf(challengerId)) return { ok: false, error: "Finish your current duel first." };

  await expireStale();
  const [{ n: outgoing }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(and(eq(duels.status, "pending"), eq(duels.challengerId, challengerId), isNull(duels.createdById)));
  if (outgoing >= 3) return { ok: false, error: "You already have 3 open challenges. Wait for answers or cancel one." };

  // Custom problem pick (live search, pasted CF/Gym/Group URL/ID, or GitGud prefill):
  // always forced unrated, rate-limited per user to protect the shared CF API queue,
  // and blocked upfront if either player has already submitted to it.
  const rawProblem = (input.problemInput ?? input.problemKey ?? "").trim();
  let fixed: ResolvedDuelProblem | null = null;
  if (rawProblem) {
    // Validate syntax before burning a rate-limit token.
    if (!parseDuelProblemInput(rawProblem)) {
      return {
        ok: false,
        error: "Enter a valid Codeforces problem ID (e.g. 1950C) or URL (problemset, contest, Gym, or Group).",
      };
    }
    if (!allowCustomValidation(challengerId)) {
      return { ok: false, error: "Too many custom problem checks in a minute. Wait a moment and try again." };
    }
    const keys = await apiKeysByUserId([opponent.id]);
    const challengerRef: DuelPlayerRef = {
      id: challenger.id,
      handle: challenger.handle,
      cfApiKeyEnc: challenger.cfApiKeyEnc,
    };
    const playerRefs: DuelPlayerRef[] = [
      challengerRef,
      { id: opponent.id, handle: opponent.handle, cfApiKeyEnc: keys.get(opponent.id) ?? null },
    ];
    const resolved = await resolveCustomDuelProblem(rawProblem, playerRefs, challengerRef);
    if (!resolved.ok) return resolved;
    fixed = resolved.problem;

    const prior = await checkPriorAttemptsForProblem(fixed, playerRefs, challengerId);
    if (!prior.ok) return { ok: false, error: prior.error };
  }

  const targetRating = fixed
    ? (fixed.rating ?? input.targetRating ?? DEFAULT_UNRATED_TARGET_RATING)
    : (input.targetRating ?? DEFAULT_UNRATED_TARGET_RATING);

  // Anti-farming: player-picked duels are always unrated; random duels cap rated games per pair per week.
  let rated = fixed ? false : input.rated;
  let note: string | undefined;
  if (rated && (await hasHitWeeklyRatedCap(challengerId, opponent.id))) {
    rated = false;
    note = `You've had ${RATED_PER_PAIR_PER_WEEK} rated duels with them this week, so this one is unrated.`;
  }

  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);

  // Re-check active duel & 3-pending cap under an advisory lock so concurrent submissions
  // (especially after slow CF API validation calls) cannot bypass limits.
  const insertRes = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`duel:${challengerId}`}))`);
    const [busy] = await tx
      .select({ id: duels.id })
      .from(duels)
      .where(and(eq(duels.status, "active"), involves(challengerId)))
      .limit(1);
    if (busy) return { ok: false as const, error: "Finish your current duel first." };

    const [{ n: openNow }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(duels)
      .where(and(eq(duels.status, "pending"), eq(duels.challengerId, challengerId), isNull(duels.createdById)));
    if (openNow >= 3) {
      return { ok: false as const, error: "You already have 3 open challenges. Wait for answers or cancel one." };
    }

    const [created] = await tx
      .insert(duels)
      .values({
        challengerId,
        opponentId: opponent.id,
        targetRating,
        durationMin: input.durationMin,
        rated,
        ideContestMode,
        ideStrictMode,
        problemKey: fixed?.key ?? null,
        problemName: fixed?.name ?? null,
        problemRating: fixed?.rating ?? null,
        problemUrl: fixed?.url ?? null,
      })
      .returning({ id: duels.id });
    return { ok: true as const, id: created.id };
  });

  if (!insertRes.ok) return insertRes;
  const duel = { id: insertRes.id };

  const bucket = Math.floor(Date.now() / 600_000);
  defer(async () => {
    const who = challenger.handle ?? challenger.name ?? "Someone";
    const problemSummary = fixed
      ? `Problem: ${formatDuelProblemBadge(fixed).code} · ${fixed.name} (${formatDuelProblemBadge(fixed).label}) · `
      : `Target rating: ${targetRating} · `;
    await notifyUser(opponent.id, {
      category: "duels",
      title: `${who} challenged you to a ${rated ? "rated" : "unrated"} duel!`,
      body: `${problemSummary}Duration: ${input.durationMin} min. You have ${PENDING_MINUTES} minutes to accept.`,
      url: `/duels/${duel.id}`,
      actorId: challengerId,
      // At most one challenge notification per challenger→opponent pair per 10 minutes (prevents create/cancel spam).
      dedupeKey: `duel:challenge:${challengerId}:${opponent.id}:${bucket}`,
    });
  });

  return { ok: true, id: duel.id, note };
}

/**
 * 3rd-party Host-Set Blind Duel (`#696`):
 * A host distinct from both players picks Player 1, Player 2, duration, and either a specific
 * Codeforces/Gym/Group problem or a random rating. The problem stays strictly hidden from both
 * players and spectators until both players accept and the 20s countdown finishes (`startsAt`).
 *
 * Rated option is policy-gated (`canHostRatedBlindDuel`) so regular members can't farm Elo via
 * out-of-band problem leaks; coaches/admins may optionally enable Rated.
 */
export async function createHostBlindDuel(
  hostId: string,
  input: {
    player1Handle: string;
    player2Handle: string;
    targetRating?: number;
    durationMin: number;
    rated?: boolean;
    problemInput?: string;
    ideContestMode?: boolean;
    ideStrictMode?: boolean;
  },
): Promise<Result<{ id: string; note?: string }>> {
  if (!allowHostBlindCreate(hostId)) {
    return { ok: false, error: "Too many hosted blind duels created in a minute. Wait a moment and try again." };
  }
  const [host] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      cfHandle: users.cfHandle,
      kind: users.kind,
      batch: users.batch,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
      banned: users.banned,
      cfApiKeyEnc: users.cfApiKeyEnc,
    })
    .from(users)
    .where(eq(users.id, hostId));
  if (!host || host.banned) return { ok: false, error: "Sign in to host a blind duel." };

  const h1 = input.player1Handle.trim().toLowerCase();
  const h2 = input.player2Handle.trim().toLowerCase();
  if (!h1 || !h2) return { ok: false, error: "Pick both Player 1 and Player 2." };

  const resolvedPlayers = await resolveUsersByHandles([h1, h2]);
  const r1 = resolvedPlayers.get(h1);
  const r2 = resolvedPlayers.get(h2);
  const p1 =
    r1 && !r1.user.banned && !(r1.viaAlias && r1.user.hidden)
      ? { id: r1.user.id, handle: r1.user.cfHandle, name: r1.user.name }
      : null;
  const p2 =
    r2 && !r2.user.banned && !(r2.viaAlias && r2.user.hidden)
      ? { id: r2.user.id, handle: r2.user.cfHandle, name: r2.user.name }
      : null;
  if (!p1) return { ok: false, error: `No Arena member with handle "${input.player1Handle.trim()}".` };
  if (!p2) return { ok: false, error: `No Arena member with handle "${input.player2Handle.trim()}".` };

  const participantsCheck = validateHostDuelParticipants({
    hostId,
    player1Id: p1.id,
    player2Id: p2.id,
  });
  if (!participantsCheck.ok) return participantsCheck;

  if (await activeDuelOf(p1.id)) return { ok: false, error: `@${p1.handle} is already in an active duel.` };
  if (await activeDuelOf(p2.id)) return { ok: false, error: `@${p2.handle} is already in an active duel.` };

  await expireStale();
  const [{ n: openHosted }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(duels)
    .where(and(eq(duels.status, "pending"), eq(duels.createdById, hostId)));
  if (openHosted >= 3) {
    return { ok: false, error: "You already have 3 pending hosted duels. Wait for players or cancel one." };
  }

  const rawProblem = (input.problemInput ?? "").trim();
  let fixed: ResolvedDuelProblem | null = null;
  if (rawProblem) {
    if (!parseDuelProblemInput(rawProblem)) {
      return {
        ok: false,
        error: "Enter a valid Codeforces problem ID (e.g. 1950C) or URL (problemset, contest, Gym, or Group).",
      };
    }
    if (!allowCustomValidation(hostId)) {
      return { ok: false, error: "Too many custom problem checks in a minute. Wait a moment and try again." };
    }
    const keys = await apiKeysByUserId([p1.id, p2.id]);
    const playerRefs: DuelPlayerRef[] = [
      { id: p1.id, handle: p1.handle, cfApiKeyEnc: keys.get(p1.id) ?? null },
      { id: p2.id, handle: p2.handle, cfApiKeyEnc: keys.get(p2.id) ?? null },
    ];
    const hostRef: DuelPlayerRef = {
      id: host.id,
      handle: host.cfHandle ?? host.name,
      cfApiKeyEnc: host.cfApiKeyEnc,
    };
    const resolved = await resolveCustomDuelProblem(rawProblem, playerRefs, hostRef);
    if (!resolved.ok) return resolved;
    fixed = resolved.problem;

    // Prior-attempt check shown privately to the host so they can pick a fresh problem.
    const prior = await checkPriorAttemptsForProblem(fixed, playerRefs, null);
    if (!prior.ok) return { ok: false, error: prior.error };
  }

  // Policy-gated Rated toggle: regular members default to unrated for host-set custom duels;
  // coaches/admins with a qualifying capability may optionally enable Rated.
  let rated = false;
  let note: string | undefined;
  if (input.rated) {
    const policy = await policyForUser(host);
    if (canHostRatedBlindDuel((cap) => policy.can(cap))) {
      rated = true;
    }
  }
  if (rated && (await hasHitWeeklyRatedCap(p1.id, p2.id))) {
    rated = false;
    note = `Those players already had ${RATED_PER_PAIR_PER_WEEK} rated duels this week, so this one is unrated.`;
  }

  // For blind custom duels, store DEFAULT_UNRATED_TARGET_RATING rather than fixed.rating so
  // the raw DB targetRating column never leaks the hidden problem's exact difficulty.
  const targetRating = fixed
    ? DEFAULT_UNRATED_TARGET_RATING
    : (input.targetRating ?? DEFAULT_UNRATED_TARGET_RATING);
  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);

  const insertRes = await db.transaction(async (tx) => {
    for (const id of [hostId, p1.id, p2.id].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`duel:${id}`}))`);
    }
    const [busy] = await tx
      .select({ id: duels.id })
      .from(duels)
      .where(and(eq(duels.status, "active"), or(involves(p1.id), involves(p2.id))))
      .limit(1);
    if (busy) return { ok: false as const, error: "One of the players is already in an active duel." };

    const [{ n: openNow }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(duels)
      .where(and(eq(duels.status, "pending"), eq(duels.createdById, hostId)));
    if (openNow >= 3) {
      return { ok: false as const, error: "You already have 3 pending hosted duels. Wait for players or cancel one." };
    }

    const [created] = await tx
      .insert(duels)
      .values({
        challengerId: p1.id,
        opponentId: p2.id,
        createdById: hostId,
        challengerAcceptedAt: null,
        opponentAcceptedAt: null,
        targetRating,
        durationMin: input.durationMin,
        rated,
        ideContestMode,
        ideStrictMode,
        problemKey: fixed?.key ?? null,
        problemName: fixed?.name ?? null,
        problemRating: fixed?.rating ?? null,
        problemUrl: fixed?.url ?? null,
      })
      .returning({ id: duels.id });
    return { ok: true as const, id: created.id };
  });

  if (!insertRes.ok) return insertRes;
  const duelId = insertRes.id;

  const bucket = Math.floor(Date.now() / 600_000);
  defer(async () => {
    const hostWho = host.cfHandle ?? host.name ?? "Someone";
    const hostDisplay = host.cfHandle ? `@${host.cfHandle}` : (host.name ?? "the host");
    // STRICT BLIND INVARIANT: never include problem key, name, rating, or URL in player notifications.
    const mysteryText = fixed
      ? `Mystery problem set by ${hostDisplay}`
      : `Blind ${targetRating} random duel set by ${hostDisplay}`;
    await Promise.all([
      notifyUser(p1.id, {
        category: "duels",
        title: `${hostWho} set up a blind ${rated ? "rated" : "unrated"} duel vs ${p2.handle}!`,
        body: `${mysteryText} · ${input.durationMin} min. Both players must accept within ${PENDING_MINUTES} minutes to start.`,
        url: `/duels/${duelId}`,
        actorId: hostId,
        dedupeKey: `duel:host:${hostId}:${p1.id}:${bucket}`,
      }),
      notifyUser(p2.id, {
        category: "duels",
        title: `${hostWho} set up a blind ${rated ? "rated" : "unrated"} duel vs ${p1.handle}!`,
        body: `${mysteryText} · ${input.durationMin} min. Both players must accept within ${PENDING_MINUTES} minutes to start.`,
        url: `/duels/${duelId}`,
        actorId: hostId,
        dedupeKey: `duel:host:${hostId}:${p2.id}:${bucket}`,
      }),
    ]);
  });

  return { ok: true, id: duelId, note };
}

/**
 * Decline or cancel a pending challenge:
 * - Normal duels: opponent declines, challenger cancels.
 * - Host-set blind duels (`createdById != null`): either player declines; only the host cancels.
 */
export async function respond(duelId: string, userId: string, action: "decline" | "cancel") {
  const isDecline = action === "decline";
  const authFilter = isDecline
    ? or(
        and(sql`${duels.createdById} is null`, eq(duels.opponentId, userId)),
        and(isNotNull(duels.createdById), or(eq(duels.challengerId, userId), eq(duels.opponentId, userId))),
      )
    : or(
        and(sql`${duels.createdById} is null`, eq(duels.challengerId, userId)),
        eq(duels.createdById, userId),
      );

  const updated = await db
    .update(duels)
    .set({ status: isDecline ? "declined" : "cancelled" })
    .where(and(eq(duels.id, duelId), eq(duels.status, "pending"), authFilter))
    .returning({
      challengerId: duels.challengerId,
      opponentId: duels.opponentId,
      createdById: duels.createdById,
    });

  if (!updated.length) return false;
  const row = updated[0];

  if (isDecline) {
    defer(async () => {
      const [actor] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, userId));
      const who = actor?.handle ?? actor?.name ?? "A player";
      if (row.createdById) {
        const otherPlayerId = row.challengerId === userId ? row.opponentId : row.challengerId;
        await Promise.all([
          notifyUser(row.createdById, {
            category: "duels",
            title: `${who} declined your hosted blind duel`,
            body: "You can set up another duel anytime on the Duels page.",
            url: "/duels",
            actorId: userId,
            dedupeKey: `duel:declined:${duelId}:host`,
          }),
          notifyUser(otherPlayerId, {
            category: "duels",
            title: `${who} declined the blind duel`,
            body: "The pending hosted duel was closed.",
            url: "/duels",
            actorId: userId,
            dedupeKey: `duel:declined:${duelId}:other`,
          }),
        ]);
      } else {
        await notifyUser(row.challengerId, {
          category: "duels",
          title: `${who} declined your duel challenge`,
          body: "You can challenge someone else on the Duels page.",
          url: "/duels",
          actorId: userId,
          dedupeKey: `duel:declined:${duelId}`,
        });
      }
    });
  } else if (row.createdById) {
    const bucket = Math.floor(Date.now() / 600_000);
    defer(async () => {
      const [hostUser] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, userId));
      const hostWho = hostUser?.handle ?? hostUser?.name ?? "The host";
      await Promise.all([
        notifyUser(row.challengerId, {
          category: "duels",
          title: `${hostWho} cancelled the blind duel`,
          body: "The pending hosted duel was cancelled before starting.",
          url: "/duels",
          actorId: userId,
          dedupeKey: `duel:cancelled:${userId}:${row.challengerId}:${bucket}`,
        }),
        notifyUser(row.opponentId, {
          category: "duels",
          title: `${hostWho} cancelled the blind duel`,
          body: "The pending hosted duel was cancelled before starting.",
          url: "/duels",
          actorId: userId,
          dedupeKey: `duel:cancelled:${userId}:${row.opponentId}:${bucket}`,
        }),
      ]);
    });
  }
  return true;
}

/** Problem keys either handle has ever submitted to. */
async function attempted(handles: string[]) {
  const keys = new Set<string>();
  for (const h of handles) {
    for (const s of await cf.userStatus(h)) keys.add(cf.problemKey(s.problem));
  }
  return keys;
}

/**
 * Accept a pending duel:
 * - Normal duels: opponent accepts → check CF round/attempts → start 20s countdown.
 * - Host-set blind duels: BOTH players must accept/ready up. First accept marks readiness
 *   with zero CF calls and notifies the other player; second accept re-verifies CF round,
 *   active duels, and prior attempts, then starts the 20s countdown and reveals at `startsAt`.
 */
export async function accept(duelId: string, userId: string): Promise<Result<{ started?: boolean }>> {
  await expireStale();
  const [duel] = await db.select().from(duels).where(eq(duels.id, duelId));
  if (!duel) return { ok: false, error: "Challenge not found." };

  const isBlindHost = isHostBlindDuel(duel);
  const isChallenger = duel.challengerId === userId;
  const isOpponent = duel.opponentId === userId;
  if (isBlindHost ? (!isChallenger && !isOpponent) : !isOpponent) {
    return { ok: false, error: "Challenge not found." };
  }
  if (duel.status !== "pending") return { ok: false, error: "This challenge is no longer open." };
  if (!allowDuelAccept(userId)) {
    return { ok: false, error: "Too many accept attempts in a minute. Wait a moment and try again." };
  }
  if ((await activeDuelOf(duel.challengerId)) || (await activeDuelOf(duel.opponentId))) {
    return { ok: false, error: "One of you is already in a duel." };
  }

  // Two-sided ready phase for host-set blind duels: if the other player hasn't accepted yet,
  // atomically record this player's readiness without touching Codeforces and notify the other player.
  if (isBlindHost) {
    const readyPhase = await db.transaction(async (tx) => {
      for (const id of [duel.challengerId, duel.opponentId].sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`duel:${id}`}))`);
      }
      const [fresh] = await tx.select().from(duels).where(eq(duels.id, duelId));
      if (!fresh || fresh.status !== "pending") {
        return { kind: "closed" as const };
      }
      const myAccepted = isChallenger ? fresh.challengerAcceptedAt : fresh.opponentAcceptedAt;
      const otherAccepted = isChallenger ? fresh.opponentAcceptedAt : fresh.challengerAcceptedAt;
      if (myAccepted && !otherAccepted) {
        return { kind: "already_ready" as const };
      }
      if (!otherAccepted) {
        const now = new Date();
        await tx
          .update(duels)
          .set(isChallenger ? { challengerAcceptedAt: now } : { opponentAcceptedAt: now })
          .where(and(eq(duels.id, duelId), eq(duels.status, "pending")));
        return { kind: "first_ready" as const };
      }
      return { kind: "second_ready" as const };
    });

    if (readyPhase.kind === "closed") {
      return { ok: false, error: "This challenge is no longer open." };
    }
    if (readyPhase.kind === "already_ready") {
      return { ok: true, started: false };
    }
    if (readyPhase.kind === "first_ready") {
      const otherPlayerId = isChallenger ? duel.opponentId : duel.challengerId;
      defer(async () => {
        const [meUser] = await db.select({ handle: users.cfHandle, name: users.name }).from(users).where(eq(users.id, userId));
        const who = meUser?.handle ?? meUser?.name ?? "Your opponent";
        await notifyUser(otherPlayerId, {
          category: "duels",
          title: `${who} is ready for the blind duel!`,
          body: "Accept now to start the 20s countdown and reveal the mystery problem.",
          url: `/duels/${duelId}`,
          actorId: userId,
          dedupeKey: `duel:ready:${duelId}:${userId}`,
        });
      });
      return { ok: true, started: false };
    }
  }

  const existingStart = inFlightDuelStarts.get(duelId);
  if (existingStart) return existingStart;

  const startPromise = (async (): Promise<Result<{ started?: boolean }>> => {
    const both = await db
      .select({
        id: users.id,
        cfHandle: users.cfHandle,
        name: users.name,
        cfApiKeyEnc: users.cfApiKeyEnc,
      })
      .from(users)
      .where(inArray(users.id, [duel.challengerId, duel.opponentId]));
    const playerRefs: DuelPlayerRef[] = both
      .filter((u): u is typeof u & { cfHandle: string } => Boolean(u.cfHandle))
      .map((u) => ({ id: u.id, handle: u.cfHandle, cfApiKeyEnc: u.cfApiKeyEnc }));
    if (playerRefs.length !== 2) return { ok: false, error: "Both players need a linked Codeforces handle." };

    let contests: cf.CfContest[];
    try {
      // The judge queue is slow during official rounds, which would decide duels unfairly.
      const [list, hidden, filter] = await Promise.all([cf.contestList(), hiddenRoundIds(), getContestFilter()]);
      contests = list;
      const live = contests.find(
        (c) => c.phase === "CODING" && !hidden.has(c.id) && !isContestHidden({ key: `cf:${c.id}`, name: c.name, durationSec: c.durationSeconds }, filter),
      );
      if (live) return { ok: false, error: `"${live.name}" is running on Codeforces right now. Duel after it ends!` };
    } catch {
      return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
    }

    let picked: { key: string; name: string; rating: number | null; url: string | null };
    if (duel.problemKey) {
      // Fixed/custom problem: re-verify neither player submitted to it while the challenge was pending.
      const [cidStr, idx] = duel.problemKey.split("-");
      const contestId = Number(cidStr);
      if (!Number.isSafeInteger(contestId) || !idx) {
        return { ok: false, error: "Invalid problem on this challenge." };
      }
      const prior = await checkPriorAttemptsForProblem(
        {
          key: duel.problemKey,
          contestId,
          index: idx,
          isGroup: Boolean(duel.problemUrl?.includes("/group/")),
        },
        playerRefs,
        isBlindHost ? null : userId,
      );
      if (!prior.ok) {
        if (isBlindHost) {
          return {
            ok: false,
            error:
              prior.reason === "cf_error"
                ? "Couldn't verify eligibility on Codeforces right now. Try again in a moment."
                : "One of the players has already submitted to this hidden problem, so the blind duel can't start. Ask the host to pick a fresh problem.",
          };
        }
        return { ok: false, error: prior.error };
      }
      picked = {
        key: duel.problemKey,
        name: duel.problemName ?? duel.problemKey,
        rating: duel.problemRating,
        url: duel.problemUrl ?? duelProblemHref(duel.problemKey),
      };
    } else {
      let tried: Set<string>;
      try {
        tried = await attempted(playerRefs.map((p) => p.handle));
      } catch {
        return { ok: false, error: "Codeforces didn't answer. Try again in a minute." };
      }

      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(problems);
      if (!n) await syncProblems();
      // Recent problems may still be part of a contest's practice/upsolving rush; any finished one is fair.
      const notFinished = contests.filter((c) => c.phase !== "FINISHED").map((c) => c.id);
      const candidates = await db
        .select()
        .from(problems)
        .where(
          and(
            eq(problems.rating, duel.targetRating),
            notFinished.length ? notInArray(problems.contestId, notFinished) : undefined,
            // Interactive / special problems make poor duels.
            normalProblem,
          ),
        )
        .orderBy(sql`random()`)
        .limit(200);
      const found = candidates.find((p) => !tried.has(p.key));
      if (!found) return { ok: false, error: "No fresh problem at that rating for both of you. Try another rating." };
      picked = {
        key: found.key,
        name: found.name,
        rating: found.rating,
        url: duelProblemHref(found.key),
      };
    }

    const now = new Date();
    const startsAt = new Date(now.getTime() + COUNTDOWN_SEC * 1000);
    const endsAt = new Date(startsAt.getTime() + duel.durationMin * 60_000);
    const res = await db.transaction(async (tx) => {
      // The check above was seconds ago (Codeforces calls): lock both players, in a fixed order, and check again, so
      // two challenges accepted at once can't both start.
      for (const id of [duel.challengerId, duel.opponentId].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`duel:${id}`}))`);
      const [busy] = await tx
        .select({ id: duels.id })
        .from(duels)
        .where(and(eq(duels.status, "active"), or(involves(duel.challengerId), involves(duel.opponentId))))
        .limit(1);
      if (busy) {
        if (busy.id === duelId) return { ok: true as const, started: true, alreadyActive: true };
        return { ok: false as const, error: "One of you is already in a duel." };
      }
      const updated = await tx
        .update(duels)
        .set({
          status: "active",
          problemKey: picked.key,
          problemName: picked.name,
          problemRating: picked.rating,
          problemUrl: picked.url,
          startsAt,
          endsAt,
          ...(isBlindHost
            ? isChallenger
              ? { challengerAcceptedAt: now }
              : { opponentAcceptedAt: now }
            : { opponentAcceptedAt: now }),
        })
        .where(and(eq(duels.id, duelId), eq(duels.status, "pending")))
        .returning({ id: duels.id });
      if (!updated.length) {
        const [cur] = await tx.select({ status: duels.status }).from(duels).where(eq(duels.id, duelId)).limit(1);
        if (cur?.status === "active") return { ok: true as const, started: true, alreadyActive: true };
        return { ok: false as const, error: "This challenge is no longer open." };
      }
      return { ok: true as const, started: true, alreadyActive: false };
    });

    if (res.ok && !res.alreadyActive) {
      const opp = both.find((u) => u.id === duel.opponentId);
      const chal = both.find((u) => u.id === duel.challengerId);
      const actor = both.find((u) => u.id === userId);
      const who = actor?.cfHandle ?? actor?.name ?? "Your opponent";
      if (duel.ideContestMode) {
        const { createContestSession } = await import("./ide-contest");
        await createContestSession({
          title: `Duel: ${chal?.cfHandle ?? "P1"} vs ${opp?.cfHandle ?? "P2"}`,
          createdById: duel.createdById ?? duel.challengerId,
          scope: "duel",
          targetDuelId: duelId,
          strictMode: duel.ideStrictMode,
          startsAt,
          durationMinutes: duel.durationMin + JUDGING_GRACE_MIN,
        }).catch((e) => console.error("[duel] contest mode creation failed", e));
      }
      defer(async () => {
        if (isBlindHost) {
          const otherPlayerId = isChallenger ? duel.opponentId : duel.challengerId;
          const targets = [
            notifyUser(otherPlayerId, {
              category: "duels",
              title: `Both players are ready — blind duel starting!`,
              body: `The ${COUNTDOWN_SEC}s countdown has started — jump into the duel room now.`,
              url: `/duels/${duelId}`,
              actorId: userId,
              dedupeKey: `duel:accepted:${duelId}:${otherPlayerId}`,
            }),
          ];
          if (duel.createdById) {
            targets.push(
              notifyUser(duel.createdById, {
                category: "duels",
                title: `${chal?.cfHandle ?? "P1"} vs ${opp?.cfHandle ?? "P2"} blind duel started!`,
                body: "Both players accepted and the 20s countdown is live.",
                url: `/duels/${duelId}`,
                actorId: userId,
                dedupeKey: `duel:accepted:${duelId}:host`,
              }),
            );
          }
          await Promise.all(targets);
        } else {
          await notifyUser(duel.challengerId, {
            category: "duels",
            title: `${who} accepted your duel!`,
            body: `The ${COUNTDOWN_SEC}s countdown has started — jump into the duel room now.`,
            url: `/duels/${duelId}`,
            actorId: duel.opponentId,
            dedupeKey: `duel:accepted:${duelId}`,
          });
        }
      });
    }
    return res.ok ? { ok: true, started: res.started } : res;
  })();

  inFlightDuelStarts.set(duelId, startPromise);
  try {
    return await startPromise;
  } finally {
    if (inFlightDuelStarts.get(duelId) === startPromise) {
      inFlightDuelStarts.delete(duelId);
    }
  }
}

/**
 * Directly spawn an active Arena duel for a scheduled tournament match.
 * Supports Codeforces problemset, public Gym, and private CF Group / Polygon mashup problems.
 */
export async function spawnTournamentDuel(input: {
  playerAId: string;
  playerBId: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  problemUrl: string;
  targetRating: number;
  durationMin: number;
  rated: boolean;
  countdownSec?: number;
  ideContestMode?: boolean;
  ideStrictMode?: boolean;
  createdById?: string;
  contestTitle?: string;
}): Promise<Result<{ id: string }>> {
  const startsAt = new Date(Date.now() + (input.countdownSec ?? COUNTDOWN_SEC) * 1000);
  const endsAt = new Date(startsAt.getTime() + input.durationMin * 60_000);
  const ideContestMode = Boolean(input.ideContestMode);
  const ideStrictMode = ideContestMode && Boolean(input.ideStrictMode);
  const [duel] = await db
    .insert(duels)
    .values({
      challengerId: input.playerAId,
      opponentId: input.playerBId,
      status: "active",
      targetRating: input.targetRating,
      durationMin: input.durationMin,
      rated: input.rated,
      ideContestMode,
      ideStrictMode,
      problemKey: input.problemKey,
      problemName: input.problemName,
      problemRating: input.problemRating,
      problemUrl: input.problemUrl,
      startsAt,
      endsAt,
    })
    .returning({ id: duels.id });

  if (ideContestMode) {
    const { createContestSession } = await import("./ide-contest");
    await createContestSession({
      title: input.contestTitle ?? `Tournament Match: ${input.problemKey}`,
      createdById: input.createdById ?? input.playerAId,
      scope: "duel",
      targetDuelId: duel.id,
      strictMode: ideStrictMode,
      startsAt,
      durationMinutes: input.durationMin + JUDGING_GRACE_MIN,
    }).catch((e) => console.error("[tournament-duel] contest mode creation failed", e));
  }
  return { ok: true as const, id: duel.id };
}

// ---------------------------------------------------------------------------
// Live polling and finishing
// ---------------------------------------------------------------------------

/** Atomically claim the right to poll Codeforces for this duel now. */
async function claimPoll(duelId: string) {
  const now = new Date();
  const rows = await db
    .update(duels)
    .set({ polledAt: now })
    .where(
      and(
        eq(duels.id, duelId),
        eq(duels.status, "active"),
        or(sql`${duels.polledAt} is null`, lt(duels.polledAt, new Date(now.getTime() - POLL_EVERY_MS))),
      ),
    )
    .returning();
  return rows[0] ?? null;
}

type SideState = { solvedAt: Date | null; wrong: number; judging: boolean };

function sideFrom(events: { verdict: string; at: Date }[], allowSolve = true): SideState {
  const sorted = [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
  let wrong = 0;
  let judging = false;
  for (const e of sorted) {
    if (e.verdict === "OK") {
      if (allowSolve) return { solvedAt: e.at, wrong, judging };
      continue;
    }
    if (e.verdict === "TESTING") judging = true;
    else if (!isFreeVerdict(e.verdict)) wrong++;
  }
  return { solvedAt: null, wrong, judging };
}

/** Pull new submissions for an active duel and finish it if it's decided. */
export async function pollDuel(duelId: string) {
  const duel = await claimPoll(duelId);
  if (!duel || !duel.startsAt || !duel.endsAt || !duel.problemKey) return;
  const now = new Date();
  if (now < duel.startsAt) return;

  const players = await db
    .select({ id: users.id, handle: users.cfHandle, cfApiKeyEnc: users.cfApiKeyEnc })
    .from(users)
    .where(inArray(users.id, [duel.challengerId, duel.opponentId]));
  const [contestId, index] = duel.problemKey.split("-");
  const wantIndex = (index ?? "").toUpperCase();
  const from = duel.startsAt.getTime() / 1000;
  const to = duel.endsAt.getTime() / 1000;
  const isPrivateGroup = Boolean(duel.problemUrl?.includes("/group/"));
  const useContestStatus = shouldUseContestStatusPolling(duel.problemKey, duel.problemUrl);
  const clubAuth = isPrivateGroup ? cf.clubCfAuth() : undefined;
  const graceOver = now.getTime() > duel.endsAt.getTime() + JUDGING_GRACE_MIN * 60_000;

  let fetchFailed = false;
  for (const p of players) {
    if (!p.handle) continue;
    let subs: cf.CfSubmission[];
    try {
      if (useContestStatus) {
        const candidates = isPrivateGroup ? groupAuthCandidates(memberAuth(p), clubAuth) : [];
        subs = await fetchContestStatusWithFallback(
          Number(contestId),
          { handle: p.handle, from: 1, count: 20 },
          candidates,
        );
      } else {
        subs = await cf.userStatus(p.handle, 1, 20, memberAuth(p));
      }
    } catch {
      fetchFailed = true;
      continue;
    }
    const relevant = subs.filter(
      (s) =>
        String(s.problem.contestId ?? s.contestId ?? "") === contestId &&
        s.problem.index.toUpperCase() === wantIndex &&
        s.creationTimeSeconds >= from &&
        s.creationTimeSeconds <= to,
    );
    for (const s of relevant) {
      const verdict = s.verdict ?? "TESTING";
      await db
        .insert(duelEvents)
        .values({
          submissionId: s.id,
          duelId,
          userId: p.id,
          verdict,
          passedTests: s.passedTestCount,
          at: new Date(s.creationTimeSeconds * 1000),
        })
        .onConflictDoUpdate({ target: duelEvents.submissionId, set: { verdict, passedTests: s.passedTestCount } });
    }
  }

  // If CF failed before the grace window ended, retry on the next poll; once grace is over,
  // still evaluate & finish the duel so an unreachable private group never strands it active forever.
  if (fetchFailed && !graceOver) return;

  const events = await db.select().from(duelEvents).where(eq(duelEvents.duelId, duelId));
  let allowA = true;
  let allowB = true;
  if (duel.ideStrictMode) {
    const { getStrictModeContext } = await import("./ide-contest");
    const strictCtx = await getStrictModeContext({ duelId });
    if (strictCtx.strictMode) {
      allowA = strictCtx.verifiedUserIds.has(duel.challengerId);
      allowB = strictCtx.verifiedUserIds.has(duel.opponentId);
    }
  }
  const a = sideFrom(
    events.filter((e) => e.userId === duel.challengerId),
    allowA,
  );
  const b = sideFrom(
    events.filter((e) => e.userId === duel.opponentId),
    allowB,
  );
  await db
    .update(duels)
    .set({ challengerSolvedAt: a.solvedAt, challengerWrong: a.wrong, opponentSolvedAt: b.solvedAt, opponentWrong: b.wrong })
    .where(eq(duels.id, duelId));

  // A submission still being judged could change the result: wait for it.
  if ((a.judging || b.judging) && !graceOver) return;
  const outcome = decideDuel(a, b, duel.startsAt, duel.endsAt, now);
  if (outcome.decided) {
    const winnerId = outcome.winner === "a" ? duel.challengerId : outcome.winner === "b" ? duel.opponentId : null;
    await finish(duelId, winnerId, null);
    await duelBadges(duelId);
    await notifyTournamentHook(duelId);
  }
}

/** Notify the tournament engine if this duel belongs to a tournament match (never throws). */
async function notifyTournamentHook(duelId: string) {
  try {
    const { onTournamentDuelFinished } = await import("./tournaments");
    await onTournamentDuelFinished(duelId);
  } catch (e) {
    console.error("[duels] tournament hook failed", duelId, e);
  }
}

/** Finish an active duel exactly once, applying Elo if it was rated. */
async function finish(duelId: string, winnerId: string | null, resignedBy: string | null) {
  const finishedInfo = await db.transaction(async (tx) => {
    const finishedAt = new Date();
    const [duel] = await tx
      .update(duels)
      .set({ status: "finished", winnerId, resignedBy, finishedAt })
      .where(and(eq(duels.id, duelId), eq(duels.status, "active")))
      .returning();
    if (!duel) return null;

    const [ca] = await tx.select().from(users).where(eq(users.id, duel.challengerId));
    const [cb] = await tx.select().from(users).where(eq(users.id, duel.opponentId));
    const score = winnerId === duel.challengerId ? 1 : winnerId === duel.opponentId ? 0 : 0.5;
    const delta = duel.rated ? elo(ca.duelRating, cb.duelRating, score) : { a: 0, b: 0 };
    const tally = (s: number) => ({
      duelWins: sql`${users.duelWins} + ${s === 1 ? 1 : 0}`,
      duelLosses: sql`${users.duelLosses} + ${s === 0 ? 1 : 0}`,
      duelDraws: sql`${users.duelDraws} + ${s === 0.5 ? 1 : 0}`,
    });
    await tx
      .update(users)
      .set({ duelRating: sql`${users.duelRating} + ${delta.a}`, ...tally(score) })
      .where(eq(users.id, ca.id));
    await tx
      .update(users)
      .set({ duelRating: sql`${users.duelRating} + ${delta.b}`, ...tally(1 - score) })
      .where(eq(users.id, cb.id));
    await tx.update(duels).set({ challengerDelta: delta.a, opponentDelta: delta.b }).where(eq(duels.id, duelId));
    return {
      duel,
      finishedAt,
      challengerIsTest: Boolean(ca.testExpiresAt),
      opponentIsTest: Boolean(cb.testExpiresAt),
    };
  });
  if (finishedInfo) {
    try {
      const { duel, finishedAt, challengerIsTest, opponentIsTest } = finishedInfo;
      const outcome = resignedBy ? "forfeit" : winnerId ? "decided" : "draw";
      const solvesTotal = (duel.challengerSolvedAt ? 1 : 0) + (duel.opponentSolvedAt ? 1 : 0);
      const startedMs = (duel.startsAt ?? duel.createdAt).getTime();
      const durationSec = Math.max(0, Math.round((finishedAt.getTime() - startedMs) / 1000));
      const { trackServer } = await import("./posthog-server");
      const commonProps = {
        outcome,
        rated: duel.rated,
        solves_total: solvesTotal,
        duration_sec: durationSec,
      };
      trackServer(
        duel.challengerId,
        "duel_finished",
        { ...commonProps, did_win: winnerId === duel.challengerId },
        { isTestAccount: challengerIsTest },
      );
      trackServer(
        duel.opponentId,
        "duel_finished",
        { ...commonProps, did_win: winnerId === duel.opponentId },
        { isTestAccount: opponentIsTest },
      );
    } catch {
      // Analytics must never interrupt duel teardown or tournament hooks.
    }
  }
  const { endContestSessionForTarget } = await import("./ide-contest");
  await endContestSessionForTarget({ duelId }).catch(() => {});
}

/** New duel badges for both players (never blocks the duel itself). */
async function duelBadges(duelId: string) {
  const [d] = await db.select({ a: duels.challengerId, b: duels.opponentId }).from(duels).where(eq(duels.id, duelId));
  if (!d) return;
  await evaluateBadges([d.a, d.b]).catch((e) => console.error("[duels] badges failed", e));
}

/** Give up: the other player wins (or the duel is cancelled if the problem isn't revealed yet, except tournament matches). */
export async function resign(duelId: string, userId: string): Promise<"cancelled" | "resigned" | null> {
  const [duel] = await db.select().from(duels).where(and(eq(duels.id, duelId), eq(duels.status, "active")));
  if (!duel || (duel.challengerId !== userId && duel.opponentId !== userId)) return null;
  // Before the problem is revealed, backing out cancels casual duels — but tournament matches count as a forfeit.
  if (duel.startsAt && duel.startsAt > new Date()) {
    const [tm] = await db
      .select({ id: tournamentMatches.id })
      .from(tournamentMatches)
      .where(eq(tournamentMatches.duelId, duelId))
      .limit(1);
    if (!tm) {
      const updated = await db
        .update(duels)
        .set({ status: "cancelled", startsAt: null, endsAt: null })
        .where(and(eq(duels.id, duelId), eq(duels.status, "active")))
        .returning({ id: duels.id });
      if (updated.length > 0) {
        const { endContestSessionForTarget } = await import("./ide-contest");
        await endContestSessionForTarget({ duelId }).catch(() => {});
        return "cancelled";
      }
      return null;
    }
  }
  await finish(duelId, userId === duel.challengerId ? duel.opponentId : duel.challengerId, userId);
  await duelBadges(duelId);
  await notifyTournamentHook(duelId);
  return "resigned";
}

/** Poll every active duel whose page nobody is watching (called by the sync job). */
export async function pollAbandoned() {
  const active = await db
    .select({ id: duels.id })
    .from(duels)
    .where(and(eq(duels.status, "active"), isNotNull(duels.startsAt), lt(duels.startsAt, new Date())));
  for (const d of active) {
    try {
      await pollDuel(d.id);
    } catch (e) {
      console.error("[duels] poll failed", d.id, e);
    }
  }
}

/** A member's latest duels (as player or 3rd-party blind host), newest first. */
export async function duelsFor(userId: string, limit = 20) {
  return db
    .select()
    .from(duels)
    .where(or(involves(userId), eq(duels.createdById, userId)))
    .orderBy(desc(duels.createdAt))
    .limit(limit);
}

// ---------------------------------------------------------------------------
// What the duel page shows (also served as JSON to the live view).
// ---------------------------------------------------------------------------

export type DuelView = NonNullable<Awaited<ReturnType<typeof duelView>>>;

/**
 * Everything the duel page shows.
 * - Normal duels: player-picked problem visible while pending; random problem hidden until `startsAt`.
 * - Host-set blind duels (`createdById != null`): problem strictly stripped for players & spectators
 *   while pending or before `startsAt`; visible ONLY to the host until `startsAt`.
 */
export async function duelView(duelId: string, viewerId?: string | null) {
  const [duel] = await db.select().from(duels).where(eq(duels.id, duelId));
  if (!duel) return null;
  const userIds = duel.createdById
    ? [...new Set([duel.challengerId, duel.opponentId, duel.createdById])]
    : [duel.challengerId, duel.opponentId];
  const people = await db
    .select({
      id: users.id,
      handle: users.cfHandle,
      name: users.name,
      rating: users.cfRating,
      avatar: users.cfAvatar,
      duelRating: users.duelRating,
    })
    .from(users)
    .where(inArray(users.id, userIds));
  const a = people.find((p) => p.id === duel.challengerId)!;
  const b = people.find((p) => p.id === duel.opponentId)!;
  const hostUser = duel.createdById ? (people.find((p) => p.id === duel.createdById) ?? null) : null;
  const events = await db.select().from(duelEvents).where(eq(duelEvents.duelId, duelId)).orderBy(desc(duelEvents.at));
  const now = new Date();
  const isParticipantOrHost =
    viewerId != null &&
    (viewerId === duel.challengerId || viewerId === duel.opponentId || viewerId === duel.createdById);
  const blind = isHostBlindDuel(duel);
  const showProblem = canViewDuelProblem(duel, viewerId, now);
  const sec = (d: Date | null) => (d && duel.startsAt ? Math.floor((d.getTime() - duel.startsAt.getTime()) / 1000) : null);
  const score = (solvedAt: Date | null, wrong: number) => {
    const s = sec(solvedAt);
    return s == null ? null : s + wrong * PENALTY_SEC;
  };
  // Shown as expired right away, even before expireStale() has updated the row.
  const expired = duel.status === "pending" && duel.createdAt.getTime() + PENDING_MINUTES * 60_000 < now.getTime();
  // Mask targetRating on blind custom duels before reveal so the hidden problem's rating cannot leak.
  const hideTargetRating = blind && Boolean(duel.problemKey) && !showProblem;

  return {
    id: duel.id,
    status: expired ? ("expired" as const) : duel.status,
    rated: duel.rated,
    blind,
    hasCustomProblem: Boolean(duel.problemKey),
    host: hostUser
      ? { id: hostUser.id, handle: hostUser.handle, name: hostUser.name }
      : null,
    ready: {
      a: Boolean(duel.challengerAcceptedAt),
      b: Boolean(duel.opponentAcceptedAt),
    },
    targetRating: hideTargetRating ? null : duel.targetRating,
    durationMin: duel.durationMin,
    serverNow: now.getTime(),
    startsAt: duel.startsAt?.getTime() ?? null,
    endsAt: duel.endsAt?.getTime() ?? null,
    problem:
      showProblem && duel.problemKey
        ? redactDuelProblemForViewer(
            {
              key: duel.problemKey,
              name: duel.problemName,
              rating: duel.problemRating,
              url: duel.problemUrl,
            },
            isParticipantOrHost,
          )
        : null,
    winner: duel.winnerId === a.id ? ("a" as const) : duel.winnerId === b.id ? ("b" as const) : null,
    resigned: duel.resignedBy === a.id ? ("a" as const) : duel.resignedBy === b.id ? ("b" as const) : null,
    sides: {
      a: {
        ...a,
        solvedSec: sec(duel.challengerSolvedAt),
        wrong: duel.challengerWrong,
        score: score(duel.challengerSolvedAt, duel.challengerWrong),
        delta: duel.challengerDelta,
      },
      b: {
        ...b,
        solvedSec: sec(duel.opponentSolvedAt),
        wrong: duel.opponentWrong,
        score: score(duel.opponentSolvedAt, duel.opponentWrong),
        delta: duel.opponentDelta,
      },
    },
    events: events.map((e) => ({
      id: e.submissionId,
      side: e.userId === a.id ? ("a" as const) : ("b" as const),
      verdict: e.verdict,
      passedTests: e.passedTests,
      sec: sec(e.at) ?? 0,
    })),
  };
}

/** Recent finished duels across the Arena, for the duels page feed. */
export async function recentDuels(limit = 10) {
  const rows = await db
    .select()
    .from(duels)
    .where(eq(duels.status, "finished"))
    .orderBy(desc(duels.finishedAt))
    .limit(limit);
  const ids = [...new Set(rows.flatMap((d) => [d.challengerId, d.opponentId]))];
  const people = ids.length
    ? await db.select({ id: users.id, handle: users.cfHandle, rating: users.cfRating, hidden: users.hidden }).from(users).where(inArray(users.id, ids))
    : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  return rows
    .map((d) => ({ duel: d, a: byId.get(d.challengerId), b: byId.get(d.opponentId) }))
    .filter((r) => r.a?.handle && r.b?.handle && !r.a.hidden && !r.b.hidden);
}
