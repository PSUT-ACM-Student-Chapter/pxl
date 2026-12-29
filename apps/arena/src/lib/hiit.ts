import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { cache } from "react";
import { db, hiitChecks, hiitDays, hiitEditions, problemTries, solves, users } from "@/db";
import type { User } from "./auth";
import { cached } from "./cache";
import { visibleMember } from "./filters";
import { bestDayStreak, isHiitDayUnlocked, isHiitEditorialUnlocked, isHiitOnTime } from "./hiit-rules";
import { policyForUser } from "./policy";
import { dayKey } from "./scoring";
import { currentSemester } from "./semesters";
import { manageableTracks } from "./tracks";

export type HiitEdition = typeof hiitEditions.$inferSelect;
export type HiitDay = typeof hiitDays.$inferSelect;

export type HiitDayState = "on_time" | "upsolved" | "tried" | "todo";

export type HiitDayView = HiitDay & {
  unlocked: boolean;
  editorialUnlocked: boolean;
  solvers: number;
  onTimeSolvers: number;
  mine: { state: HiitDayState; source: "cf" | "manual" | null; wrong: number };
};

export type HiitLeader = {
  userId: string;
  handle: string;
  rating: number | null;
  onTime: number;
  upsolved: number;
  total: number;
  streak: number;
};

/** Anyone whose policy grants `hiit.manage`, plus current track trainers. */
export async function canManageHiit(
  user: Pick<User, "id" | "email" | "cfHandle" | "kind" | "batch" | "isAdmin" | "isDeveloper" | "isCommittee"> | null,
): Promise<boolean> {
  if (!user) return false;
  const policy = await policyForUser(user);
  if (policy.can("hiit.manage")) return true;
  const sem = await currentSemester();
  return (await manageableTracks(user, sem)).length > 0;
}

export async function allHiitEditions(includeDrafts = false) {
  return db
    .select()
    .from(hiitEditions)
    .where(includeDrafts ? isNull(hiitEditions.deletedAt) : and(isNull(hiitEditions.deletedAt), ne(hiitEditions.status, "draft")))
    .orderBy(desc(hiitEditions.startsOn), desc(hiitEditions.createdAt));
}

export async function activeHiitEdition() {
  const [row] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.status, "active"), isNull(hiitEditions.deletedAt)))
    .orderBy(desc(hiitEditions.startsOn))
    .limit(1);
  return row ?? null;
}

export async function hiitEditionBySlug(slug: string) {
  const [row] = await db.select().from(hiitEditions).where(and(eq(hiitEditions.slug, slug), isNull(hiitEditions.deletedAt)));
  return row ?? null;
}

const loadActiveHiitSpotlightBase = cached(
  async () => {
    const edition = await activeHiitEdition();
    if (!edition) return null;
    const days = await db
      .select({
        id: hiitDays.id,
        dayNumber: hiitDays.dayNumber,
        day: hiitDays.day,
        title: hiitDays.title,
        problemKey: hiitDays.problemKey,
        groupCode: hiitDays.groupCode,
      })
      .from(hiitDays)
      .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
      .orderBy(asc(hiitDays.dayNumber));
    return {
      slug: edition.slug,
      name: edition.name,
      subtitle: edition.subtitle,
      startsOn: edition.startsOn,
      days,
    };
  },
  ["arena:hiit-spotlight"],
  { revalidate: 120, tags: ["hiit"] },
);

/** Active HIIT edition's latest unlocked day (reuses 120s cached edition/day query). */
export async function activeHiitDaySnapshot(now: Date = new Date()) {
  const base = await loadActiveHiitSpotlightBase();
  if (!base) return null;
  const today = dayKey(now);
  const current = base.days.filter((d) => isHiitDayUnlocked(d.day, today)).at(-1) ?? null;
  if (!current) return null;
  return {
    editionName: base.name,
    dayId: current.id,
    dayNumber: current.dayNumber,
    problemKey: current.problemKey,
    groupCode: current.groupCode,
  };
}

