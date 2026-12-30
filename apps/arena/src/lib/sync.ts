import "server-only";
import { cache } from "react";
import { and, asc, eq, inArray, isNotNull, isNull, like, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { after } from "next/server";
import {
  coachings,
  coachSubmissions,
  codeRuns,
  contests,
  dailyProblems,
  db,
  duels,
  hiitDays,
  hiitEditions,
  kv,
  liveEvents,
  problems,
  problemTries,
  quests,
  ratingChanges,
  solves,
  trackProblems,
  users,
} from "@/db";
import * as cf from "./cf";
import { applyResolvedHandle } from "./cf-handles";
import { pairBatchUserInfo } from "./cf-handles-rules";
import { LIVE, submissionRow } from "./coach-stats";
import { helpedByHint, hintsOpened } from "./progress";
import { isHiitDayUnlockedAt } from "./hiit-rules";
import { decrypt } from "./crypto";
import { bustTag, cached } from "./cache";
import { getKv, setKv, tryLock, unlock } from "./kv";
import { isFreeVerdict, solvePoints } from "./scoring";
import { computeRatingDelta, shouldEmitCfSolveEvent } from "./analytics-context";
import { getContestDayMode } from "./contest-lockdown";
import { isServerAnalyticsEnabled, trackServer } from "./posthog-server";

// How Codeforces data gets into the Arena (see README "Syncing"):
//  - Light sync (≤ every 15 min, triggered by page views or the external
//    scheduler): ONE user.info call for everyone, then submissions only for
//    members who were online on Codeforces since we last looked.
//  - Daily sync (daily cron): also refreshes the problemset.
// Everything is incremental, so a typical run is 1–10 API calls.

const LIGHT_EVERY_MS = 15 * 60 * 1000;
const LIVE_KEEP_DAYS = 60;
// Refresh recently active members at least every 6 h, and long-inactive members (>7 d offline) every 48 h.
const STALE_AFTER_MS = 6 * 3600_000;
const INACTIVE_STALE_AFTER_MS = 48 * 3600_000;
const INACTIVE_ONLINE_MS = 7 * 86400_000;

type Member = typeof users.$inferSelect & { cfHandle: string };

// ---------------------------------------------------------------------------
// Per-member
// ---------------------------------------------------------------------------

/** The member's own Codeforces API key, if they connected one. */
export function memberAuth(member: { cfApiKeyEnc: string | null }): cf.ApiKey | undefined {
  if (!member.cfApiKeyEnc) return undefined;
  try {
    return JSON.parse(decrypt(member.cfApiKeyEnc)) as cf.ApiKey;
  } catch {
    return undefined; // APP_SECRET changed or corrupt: fall back to public data
  }
}

/**
 * Store first accepted submissions as solves. Returns how many were new.
 * `viaKey`: these came from a signed request, so gym/group problems among them
 * may be private (their names are never shown publicly).
 */
export async function recordSolvesForMember(member: Member, subs: cf.CfSubmission[], viaKey = false) {
  return recordSolves(member, subs, viaKey);
}

async function recordSolves(member: Member, subs: cf.CfSubmission[], viaKey = false) {
  await recordTries(member.id, subs);
  const [coached] = await db.select({ id: coachings.id }).from(coachings).where(and(eq(coachings.traineeId, member.id), isNull(coachings.endedAt)));
  if (coached) await recordCoachSubmissions(member.id, subs);
  const accepted = subs
    .filter((s) => s.verdict === "OK" && s.problem.contestId)
    .sort((a, b) => a.creationTimeSeconds - b.creationTimeSeconds);
  const seen = new Set<string>();
  const rows = [];
  // A coach's hint opened before the first AC: the solve needed help (solves already stored keep theirs).
  const opened = accepted.length ? await hintsOpened(member.id) : new Map<string, Date>();
  for (const s of accepted) {
    const key = cf.problemKey(s.problem);
    if (seen.has(key)) continue;
    seen.add(key);
    const solvedAt = new Date(s.creationTimeSeconds * 1000);
    rows.push({
      userId: member.id,
      problemKey: key,
      contestId: s.problem.contestId!,
      problemIndex: s.problem.index,
      problemName: s.problem.name.slice(0, 200),
      problemRating: s.problem.rating ?? null,
      tags: s.problem.tags ?? [],
      submissionId: s.id,
      solvedAt,
      help: helpedByHint(opened.get(key), solvedAt) || undefined,
      points: solvePoints(s.problem.rating, member.cfRating),
      private: viaKey && s.problem.contestId! >= 100000,
    });
  }
  let added = 0;
  const insertedKeys = new Set<string>();
  let maxSolvedAt: Date | null = null;
  for (const r of rows) {
    if (!maxSolvedAt || r.solvedAt.getTime() > maxSolvedAt.getTime()) maxSolvedAt = r.solvedAt;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const res = await db
      .insert(solves)
      .values(rows.slice(i, i + 500))
      .onConflictDoNothing()
      .returning({ k: solves.problemKey });
    added += res.length;
    for (const item of res) insertedKeys.add(item.k);
  }
  if (maxSolvedAt) {
    const iso = maxSolvedAt.toISOString();
    await db
      .update(users)
      .set({ lastSolvedAt: sql`greatest(coalesce(${users.lastSolvedAt}, '-infinity'::timestamptz), ${iso}::timestamptz)` })
      .where(eq(users.id, member.id));
  }
  // Emit backdated `cf_problem_solved` for newly synced solves after verification (no historical backfill flood).
  if (insertedKeys.size > 0 && !member.testExpiresAt && isServerAnalyticsEnabled()) {
    const nowMs = Date.now();
    const eligible = rows.filter(
      (r) => insertedKeys.has(r.problemKey) && shouldEmitCfSolveEvent(r.solvedAt, member.cfVerifiedAt, nowMs),
    );
    if (eligible.length > 0) {
      try {
        const dayMode = await getContestDayMode().catch(() => null);
        if (dayMode?.enabled && dayMode.pausePostHog) {
          return added;
        }
        const eligibleKeys = [...new Set(eligible.map((r) => r.problemKey))];
        const nowDate = new Date(nowMs);
        const sevenDaysAgoIso = new Date(nowMs - 8 * 86_400_000).toISOString().slice(0, 10);
        const thirtyDaysAgoIso = new Date(nowMs - 30 * 86_400_000).toISOString().slice(0, 10);
        const questSet = new Set<string>();
        const dailySet = new Set<string>();
        const duelSet = new Set<string>();
        const hiitSet = new Set<string>();
        const trackSet = new Set<string>();

        // Bound `daily_problems` by its PK prefix (`day`) to scan at most ~32 rows instead of full table scan.
        const dailyRows = await db
          .select({ k: dailyProblems.problemKey })
          .from(dailyProblems)
          .where(sql`${dailyProblems.day} >= ${sevenDaysAgoIso}`);
        for (const x of dailyRows) dailySet.add(x.k);

        for (let i = 0; i < eligibleKeys.length; i += 500) {
          const chunk = eligibleKeys.slice(i, i + 500);
          const [questRows, duelRows, hiitRows, trackRows] = await Promise.all([
            db
              .select({ k: quests.problemKey })
              .from(quests)
              .where(
                and(
                  eq(quests.userId, member.id),
                  inArray(quests.status, ["active", "solved"]),
                  inArray(quests.problemKey, chunk),
                ),
              ),
            db
              .select({ k: duels.problemKey })
              .from(duels)
              .where(
                and(
                  or(eq(duels.challengerId, member.id), eq(duels.opponentId, member.id)),
                  inArray(duels.problemKey, chunk),
                ),
              ),
            db
              .select({
                k: hiitDays.problemKey,
                day: hiitDays.day,
                unlockAtOverride: hiitDays.unlockAtOverride,
                unlockTime: hiitEditions.unlockTime,
                editionStatus: hiitEditions.status,
              })
              .from(hiitDays)
              .innerJoin(hiitEditions, eq(hiitEditions.id, hiitDays.editionId))
              .where(
                and(
                  isNull(hiitDays.deletedAt),
                  isNull(hiitEditions.deletedAt),
                  ne(hiitEditions.status, "draft"),
                  or(eq(hiitEditions.status, "active"), sql`${hiitEditions.endsOn} >= ${thirtyDaysAgoIso}`),
                  inArray(hiitDays.problemKey, chunk),
                ),
              ),
            db
              .select({ k: trackProblems.problemKey })
              .from(trackProblems)
              .where(inArray(trackProblems.problemKey, chunk)),
          ]);
          for (const x of questRows) questSet.add(x.k);
          for (const x of duelRows) if (x.k) duelSet.add(x.k);
          for (const x of hiitRows) {
            if (x.k && (x.editionStatus === "finished" || isHiitDayUnlockedAt(nowDate, x.day, x.unlockTime, x.unlockAtOverride))) {
              hiitSet.add(x.k);
            }
          }
          for (const x of trackRows) if (x.k) trackSet.add(x.k);
        }

        for (const r of eligible) {
          const source = questSet.has(r.problemKey)
            ? "gitgud"
            : duelSet.has(r.problemKey)
              ? "duel"
              : dailySet.has(r.problemKey)
                ? "daily"
                : hiitSet.has(r.problemKey)
                  ? "hiit"
                  : trackSet.has(r.problemKey)
                    ? "training"
                    : "organic";
          const ratingDelta = computeRatingDelta(r.problemRating, member.cfRating);
          trackServer(
            member.id,
            "cf_problem_solved",
            {
              problem_key: r.private ? "private" : r.problemKey.replace("-", ""),
              ...(r.problemRating != null ? { problem_rating: r.problemRating } : {}),
              ...(ratingDelta != null ? { rating_delta: ratingDelta } : {}),
              source,
              helped_by_hint: Boolean(r.help),
              points: r.points,
            },
            { timestamp: r.solvedAt },
          );
        }
      } catch {
        // Never break Codeforces sync on analytics attribution errors.
      }
    }
  }
  return added;
}

/**
 * Count rejected tries per problem until the first accepted one (for
 * PROGRESS). Runs before the solves are stored, so problems solved in an
 * earlier sync are left alone; submissions already counted are skipped.
 */
async function recordTries(userId: string, subs: cf.CfSubmission[]) {
  const judged = subs.filter((s) => s.problem.contestId && s.verdict && s.verdict !== "TESTING").sort((a, b) => a.id - b.id);
  const keys = [...new Set(judged.map((s) => cf.problemKey(s.problem)))];
  for (let i = 0; i < keys.length; i += 500) {
    const chunk = keys.slice(i, i + 500);
    const chunkSet = new Set(chunk);
    const [solved, known] = await Promise.all([
      db.select({ k: solves.problemKey }).from(solves).where(and(eq(solves.userId, userId), inArray(solves.problemKey, chunk))),
      db.select().from(problemTries).where(and(eq(problemTries.userId, userId), inArray(problemTries.problemKey, chunk))),
    ]);
    const done = new Set(solved.map((r) => r.k));
    const rows = new Map(known.map((r) => [r.problemKey, { ...r }]));
    const touched = new Set<string>();
    for (const s of judged) {
      const key = cf.problemKey(s.problem);
      if (!chunkSet.has(key) || done.has(key)) continue;
      const row = rows.get(key) ?? { userId, problemKey: key, wrong: 0, firstAt: new Date(s.creationTimeSeconds * 1000), lastSubmissionId: 0 };
      if (s.id <= row.lastSubmissionId) continue;
      if (s.verdict !== "OK" && !isFreeVerdict(s.verdict)) row.wrong++;
      row.lastSubmissionId = s.id;
      rows.set(key, row);
      touched.add(key);
      if (s.verdict === "OK") done.add(key);
    }
    const values = [...touched].map((k) => rows.get(k)!);
    if (values.length)
      await db
        .insert(problemTries)
        .values(values)
        .onConflictDoUpdate({
          target: [problemTries.userId, problemTries.problemKey],
          set: { wrong: sql`excluded.wrong`, lastSubmissionId: sql`excluded.last_submission_id` },
        });
  }
}

/**
 * Store judged submissions in `coach_submissions` (for coaching rules and
 * dashboards). A verdict seen again replaces the stored one (system tests and
 * hacks change it after the round).
 */
async function recordCoachSubmissions(userId: string, subs: cf.CfSubmission[]) {
  const rows = subs.flatMap((s) => submissionRow(userId, s) ?? []);
  for (let i = 0; i < rows.length; i += 500) {
    await db
      .insert(coachSubmissions)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({ target: coachSubmissions.submissionId, set: { verdict: sql`excluded.verdict`, passedTests: sql`excluded.passed_tests` } });
  }
}

/**
 * When a pair starts, store the trainee's whole history once
 * (`coaching:subs-backfill:<pairId>`) with one user.status call; from then on
 * the sync adds new submissions. With `traineeId` it's that member's refresh
 * (which holds their refresh lock); otherwise it's the cron: up to `limit`
 * pairs, oldest first, each under the trainee's refresh lock, none started
 * after `until`. Returns how many pairs were filled.
 */
export async function backfillCoachSubmissions({ traineeId, limit = 2, until = Infinity }: { traineeId?: string; limit?: number; until?: number } = {}) {
  const due = await db
    .select({ pairId: coachings.id, member: users })
    .from(coachings)
    .innerJoin(users, eq(users.id, coachings.traineeId))
    .leftJoin(kv, eq(kv.key, sql`'coaching:subs-backfill:' || ${coachings.id}`))
    .where(and(isNull(coachings.endedAt), isNull(kv.key), isNotNull(users.cfHandle), isNull(users.testExpiresAt), traineeId ? eq(users.id, traineeId) : undefined))
    .orderBy(asc(coachings.startedAt))
    .limit(limit);
  let filled = 0;
  for (const { pairId, member } of due) {
    if (Date.now() > until) break;
    const lock = `refresh:${member.id}`;
    if (!traineeId && !(await tryLock(lock, 60_000))) continue;
    try {
      const all = await cf.userStatus(member.cfHandle!, 1, undefined, memberAuth(member));
      await recordCoachSubmissions(member.id, all);
      await setKv(`coaching:subs-backfill:${pairId}`, new Date().toISOString());
      filled++;
    } catch (e) {
      // Tried again next time; one bad handle doesn't stop the others.
      console.error(`[sync] backfill for ${member.cfHandle} failed`, e);
    } finally {
      if (!traineeId) await unlock(lock);
    }
  }
  return filled;
}

/**
 * Store official-round submissions (as a contestant) for /live. Used by the live
 * poller, the post-round sweep and the regular sync, so a submission missed by
 * one is still picked up by another. `contestIds` limits it to those rounds.
 */
export async function recordLiveEvents(userId: string, subs: cf.CfSubmission[], contestIds?: Set<number>) {
  const since = Date.now() - LIVE_KEEP_DAYS * 86400_000;
  const byId = new Map<number, typeof liveEvents.$inferInsert>();
  for (const s of subs) {
    if (!s.contestId || s.contestId >= 100000 || !LIVE.has(s.author.participantType)) continue;
    if (contestIds ? !contestIds.has(s.contestId) : s.creationTimeSeconds * 1000 < since) continue;
    byId.set(s.id, {
      submissionId: s.id,
      contestId: s.contestId,
      userId,
      problemIndex: s.problem.index,
      problemName: s.problem.name.slice(0, 200),
      verdict: s.verdict ?? "TESTING",
      passedTests: s.passedTestCount,
      relativeSec: Math.max(0, s.relativeTimeSeconds),
      at: new Date(s.creationTimeSeconds * 1000),
    });
  }
  const rows = [...byId.values()];
  for (let i = 0; i < rows.length; i += 500) {
    await db
      .insert(liveEvents)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: liveEvents.submissionId,
        set: { verdict: sql`excluded.verdict`, passedTests: sql`excluded.passed_tests` },
      });
  }
}

