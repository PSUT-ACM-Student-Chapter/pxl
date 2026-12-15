import "server-only";
import { and, count, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  coachPool,
  coachSessions,
  coachings,
  codeRuns,
  dailySolves,
  db,
  formResponses,
  hiitChecks,
  memberKinds,
  minidivPlayers,
  notificationBatches,
  notificationEvents,
  notifications,
  onboardingEvents,
  publicRuns,
  purchases,
  quests,
  ratingChanges,
  solves,
  tournamentPlayers,
  trackLectureDone,
  trackProblemChecks,
  trackStudents,
  userBadges,
  users,
} from "@/db";
import {
  type AnalyticsRange,
  type GrowthPoint,
  type PulsePoint,
  type TimeBucket,
  buildFunnel,
  buildTimeBuckets,
  deltaPct,
  pct,
} from "./analytics-math";
import { cached } from "./cache";
import { ratingBands } from "./chart-data";
import { serverNow } from "./clock";
import { visibleMember } from "./filters";
import { median } from "./scoring";
import { currentSemester } from "./semesters";

export type PlatformAnalytics = Awaited<ReturnType<typeof loadPlatformAnalytics>>;

/** Build a Postgres VALUES table of time buckets `(idx, start_at, end_at)` for exact Amman-time SQL aggregation. */
function bucketValuesSql(buckets: TimeBucket[]) {
  const tuples = buckets.map(
    (b, i) => sql`(${i}::int, ${new Date(b.startMs).toISOString()}::timestamptz, ${new Date(b.endMs).toISOString()}::timestamptz)`,
  );
  return sql`(values ${sql.join(tuples, sql`, `)}) as b(idx, start_at, end_at)`;
}

/**
 * Platform & growth analytics for /admin?section=overview&tab=growth:
 * 1) Growth & acquisition (SQL-bucketed signups/cumulative, monotonic activation funnel, batch & type cohorts)
 * 2) Retention & stickiness (DAU/WAU/MAU from denormalized last_solved_at, rolling 7d WoW retention, dormant count, SQL-bucketed pulse)
 * 3) Club skill & competitive impact (rating spread, rating momentum, difficulty & contest turnout)
 * 4) Full platform adoption (12 Arena & IDE features + structured club programs, all excluding ephemeral test accounts)
 */