/** Compact active HIIT summary for the Home page spotlight and top navigation dot. */
export const hiitSpotlight = cache(async (userId?: string | null) => {
  const base = await loadActiveHiitSpotlightBase();
  if (!base) return null;
  const today = dayKey(new Date());
  const unlocked = base.days.filter((d) => isHiitDayUnlocked(d.day, today));
  const current = unlocked.at(-1) ?? null;
  if (!current) {
    return {
      slug: base.slug,
      name: base.name,
      subtitle: base.subtitle,
      startsOn: base.startsOn,
      dayNumber: 0,
      totalDays: base.days.length,
      title: null as string | null,
      solvedToday: false,
    };
  }
  let solvedToday = false;
  if (userId) {
    const [row] = await db.execute<{ solved: boolean }>(sql`
      select (
        ${current.problemKey ? sql`exists (select 1 from ${solves} where ${solves.userId} = ${userId} and ${solves.problemKey} = ${current.problemKey}) or` : sql``}
        exists (select 1 from ${hiitChecks} where ${hiitChecks.userId} = ${userId} and ${hiitChecks.hiitDayId} = ${current.id})
      ) as solved
    `);
    solvedToday = Boolean(row?.solved);
  }
  return {
    slug: base.slug,
    name: base.name,
    subtitle: base.subtitle,
    startsOn: base.startsOn,
    dayNumber: current.dayNumber,
    totalDays: base.days.length,
    title: current.title,
    solvedToday,
  };
});