async function syncRatingHistory(member: Member) {
  const changes = await cf.userRating(member.cfHandle);
  if (!changes.length) return;
  const rows = changes.map((c) => ({
    userId: member.id,
    contestId: c.contestId,
    contestName: c.contestName.slice(0, 200),
    rank: c.rank,
    oldRating: c.oldRating,
    newRating: c.newRating,
    at: new Date(c.ratingUpdateTimeSeconds * 1000),
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(ratingChanges).values(rows.slice(i, i + 500)).onConflictDoNothing();
  }
}

/** Fetch only submissions newer than the last one we processed. */
async function syncNewSubmissions(member: Member) {
  const PAGE = 100;
  const fresh: cf.CfSubmission[] = [];
  const last = member.cfLastSubmissionId ?? 0;
  const auth = memberAuth(member);
  for (let from = 1; from <= 2000; from += PAGE) {
    const page = await cf.userStatus(member.cfHandle, from, PAGE, auth);
    const newer = page.filter((s) => s.id > last);
    fresh.push(...newer);
    if (newer.length < page.length || page.length < PAGE) break;
  }
  await recordSolves(member, fresh, Boolean(auth));
  await recordLiveEvents(member.id, fresh);
  // Submissions still being judged are revisited next time.
  const judged = fresh.filter((s) => s.verdict && s.verdict !== "TESTING");
  const newest = Math.max(last, ...judged.map((s) => s.id));
  const pending = fresh.filter((s) => !s.verdict || s.verdict === "TESTING").map((s) => s.id);
  const safe = pending.length ? Math.min(newest, Math.min(...pending) - 1) : newest;
  await db.update(users).set({ cfLastSubmissionId: safe, cfSyncedAt: new Date() }).where(eq(users.id, member.id));
}

/** Full import right after a handle is verified. */
export async function importMember(userId: string) {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u?.cfHandle || u.testExpiresAt) return;
  const member = u as Member;
  const [info] = await cf.userInfo([member.cfHandle]);
  const applied = await applyInfo(member, info);
  if (applied.conflict) return;
  const freshMember = applied.member;
  const auth = memberAuth(freshMember);
  const all = await cf.userStatus(freshMember.cfHandle, 1, undefined, auth);
  await recordSolves(freshMember, all, Boolean(auth));
  const judged = all.filter((s) => s.verdict && s.verdict !== "TESTING").map((s) => s.id);
  await db
    .update(users)
    .set({ cfLastSubmissionId: judged.length ? Math.max(...judged) : 0, cfSyncedAt: new Date() })
    .where(eq(users.id, freshMember.id));
  await syncRatingHistory(freshMember);
}

async function applyInfo(member: Member, info: cf.CfUser): Promise<{ member: Member; conflict: boolean }> {
  let cfHandle = member.cfHandle;
  let cfHandleLower = member.cfHandleLower;
  const targetLower = info.handle.toLowerCase();

  if (member.cfHandle !== info.handle || member.cfHandleLower !== targetLower) {
    const res = await applyResolvedHandle(member, info.handle);
    if (res.conflict) {
      return { member, conflict: true };
    }
    cfHandle = res.handle;
    cfHandleLower = res.handleLower;
  }

  const cfRating = info.rating ?? null;
  const cfMaxRating = info.maxRating ?? null;
  const cfRank = info.rank ?? null;
  const cfAvatar = info.titlePhoto ?? info.avatar ?? null;
  const cfLastOnlineMs = info.lastOnlineTimeSeconds * 1000;
  const statsChanged =
    member.cfRating !== cfRating ||
    member.cfMaxRating !== cfMaxRating ||
    member.cfRank !== cfRank ||
    member.cfAvatar !== cfAvatar ||
    member.cfLastOnline?.getTime() !== cfLastOnlineMs;

  if (statsChanged) {
    await db
      .update(users)
      .set({
        cfRating,
        cfMaxRating,
        cfRank,
        cfAvatar,
        cfLastOnline: new Date(cfLastOnlineMs),
      })
      .where(and(eq(users.id, member.id), eq(users.cfHandle, cfHandle)));
  }

  return {
    conflict: false,
    member: {
      ...member,
      cfHandle,
      cfHandleLower,
      cfRating,
      cfMaxRating,
      cfRank,
      cfAvatar,
      cfLastOnline: new Date(cfLastOnlineMs),
    },
  };
}

// ---------------------------------------------------------------------------
// Everyone
// ---------------------------------------------------------------------------

/** user.info for many members; preserves positional pairing so renamed handles resolve back to their member. */
async function infoForAll(members: Member[]) {
  const out: { member: Member; info: cf.CfUser }[] = [];
  for (let i = 0; i < members.length; i += 300) {
    let batch = members.slice(i, i + 300);
    for (let tries = 0; batch.length && tries < 10; tries++) {
      try {
        const infos = await cf.userInfo(batch.map((m) => m.cfHandle));
        out.push(...pairBatchUserInfo(batch, infos));
        break;
      } catch (e) {
        const gone = cf.missingHandle(e);
        if (!gone) throw e;
        console.warn(`[sync] Codeforces handle not found (deleted or unresolvable): ${gone}`);
        const next = batch.filter((m) => m.cfHandle.toLowerCase() !== gone.toLowerCase());
        if (next.length === batch.length) throw e;
        batch = next;
      }
    }
  }
  return out;
}

/** Refresh the problemset and finished-contest list, then re-score recent solves that just got a rating. */
export async function syncProblems() {
  const { problems: list } = await cf.problemset();
  const rows = list
    .filter((p) => p.contestId && p.type === "PROGRAMMING")
    .map((p) => ({
      key: cf.problemKey(p),
      contestId: p.contestId!,
      index: p.index,
      name: p.name.slice(0, 200),
      rating: p.rating ?? null,
      tags: p.tags ?? [],
    }));
  for (let i = 0; i < rows.length; i += 1000) {
    await db
      .insert(problems)
      .values(rows.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: problems.key,
        set: { name: sql`excluded.name`, rating: sql`excluded.rating`, tags: sql`excluded.tags` },
        setWhere: sql`${problems.name} is distinct from excluded.name or ${problems.rating} is distinct from excluded.rating or ${problems.tags} is distinct from excluded.tags`,
      });
  }
  // Problems from recent rounds get their rating a day or two after the contest:
  // fill it in on recent solves and re-score them with the solver's current rating.
  await db.execute(sql`
    update solves s
    set problem_rating = p.rating,
        points = least(40, greatest(1, round(10 * power(2, (p.rating - greatest(coalesce(u.cf_rating, 0), 800)) / 300.0))))::int
    from problems p, users u
    where s.problem_key = p.key and u.id = s.user_id
      and s.problem_rating is null and p.rating is not null
      and s.solved_at > now() - interval '60 days'`);
  // Contest start times and lengths (for upsolving and in-round badges).
  // Unrated rounds aren't kept, so no picker (normalProblem) offers their problems. A round members
  // were rated in stays even if its name matches (old rated mirrors like "Bubble Cup 11 [Online Mirror, Div. 1]").
  const ratedIn = db.selectDistinct({ id: ratingChanges.contestId }).from(ratingChanges);
  const rated = new Set((await ratedIn).map((r) => r.id));
  const finished = (await cf.contestList()).filter((c) => c.phase === "FINISHED" && c.startTimeSeconds && (!cf.isUnrated(c.name) || rated.has(c.id)));
  await db.delete(contests).where(and(sql`${contests.name} ~* ${cf.UNRATED_ROUND.source}`, notInArray(contests.id, ratedIn)));
  const contestRows = finished.map((c) => ({
    id: c.id,
    name: c.name.slice(0, 200),
    startsAt: new Date(c.startTimeSeconds! * 1000),
    durationSec: c.durationSeconds,
  }));
  for (let i = 0; i < contestRows.length; i += 1000) {
    await db
      .insert(contests)
      .values(contestRows.slice(i, i + 1000))
      .onConflictDoUpdate({
        target: contests.id,
        set: { name: sql`excluded.name`, startsAt: sql`excluded.starts_at`, durationSec: sql`excluded.duration_sec` },
        setWhere: sql`${contests.name} is distinct from excluded.name or ${contests.startsAt} is distinct from excluded.starts_at or ${contests.durationSec} is distinct from excluded.duration_sec`,
      });
  }
  await setKv("sync:problems", String(Date.now()));
  return rows.length;
}

