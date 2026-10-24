import "server-only";
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db, duels, solves, users } from "@/db";
import { board } from "./boards";
import { dailyView } from "./daily";
import { levelFor } from "./level";
import { contestsState } from "./live";
import { activeQuest, weekGp } from "./quests";
import { currentStreak } from "./scoring";
import { wallet } from "./store";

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

export type Today = Awaited<ReturnType<typeof todayFor>>;

export async function todayFor(userId: string) {
  const [daily, quest, week, purse, days, duelList, contests, weekBoard] = await Promise.all([
    dailyView(userId),
    activeQuest(userId),
    weekGp(userId),
    wallet(userId),
    solveDays(userId),
    openDuels(userId),
    contestsState().catch(() => null),
    board("gg-week"),
  ]);
  const rank = weekBoard.findIndex((r) => r.id === userId);
  const next = contests?.upcoming[0] ?? null;
  return {
    daily: { number: daily.number, end: daily.end, tiers: daily.tiers.map((t) => ({ tier: t.tier, key: t.problemKey, name: t.problemName, solvers: t.solvers.length, mine: t.mine })) },
    quest: quest ? { key: quest.problemKey, name: quest.problemName, rating: quest.problemRating, rolledAt: quest.rolledAt.getTime() } : null,
    week: { gp: week.gp, solved: week.n, rank: rank >= 0 ? rank + 1 : null, players: weekBoard.length },
    wallet: purse.balance,
    level: levelFor(purse.earned),
    streak: currentStreak(days),
    duels: duelList,
    nextContest: next ? { name: next.name, start: next.start } : null,
  };
}