/** Full view of one HIIT edition: days (locked future days redacted unless manager), user progress, and leaderboard. */
export async function hiitEditionView(
  edition: HiitEdition,
  userId?: string | null,
  opts?: { includeFuture?: boolean },
) {
  const today = dayKey(new Date());
  const includeFuture = opts?.includeFuture ?? false;
  const allUnlocked = edition.status === "finished" || today > edition.endsOn;
  const rawDays = await db
    .select()
    .from(hiitDays)
    .where(and(eq(hiitDays.editionId, edition.id), isNull(hiitDays.deletedAt)))
    .orderBy(asc(hiitDays.dayNumber));

  const unlockedDays = rawDays.filter((d) => allUnlocked || isHiitDayUnlocked(d.day, today));
  const keys = [...new Set(unlockedDays.map((d) => d.problemKey).filter((k): k is string => Boolean(k)))];
  const dayIds = unlockedDays.map((d) => d.id);

  // Fetch public leaderboard data plus the current user's own solves (even if hidden=true) in one parallel batch.
  const [cfSolves, manualChecks, myTries, myHiddenSolves, myHiddenChecks] = await Promise.all([
    keys.length
      ? db
          .select({
            userId: solves.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            key: solves.problemKey,
            solvedAt: solves.solvedAt,
          })
          .from(solves)
          .innerJoin(users, eq(users.id, solves.userId))
          .where(and(visibleMember, inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    dayIds.length
      ? db
          .select({
            userId: hiitChecks.userId,
            handle: users.cfHandle,
            rating: users.cfRating,
            dayId: hiitChecks.hiitDayId,
            checkedAt: hiitChecks.checkedAt,
          })
          .from(hiitChecks)
          .innerJoin(users, eq(users.id, hiitChecks.userId))
          .where(and(visibleMember, inArray(hiitChecks.hiitDayId, dayIds)))
      : Promise.resolve([]),
    userId && keys.length
      ? db
          .select({ key: problemTries.problemKey, wrong: problemTries.wrong })
          .from(problemTries)
          .where(and(eq(problemTries.userId, userId), inArray(problemTries.problemKey, keys)))
      : Promise.resolve([]),
    userId && keys.length
      ? db
          .select({ key: solves.problemKey, solvedAt: solves.solvedAt })
          .from(solves)
          .where(and(eq(solves.userId, userId), inArray(solves.problemKey, keys)))
      : Promise.resolve([]),
    userId && dayIds.length
      ? db
          .select({ dayId: hiitChecks.hiitDayId, checkedAt: hiitChecks.checkedAt })
          .from(hiitChecks)
          .where(and(eq(hiitChecks.userId, userId), inArray(hiitChecks.hiitDayId, dayIds)))
      : Promise.resolve([]),
  ]);

  const myCfByKey = new Map(myHiddenSolves.map((r) => [r.key, r.solvedAt]));
  const myCheckById = new Map(myHiddenChecks.map((r) => [r.dayId, r.checkedAt]));
  const myTriesByKey = new Map(myTries.map((r) => [r.key, r.wrong]));

  // Map public solves & manual checks per day + aggregate leaderboard.
  const dayByKey = new Map<string, HiitDay[]>();
  for (const d of unlockedDays) {
    if (!d.problemKey) continue;
    const arr = dayByKey.get(d.problemKey) ?? [];
    arr.push(d);
    dayByKey.set(d.problemKey, arr);
  }
  const dayById = new Map(unlockedDays.map((d) => [d.id, d]));

  // userId -> Map<dayId, { onTime: boolean; dayNumber: number; at: number }>
  const userSolves = new Map<string, { handle: string; rating: number | null; days: Map<string, { onTime: boolean; dayNumber: number; at: number }> }>();
  const ensureUser = (uid: string, handle: string | null, rating: number | null) => {
    let u = userSolves.get(uid);
    if (!u) {
      u = { handle: handle ?? "member", rating, days: new Map() };
      userSolves.set(uid, u);
    }
    return u;
  };

  for (const r of cfSolves) {
    if (!r.handle) continue;
    const matched = dayByKey.get(r.key) ?? [];
    const u = ensureUser(r.userId, r.handle, r.rating);
    for (const d of matched) {
      const onTime = isHiitOnTime(r.solvedAt, d.day);
      const prev = u.days.get(d.id);
      if (!prev || (!prev.onTime && onTime)) {
        u.days.set(d.id, { onTime, dayNumber: d.dayNumber, at: r.solvedAt.getTime() });
      }
    }
  }
  for (const r of manualChecks) {
    if (!r.handle) continue;
    const d = dayById.get(r.dayId);
    if (!d) continue;
    const u = ensureUser(r.userId, r.handle, r.rating);
    if (!u.days.has(d.id)) {
      u.days.set(d.id, { onTime: isHiitOnTime(r.checkedAt, d.day), dayNumber: d.dayNumber, at: r.checkedAt.getTime() });
    }
  }

  const solversPerDay = new Map<string, { total: number; onTime: number }>();
  for (const u of userSolves.values()) {
    for (const [did, info] of u.days) {
      const cur = solversPerDay.get(did) ?? { total: 0, onTime: 0 };
      cur.total++;
      if (info.onTime) cur.onTime++;
      solversPerDay.set(did, cur);
    }
  }

  const days: HiitDayView[] = rawDays.map((d) => {
    const unlocked = allUnlocked || isHiitDayUnlocked(d.day, today);
    const editorialUnlocked = allUnlocked || isHiitEditorialUnlocked(d.day, today) || includeFuture;
    const counts = solversPerDay.get(d.id) ?? { total: 0, onTime: 0 };

    let state: HiitDayState = "todo";
    let source: "cf" | "manual" | null = null;
    const wrong = d.problemKey ? myTriesByKey.get(d.problemKey) ?? 0 : 0;

    if (unlocked && userId) {
      const cfAt = d.problemKey ? myCfByKey.get(d.problemKey) : undefined;
      const manAt = myCheckById.get(d.id);
      if (cfAt) {
        state = isHiitOnTime(cfAt, d.day) ? "on_time" : "upsolved";
        source = "cf";
      } else if (manAt) {
        state = isHiitOnTime(manAt, d.day) ? "on_time" : "upsolved";
        source = "manual";
      } else if (wrong > 0) {
        state = "tried";
      }
    }

    // Redact locked future days for non-managers so spoilers don't leak.
    if (!unlocked && !includeFuture) {
      return {
        ...d,
        title: `Day ${d.dayNumber} (Locked)`,
        topic: null,
        url: "",
        problemKey: null,
        rating: null,
        note: null,
        hints: [],
        editorial: null,
        unlocked: false,
        editorialUnlocked: false,
        solvers: 0,
        onTimeSolvers: 0,
        mine: { state: "todo", source: null, wrong: 0 },
      };
    }

    return {
      ...d,
      editorial: editorialUnlocked ? d.editorial : null,
      unlocked,
      editorialUnlocked,
      solvers: counts.total,
      onTimeSolvers: counts.onTime,
      mine: { state, source, wrong },
    };
  });

  const leaderboard: HiitLeader[] = [...userSolves.entries()]
    .map(([uid, u]) => {
      const vals = [...u.days.values()];
      const onTime = vals.filter((v) => v.onTime).length;
      const total = vals.length;
      const upsolved = total - onTime;
      const streak = bestDayStreak(vals.map((v) => v.dayNumber));
      const lastAt = Math.max(...vals.map((v) => v.at));
      return { userId: uid, handle: u.handle, rating: u.rating, onTime, upsolved, total, streak, lastAt };
    })
    .sort((a, b) => b.onTime - a.onTime || b.total - a.total || b.streak - a.streak || a.lastAt - b.lastAt)
    .slice(0, 50)
    .map(({ lastAt: _unused, ...rest }) => rest);

  const mySolvedNums = days.filter((d) => d.unlocked && (d.mine.state === "on_time" || d.mine.state === "upsolved")).map((d) => d.dayNumber);
  const myOnTime = days.filter((d) => d.unlocked && d.mine.state === "on_time").length;

  return {
    today,
    days,
    unlockedCount: unlockedDays.length,
    leaderboard,
    myStats: {
      solved: mySolvedNums.length,
      onTime: myOnTime,
      streak: bestDayStreak(mySolvedNums),
    },
  };
}