export type SyncReport = { skipped?: string; members?: number; refreshed?: number; problems?: number; errors?: string[] };

/**
 * The main sync (cron, scheduler, admin "Sync now" and page views). Holds the
 * "sync" lock, stops starting new members after `budgetMs`, and reports what it did.
 */
export async function syncAll({ daily = false, budgetMs = 45_000 } = {}): Promise<SyncReport> {
  if (!(await tryLock("sync"))) return { skipped: "another sync is running" };
  const started = Date.now();
  const errors: string[] = [];
  try {
    const report: SyncReport = {};
    const [{ n: knownContests }] = await db.select({ n: sql<number>`count(*)::int` }).from(contests);
    if (daily || !(await getKv("sync:problems")) || !knownContests) {
      report.problems = await syncProblems();
    }
    if (daily) {
      // Drop expired transient rows (live feed >60 d, unattributed IDE code_runs >31 d, attributed >365 d, old retry caches).
      const now = Date.now();
      await Promise.all([
        db.delete(liveEvents).where(lt(liveEvents.at, new Date(now - LIVE_KEEP_DAYS * 86400_000))),
        db
          .delete(codeRuns)
          .where(
            or(
              and(isNull(codeRuns.source), lt(codeRuns.at, new Date(now - 31 * 86400_000))),
              and(isNotNull(codeRuns.source), lt(codeRuns.at, new Date(now - 365 * 86400_000))),
            ),
          ),
        db
          .delete(kv)
          .where(
            and(
              lt(kv.updatedAt, new Date(now - 86400_000)),
              or(
                like(kv.key, "retry:%"),
                like(kv.key, "form-entry-added-ext:%"),
                and(like(kv.key, "lock:refresh:%"), eq(kv.value, "0")),
              ),
            ),
          ),
      ]);
    }

    const members = (await db.select().from(users).where(and(isNotNull(users.cfHandle), isNull(users.testExpiresAt)))) as Member[];
    report.members = members.length;
    const resolved = await infoForAll(members);

    // Compare against the stored history (not users.cf_rating) so a member skipped
    // by the time budget still gets their new contests on the next run.
    const latest = await db
      .selectDistinctOn([ratingChanges.userId], { userId: ratingChanges.userId, rating: ratingChanges.newRating })
      .from(ratingChanges)
      .orderBy(ratingChanges.userId, sql`${ratingChanges.at} desc`);
    const storedRating = new Map(latest.map((r) => [r.userId, r.rating]));

    const due: { member: Member; ratingChanged: boolean }[] = [];
    const now = Date.now();
    for (const { member, info } of resolved) {
      const lastOnline = info.lastOnlineTimeSeconds * 1000;
      const ratingChanged = (info.rating ?? null) !== (storedRating.get(member.id) ?? null);
      // Codeforces' last-online time can lag by hours (members who stay logged in),
      // so anyone not synced for staleAfter is refreshed regardless; long-inactive
      // members (>7 d offline) are polled every 48 h instead of every 6 h.
      const staleAfter = now - lastOnline > INACTIVE_ONLINE_MS ? INACTIVE_STALE_AFTER_MS : STALE_AFTER_MS;
      const active =
        !member.cfSyncedAt ||
        lastOnline > member.cfSyncedAt.getTime() - 60_000 ||
        now - member.cfSyncedAt.getTime() > staleAfter;
      const applied = await applyInfo(member, info);
      if (applied.conflict) continue;
      if (active || ratingChanged) due.push({ member: applied.member, ratingChanged });
    }

    // Most recently active first, so a tight time budget covers the busiest members.
    due.sort((a, b) => (b.member.cfLastOnline?.getTime() ?? 0) - (a.member.cfLastOnline?.getTime() ?? 0));
    let refreshed = 0;
    const touched: string[] = [];
    for (const { member, ratingChanged } of due) {
      if (Date.now() - started > budgetMs) break;
      try {
        // Never imported (e.g. the import after verification failed): one full fetch is far cheaper than paging.
        if (!member.cfSyncedAt) {
          await importMember(member.id);
          refreshed++;
          touched.push(member.id);
          continue;
        }
        await syncNewSubmissions(member);
        if (ratingChanged) await syncRatingHistory(member);
        refreshed++;
        touched.push(member.id);
      } catch (e) {
        errors.push(`${member.cfHandle}: ${(e as Error).message}`);
      }
    }
    report.refreshed = refreshed;
    // Badges (imported lazily: the badge engine itself reads from this module).
    try {
      const { afterSync } = await import("./badges");
      await afterSync(touched, daily);
    } catch (e) {
      errors.push(`badges: ${(e as Error).message}`);
    }
    if (errors.length) report.errors = errors;
    await setKv("sync:last", String(Date.now()));
    bustTag("sync");
    bustTag("boards");
    bustTag("badges");
    bustTag("ratings");
    return report;
  } finally {
    await unlock("sync");
  }
}