async function loadPlatformAnalytics(range: AnalyticsRange) {
  const [now, semester] = await Promise.all([serverNow(), currentSemester()]);

  const dayMs = 86400_000;
  const { buckets, granularity } = buildTimeBuckets(range, now);
  const seriesSince = new Date(buckets[0].startMs);
  const seriesSinceIso = seriesSince.toISOString();

  const since1dIso = new Date(now - dayMs).toISOString();
  const since7dIso = new Date(now - 7 * dayMs).toISOString();
  const since14dIso = new Date(now - 14 * dayMs).toISOString();
  const since30dIso = new Date(now - 30 * dayMs).toISOString();

  const rangeDays = range === "7d" ? 7 : range === "30d" ? 30 : range === "90d" ? 90 : range === "6m" ? 180 : null;
  const rangeSince = rangeDays ? new Date(now - rangeDays * dayMs) : null;
  const rangeSinceIso = rangeSince ? rangeSince.toISOString() : null;
  const prevRangeSince = rangeDays ? new Date(now - 2 * rangeDays * dayMs) : null;

  const realUser = isNull(users.testExpiresAt);
  const bSql = bucketValuesSql(buckets);
  const coachUser = alias(users, "coach_u");
  const traineeUser = alias(users, "trainee_u");

  // Batch 1: Core user counts, SQL-bucketed time series, rolling 7d retention, ratings & contest momentum
  const [
    [userCounts],
    [beforeSeries],
    signupBucketsRaw,
    [periodSignups],
    batchRows,
    kindRows,
    allKinds,
    [wowRow],
    solveBucketsRaw,
    contestBucketsRaw,
    ratedUsers,
    [momentumRow],
  ] = await Promise.all([
    db
      .select({
        total: count(),
        verified: sql<number>`count(*) filter (where ${users.cfHandle} is not null)::int`,
        discordLinked: sql<number>`count(*) filter (where ${users.discordId} is not null)::int`,
        verifiedEverSolved: sql<number>`count(*) filter (where ${users.cfHandle} is not null and ${users.lastSolvedAt} is not null)::int`,
        verifiedActive30d: sql<number>`count(*) filter (where ${users.cfHandle} is not null and ${users.lastSolvedAt} >= ${since30dIso}::timestamptz)::int`,
        dau: sql<number>`count(*) filter (where ${users.lastSolvedAt} >= ${since1dIso}::timestamptz)::int`,
        wau: sql<number>`count(*) filter (where ${users.lastSolvedAt} >= ${since7dIso}::timestamptz)::int`,
        mau: sql<number>`count(*) filter (where ${users.lastSolvedAt} >= ${since30dIso}::timestamptz)::int`,
        dormant30d: sql<number>`count(*) filter (where ${users.cfHandle} is not null and (${users.lastSolvedAt} is null or ${users.lastSolvedAt} < ${since30dIso}::timestamptz))::int`,
      })
      .from(users)
      .where(realUser),
    db.select({ n: count() }).from(users).where(and(realUser, lt(users.createdAt, seriesSince))),
    db.execute<{ idx: number; signups: number }>(sql`
      select b.idx, count(u.id)::int as signups
      from ${bSql}
      left join users u on u.test_expires_at is null and u.created_at >= b.start_at and u.created_at < b.end_at
      group by b.idx
      order by b.idx
    `),
    rangeSince && prevRangeSince
      ? db
          .select({
            curr: sql<number>`count(*) filter (where ${users.createdAt} >= ${rangeSince.toISOString()}::timestamptz)::int`,
            prev: sql<number>`count(*) filter (where ${users.createdAt} >= ${prevRangeSince.toISOString()}::timestamptz and ${users.createdAt} < ${rangeSince.toISOString()}::timestamptz)::int`,
          })
          .from(users)
          .where(realUser)
      : db.select({ curr: count(), prev: sql<number>`0::int` }).from(users).where(realUser),
    db
      .select({
        batch: users.batch,
        total: count(),
        verified: sql<number>`count(*) filter (where ${users.cfHandle} is not null)::int`,
        active30d: sql<number>`count(*) filter (where ${users.lastSolvedAt} >= ${since30dIso}::timestamptz)::int`,
      })
      .from(users)
      .where(realUser)
      .groupBy(users.batch),
    db
      .select({
        kind: users.kind,
        total: count(),
        active30d: sql<number>`count(*) filter (where ${users.lastSolvedAt} >= ${since30dIso}::timestamptz)::int`,
      })
      .from(users)
      .where(realUser)
      .groupBy(users.kind),
    db.select({ slug: memberKinds.slug, label: memberKinds.label }).from(memberKinds),
    // Rolling 7d vs previous 7d retention (avoids Sunday-morning partial-week drop)
    db.execute<{ prev_n: number; curr_n: number; retained: number }>(sql`
      with active_windows as (
        select
          s.user_id,
          bool_or(s.solved_at >= ${since14dIso}::timestamptz and s.solved_at < ${since7dIso}::timestamptz) as in_prev,
          bool_or(s.solved_at >= ${since7dIso}::timestamptz) as in_curr
        from solves s
        inner join users u on u.id = s.user_id
        where u.test_expires_at is null and s.solved_at >= ${since14dIso}::timestamptz
        group by s.user_id
      )
      select
        count(*) filter (where in_prev)::int as prev_n,
        count(*) filter (where in_curr)::int as curr_n,
        count(*) filter (where in_prev and in_curr)::int as retained
      from active_windows
    `),
    db.execute<{ idx: number; active: number; solves: number; med_diff: number | null }>(sql`
      select
        b.idx,
        count(distinct s.user_id)::int as active,
        count(s.user_id)::int as solves,
        round(percentile_cont(0.5) within group (order by s.problem_rating))::int as med_diff
      from ${bSql}
      left join (
        select s.user_id, s.solved_at, s.problem_rating
        from solves s
        inner join users u on u.id = s.user_id
        where u.test_expires_at is null and s.solved_at >= ${seriesSinceIso}::timestamptz
      ) s on s.solved_at >= b.start_at and s.solved_at < b.end_at
      group by b.idx
      order by b.idx
    `),
    db.execute<{ idx: number; contestants: number; entries: number }>(sql`
      select
        b.idx,
        count(distinct rc.user_id)::int as contestants,
        count(rc.user_id)::int as entries
      from ${bSql}
      left join (
        select rc.user_id, rc.at
        from rating_changes rc
        inner join users u on u.id = rc.user_id
        where u.test_expires_at is null and rc.at >= ${seriesSinceIso}::timestamptz
      ) rc on rc.at >= b.start_at and rc.at < b.end_at
      group by b.idx
      order by b.idx
    `),
    db.select({ rating: users.cfRating }).from(users).where(visibleMember),
    db
      .select({
        participants: sql<number>`count(distinct ${ratingChanges.userId})::int`,
        entries: count(),
        netDelta: sql<number>`coalesce(sum(${ratingChanges.newRating} - ${ratingChanges.oldRating}), 0)::int`,
        gainers: sql<number>`count(*) filter (where ${ratingChanges.newRating} > ${ratingChanges.oldRating})::int`,
      })
      .from(ratingChanges)
      .innerJoin(users, eq(users.id, ratingChanges.userId))
      .where(rangeSince ? and(realUser, gte(ratingChanges.at, rangeSince)) : realUser),
  ]);

  // Batch 2: Full platform feature adoption + structured club programs (all test-account filtered)
  const [
    [practiceR],
    [questR],
    [dailyR],
    [duelR],
    [minidivR],
    [hiitR],
    [tournR],
    [codeRunR],
    [ideR],
    [shopR],
    [formR],
    [trainingEnrolled],
    [trainingLectures],
    [trainingChecks],
    [coachingActive],
    [coachingPool],
    [coachingSessions],
    [commsRow],
    [badgesRow],
    [notifEngageRow],
    [notifEventsRow],
    [onboardingEventsRow],
  ] = await Promise.all([
    db
      .select({ active: sql<number>`count(distinct ${solves.userId})::int`, events: count() })
      .from(solves)
      .innerJoin(users, eq(users.id, solves.userId))
      .where(rangeSince ? and(realUser, gte(solves.solvedAt, rangeSince)) : realUser),
    db
      .select({ active: sql<number>`count(distinct ${quests.userId})::int`, events: count() })
      .from(quests)
      .innerJoin(users, eq(users.id, quests.userId))
      .where(rangeSince ? and(realUser, eq(quests.status, "solved"), gte(quests.solvedAt, rangeSince)) : and(realUser, eq(quests.status, "solved"))),
    db
      .select({ active: sql<number>`count(distinct ${dailySolves.userId})::int`, events: count() })
      .from(dailySolves)
      .innerJoin(users, eq(users.id, dailySolves.userId))
      .where(rangeSince ? and(realUser, gte(dailySolves.solvedAt, rangeSince)) : realUser),
    db.execute<{ active: number; events: number }>(sql`
      select
        count(distinct p.uid)::int as active,
        count(distinct d.id)::int as events
      from duels d
      inner join users u1 on u1.id = d.challenger_id and u1.test_expires_at is null
      inner join users u2 on u2.id = d.opponent_id and u2.test_expires_at is null
      cross join lateral (values (d.challenger_id), (d.opponent_id)) as p(uid)
      ${rangeSinceIso ? sql`where d.created_at >= ${rangeSinceIso}::timestamptz` : sql``}
    `),
    db
      .select({ active: sql<number>`count(distinct ${minidivPlayers.userId})::int`, events: count() })
      .from(minidivPlayers)
      .innerJoin(users, eq(users.id, minidivPlayers.userId))
      .where(rangeSince ? and(realUser, gte(minidivPlayers.joinedAt, rangeSince)) : realUser),
    db
      .select({ active: sql<number>`count(distinct ${hiitChecks.userId})::int`, events: count() })
      .from(hiitChecks)
      .innerJoin(users, eq(users.id, hiitChecks.userId))
      .where(rangeSince ? and(realUser, gte(hiitChecks.checkedAt, rangeSince)) : realUser),
    db
      .select({ active: sql<number>`count(distinct ${tournamentPlayers.userId})::int`, events: count() })
      .from(tournamentPlayers)
      .innerJoin(users, eq(users.id, tournamentPlayers.userId))
      .where(rangeSince ? and(realUser, gte(tournamentPlayers.registeredAt, rangeSince)) : realUser),
    db
      .select({ active: sql<number>`count(distinct ${codeRuns.userId})::int`, events: count() })
      .from(codeRuns)
      .innerJoin(users, eq(users.id, codeRuns.userId))
      .where(rangeSince ? and(realUser, gte(codeRuns.at, rangeSince)) : realUser),
    db
      .select({ active: sql<number>`count(distinct ${publicRuns.visitor})::int`, events: count() })
      .from(publicRuns)
      .where(rangeSince ? gte(publicRuns.at, rangeSince) : undefined),
    db
      .select({ active: sql<number>`count(distinct ${purchases.userId})::int`, events: count() })
      .from(purchases)
      .innerJoin(users, eq(users.id, purchases.userId))
      .where(rangeSince ? and(realUser, gte(purchases.at, rangeSince)) : realUser),
    db
      .select({
        active: sql<number>`count(distinct coalesce(${formResponses.userId}::text, ${formResponses.respondentEmail}, ${formResponses.id}::text))::int`,
        events: count(),
      })
      .from(formResponses)
      .leftJoin(users, eq(users.id, formResponses.userId))
      .where(
        rangeSince
          ? and(or(isNull(formResponses.userId), realUser), gte(formResponses.submittedAt, rangeSince))
          : or(isNull(formResponses.userId), realUser),
      ),
    db
      .select({ n: sql<number>`count(distinct ${trackStudents.userId})::int` })
      .from(trackStudents)
      .innerJoin(users, eq(users.id, trackStudents.userId))
      .where(and(realUser, eq(trackStudents.semesterId, semester.id))),
    db
      .select({ n: count() })
      .from(trackLectureDone)
      .innerJoin(users, eq(users.id, trackLectureDone.userId))
      .where(rangeSince ? and(realUser, gte(trackLectureDone.doneAt, rangeSince)) : realUser),
    db
      .select({ n: count() })
      .from(trackProblemChecks)
      .innerJoin(users, eq(users.id, trackProblemChecks.userId))
      .where(rangeSince ? and(realUser, gte(trackProblemChecks.checkedAt, rangeSince)) : realUser),
    db
      .select({ n: count() })
      .from(coachings)
      .innerJoin(coachUser, eq(coachUser.id, coachings.coachId))
      .innerJoin(traineeUser, eq(traineeUser.id, coachings.traineeId))
      .where(and(isNull(coachings.endedAt), isNull(coachUser.testExpiresAt), isNull(traineeUser.testExpiresAt))),
    db.select({ n: count() }).from(coachPool).innerJoin(users, eq(users.id, coachPool.userId)).where(realUser),
    db
      .select({ n: count() })
      .from(coachSessions)
      .innerJoin(coachings, eq(coachings.id, coachSessions.coachingId))
      .innerJoin(coachUser, eq(coachUser.id, coachings.coachId))
      .innerJoin(traineeUser, eq(traineeUser.id, coachings.traineeId))
      .where(
        rangeSince
          ? and(isNull(coachUser.testExpiresAt), isNull(traineeUser.testExpiresAt), gte(coachSessions.startedAt, rangeSince))
          : and(isNull(coachUser.testExpiresAt), isNull(traineeUser.testExpiresAt)),
      ),
    db
      .select({
        batches: count(),
        deliveries: sql<number>`coalesce(sum(${notificationBatches.inAppSent} + ${notificationBatches.discordSent} + ${notificationBatches.emailSent}), 0)::int`,
      })
      .from(notificationBatches)
      .where(rangeSince ? gte(notificationBatches.createdAt, rangeSince) : undefined),
    db
      .select({ n: count() })
      .from(userBadges)
      .innerJoin(users, eq(users.id, userBadges.userId))
      .where(rangeSince ? and(realUser, gte(userBadges.earnedAt, rangeSince)) : realUser),
    db
      .select({
        sent: count(),
        read: sql<number>`count(*) filter (where ${notifications.readAt} is not null)::int`,
        clicked: sql<number>`count(*) filter (where ${notifications.clickedAt} is not null)::int`,
        notifiedUsers: sql<number>`count(distinct ${notifications.userId})::int`,
        clickedUsers: sql<number>`count(distinct ${notifications.userId}) filter (where ${notifications.clickedAt} is not null)::int`,
      })
      .from(notifications)
      .innerJoin(users, eq(users.id, notifications.userId))
      .where(rangeSince ? and(realUser, gte(notifications.createdAt, rangeSince)) : realUser),
    db
      .select({
        nudgeClicks: sql<number>`count(*) filter (where ${notificationEvents.kind} = 'discord_nudge_click')::int`,
        nudgeClickUsers: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'discord_nudge_click')::int`,
        improvedUsers: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} in ('discord_linked', 'prefs_updated') and ${notificationEvents.source} in ('nudge', 'bell', 'inbox', 'email'))::int`,
        linkedFromNotif: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'discord_linked' and ${notificationEvents.source} in ('nudge', 'bell', 'inbox', 'email'))::int`,
        prefsFromNotif: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'prefs_updated' and ${notificationEvents.source} in ('nudge', 'bell', 'inbox', 'email'))::int`,
        linkedFromMe: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'discord_linked' and ${notificationEvents.source} = 'me')::int`,
        linkedFromBot: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'discord_linked' and ${notificationEvents.source} = 'bot')::int`,
        linkedFromOnboarding: sql<number>`count(distinct ${notificationEvents.userId}) filter (where ${notificationEvents.kind} = 'discord_linked' and ${notificationEvents.source} = 'onboarding')::int`,
      })
      .from(notificationEvents)
      .innerJoin(users, eq(users.id, notificationEvents.userId))
      .where(rangeSince ? and(realUser, gte(notificationEvents.createdAt, rangeSince)) : realUser),
    db
      .select({
        started: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} in ('started', 'step_viewed'))::int`,
        step1Viewed: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_viewed' and ${onboardingEvents.step} = 1)::int`,
        step2Viewed: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_viewed' and ${onboardingEvents.step} = 2)::int`,
        step3Viewed: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_viewed' and ${onboardingEvents.step} = 3)::int`,
        discordLinked: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'discord_linked')::int`,
        cfVerified: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'cf_verified')::int`,
        profileSaved: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'profile_saved')::int`,
        pushEnabled: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'push_enabled')::int`,
        apiKeyConnected: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'apikey_connected')::int`,
        skippedStep1: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_skipped' and ${onboardingEvents.step} = 1)::int`,
        skippedStep2: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_skipped' and ${onboardingEvents.step} = 2)::int`,
        skippedStep3: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'step_skipped' and ${onboardingEvents.step} = 3)::int`,
        completed: sql<number>`count(distinct ${onboardingEvents.userId}) filter (where ${onboardingEvents.event} = 'completed')::int`,
      })
      .from(onboardingEvents)
      .innerJoin(users, eq(users.id, onboardingEvents.userId))
      .where(rangeSince ? and(realUser, gte(onboardingEvents.createdAt, rangeSince)) : realUser),
  ]);

  // Pillar 1: Growth & Acquisition (strictly nested monotonic funnel)
  let running = beforeSeries.n;
  const growthSeries: GrowthPoint[] = buckets.map((b, i) => {
    const signups = signupBucketsRaw[i]?.signups ?? 0;
    running += signups;
    return { key: b.key, label: b.label, shortLabel: b.shortLabel, signups, cumulative: running };
  });

  const funnel = buildFunnel([
    { id: "signed", label: "Signed up", count: userCounts.total },
    { id: "verified", label: "Verified CF handle", count: userCounts.verified },
    { id: "solved", label: "Solved ≥1 problem", count: userCounts.verifiedEverSolved },
    { id: "active30", label: "Active in last 30d", count: userCounts.verifiedActive30d },
  ]);

  const byBatch = [...batchRows]
    .sort((a, b) => (b.batch ?? -1) - (a.batch ?? -1))
    .map((r) => ({
      label: r.batch ? `Batch ${r.batch}` : "No batch set",
      total: r.total,
      verified: r.verified,
      active30d: r.active30d,
      activePct: pct(r.active30d, r.total),
    }));

  const kindLabel = (slug: string) => allKinds.find((k) => k.slug === slug)?.label ?? slug;
  const byKind = [...kindRows]
    .sort((a, b) => b.total - a.total)
    .map((r) => ({
      slug: r.kind,
      label: kindLabel(r.kind),
      total: r.total,
      active30d: r.active30d,
      activePct: pct(r.active30d, r.total),
    }));

  // Pillar 2: Retention & Stickiness
  const prevN = wowRow?.prev_n ?? 0;
  const currN = wowRow?.curr_n ?? 0;
  const retained = wowRow?.retained ?? 0;
  const wowRetention = {
    prevWeekActive: prevN,
    thisWeekActive: currN,
    retained,
    returningPct: pct(retained, prevN),
    newActive: currN - retained,
    churnedFromPrev: prevN - retained,
  };

  const pulseSeries: PulsePoint[] = buckets.map((b, i) => ({
    key: b.key,
    label: b.label,
    shortLabel: b.shortLabel,
    active: solveBucketsRaw[i]?.active ?? 0,
    solves: solveBucketsRaw[i]?.solves ?? 0,
    contestants: contestBucketsRaw[i]?.contestants ?? 0,
    contestEntries: contestBucketsRaw[i]?.entries ?? 0,
    medianDifficulty: solveBucketsRaw[i]?.med_diff ?? null,
  }));

  // Pillar 3: Skill & Competitive Impact
  const ratings = ratedUsers.map((r) => r.rating).filter((r): r is number => r != null);
  const bands = ratingBands(ratings);
  const medianRating = ratings.length ? Math.round(median(ratings) ?? 0) : null;
  const avgRating = ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null;

  // Pillar 4: Full Platform Adoption (reuses momentumRow for Rated contests)
  const engagement = [
    { label: "Practice solves", active: practiceR.active, events: practiceR.events, unit: "solves", color: "var(--color-acm)" },
    { label: "Rated contests", active: momentumRow.participants, events: momentumRow.entries, unit: "entries", color: "var(--color-phosphor)" },
    { label: "Gitgud quests", active: questR.active, events: questR.events, unit: "solved", color: "var(--color-amber)" },
    { label: "Daily Gud", active: dailyR.active, events: dailyR.events, unit: "solves", color: "var(--color-grape)" },
    { label: "Duels", active: duelR?.active ?? 0, events: duelR?.events ?? 0, unit: "duels", color: "var(--color-signal)" },
    { label: "Mini Divs", active: minidivR.active, events: minidivR.events, unit: "entries", color: "var(--color-acm-dark)" },
    { label: "HIIT check-ins", active: hiitR.active, events: hiitR.events, unit: "checks", color: "var(--color-sky)" },
    { label: "Tournaments", active: tournR.active, events: tournR.events, unit: "regs", color: "var(--color-amber)" },
    { label: "Arena Runner", active: codeRunR.active, events: codeRunR.events, unit: "runs", color: "var(--color-navy)" },
    { label: "PXL IDE (public)", active: ideR.active, events: ideR.events, unit: "runs", color: "var(--color-crt)" },
    { label: "Event Forms", active: formR.active, events: formR.events, unit: "responses", color: "var(--color-grape)" },
    { label: "Shop", active: shopR.active, events: shopR.events, unit: "items", color: "var(--color-phosphor)" },
  ].sort((a, b) => b.active - a.active || b.events - a.events);

  return {
    range,
    granularity,
    semesterName: semester.name,
    growth: {
      totalMembers: userCounts.total,
      verifiedMembers: userCounts.verified,
      newInRange: periodSignups.curr,
      prevRangeNew: periodSignups.prev,
      growthDeltaPct: rangeDays ? deltaPct(periodSignups.curr, periodSignups.prev) : null,
      series: growthSeries,
      funnel,
      byBatch,
      byKind,
    },
    retention: {
      dau: userCounts.dau,
      wau: userCounts.wau,
      mau: userCounts.mau,
      stickinessWauMau: pct(userCounts.wau, userCounts.mau),
      stickinessDauMau: pct(userCounts.dau, userCounts.mau),
      activeRate30d: pct(userCounts.verifiedActive30d, userCounts.verified),
      dormant30d: userCounts.dormant30d,
      wow: wowRetention,
      series: pulseSeries,
    },
    skill: {
      bands,
      ratedCount: ratings.length,
      medianRating,
      avgRating,
      momentum: {
        participants: momentumRow.participants,
        entries: momentumRow.entries,
        netDelta: momentumRow.netDelta,
        avgDelta: momentumRow.entries ? Math.round(momentumRow.netDelta / momentumRow.entries) : 0,
        gainersPct: pct(momentumRow.gainers, momentumRow.entries),
      },
    },
    adoption: {
      engagement,
      programs: {
        trainingEnrolled: trainingEnrolled.n,
        trainingLecturesDone: trainingLectures.n,
        trainingProblemChecks: trainingChecks.n,
        coachingActivePairs: coachingActive.n,
        coachingPoolWaiting: coachingPool.n,
        coachingSessions: coachingSessions.n,
        discordLinked: userCounts.discordLinked,
        discordLinkPct: pct(userCounts.discordLinked, userCounts.total),
        broadcastBatches: commsRow.batches,
        notificationDeliveries: commsRow.deliveries,
        badgesEarned: badgesRow.n,
      },
    },
    notifications: {
      sent: notifEngageRow.sent,
      read: notifEngageRow.read,
      clicked: notifEngageRow.clicked,
      readRatePct: pct(notifEngageRow.read, notifEngageRow.sent),
      clickRatePct: pct(notifEngageRow.clicked, notifEngageRow.sent),
      notifiedUsers: notifEngageRow.notifiedUsers,
      clickedUsers: notifEngageRow.clickedUsers,
      nudgeClicks: notifEventsRow.nudgeClicks,
      nudgeClickUsers: notifEventsRow.nudgeClickUsers,
      improvedUsers: notifEventsRow.improvedUsers,
      nudgeConversionPct: notifEventsRow.nudgeClickUsers > 0 ? Math.min(100, pct(notifEventsRow.linkedFromNotif, notifEventsRow.nudgeClickUsers)) : null,
      linkedFromNotif: notifEventsRow.linkedFromNotif,
      prefsFromNotif: notifEventsRow.prefsFromNotif,
      linkedFromMe: notifEventsRow.linkedFromMe,
      linkedFromBot: notifEventsRow.linkedFromBot,
      linkedFromOnboarding: notifEventsRow.linkedFromOnboarding,
    },
    onboarding: {
      started: onboardingEventsRow.started,
      step1Viewed: onboardingEventsRow.step1Viewed,
      step2Viewed: onboardingEventsRow.step2Viewed,
      step3Viewed: onboardingEventsRow.step3Viewed,
      discordLinked: onboardingEventsRow.discordLinked,
      cfVerified: onboardingEventsRow.cfVerified,
      profileSaved: onboardingEventsRow.profileSaved,
      pushEnabled: onboardingEventsRow.pushEnabled,
      apiKeyConnected: onboardingEventsRow.apiKeyConnected,
      skippedStep1: onboardingEventsRow.skippedStep1,
      skippedStep2: onboardingEventsRow.skippedStep2,
      skippedStep3: onboardingEventsRow.skippedStep3,
      completed: onboardingEventsRow.completed,
      completionPct: Math.min(100, pct(onboardingEventsRow.completed, onboardingEventsRow.started)),
    },
  };
}

export const platformAnalytics = cached(loadPlatformAnalytics, ["arena:analytics"], {
  revalidate: 300,
  tags: ["analytics"],
});
