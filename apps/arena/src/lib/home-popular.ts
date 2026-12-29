import "server-only";

import { and, desc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { dailySolves, db, forms, hiitChecks, minidivs, solves, trackItems, tracks, users } from "@/db";
import { cached } from "./cache";
import { visibleMember } from "./filters";
import { activeHiitDaySnapshot } from "./hiit";
import {
  rankPopularHighlights,
  type PopularHighlight,
  type PopularSignals,
} from "./home-popular-model";
import { listUpcomingIcpcContests } from "./icpc-upcoming";
import { cachedLiveContests } from "./live";
import type { ArenaPolicy } from "./policy";
import { dailyNumber, dailyWindow } from "./scoring";
import { currentSemester } from "./semesters";
import { activeTournamentHighlight } from "./tournaments";

const POPULAR_REVALIDATE_SEC = 300; // 5-minute TTL cache (zero per-request DB load)
const RECENT_LECTURE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

async function fetchHiitDaySolverCount(day: {
  dayId: string;
  problemKey: string | null;
  groupCode: string | null;
}): Promise<number> {
  if (day.problemKey && !day.groupCode) {
    const [row] = await db
      .select({ n: sql<number>`count(DISTINCT ${users.id})::int` })
      .from(
        sql`(
          SELECT user_id FROM ${solves} WHERE problem_key = ${day.problemKey}
          UNION
          SELECT user_id FROM ${hiitChecks} WHERE hiit_day_id = ${day.dayId}
        ) AS s`,
      )
      .innerJoin(users, sql`${users.id} = s.user_id`)
      .where(visibleMember);
    return Number(row?.n ?? 0);
  }

  const [row] = await db
    .select({ n: sql<number>`count(DISTINCT ${hiitChecks.userId})::int` })
    .from(hiitChecks)
    .innerJoin(users, eq(users.id, hiitChecks.userId))
    .where(and(eq(hiitChecks.hiitDayId, day.dayId), visibleMember));
  return Number(row?.n ?? 0);
}

const loadCachedPopularDbSignals = cached(
  async (): Promise<Omit<PopularSignals, "liveRound">> => {
    const now = new Date();
    const nowMs = now.getTime();
    const dw = dailyWindow(now);
    const lectureCutoff = new Date(nowMs - RECENT_LECTURE_WINDOW_MS);

    const [
      icpcList,
      hiitDay,
      dailySolverRow,
      tournament,
      minidivRows,
      formRows,
      sem,
    ] = await Promise.all([
      listUpcomingIcpcContests(nowMs),
      activeHiitDaySnapshot(now),
      db
        .select({ n: sql<number>`count(DISTINCT ${dailySolves.userId})::int` })
        .from(dailySolves)
        .innerJoin(users, eq(users.id, dailySolves.userId))
        .where(and(eq(dailySolves.day, dw.day), visibleMember)),
      activeTournamentHighlight(),
      db
        .select({
          id: minidivs.id,
          title: minidivs.title,
          status: minidivs.status,
        })
        .from(minidivs)
        .where(inArray(minidivs.status, ["running", "lobby"]))
        .orderBy(desc(minidivs.createdAt))
        .limit(1),
      db
        .select({
          slug: forms.slug,
          title: forms.title,
        })
        .from(forms)
        .where(
          and(
            eq(forms.status, "open"),
            eq(forms.listed, true),
            isNull(forms.deletedAt),
            or(isNull(forms.closesAt), gt(forms.closesAt, now)),
          ),
        )
        .orderBy(desc(forms.updatedAt))
        .limit(1),
      currentSemester(),
    ]);

    const [hiitSolvers, lectureRows] = await Promise.all([
      hiitDay ? fetchHiitDaySolverCount(hiitDay) : Promise.resolve(0),
      sem
        ? db
            .select({
              trackSlug: trackItems.trackSlug,
              trackName: tracks.name,
              title: trackItems.title,
            })
            .from(trackItems)
            .innerJoin(tracks, eq(tracks.slug, trackItems.trackSlug))
            .where(
              and(
                eq(trackItems.semesterId, sem.id),
                eq(trackItems.kind, "lecture"),
                or(eq(trackItems.status, "published"), eq(trackItems.status, "live")),
                isNull(trackItems.deletedAt),
                isNull(trackItems.testGroupId),
                gte(trackItems.createdAt, lectureCutoff),
              ),
            )
            .orderBy(desc(trackItems.createdAt))
            .limit(1)
        : Promise.resolve([] as { trackSlug: string; trackName: string; title: string }[]),
    ]);

    const runningIcpc = icpcList.find(
      (c) => c.promoteInBanner && c.startsAtMs <= nowMs && c.endsAtMs > nowMs,
    );
    const md = minidivRows[0];
    const openForm = formRows[0];
    const recentLecture = lectureRows[0];

    return {
      liveIcpc: runningIcpc ? { slug: runningIcpc.slug, title: runningIcpc.title } : null,
      hiit:
        hiitDay && hiitDay.dayNumber > 0
          ? {
              dayNumber: hiitDay.dayNumber,
              editionName: hiitDay.editionName,
              solversToday: hiitSolvers,
            }
          : null,
      daily: {
        number: dailyNumber(dw.day),
        solversToday: Number(dailySolverRow[0]?.n ?? 0),
      },
      tournament,
      openMinidiv:
        md && (md.status === "lobby" || md.status === "running")
          ? { id: md.id, title: md.title, status: md.status }
          : null,
      openForm: openForm ? { slug: openForm.slug, title: openForm.title } : null,
      recentLecture: recentLecture
        ? {
            trackSlug: recentLecture.trackSlug,
            trackName: recentLecture.trackName,
            title: recentLecture.title,
          }
        : null,
    };
  },
  ["home-popular-signals-v1"],
  {
    revalidate: POPULAR_REVALIDATE_SEC,
    tags: ["home-popular", "hiit", "tournaments", "tracks", "icpc"],
  },
);

/**
 * Load 3–4 policy-filtered "Popular Right Now" club highlights for Home.
 * Backed by a 5-minute cross-request DB cache (plus 60s cached live CF rounds) with zero pageview tracking.
 */
export async function getPopularHighlights(policy: ArenaPolicy): Promise<PopularHighlight[]> {
  const [dbSignals, liveRounds] = await Promise.all([
    loadCachedPopularDbSignals(),
    cachedLiveContests().catch(() => []),
  ]);
  const signals: PopularSignals = {
    ...dbSignals,
    liveRound:
      liveRounds.length > 0
        ? { count: liveRounds.length, title: liveRounds[0]?.name ?? "Live Codeforces Round" }
        : null,
  };
  return rankPopularHighlights(signals, (key) => policy.feature(key).visible, 4);
}