const loadLastSyncMs = cached(
  async () => {
    const v = await getKv("sync:last");
    return v ? Number(v) : null;
  },
  ["arena:last-sync"],
  { revalidate: 30, tags: ["sync"] },
);

/** When the last finished sync ended, or null if it never ran. */
export const lastSyncAt = cache(async () => {
  const ms = await loadLastSyncMs();
  return ms != null ? new Date(ms) : null;
});

/** Called from pages: if data is stale, refresh in the background after responding. */
export async function syncIfStale() {
  const last = await lastSyncAt();
  if (last && Date.now() - last.getTime() < LIGHT_EVERY_MS) return;
  try {
    after(async () => {
      try {
        await syncAll();
      } catch (e) {
        console.error("[sync] background sync failed", e);
      }
    });
  } catch {
    // Outside a Next.js request context — skip background refresh.
  }
}

/**
 * Bring one member up to date right now (used when their profile is opened):
 * profile info, new submissions, and contest history if their rating moved.
 * Skipped if they were synced in the last `maxAgeMs`.
 */
export async function refreshMember(userId: string, maxAgeMs = 5 * 60_000): Promise<boolean> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u?.cfHandle || u.testExpiresAt) return false;
  if (!u.cfSyncedAt) {
    await importMember(u.id); // never imported: one full fetch
    bustTag("sync");
    bustTag("boards");
    bustTag("badges");
    return true;
  }
  if (Date.now() - u.cfSyncedAt.getTime() < maxAgeMs) return false;
  const member = u as Member;
  const [info] = await cf.userInfo([member.cfHandle]);
  const applied = await applyInfo(member, info);
  if (applied.conflict) return false;
  const freshMember = applied.member;
  await syncNewSubmissions(freshMember);
  const [latest] = await db
    .select({ rating: ratingChanges.newRating })
    .from(ratingChanges)
    .where(eq(ratingChanges.userId, userId))
    .orderBy(sql`${ratingChanges.at} desc`)
    .limit(1);
  if ((info.rating ?? null) !== (latest?.rating ?? null)) await syncRatingHistory(freshMember);
  const { afterSync } = await import("./badges");
  await afterSync([userId], false);
  bustTag("sync");
  bustTag("boards");
  bustTag("badges");
  return true;
}

/** Handles already linked to another account (case-insensitive). */
export async function handleTaken(handle: string, exceptUserId: string) {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.cfHandleLower, handle.toLowerCase()), sql`${users.id} <> ${exceptUserId}`));
  return rows.length > 0;
}

