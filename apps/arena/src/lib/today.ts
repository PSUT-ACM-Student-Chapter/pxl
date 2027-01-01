import "server-only";
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { dailySolves, db, duels, quests, solves, trackStudents, trackTrainers, users } from "@/db";
import { board } from "./boards";
import { dailyView } from "./daily";
import { coachRow, coachingMenu, openCoaches, poolEntry } from "./coaching";
import { levelFor } from "./level";
import { contestsState } from "./live";
import { hidesRating } from "./gitgud";
import { activeQuest, allTimeGp, weekGp } from "./quests";
import { currentSemester } from "./semesters";
import { serverNow } from "./clock";
import { gpPerGitgud, ownedItems, shopCatalog, wallet } from "./shop";
import { PACKAGE_PRICE, resolvePinnedShopTarget } from "./shop-catalog";
import { allTracks, nextLectures, trackRecommendations, trainingRoles } from "./tracks";
import { hiitSpotlight, type HiitViewer } from "./hiit";
import { formatParticipantModeLabel } from "./icpc-registration";
import { listUpcomingIcpcContestsForUser } from "./icpc-upcoming";
import { currentStreak } from "./scoring";
import { PENDING_MINUTES } from "./duels";

// Everything the home page's "Today" shows a signed-in member: today's Daily
// Gud, their gitgud, their week, streak and level, duels waiting on them, and
// the next PSUT / Codeforces round. One loader for all three designs.

async function solveDays(userId: string, nowMs: number) {
  const rows = await db
    .selectDistinct({ day: sql<string>`to_char(${solves.solvedAt} at time zone 'Asia/Amman', 'YYYY-MM-DD')` })
    .from(solves)
    .where(and(eq(solves.userId, userId), gte(solves.solvedAt, new Date(nowMs - 400 * 86400_000))));
  return rows.map((r) => r.day);
}

async function openDuels(userId: string) {
  const pendingCutoff = new Date(Date.now() - PENDING_MINUTES * 60_000);
  const rows = await db
    .select({
      id: duels.id,
      status: duels.status,
      challengerId: duels.challengerId,
      opponentId: duels.opponentId,
      createdById: duels.createdById,
      challengerAcceptedAt: duels.challengerAcceptedAt,
      opponentAcceptedAt: duels.opponentAcceptedAt,
    })
    .from(duels)
    .where(
      and(
        or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)),
        or(eq(duels.status, "active"), and(eq(duels.status, "pending"), gte(duels.createdAt, pendingCutoff))),
      ),
    )
    .limit(5);
  const others = [...new Set(rows.map((d) => (d.challengerId === userId ? d.opponentId : d.challengerId)))];
  const handles = others.length
    ? new Map((await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, others))).map((u) => [u.id, u.handle]))
    : new Map<string, string | null>();
  return rows.map((d) => {
    const other = d.challengerId === userId ? d.opponentId : d.challengerId;
    const incoming =
      d.status === "pending" &&
      (d.createdById != null
        ? d.challengerId === userId
          ? d.challengerAcceptedAt == null
          : d.opponentAcceptedAt == null
        : d.opponentId === userId);
    return { id: d.id, status: d.status, incoming, vs: handles.get(other) ?? "someone" };
  });
}

/** Whether a member has done the first things a newcomer should try (for the "getting started" card). */
async function firstSteps(userId: string, semesterId: string) {
  const [row] = await db.execute<{ has_daily: boolean; has_quest: boolean; has_track: boolean }>(sql`
    SELECT
      EXISTS(SELECT 1 FROM ${dailySolves} WHERE ${dailySolves.userId} = ${userId}) AS has_daily,
      EXISTS(SELECT 1 FROM ${quests} WHERE ${quests.userId} = ${userId}) AS has_quest,
      (
        EXISTS(SELECT 1 FROM ${trackStudents} WHERE ${trackStudents.userId} = ${userId} AND ${trackStudents.semesterId} = ${semesterId})
        OR EXISTS(SELECT 1 FROM ${trackTrainers} WHERE ${trackTrainers.userId} = ${userId} AND ${trackTrainers.semesterId} = ${semesterId})
      ) AS has_track
  `);
  return { daily: Boolean(row?.has_daily), gitgud: Boolean(row?.has_quest), track: Boolean(row?.has_track) };
}

export type Today = Awaited<ReturnType<typeof todayFor>>;

