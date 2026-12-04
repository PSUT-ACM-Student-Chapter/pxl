import "server-only";
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { dailySolves, db, duels, quests, solves, users } from "@/db";
import { gitGudBoard } from "./boards";
import { dailyView } from "./daily";
import { coachRow, coachingMenu, openCoaches, poolEntry } from "./coaching";
import { levelFor } from "./level";
import { contestsState } from "./live";
import { hidesRating } from "./gitgud";
import { activeQuest, allTimeGp, weekGp } from "./quests";
import { currentSemester } from "./semesters";
import { allTracks, nextLectures, trackRecommendations, trainingRoles } from "./tracks";
import { hiitSpotlight } from "./hiit";
import { currentStreak, weekStart } from "./scoring";

// Everything the home page's "Today" shows a signed-in member: today's Daily
// Gud, their gitgud, their week, streak and level, duels waiting on them, and
// the next Codeforces round. One loader for all three designs.

async function solveDays(userId: string) {
  const rows = await db
    .selectDistinct({ day: sql<string>`to_char(${solves.solvedAt} at time zone 'Asia/Amman', 'YYYY-MM-DD')` })
    .from(solves)
    .where(and(eq(solves.userId, userId), gte(solves.solvedAt, new Date(Date.now() - 400 * 86400_000))));
  return rows.map((r) => r.day);
}

async function openDuels(userId: string) {
  const rows = await db
    .select({ id: duels.id, status: duels.status, challengerId: duels.challengerId, opponentId: duels.opponentId })
    .from(duels)
    .where(and(or(eq(duels.challengerId, userId), eq(duels.opponentId, userId)), inArray(duels.status, ["pending", "active"])))
    .limit(5);
  const others = [...new Set(rows.map((d) => (d.challengerId === userId ? d.opponentId : d.challengerId)))];
  const handles = others.length
    ? new Map((await db.select({ id: users.id, handle: users.cfHandle }).from(users).where(inArray(users.id, others))).map((u) => [u.id, u.handle]))
    : new Map<string, string | null>();
  return rows.map((d) => {
    const other = d.challengerId === userId ? d.opponentId : d.challengerId;
    return { id: d.id, status: d.status, incoming: d.opponentId === userId && d.status === "pending", vs: handles.get(other) ?? "someone" };
  });
}

/** Whether a member has done the first things a newcomer should try (for the "getting started" card). */
async function firstSteps(userId: string) {
  const [[daily], [quest]] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(dailySolves).where(eq(dailySolves.userId, userId)),
    db.select({ n: sql<number>`count(*)::int` }).from(quests).where(eq(quests.userId, userId)),
  ]);
  return { daily: daily.n > 0, gitgud: quest.n > 0 };
}

export type Today = Awaited<ReturnType<typeof todayFor>>;

export async function todayFor(userId: string, rating: number | null = null) {
  const [daily, quest, week, gp, days, duelList, contests, weekBoard, steps, hiit, trackList, coaching] = await Promise.all([
    dailyView(userId),
    activeQuest(userId),
    weekGp(userId),
    allTimeGp(userId),
    solveDays(userId),
    openDuels(userId),
    contestsState().catch(() => null),
    gitGudBoard(weekStart()),
    firstSteps(userId),
    hiitSpotlight(userId),
    allTracks(),
    coachingMenu(userId),
  ]);
  const streak = currentStreak(days);
  const isActive = streak >= 3 || week.n >= 3;
  let nudge: { kind: "volunteer" | "get-coach"; openCoaches: number } | null = null;
  if (isActive && !coaching.hasCoach && coaching.trainees.length === 0 && coaching.pending === 0) {
    const [pool, row, open] = await Promise.all([poolEntry(userId), coachRow(userId), openCoaches(userId)]);
    const isCoach = Boolean(row && !row.leftAt);
    if (!pool && !isCoach) {
      if (rating != null && rating >= 1600) nudge = { kind: "volunteer", openCoaches: open.length };
      else if (open.length > 0) nudge = { kind: "get-coach", openCoaches: open.length };
    }
  }
  // Training this semester: the member's tracks (as student or trainer), next lecture, and personalized recommendations.
  const semester = await currentSemester();
  const [roles, next] = await Promise.all([trainingRoles(userId, semester.id), nextLectures(semester.id, Date.now())]);
  const mine = [...roles.studies.map((t) => ({ ...t, role: "student" as const })), ...roles.trains.map((t) => ({ ...t, role: "trainer" as const }))];
  const primarySlug = roles.studies[0]?.slug ?? roles.trains[0]?.slug ?? null;
  const recommendations = primarySlug ? await trackRecommendations(userId, primarySlug, semester.id) : null;
  const rank = weekBoard.findIndex((r) => r.id === userId);
  const nextRound = contests?.upcoming[0] ?? null;
  return {
    daily: { number: daily.number, end: daily.end, tiers: daily.tiers.map((t) => ({ tier: t.tier, key: t.problemKey, name: t.problemName, solvers: t.solvers.length, mine: t.mine })) },
    quest: quest ? { key: quest.problemKey, name: quest.problemName, rating: hidesRating(quest) ? null : quest.problemRating, rolledAt: quest.rolledAt.getTime() } : null,
    week: { gp: week.gp, solved: week.n, rank: rank >= 0 ? rank + 1 : null, players: weekBoard.length },
    gp,
    level: levelFor(gp),
    streak,
    duels: duelList,
    nextContest: nextRound ? { name: nextRound.name, start: nextRound.start } : null,
    firstSteps: { ...steps, track: mine.length > 0 },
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
