import "server-only";
import { and, desc, eq, gt, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { arenaSemesterRatings, clubBadges, contests, db, duelEvents, duels, minidivPlayers, minidivs, quests, ratingChanges, semesters, solves, tournamentMatches, tournamentPlayers, tournaments, userBadges, users, weeklyResults, wrappedSnapshots } from "@/db";
import { computeSemesterPodiumCounts } from "./arena-rating-rules";
import { EVENT_DAY_BADGES, EVENT_PER_YEAR, EVENT_SOLVE_BADGES, EVENTS_FROM, FAMILIES, FAMILY_BY_ID, FOUNDING_CUTOFF, TOPIC_TAGS, tierName } from "./badge-catalog";
import { holidaysOn } from "./looks";
import { gitGudBoard, seasonStart } from "./boards";
import { completeDailyFromSolves, dailyStats } from "./daily";
import { hiitStatsForUser } from "./hiit";
import { completeQuestsFromSolves, expireOldQuests } from "./quests";
import { bestTraining } from "./training";
import { dayKey, isDoubleWeek, longestStreak, longestWeekendRun, monthStart, PENALTY_SEC, weekStart } from "./scoring";
import { bustTag, cached } from "./cache";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { notHidden, visibleMember } from "./filters";

// Badge engine: measure each family for a member, store every tier reached.
// Runs after syncs (changed members; everyone daily), after duels and imports,
// and when a profile is opened.

/** The hour of the day in Amman ("00"–"23"), for WITCHING HOUR. */
const ammanHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Amman", hour: "2-digit", hourCycle: "h23" });

// Codeforces boosts a new account's first 6 rated rounds; ignore them for delta-based badges.
const BOOSTED_ROUNDS = 6;

type Values = Record<string, number>;
type Details = Record<string, string>;

/** Data shared by everyone's evaluation, loaded once per run. */
async function sharedContext() {
  const rc = await db.select().from(ratingChanges);
  const ids = [...new Set(rc.map((r) => r.contestId))];
  const windows = ids.length ? await db.select().from(contests).where(inArray(contests.id, ids)) : [];
  const window = new Map(windows.map((c) => [c.id, c]));

  // PSUT participants per contest, and the best PSUT rank.
  const byContest = new Map<number, { userId: string; rank: number }[]>();
  for (const r of rc) byContest.set(r.contestId, [...(byContest.get(r.contestId) ?? []), { userId: r.userId, rank: r.rank }]);

  // Accepted submissions made *during* a round the member was rated in.
  const inRound = await db.execute<{ user_id: string; contest_id: number; problem_key: string; problem_index: string; solved_at: string; starts_at: string }>(sql`
    select s.user_id, s.contest_id, s.problem_key, s.problem_index, s.solved_at, c.starts_at
    from ${solves} s
    join ${ratingChanges} r on r.user_id = s.user_id and r.contest_id = s.contest_id
    join ${contests} c on c.id = s.contest_id
    where s.solved_at >= c.starts_at and s.solved_at <= c.starts_at + make_interval(secs => c.duration_sec)`);
  const roundSolves = [...inRound].map((r) => ({
    userId: r.user_id,
    contestId: Number(r.contest_id),
    key: r.problem_key,
    index: r.problem_index,
    at: new Date(r.solved_at).getTime(),
    start: new Date(r.starts_at).getTime(),
  }));

  // First PSUT solve of each problem, in rounds with 3+ PSUT players.
  const firstSolver = new Map<string, string>();
  for (const s of [...roundSolves].sort((a, b) => a.at - b.at)) {
    if ((byContest.get(s.contestId)?.length ?? 0) < 3) continue;
    if (!firstSolver.has(s.key)) firstSolver.set(s.key, s.userId);
  }

  // Problem counts for Div. 3/4 rounds (FULL CLEAR).
  const divIds = windows.filter((c) => /Div\. ?[34]/.test(c.name)).map((c) => c.id);
  const counts = divIds.length
    ? await db.execute<{ contest_id: number; n: number }>(sql`select contest_id, count(*)::int as n from problems where contest_id in ${divIds} group by contest_id`)
    : [];
  const problemCount = new Map([...counts].map((r) => [Number(r.contest_id), Number(r.n)]));

  const [weekly, completedSemesterRatings] = await Promise.all([
    db.select().from(weeklyResults),
    db
      .select({
        semesterId: arenaSemesterRatings.semesterId,
        userId: arenaSemesterRatings.userId,
        rating: arenaSemesterRatings.rating,
        maxRating: arenaSemesterRatings.maxRating,
        ratedCount: arenaSemesterRatings.ratedCount,
      })
      .from(arenaSemesterRatings)
      .innerJoin(semesters, eq(semesters.id, arenaSemesterRatings.semesterId))
      .innerJoin(users, eq(users.id, arenaSemesterRatings.userId))
      .where(and(eq(semesters.isCurrent, false), gt(arenaSemesterRatings.ratedCount, 0), notHidden)),
  ]);
  const semesterPodiums = computeSemesterPodiumCounts(completedSemesterRatings);
  return { rc, window, byContest, roundSolves, firstSolver, problemCount, weekly, semesterPodiums, season: await seasonStart() };
}

type Ctx = Awaited<ReturnType<typeof sharedContext>>;

// The last sharedContext() this server instance loaded: club-wide, so profile views reuse it for a few minutes
// instead of reading every member's rating changes and round solves on each view.
const CTX_FRESH_MS = 5 * 60_000;
let lastCtx: { at: number; ctx: Promise<Ctx> } | null = null;

export function bustBadgeContext() {
  lastCtx = null;
}

/**
 * Lightweight targeted sync for Arena Rating badge families (`arena-rank` & `arena-semester-podium`)
 * in 2–3 SQL queries total (zero per-user full-badge N+1 storms on publish, global recompute, or
 * semester rollover), and supports Arena-rated members without a linked CF handle.
 */
export async function syncArenaRatingBadges(
  userIds: string[],
  opts?: { includeSemesterPodium?: boolean; lockKey?: string },
) {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (!uniqueIds.length) return;

  if (opts?.lockKey) {
    const locked = await tryLock(opts.lockKey, 30_000);
    if (!locked) return;
  }

  try {
    const [userRows, completedSemesterRows] = await Promise.all([
      db
        .select({
          id: users.id,
          arenaRating: users.arenaRating,
          arenaMaxRating: users.arenaMaxRating,
          arenaRatedCount: users.arenaRatedCount,
          badgesCheckedAt: users.badgesCheckedAt,
        })
        .from(users)
        .where(inArray(users.id, uniqueIds)),
      opts?.includeSemesterPodium
        ? db
            .select({
              semesterId: arenaSemesterRatings.semesterId,
              userId: arenaSemesterRatings.userId,
              rating: arenaSemesterRatings.rating,
              maxRating: arenaSemesterRatings.maxRating,
              ratedCount: arenaSemesterRatings.ratedCount,
            })
            .from(arenaSemesterRatings)
            .innerJoin(semesters, eq(semesters.id, arenaSemesterRatings.semesterId))
            .innerJoin(users, eq(users.id, arenaSemesterRatings.userId))
            .where(and(eq(semesters.isCurrent, false), gt(arenaSemesterRatings.ratedCount, 0), notHidden))
        : Promise.resolve([]),
    ]);

    const podiumCounts = opts?.includeSemesterPodium
      ? computeSemesterPodiumCounts(completedSemesterRows)
      : new Map<string, number>();

    const arenaRankFamily = FAMILY_BY_ID.get("arena-rank");
    const semesterPodiumFamily = FAMILY_BY_ID.get("arena-semester-podium");
    const toInsert: Array<{ userId: string; badgeId: string; announced: boolean; detail: null }> = [];

    for (const u of userRows) {
      const announce = Boolean(u.badgesCheckedAt);
      if (arenaRankFamily && (u.arenaRatedCount ?? 0) > 0) {
        const peak = Math.max(u.arenaMaxRating ?? 0, u.arenaRating ?? 0);
        arenaRankFamily.tiers.forEach((tier, i) => {
          if (peak >= tier.target) {
            toInsert.push({ userId: u.id, badgeId: `arena-rank:${i}`, announced: announce, detail: null });
          }
        });
      }
      if (semesterPodiumFamily && opts?.includeSemesterPodium) {
        const podiums = podiumCounts.get(u.id) ?? 0;
        semesterPodiumFamily.tiers.forEach((tier, i) => {
          if (podiums >= tier.target) {
            toInsert.push({ userId: u.id, badgeId: `arena-semester-podium:${i}`, announced: announce, detail: null });
          }
        });
      }
    }

    if (toInsert.length > 0) {
      await db.insert(userBadges).values(toInsert).onConflictDoNothing();
      bustTag("badges");
    }
    bustBadgeContext();
  } finally {
    if (opts?.lockKey) {
      await unlock(opts.lockKey);
    }
  }
}

function recentContext() {
  if (!lastCtx || Date.now() - lastCtx.at > CTX_FRESH_MS) {
    const ctx = sharedContext();
    lastCtx = { at: Date.now(), ctx };
    ctx.catch(() => {
      if (lastCtx?.ctx === ctx) lastCtx = null;
    });
  }
  return lastCtx.ctx;
}

/**
 * Measure every badge family for one member: values[familyId] is the number its
 * tiers are compared against (see badge-catalog.ts), details[familyId] is an
 * optional caption (e.g. "vs tourist" for RIVALRY).
 */
async function measure(userId: string, ctx: Ctx): Promise<{ values: Values; details: Details } | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u?.cfHandle) return null;
  const v: Values = {};
  const d: Details = {};

  const mine = await db.select().from(solves).where(eq(solves.userId, userId));
  const mineByKey = new Map<string, Date>();
  for (const s of mine) {
    const prev = mineByKey.get(s.problemKey);
    if (!prev || s.solvedAt.getTime() < prev.getTime()) mineByKey.set(s.problemKey, s.solvedAt);
  }
  const hiitStats = await hiitStatsForUser(userId, { cfSolves: mineByKey });
  const times = mine.map((s) => s.solvedAt.getTime()).sort((a, b) => a - b);
  const days = mine.map((s) => dayKey(s.solvedAt));
  const rc = ctx.rc.filter((r) => r.userId === userId).sort((a, b) => a.at.getTime() - b.at.getTime());
  const deltas = rc.map((r) => r.newRating - r.oldRating);

  // Growth
  v["level-up"] = Math.max(u.cfMaxRating ?? 0, ...rc.map((r) => r.newRating));
  v["arena-rank"] = (u.arenaRatedCount ?? 0) > 0 ? Math.max(u.arenaMaxRating ?? 0, u.arenaRating ?? 0) : 0;
  v["arena-semester-podium"] = ctx.semesterPodiums.get(userId) ?? 0;
  let best = 0;
  let highs = 0;
  rc.forEach((r, i) => {
    if (i >= BOOSTED_ROUNDS && r.newRating > best) highs++;
    best = Math.max(best, r.newRating);
  });
  v["high-score"] = highs;
  const maxPts = Math.max(0, ...mine.filter((s) => s.problemRating).map((s) => s.points));
  v["stretch"] = maxPts >= 40 ? 600 : maxPts >= 25 ? 400 : maxPts >= 16 ? 200 : 0;
  v["comeback"] = deltas.some((dl, i) => i >= BOOSTED_ROUNDS && dl >= 100 && deltas[i - 1] < 0) ? 1 : 0;
  v["rise-and-shine"] = times.some((t, i) => i > 0 && t - times[i - 1] >= 30 * 86400_000 && times.filter((x) => x >= t && x <= t + 7 * 86400_000).length >= 5) ? 1 : 0;
  v["solver"] = mine.length;

  // Habits
  const myRounds = new Set(rc.map((r) => r.contestId));
  v["upsolver"] = mine.filter((s) => {
    const c = myRounds.has(s.contestId) ? ctx.window.get(s.contestId) : undefined;
    return c && s.solvedAt.getTime() > c.startsAt.getTime() + c.durationSec * 1000;
  }).length;
  v["streak"] = longestStreak(days);
  v["weekend-warrior"] = longestWeekendRun(days);
  const tagCount = new Map<string, number>();
  for (const s of mine) for (const t of s.tags) if (t !== "*special") tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  v["well-rounded"] = [...tagCount.values()].filter((n) => n >= 5).length;
  v["hiit-solver"] = hiitStats.totalSolved;
  v["hiit-streak"] = hiitStats.bestStreak;
  v["hiit-on-time"] = hiitStats.onTimeSolved;
  v["hiit-finisher"] = hiitStats.editionsFinished;

  // Topics
  for (const [family, tags] of Object.entries(TOPIC_TAGS)) {
    v[family] = mine.filter((s) => s.tags.some((t) => tags.includes(t))).length;
  }

  // Contests
  v["debut"] = rc.length;
  v["regular"] = rc.filter((r) => r.at >= ctx.season).length;
  v["veteran"] = rc.length;
  const bestRank = Math.min(Infinity, ...rc.map((r) => r.rank));
  v["top-rank"] = bestRank <= 100 ? 2 : bestRank <= 1000 ? 1 : 0;
  v["plus-100"] = Math.max(0, ...deltas.filter((_, i) => i >= BOOSTED_ROUNDS));
  v["psut-best"] = rc.filter((r) => {
    const field = ctx.byContest.get(r.contestId) ?? [];
    return field.length >= 3 && r.rank === Math.min(...field.map((f) => f.rank));
  }).length;
  v["first-psut-solve"] = [...ctx.firstSolver.values()].filter((id) => id === userId).length;
  const myRoundSolves = ctx.roundSolves.filter((s) => s.userId === userId);
  v["speed-demon"] = myRoundSolves.some((s) => (s.index === "A" || s.index === "A1") && s.at - s.start <= 5 * 60_000) ? 1 : 0;
  const perRound = new Map<number, number>();
  for (const s of myRoundSolves) perRound.set(s.contestId, (perRound.get(s.contestId) ?? 0) + 1);
  v["full-clear"] = [...perRound].some(([c, n]) => ctx.problemCount.get(c) === n) ? 1 : 0;
  const weekly = ctx.weekly.filter((w) => w.userId === userId);
  v["weekly-crown"] = weekly.filter((w) => w.scope === "gg-week" && w.rank === 1).length;
  v["podium"] = weekly.filter((w) => w.scope === "gg-week" && w.rank <= 3).length;
  v["monthly-crown"] = weekly.filter((w) => w.scope === "gg-month" && w.rank === 1).length;

  // Duels
  const played = await db
    .select()
    .from(duels)
    .where(and(eq(duels.status, "finished"), or(eq(duels.challengerId, userId), eq(duels.opponentId, userId))));
  const oppIds = [...new Set(played.map((x) => (x.challengerId === userId ? x.opponentId : x.challengerId)))];
  const opps = oppIds.length
    ? await db.select({ id: users.id, handle: users.cfHandle, rating: users.cfRating, hidden: users.hidden }).from(users).where(inArray(users.id, oppIds))
    : [];
  const oppOf = (x: (typeof played)[number]) => opps.find((o) => o.id === (x.challengerId === userId ? x.opponentId : x.challengerId));
  const wins = played.filter((x) => x.winnerId === userId);
  const side = (x: (typeof played)[number], me: boolean) => {
    const isA = (x.challengerId === userId) === me;
    return isA ? { at: x.challengerSolvedAt, wrong: x.challengerWrong } : { at: x.opponentSolvedAt, wrong: x.opponentWrong };
  };
  const score = (s: { at: Date | null; wrong: number }, start: Date | null) =>
    s.at && start ? (s.at.getTime() - start.getTime()) / 1000 + s.wrong * PENALTY_SEC : null;
  v["duelist"] = u.duelWins;
  v["clean-kill"] = wins.some((x) => !x.resignedBy && side(x, true).wrong === 0 && side(x, true).at) ? 1 : 0;
  v["photo-finish"] = wins.some((x) => {
    const a = score(side(x, true), x.startsAt);
    const b = score(side(x, false), x.startsAt);
    return a != null && b != null && Math.abs(a - b) < 60;
  })
    ? 1
    : 0;
  v["upset"] = wins.some((x) => (oppOf(x)?.rating ?? 0) - (u.cfRating ?? 0) >= 300) ? 1 : 0;
  v["sparring-partner"] = oppIds.length;
  const vs = new Map<string, number>();
  for (const x of played) {
    const o = x.challengerId === userId ? x.opponentId : x.challengerId;
    vs.set(o, (vs.get(o) ?? 0) + 1);
  }
  const rival = [...vs].sort((a, b) => b[1] - a[1])[0];
  v["rivalry"] = rival?.[1] ?? 0;
  // The caption shows on this member's public profile: a hidden rival still counts, unnamed.
  const rivalUser = rival && opps.find((o) => o.id === rival[0]);
  if (rival && rival[1] >= 5 && rivalUser?.handle && !rivalUser.hidden) d["rivalry"] = `vs ${rivalUser.handle}`;
  const wake = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ${duels} d
    where d.challenger_id = ${userId} and d.status = 'finished'
      and coalesce((select max(s.solved_at) from ${solves} s where s.user_id = d.opponent_id and s.solved_at < d.starts_at), '-infinity'::timestamptz)
          < d.starts_at - interval '7 days'`);
  v["wake-up-call"] = Number([...wake][0]?.n ?? 0);

  // GIT GUD
  const myQuests = (await db.select().from(quests).where(eq(quests.userId, userId))).sort(
    (a, b) => (a.endedAt?.getTime() ?? Infinity) - (b.endedAt?.getTime() ?? Infinity),
  );
  const done = myQuests.filter((q) => q.status === "solved");
  v["git-gud"] = done.length;
  let clean = 0;
  let bestClean = 0;
  for (const q of myQuests) {
    if (q.status === "active" || q.status === "void") continue;
    clean = q.status === "solved" && q.rerolls === 0 ? clean + 1 : 0;
    bestClean = Math.max(bestClean, clean);
  }
  v["no-reroll-run"] = bestClean;
  v["speedrunner"] = done.some(
    (q) => q.solvedAt && q.problemRating > (q.ratingAtRoll ?? 0) && q.solvedAt.getTime() - q.rolledAt.getTime() <= 15 * 60_000,
  )
    ? 1
    : 0;
  v["max-combo"] = Math.max(0, ...done.map((q) => q.comboBefore));
  v["gp-hoarder"] = done.reduce((n, q) => n + (q.gp ?? 0), 0);
  v["double-trouble"] = done.filter((q) => q.solvedAt && isDoubleWeek(q.solvedAt)).length;
  const train = await bestTraining(userId);
  v["ladder-climber"] = train.survival ?? 0;
  v["time-lord"] = Math.max(train.timed15 ?? 0, train.timed30 ?? 0, train.timed60 ?? 0);
  const daily = await dailyStats(userId);
  v["daily-devotee"] = longestStreak(daily.days);
  v["first-blood"] = daily.firstBloods;

  // Mini Divs
  const mds = await db
    .select({ winnerId: minidivs.winnerId, players: minidivs.playerCount })
    .from(minidivPlayers)
    .innerJoin(minidivs, eq(minidivs.id, minidivPlayers.minidivId))
    .where(and(eq(minidivPlayers.userId, userId), eq(minidivs.status, "finished")));
  v["minidiv-champ"] = mds.filter((m) => m.winnerId === userId && (m.players ?? 0) >= 3).length;
  v["minidiv-regular"] = mds.length;

  // PXL Rewind (annual wrapped views)
  const [{ n: rewindCount }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(wrappedSnapshots)
    .where(and(eq(wrappedSnapshots.userId, userId), isNotNull(wrappedSnapshots.viewedAt)));
  v["pxl-rewind"] = rewindCount;

  // Tournaments
  const myTournaments = await db
    .select({
      tournamentId: tournaments.id,
      format: tournaments.format,
      winnerId: tournaments.winnerId,
      totalRounds: tournaments.totalRounds,
      ratingAtReg: tournamentPlayers.ratingAtReg,
    })
    .from(tournamentPlayers)
    .innerJoin(tournaments, eq(tournaments.id, tournamentPlayers.tournamentId))
    .where(and(eq(tournamentPlayers.userId, userId), eq(tournaments.status, "finished")));
  v["tournament-player"] = myTournaments.length;
  v["tournament-champ"] = myTournaments.filter((t) => t.winnerId === userId).length;
  if (myTournaments.length) {
    const tIds = myTournaments.map((t) => t.tournamentId);
    const [tMatches, allTPlayers] = await Promise.all([
      db
        .select({
          tournamentId: tournamentMatches.tournamentId,
          round: tournamentMatches.round,
          playerAId: tournamentMatches.playerAId,
          playerBId: tournamentMatches.playerBId,
          winnerId: tournamentMatches.winnerId,
        })
        .from(tournamentMatches)
        .where(and(inArray(tournamentMatches.tournamentId, tIds), eq(tournamentMatches.status, "finished"))),
      db
        .select({
          tournamentId: tournamentPlayers.tournamentId,
          userId: tournamentPlayers.userId,
          points: tournamentPlayers.points,
          buchholz: tournamentPlayers.buchholz,
          seed: tournamentPlayers.seed,
          rating: tournamentPlayers.ratingAtReg,
        })
        .from(tournamentPlayers)
        .where(inArray(tournamentPlayers.tournamentId, tIds)),
    ]);

    const playersByTourney = new Map<string, typeof allTPlayers>();
    const ratingMap = new Map<string, number>();
    for (const p of allTPlayers) {
      ratingMap.set(`${p.tournamentId}:${p.userId}`, p.rating);
      const list = playersByTourney.get(p.tournamentId) ?? [];
      list.push(p);
      playersByTourney.set(p.tournamentId, list);
    }

    const finalPodiumIds = new Set<string>();
    for (const t of myTournaments) {
      if (t.winnerId === userId) {
        finalPodiumIds.add(t.tournamentId);
        continue;
      }
      if (t.format === "knockout") {
        const playedFinal = tMatches.some(
          (m) => m.tournamentId === t.tournamentId && m.round === t.totalRounds && (m.playerAId === userId || m.playerBId === userId),
        );
        if (playedFinal) finalPodiumIds.add(t.tournamentId);
      } else {
        const board = [...(playersByTourney.get(t.tournamentId) ?? [])].sort(
          (a, b) => b.points - a.points || b.buchholz - a.buchholz || (a.seed ?? 999) - (b.seed ?? 999),
        );
        if (board.slice(0, 2).some((b) => b.userId === userId)) finalPodiumIds.add(t.tournamentId);
      }
    }
    v["tournament-podium"] = finalPodiumIds.size;

    // Giant killer: won a tournament match against an opponent rated 300+ higher at registration.
    const wonMatches = tMatches.filter((m) => m.winnerId === userId && m.playerAId && m.playerBId);
    v["giant-killer"] = wonMatches.some((m) => {
      const oppId = m.playerAId === userId ? m.playerBId! : m.playerAId!;
      const mineR = ratingMap.get(`${m.tournamentId}:${userId}`) ?? 0;
      const oppR = ratingMap.get(`${m.tournamentId}:${oppId}`) ?? 0;
      return oppR > 0 && oppR - mineR >= 300;
    })
      ? 1
      : 0;
  } else {
    v["tournament-podium"] = 0;
    v["giant-killer"] = 0;
  }

  // Club & secret
  v["founding-member"] = u.createdAt < FOUNDING_CUTOFF ? 1 : 0;
  v["lucky-7"] = mine.length;
  const events = played.length
    ? await db.select().from(duelEvents).where(and(eq(duelEvents.userId, userId), inArray(duelEvents.duelId, played.map((x) => x.id))))
    : [];
  v["off-by-one"] = played.some((x) => {
    const ev = events.filter((e) => e.duelId === x.id).sort((a, b) => a.at.getTime() - b.at.getTime());
    const firstFail = ev.findIndex((e) => e.verdict === "WRONG_ANSWER" && e.passedTests === 0);
    return firstFail >= 0 && ev.slice(firstFail + 1).some((e) => e.verdict === "OK");
  })
    ? 1
    : 0;
  v["palindrome"] = mine.some((s) => s.contestId >= 100 && String(s.contestId) === [...String(s.contestId)].reverse().join("")) ? 1 : 0;
  const letters = new Map<number, Set<string>>();
  for (const s of mine) letters.set(s.contestId, (letters.get(s.contestId) ?? new Set()).add(s.problemIndex[0]));
  v["full-house"] = [...letters.values()].some((set) => "ABCDEF".split("").every((l) => set.has(l))) ? 1 : 0;
  v["leet"] = mine.some((s) => s.contestId === 1337) ? 1 : 0;
  v["witching-hour"] = mine.some((s) => ammanHour.format(s.solvedAt) === "03") ? 1 : 0;

  // Events: which holidays each solve since launch fell on (worked out once per Amman day).
  const eventDays = mine.filter((s) => s.solvedAt >= EVENTS_FROM).map((s) => dayKey(s.solvedAt));
  const holidaysByDay = new Map<string, string[]>();
  for (const day of new Set(eventDays)) holidaysByDay.set(day, holidaysOn(Date.parse(`${day}T12:00:00+03:00`)));
  // Per year for the "in one Ramadan" kind, otherwise the total.
  const eventScore = (family: string, keys: string[]) => {
    if (!EVENT_PER_YEAR.has(family)) return keys.length;
    const perYear = new Map<string, number>();
    for (const k of keys) perYear.set(k.slice(0, 4), (perYear.get(k.slice(0, 4)) ?? 0) + 1);
    return Math.max(0, ...perYear.values());
  };
  for (const [family, hs] of Object.entries(EVENT_DAY_BADGES)) {
    v[family] = eventScore(family, [...holidaysByDay].filter(([, on]) => on.some((h) => hs.includes(h))).map(([day]) => day));
  }
  for (const [family, hs] of Object.entries(EVENT_SOLVE_BADGES)) {
    v[family] = eventScore(family, eventDays.filter((day) => holidaysByDay.get(day)!.some((h) => hs.includes(h))));
  }
  v["holiday-hopper"] = new Set([...holidaysByDay.values()].flat()).size;

  return { values: v, details: d };
}

/** Earned tier indexes per family for a set of values. */
function earnedIds(values: Values) {
  const out: string[] = [];
  for (const f of FAMILIES) {
    const value = values[f.id] ?? 0;
    f.tiers.forEach((t, i) => {
      if (value >= t.target) out.push(`${f.id}:${i}`);
    });
  }
  return out;
}

/**
 * Measure members and store new unlocks. Returns each member's values. `recent`
 * (profile views) may use club-wide data up to 5 minutes old; syncs load it fresh.
 */
export async function evaluateBadges(userIds: string[], { recent = false } = {}) {
  if (!userIds.length) return new Map<string, { values: Values; details: Details }>();
  let ctx: Ctx;
  if (recent) ctx = await recentContext();
  else {
    ctx = await sharedContext();
    lastCtx = { at: Date.now(), ctx: Promise.resolve(ctx) };
  }
  const result = new Map<string, { values: Values; details: Details }>();
  for (const id of userIds) {
    const m = await measure(id, ctx);
    if (!m) continue;
    result.set(id, m);
    const [u] = await db.select({ checked: users.badgesCheckedAt }).from(users).where(eq(users.id, id));
    // First evaluation: record quietly so the feed isn't flooded with old achievements.
    const announce = Boolean(u?.checked);
    const ids = earnedIds(m.values);
    if (ids.length) {
      await db
        .insert(userBadges)
        .values(ids.map((badgeId) => ({ userId: id, badgeId, announced: announce, detail: m.details[badgeId.split(":")[0]] ?? null })))
        .onConflictDoNothing();
    }
    await db.update(users).set({ badgesCheckedAt: new Date() }).where(eq(users.id, id));
  }
  bustTag("badges");
  return result;
}

/**
 * Read-only, cached badge progress for profile views: keeps unearned progress
 * bars current without running DB writes or full scans on every GET.
 */
export const measureBadges = cached(
  async (userId: string) => measure(userId, await recentContext()),
  ["arena:measure-badges"],
  { revalidate: 300, tags: ["badges", "sync"] },
);

/** Remove automatic badges (e.g. when a member's handle changes). Club badges stay. */
export async function clearAutoBadges(userId: string) {
  await db.delete(userBadges).where(and(eq(userBadges.userId, userId), sql`${userBadges.badgeId} not like 'club:%'`));
  await db.update(users).set({ badgesCheckedAt: null, showcase: [] }).where(eq(users.id, userId));
  bustTag("badges");
}

// ---------------------------------------------------------------------------
// Weekly results (saved at the Sunday reset) for crowns and podiums
// ---------------------------------------------------------------------------

/** Save the top 3 gitgudders of the week and month that just ended (once each). */
export async function finalizeLastPeriods() {
  const winners: string[] = [];
  const thisWeek = weekStart();
  const thisMonth = monthStart();
  const periods = [
    { scope: "gg-week", start: new Date(thisWeek.getTime() - 7 * 86400_000), end: thisWeek },
    { scope: "gg-month", start: monthStart(new Date(thisMonth.getTime() - 1)), end: thisMonth },
  ];
  for (const p of periods) {
    const key = `${p.scope}:last`;
    if ((await getKv(key)) === p.start.toISOString()) continue;
    const rows = (await gitGudBoard(p.start, p.end)).slice(0, 3);
    const values = rows.map((r, i) => ({ weekStart: p.start, scope: p.scope, rank: i + 1, userId: r.id, points: r.value }));
    if (values.length) await db.insert(weeklyResults).values(values).onConflictDoNothing();
    await setKv(key, p.start.toISOString());
    winners.push(...values.map((v) => v.userId));
  }
  return [...new Set(winners)];
}

/** Called after every sync: save last week's winners, then evaluate who changed. */
export async function afterSync(refreshed: string[], everyone: boolean) {
  const all = everyone ? (await db.select({ id: users.id }).from(users).where(isNotNull(users.cfHandle))).map((r) => r.id) : null;
  // New solves may finish GIT GUD quests and Daily Gud runs before badges are measured.
  await completeQuestsFromSolves(all ?? refreshed);
  await completeDailyFromSolves(all ?? refreshed);
  if (everyone) await expireOldQuests();
  const winners = await finalizeLastPeriods();
  await evaluateBadges(all ?? [...new Set([...refreshed, ...winners])]);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const loadRarity = cached(
  async () => {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users).where(visibleMember);
    const rows = await db
      .select({ badgeId: userBadges.badgeId, holders: sql<number>`count(*)::int` })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(visibleMember)
      .groupBy(userBadges.badgeId);
    return { members: n, holders: rows.map((r) => [r.badgeId, r.holders] as [string, number]) };
  },
  ["arena:badge-rarity"],
  { revalidate: 300, tags: ["badges", "sync"] },
);

/** Share of visibleMember members holding each badge id. */
export async function rarity() {
  const data = await loadRarity();
  return { members: data.members, holders: new Map(data.holders) };
}

const loadClubCatalog = cached(
  async () => db.select().from(clubBadges).orderBy(clubBadges.createdAt),
  ["arena:club-catalog"],
  { revalidate: 600, tags: ["badges"] },
);

/** All club badges, oldest first. */
export async function clubCatalog() {
  return (await loadClubCatalog()).map((b) => ({ ...b, createdAt: new Date(b.createdAt) }));
}

/** Display name for a stored badge id. */
export function badgeLabel(badgeId: string, clubs: { slug: string; name: string }[]) {
  if (badgeId.startsWith("club:")) return clubs.find((c) => `club:${c.slug}` === badgeId)?.name ?? "CLUB BADGE";
  const [fid, tier] = badgeId.split(":");
  const f = FAMILY_BY_ID.get(fid);
  if (!f) return badgeId;
  const t = tierName(f, Number(tier));
  return t ? `${f.name} ${t}` : f.name;
}

const loadRecentUnlocks = cached(
  async (limit: number) => {
    const rows = await db
      .select({ handle: users.cfHandle, badgeId: userBadges.badgeId, at: userBadges.earnedAt })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(and(visibleMember, eq(userBadges.announced, true), gte(userBadges.earnedAt, new Date(Date.now() - 7 * 86400_000))))
      .orderBy(desc(userBadges.earnedAt))
      .limit(limit);
    const clubs = await clubCatalog();
    return rows.map((r) => ({ handle: r.handle!, label: badgeLabel(r.badgeId, clubs), at: r.at.toISOString() }));
  },
  ["arena:recent-unlocks"],
  { revalidate: 60, tags: ["badges", "sync"] },
);

/** Recent announced unlocks for the home feed. */
export async function recentUnlocks(limit = 8) {
  const rows = await loadRecentUnlocks(limit);
  return rows.map((r) => ({ ...r, at: new Date(r.at) }));
}

/** Every badge row a member holds (automatic and club). */
export async function earnedBadges(userId: string) {
  return db.select().from(userBadges).where(eq(userBadges.userId, userId));
}