export async function todayFor(
  userId: string,
  opts: {
    skipDuels?: boolean;
    skipTraining?: boolean;
    skipNextRound?: boolean;
    rating?: number | null;
    userEmail?: string | null;
    studentId?: string | null;
    shopVisible?: boolean;
    hiitVisible?: boolean;
    /** Viewer for HIIT audience rules (the session user). */
    hiitViewer?: HiitViewer | null;
    pinnedItemId?: string | null;
  } = {},
) {
  const now = await serverNow();
  const semesterPromise = currentSemester();
  const trainingPromise = semesterPromise.then(async (semester) => {
    if (opts.skipTraining) {
      return {
        semester,
        roles: { head: false, studies: [] as { slug: string; name: string }[], trains: [] as { slug: string; name: string }[] },
        next: new Map(),
        recommendations: null,
      };
    }
    const [roles, next] = await Promise.all([trainingRoles(userId, semester.id), nextLectures(semester.id, now)]);
    const primarySlug = roles.studies[0]?.slug ?? roles.trains[0]?.slug ?? null;
    const recommendations = primarySlug ? await trackRecommendations(userId, primarySlug, semester.id) : null;
    return { semester, roles, next, recommendations };
  });

  const [daily, quest, week, gp, days, duelList, contests, upcomingIcpc, weekBoard, steps, hiit, trackList, trainingData, coaching, shopData] = await Promise.all([
    dailyView(userId),
    activeQuest(userId),
    weekGp(userId),
    allTimeGp(userId),
    solveDays(userId, now),
    opts.skipDuels ? Promise.resolve([]) : openDuels(userId),
    opts.skipNextRound ? Promise.resolve(null) : contestsState({ backgroundRefresh: true }).catch(() => null),
    opts.skipNextRound
      ? Promise.resolve([])
      : listUpcomingIcpcContestsForUser(
          { id: userId, email: opts.userEmail ?? "", studentId: opts.studentId ?? null },
        ).catch(() => []),
    board("gg-week"),
    semesterPromise.then((semester) => firstSteps(userId, semester.id)),
    opts.hiitVisible === false ? Promise.resolve(null) : hiitSpotlight(opts.hiitViewer ?? null),
    opts.skipTraining ? Promise.resolve([]) : allTracks(),
    trainingPromise,
    coachingMenu(userId),
    opts.shopVisible
      ? Promise.all([
          wallet(userId),
          ownedItems(userId),
          opts.pinnedItemId ? gpPerGitgud(userId) : Promise.resolve(25),
        ]).catch(() => null)
      : Promise.resolve(null),
  ]);
  const streak = currentStreak(days);
  const isActive = streak >= 3 || week.n >= 3;
  let nudge: { kind: "volunteer" | "get-coach"; openCoaches: number } | null = null;
  if (isActive && !coaching.hasCoach && coaching.trainees.length === 0 && coaching.pending === 0) {
    const [pool, row, open] = await Promise.all([poolEntry(userId), coachRow(userId), openCoaches(userId)]);
    const isCoach = Boolean(row && !row.leftAt);
    if (!pool && !isCoach) {
      if (opts.rating != null && opts.rating >= 1600) nudge = { kind: "volunteer", openCoaches: open.length };
      else if (open.length > 0) nudge = { kind: "get-coach", openCoaches: open.length };
    }
  }
  const { semester, roles, next, recommendations } = trainingData;
  const mine = [...roles.studies.map((t) => ({ ...t, role: "student" as const })), ...roles.trains.map((t) => ({ ...t, role: "trainer" as const }))];
  const rank = weekBoard.findIndex((r) => r.id === userId);
  const nextRound = contests?.upcoming.find((c) => c.start > now) ?? null;
  const nextPsut = upcomingIcpc[0] ?? null;

  let shop: {
    balance: number;
    bonusEarned: number;
    readyDot: boolean;
    pinned: { id: string; name: string; cost: number; solvesLeft: number } | null;
  } | null = null;
  if (shopData) {
    const [money, owned, perSolve] = shopData;
    const cat = shopCatalog(new Date(now));
    const resolvedPinned = resolvePinnedShopTarget(opts.pinnedItemId, cat, owned);
    const pinned = resolvedPinned
      ? {
          ...resolvedPinned,
          solvesLeft: Math.max(0, Math.ceil((resolvedPinned.cost - money.balance) / Math.max(15, perSolve))),
        }
      : null;
    const hasPackageItems = cat.some((i) => i.onSale && !i.goal && !owned.has(i.id));
    const readyDot = pinned ? money.balance >= pinned.cost : money.balance >= PACKAGE_PRICE && hasPackageItems;
    shop = { balance: money.balance, bonusEarned: money.bonusEarned, readyDot, pinned };
  }

  return {
    daily: { number: daily.number, end: daily.end, tiers: daily.tiers.map((t) => ({ tier: t.tier, key: t.problemKey, name: t.problemName, solvers: t.solvers.length, mine: t.mine })) },
    quest: quest ? { key: quest.problemKey, name: quest.problemName, rating: hidesRating(quest) ? null : quest.problemRating, rolledAt: quest.rolledAt.getTime() } : null,
    week: { gp: week.gp, solved: week.n, rank: rank >= 0 ? rank + 1 : null, players: weekBoard.length },
    gp,
    level: levelFor(gp),
    streak,
    shop,
    duels: duelList,
    nextContest: nextRound ? { name: nextRound.name, start: nextRound.start } : null,
    nextIcpcContest: nextPsut
      ? {
          title: nextPsut.title,
          slug: nextPsut.slug,
          start: nextPsut.startsAtMs,
          live: nextPsut.effectiveStatus === "running",
          formatLabel: formatParticipantModeLabel(nextPsut.participantMode),
          registered: nextPsut.registered,
          canRegisterNow: nextPsut.canRegisterNow,
          registerHref: nextPsut.registerHref,
          hubHref: nextPsut.hubHref,
        }
      : null,
    firstSteps: { daily: steps.daily, gitgud: steps.gitgud, track: steps.track || mine.length > 0 },
    hiit,
    coaching: { ...coaching, nudge },
    training: {
      semester: semester.name,
      head: roles.head,
      tracks: mine.map((t) => ({ ...t, next: next.get(t.slug) ?? null })),
      availableTracks: trackList.map((t) => ({ slug: t.slug, name: t.name, level: Math.max(0, t.position - 1) })),
      recommendations,
    },
  };
}
