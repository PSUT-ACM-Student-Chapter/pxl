import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import {
  coachAssignments,
  coachBlocks,
  coaches,
  coachFeedback,
  coachGoals,
  coachHints,
  coachings,
  coachNotes,
  coachPool,
  coachRules,
  coachSessions,
  coachSubmissions,
  coachTopics,
  codeFiles,
  dailyProblems,
  dailySolves,
  db,
  duels,
  memberKinds,
  problems,
  problemTries,
  purchases,
  quests,
  ratingChanges,
  semesterHeads,
  semesters,
  solves,
  testReactions,
  trackItems,
  tracks,
  trackStudents,
  trackTrainers,
  traineeNotes,
  trainings,
  userBadges,
  users,
} from "@/db";
import { FAMILIES } from "./badge-catalog";
import { dayKey } from "./scoring";
import {
  buildRatingCurve,
  cfRankForRating,
  FIXTURE_PROBLEMS,
  type FixtureProblem,
  MAX_ACTIVE_TEST_GROUPS,
  mulberry32,
  type TestAccountConfig,
} from "./test-presets";

// ---------------------------------------------------------------------------
// Ephemeral test accounts & sandboxed test-reaction log.
//
// Every test account has `testExpiresAt` (non-null) and `hidden = true`.
// Companion accounts (test coach, test trainees, duel opponent) share the same
// `testGroupId` and `testExpiresAt` so the entire scenario is isolated and
// cleaned up together.
// ---------------------------------------------------------------------------

export type ReactionKind = "discord" | "github" | "admin" | "email" | "training" | "coaching" | "duel" | "sandbox";

export type TestActor = { id: string; testGroupId?: string | null; testExpiresAt?: Date | null };

/** Log an intercepted side effect instead of mutating prod or hitting external APIs. */
export async function recordTestReaction(
  actor: TestActor,
  kind: ReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
) {
  try {
    const groupId = actor.testGroupId ?? actor.id;
    await db.insert(testReactions).values({
      testGroupId: groupId,
      userId: actor.id,
      kind,
      action,
      summary: summary.slice(0, 400),
      payload,
    });
  } catch (e) {
    console.error("[test-accounts] failed to record reaction", e);
  }
}

export async function recentTestReactions(testGroupId: string, limit = 40) {
  return db
    .select()
    .from(testReactions)
    .where(eq(testReactions.testGroupId, testGroupId))
    .orderBy(desc(testReactions.at))
    .limit(limit);
}

export async function clearTestReactions(testGroupId: string) {
  await db.delete(testReactions).where(eq(testReactions.testGroupId, testGroupId));
}

/**
 * Delete one test group (primary + companion accounts, their coaching pairs,
 * sandboxed track items, and reaction log). Explicitly removes `coachings`
 * first because that table uses `onDelete: "set null"` for real archives.
 */
export async function deleteTestGroup(testGroupId: string) {
  const members = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.testGroupId, testGroupId), isNotNull(users.testExpiresAt)));
  const ids = members.map((m) => m.id);

  await db.transaction(async (tx) => {
    if (ids.length) {
      await tx.delete(coachings).where(or(inArray(coachings.coachId, ids), inArray(coachings.traineeId, ids)));
    }
    await tx.delete(trackItems).where(eq(trackItems.testGroupId, testGroupId));
    await tx.delete(testReactions).where(eq(testReactions.testGroupId, testGroupId));
    if (ids.length) {
      await tx.delete(users).where(inArray(users.id, ids));
    }
  });
  return ids.length;
}

/** Delete all expired test accounts (and any companions in their groups). */
export async function purgeExpiredTestAccounts() {
  const expired = await db
    .select({ id: users.id, groupId: users.testGroupId })
    .from(users)
    .where(and(isNotNull(users.testExpiresAt), lte(users.testExpiresAt, new Date())));
  if (!expired.length) return 0;

  const groupIds = [...new Set(expired.map((r) => r.groupId).filter((g): g is string => Boolean(g)))];
  const groupMembers = groupIds.length
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.testGroupId, groupIds), isNotNull(users.testExpiresAt)))
    : [];
  const allIds = [...new Set([...expired.map((r) => r.id), ...groupMembers.map((r) => r.id)])];

  await db.transaction(async (tx) => {
    if (allIds.length) {
      await tx.delete(coachings).where(or(inArray(coachings.coachId, allIds), inArray(coachings.traineeId, allIds)));
    }
    if (groupIds.length) {
      await tx.delete(trackItems).where(inArray(trackItems.testGroupId, groupIds));
      await tx.delete(testReactions).where(inArray(testReactions.testGroupId, groupIds));
    }
    if (allIds.length) {
      await tx.delete(users).where(inArray(users.id, allIds));
    }
  });
  return allIds.length;
}

/** Active primary test accounts (excludes companion users whose email starts with `test+comp-`). */
export async function listActiveTestAccounts() {
  await purgeExpiredTestAccounts();
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      cfHandle: users.cfHandle,
      cfRating: users.cfRating,
      kind: users.kind,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      testExpiresAt: users.testExpiresAt,
      testGroupId: users.testGroupId,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(isNotNull(users.testExpiresAt), sql`${users.email} not like 'test+comp-%'`))
    .orderBy(desc(users.createdAt));
  return rows;
}

// ---------------------------------------------------------------------------
// Seeding helpers
// ---------------------------------------------------------------------------

let subSeq = 0;
/** Negative submission IDs never collide with real Codeforces submission IDs. */
function nextFakeSubId() {
  subSeq = (subSeq + 1) % 900;
  return -(Date.now() * 1000 + subSeq + Math.floor(Math.random() * 90));
}

function shortTag() {
  return crypto.randomBytes(3).toString("hex");
}

async function problemPool(): Promise<FixtureProblem[]> {
  const rows = await db
    .select({
      key: problems.key,
      contestId: problems.contestId,
      index: problems.index,
      name: problems.name,
      rating: problems.rating,
      tags: problems.tags,
    })
    .from(problems)
    .where(isNotNull(problems.rating))
    .limit(250);
  if (rows.length >= 20) {
    return rows.map((r) => ({ ...r, rating: r.rating ?? 1200 }));
  }
  return FIXTURE_PROBLEMS;
}

/**
 * In local dev (empty PGlite), ensure member_kinds, a current semester,
 * default tracks, and starter problems exist so every page works immediately.
 * In production these tables are already populated and untouched.
 */
async function ensureDevBaseline() {
  if (process.env.NODE_ENV === "production") return;

  await db
    .insert(memberKinds)
    .values([
      { slug: "student", label: "Student", builtIn: true },
      { slug: "alumni", label: "Alumni", builtIn: true },
      { slug: "trainer", label: "Trainer", builtIn: true },
    ])
    .onConflictDoNothing();

  const [sem] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
  if (!sem) {
    await db
      .insert(semesters)
      .values({ slug: "dev-semester", name: "Dev Semester", startsAt: new Date(Date.now() - 30 * 86400_000), isCurrent: true })
      .onConflictDoNothing();
  }

  const existingTracks = await db.select({ slug: tracks.slug }).from(tracks);
  if (!existingTracks.length) {
    await db
      .insert(tracks)
      .values([
        { slug: "beginner", name: "Beginner", position: 1, description: "Level 0 fundamentals" },
        { slug: "intermediate", name: "Intermediate", position: 2, description: "Level 1 algorithms & DS" },
        { slug: "skillful", name: "Skillful", position: 3, description: "Level 2 ICPC prep" },
      ])
      .onConflictDoNothing();
  }

  const existingProblems = await db.select({ key: problems.key }).from(problems).limit(1);
  if (!existingProblems.length) {
    await db.insert(problems).values(FIXTURE_PROBLEMS).onConflictDoNothing();
  }
}

async function seedSolvesAndRatings(
  userId: string,
  config: Pick<TestAccountConfig, "cfRating" | "ratingTrend" | "contestCount" | "solveCount" | "solveSpreadDays" | "includeStruggles">,
  pool: FixtureProblem[],
  rand: () => number,
) {
  const now = Date.now();
  const target = config.cfRating ?? 1200;

  // Rating history
  if (config.cfRating != null && config.contestCount > 0) {
    const curve = buildRatingCurve(config.cfRating, config.contestCount, config.ratingTrend, rand);
    const baseContestId = 1900;
    await db
      .insert(ratingChanges)
      .values(
        curve.map((pt, i) => ({
          userId,
          contestId: baseContestId + i * 5,
          contestName: `Codeforces Round #${900 + i} (Div. 2)`,
          rank: Math.max(50, Math.round(3500 - pt.newRating + (rand() - 0.5) * 400)),
          oldRating: pt.oldRating,
          newRating: pt.newRating,
          at: new Date(now - (curve.length - i) * 10 * 86400_000),
        })),
      )
      .onConflictDoNothing();
  }

  // Solves + optional wrong tries
  if (config.solveCount > 0) {
    const picked: FixtureProblem[] = [];
    const seen = new Set<string>();
    const sorted = [...pool].sort((a, b) => Math.abs(a.rating - target) - Math.abs(b.rating - target));
    for (const p of sorted) {
      if (picked.length >= config.solveCount) break;
      if (seen.has(p.key)) continue;
      seen.add(p.key);
      picked.push(p);
    }

    const spreadMs = config.solveSpreadDays * 86400_000;
    const solveRows = picked.map((p, i) => {
      // Spread solves so recent days also have activity (streaks & weekly charts).
      const ageMs = i < Math.min(7, picked.length) ? i * 86400_000 + Math.floor(rand() * 3600_000) : Math.floor(rand() * spreadMs);
      const solvedAt = new Date(now - ageMs);
      return {
        userId,
        problemKey: p.key,
        contestId: p.contestId,
        problemIndex: p.index,
        problemName: p.name,
        problemRating: p.rating,
        tags: p.tags,
        submissionId: nextFakeSubId(),
        solvedAt,
        points: Math.max(10, Math.round((p.rating - 600) / 10)),
        private: false,
        help: i % 9 === 0 ? true : i % 4 === 0 ? false : null,
      };
    });
    if (solveRows.length) {
      await db.insert(solves).values(solveRows).onConflictDoNothing();
    }

    if (config.includeStruggles && solveRows.length >= 3) {
      const struggled = solveRows.slice(0, Math.min(8, Math.ceil(solveRows.length / 4)));
      await db
        .insert(problemTries)
        .values(
          struggled.map((s) => ({
            userId,
            problemKey: s.problemKey,
            wrong: 2 + Math.floor(rand() * 5),
            firstAt: new Date(s.solvedAt.getTime() - 25 * 60_000),
            lastSubmissionId: nextFakeSubId(),
          })),
        )
        .onConflictDoNothing();
    }
  }
}

async function createCompanionUser(
  groupId: string,
  expiresAt: Date,
  label: string,
  rating: number,
  kind: string,
  pool: FixtureProblem[],
  rand: () => number,
) {
  const tag = shortTag();
  const handle = `test_${label.toLowerCase().replace(/[^a-z0-9]/g, "")}_${tag}`;
  const [comp] = await db
    .insert(users)
    .values({
      email: `test+comp-${tag}@test.arena.local`,
      name: `Test ${label}`,
      kind,
      hidden: true,
      batch: 2024,
      cfHandle: handle,
      cfHandleLower: handle.toLowerCase(),
      cfVerifiedAt: new Date(),
      cfRating: rating,
      cfMaxRating: rating + 40,
      cfRank: cfRankForRating(rating),
      cfSyncedAt: new Date(),
      discordId: `999${Date.now().toString().slice(-12)}${Math.floor(rand() * 90 + 10)}`,
      discordLinkedAt: new Date(),
      testExpiresAt: expiresAt,
      testGroupId: groupId,
    })
    .returning();

  await seedSolvesAndRatings(
    comp.id,
    { cfRating: rating, ratingTrend: "rising", contestCount: 4, solveCount: 18, solveSpreadDays: 30, includeStruggles: false },
    pool,
    rand,
  );
  return comp;
}

async function seedCoachingPair(
  coachId: string,
  traineeId: string,
  semesterId: string,
  pool: FixtureProblem[],
) {
  const now = Date.now();
  const [pair] = await db
    .insert(coachings)
    .values({
      coachId,
      traineeId,
      startedSemesterId: semesterId,
      startedAt: new Date(now - 21 * 86400_000),
    })
    .returning();

  const startsOn = dayKey(new Date(now - 7 * 86400_000));
  const endsOn = dayKey(new Date(now + 14 * 86400_000));
  const [block] = await db
    .insert(coachBlocks)
    .values({
      coachingId: pair.id,
      name: "Block 1 · DP & Graphs",
      startsOn,
      endsOn,
    })
    .returning();

  const [t1, t2] = await db
    .insert(coachTopics)
    .values([
      {
        coachingId: pair.id,
        title: "Dynamic Programming on Trees",
        link: "https://cp-algorithms.com/graph/depth-first-search.html",
        note: "Focus on subtree state transitions.",
        status: "learning",
        statusBy: traineeId,
        statusAt: new Date(now - 2 * 86400_000),
        position: 0,
      },
      {
        coachingId: pair.id,
        title: "Binary Search on Answer",
        note: "Verify monotonicity before coding.",
        status: "done",
        statusBy: coachId,
        statusAt: new Date(now - 8 * 86400_000),
        position: 1,
      },
      {
        coachingId: pair.id,
        title: "Shortest Paths (Dijkstra & 0-1 BFS)",
        status: "todo",
        position: 2,
      },
    ])
    .returning();

  const p0 = pool[Math.min(18, pool.length - 1)];
  const p1 = pool[Math.min(22, pool.length - 1)];
  const p2 = pool[Math.min(25, pool.length - 1)];

  const [a1] = await db
    .insert(coachAssignments)
    .values([
      {
        coachingId: pair.id,
        problemKey: p0.key,
        name: p0.name,
        rating: p0.rating,
        tags: p0.tags,
        note: "Try formulating the state before looking at Hint 1.",
        dueAt: new Date(now + 3 * 86400_000),
        blockId: block.id,
        topicId: t1.id,
        startedAt: new Date(now - 40 * 60_000),
      },
      {
        coachingId: pair.id,
        problemKey: p1.key,
        name: p1.name,
        rating: p1.rating,
        tags: p1.tags,
        note: "Overdue warm-up problem.",
        dueAt: new Date(now - 2 * 86400_000),
        blockId: block.id,
        topicId: t2.id,
      },
      {
        coachingId: pair.id,
        problemKey: p2.key,
        name: p2.name,
        rating: p2.rating,
        tags: p2.tags,
        blockId: block.id,
      },
    ])
    .returning();

  await db.insert(coachHints).values([
    { assignmentId: a1.id, position: 1, body: "Define dp[v][0/1] for each node in the subtree.", afterMin: 15 },
    { assignmentId: a1.id, position: 2, body: "Merge children in O(n) using DFS post-order.", afterMin: 20 },
  ]);

  await db.insert(coachGoals).values([
    { coachingId: pair.id, kind: "rating", title: "Reach Specialist (1400+)", target: 1400, dueAt: new Date(now + 20 * 86400_000), blockId: block.id },
    { coachingId: pair.id, kind: "solves", title: "Solve 25 problems this block", target: 25, dueAt: new Date(now + 14 * 86400_000), blockId: block.id },
    { coachingId: pair.id, kind: "custom", title: "Upsolve every Div. 2 C within 48h", blockId: block.id },
  ]);

  await db.insert(coachRules).values([
    { coachingId: pair.id, rule: "stretch", count: 2, offset: 200, days: 7, onSince: new Date(now - 14 * 86400_000) },
    { coachingId: pair.id, rule: "minimum", count: 5, offset: -100, days: 7, onSince: new Date(now - 14 * 86400_000) },
  ]);

  await db.insert(coachNotes).values({
    coachingId: pair.id,
    authorId: coachId,
    body: "Strong implementation speed; needs more practice with edge cases in DP transitions.",
  });

  await db.insert(coachFeedback).values({
    coachingId: pair.id,
    authorId: coachId,
    body: "Great progress on binary search problems this week! Keep writing out invariants before coding.",
  });

  await db.insert(traineeNotes).values([
    {
      userId: traineeId,
      kind: "cheatsheet",
      body: "## Quick Reminders\n- Always check `long long` overflow\n- Sort before two pointers\n- Edge cases: n=1, all equal, negative values",
    },
    {
      userId: traineeId,
      kind: "general",
      body: "Virtual contest reflection: spent 25m debugging off-by-one in B. Write dry-run on paper first.",
    },
  ]).onConflictDoNothing();

  await db
    .insert(coachSubmissions)
    .values([
      {
        submissionId: nextFakeSubId(),
        userId: traineeId,
        contestId: p0.contestId,
        problemKey: p0.key,
        verdict: "WRONG_ANSWER",
        passedTests: 6,
        participantType: "PRACTICE",
        at: new Date(now - 30 * 60_000),
      },
      {
        submissionId: nextFakeSubId(),
        userId: traineeId,
        contestId: p1.contestId,
        problemKey: p1.key,
        verdict: "OK",
        passedTests: 14,
        participantType: "CONTESTANT",
        relativeSec: 1840,
        at: new Date(now - 4 * 86400_000),
      },
    ])
    .onConflictDoNothing();

  await db.insert(coachSessions).values({
    coachingId: pair.id,
    assignmentId: a1.id,
    startedAt: new Date(now - 35 * 60_000),
  }).onConflictDoNothing();

  return pair;
}

/**
 * Create a new ephemeral test account (plus any companion test accounts and
 * customizable seeded data packs) in one isolated test group.
 */
export async function createTestAccount(config: TestAccountConfig) {
  await purgeExpiredTestAccounts();
  await ensureDevBaseline();

  const active = await listActiveTestAccounts();
  if (active.length >= MAX_ACTIVE_TEST_GROUPS) {
    throw new Error(`At most ${MAX_ACTIVE_TEST_GROUPS} active test accounts at once. Delete an old one first.`);
  }

  const groupId = crypto.randomUUID();
  const tag = shortTag();
  const expiresAt = new Date(Date.now() + config.ttlMinutes * 60_000);
  const rand = mulberry32(parseInt(tag, 16) || 1337);

  // Verify member kind exists; fallback to "student".
  const [kindRow] = await db.select({ slug: memberKinds.slug }).from(memberKinds).where(eq(memberKinds.slug, config.kind));
  const kind = kindRow?.slug ?? "student";

  const handle = config.cfVerified ? `test_${tag}` : null;
  const displayName = config.name.trim() || `Test ${kind[0].toUpperCase()}${kind.slice(1)} (${tag})`;

  const [primary] = await db
    .insert(users)
    .values({
      email: `test+${tag}@test.arena.local`,
      name: displayName,
      kind,
      isAdmin: config.isAdmin,
      isDeveloper: config.isDeveloper,
      batch: config.batch,
      hidden: true,
      cfHandle: handle,
      cfHandleLower: handle ? handle.toLowerCase() : null,
      cfVerifiedAt: handle ? new Date() : null,
      cfRating: config.cfRating,
      cfMaxRating: config.cfRating != null ? config.cfRating + 50 : null,
      cfRank: cfRankForRating(config.cfRating),
      cfSyncedAt: handle ? new Date() : null,
      discordId: config.discordLinked ? `998${Date.now().toString().slice(-12)}${Math.floor(rand() * 90 + 10)}` : null,
      discordLinkedAt: config.discordLinked ? new Date() : null,
      questCombo: config.questCombo,
      duelRating: 1200 + config.duelCount * 22,
      duelWins: Math.ceil(config.duelCount * 0.6),
      duelLosses: Math.floor(config.duelCount * 0.4),
      equipped: config.seedShop ? { frame: "frame-neon" } : {},
      badgesCheckedAt: new Date(),
      testExpiresAt: expiresAt,
      testGroupId: groupId,
    })
    .returning();

  const pool = await problemPool();

  // 1. CF solves, wrong tries, rating history
  if (config.cfVerified) {
    await seedSolvesAndRatings(primary.id, config, pool, rand);
  }

  // 2. GIT GUD quests, Daily Gud, Badges & Shop
  if (config.cfVerified && (config.solvedQuests > 0 || config.activeQuest)) {
    const now = Date.now();
    const solvedRows = Array.from({ length: config.solvedQuests }, (_, i) => {
      const p = pool[(i * 2) % pool.length];
      const endedAt = new Date(now - (i + 1) * 18 * 3600_000);
      return {
        userId: primary.id,
        status: "solved" as const,
        chosenRating: p.rating,
        problemKey: p.key,
        problemName: p.name,
        problemRating: p.rating,
        tags: p.tags,
        ratingAtRoll: config.cfRating ?? 1200,
        rolledAt: new Date(endedAt.getTime() - 25 * 60_000),
        rerolls: 0,
        comboBefore: Math.min(i, 5),
        solvedAt: endedAt,
        submissionId: nextFakeSubId(),
        gp: 120 + i * 15,
        endedAt,
      };
    });
    if (solvedRows.length) await db.insert(quests).values(solvedRows);

    if (config.activeQuest) {
      const p = pool[Math.min(pool.length - 1, config.solvedQuests + 5)];
      await db.insert(quests).values({
        userId: primary.id,
        status: "active",
        chosenRating: p.rating,
        problemKey: p.key,
        problemName: p.name,
        problemRating: p.rating,
        tags: p.tags,
        ratingAtRoll: config.cfRating ?? 1200,
        comboBefore: config.questCombo,
      });
    }
  }

  if (config.cfVerified && config.dailyStreak > 0) {
    const now = Date.now();
    const rows: { day: string; tier: number; userId: string; solvedAt: Date; seconds: number }[] = [];
    for (let d = 0; d < config.dailyStreak; d++) {
      const dt = new Date(now - d * 86400_000);
      const day = dayKey(dt);
      // Ensure a daily problem row exists in dev so /daily looks populated.
      if (process.env.NODE_ENV !== "production" && d === 0) {
        const tiers = [800, 1200, 1600, 2000];
        await db
          .insert(dailyProblems)
          .values(
            tiers.map((tier, idx) => {
              const p = pool.find((x) => x.rating === tier) ?? pool[idx % pool.length];
              return { day, tier, problemKey: p.key, problemName: p.name, problemRating: p.rating };
            }),
          )
          .onConflictDoNothing();
      }
      rows.push({ day, tier: 1200, userId: primary.id, solvedAt: dt, seconds: 600 + d * 180 });
    }
    await db.insert(dailySolves).values(rows).onConflictDoNothing();
  }

  if (config.cfVerified && config.seedBadges) {
    const pickBadges = FAMILIES.filter((f) => !f.hidden && !f.retired && f.tiers.length > 0).slice(0, 6);
    if (pickBadges.length) {
      await db
        .insert(userBadges)
        .values(
          pickBadges.map((f, i) => ({
            userId: primary.id,
            badgeId: `${f.id}:0`,
            announced: false,
            earnedAt: new Date(Date.now() - (i + 1) * 86400_000),
          })),
        )
        .onConflictDoNothing();
      await db
        .update(users)
        .set({ showcase: pickBadges.slice(0, 3).map((f) => `${f.id}:0`) })
        .where(eq(users.id, primary.id));
    }
  }

  if (config.cfVerified && config.seedShop) {
    await db
      .insert(purchases)
      .values([
        { userId: primary.id, itemId: "frame-bronze", price: 100 },
        { userId: primary.id, itemId: "frame-neon", price: 300 },
      ])
      .onConflictDoNothing();
  }

  // 3. Training roles & sandboxed lectures (isolated by testGroupId)
  const [currentSem] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
  const availableTracks = await db.select({ slug: tracks.slug }).from(tracks);
  const validSlugs = new Set(availableTracks.map((t) => t.slug));
  const chosenTracks = config.trackSlugs.filter((s) => validSlugs.has(s));
  const effectiveTracks = chosenTracks.length ? chosenTracks : availableTracks.slice(0, 1).map((t) => t.slug);

  if (currentSem) {
    if (config.trainingRole === "head") {
      await db.insert(semesterHeads).values({ semesterId: currentSem.id, userId: primary.id }).onConflictDoNothing();
    } else if (config.trainingRole === "trainer") {
      for (const slug of effectiveTracks) {
        await db.insert(trackTrainers).values({ semesterId: currentSem.id, trackSlug: slug, userId: primary.id }).onConflictDoNothing();
      }
    } else if (config.trainingRole === "student") {
      for (const slug of effectiveTracks) {
        await db.insert(trackStudents).values({ semesterId: currentSem.id, trackSlug: slug, userId: primary.id }).onConflictDoNothing();
      }
    }

    if (config.lectureCount > 0 && effectiveTracks.length) {
      const now = Date.now();
      const samples: { kind: "lecture" | "resource" | "announcement"; title: string; body: string; offsetDays: number | null; pinned: boolean }[] = [
        { kind: "lecture", title: "[TEST] Dynamic Programming Fundamentals", body: "Intro to states, transitions, and memoization.", offsetDays: 2, pinned: false },
        { kind: "lecture", title: "[TEST] Graph Traversal (BFS & DFS)", body: "Connected components, shortest paths on unweighted graphs.", offsetDays: -3, pinned: false },
        { kind: "resource", title: "[TEST] Practice Sheet · Binary Search & Two Pointers", body: "Curated 12-problem practice sheet with hints.", offsetDays: null, pinned: true },
        { kind: "announcement", title: "[TEST] Mock Contest This Thursday", body: "2-hour Div. 3 simulation in Lab 4. Bring your laptop!", offsetDays: null, pinned: true },
        { kind: "lecture", title: "[TEST] Segment Trees & Lazy Propagation", body: "Range queries and updates in O(log n).", offsetDays: 5, pinned: false },
        { kind: "lecture", title: "[TEST] Number Theory Essentials", body: "Primes, sieve, modular inverse, and fast exponentiation.", offsetDays: -9, pinned: false },
        { kind: "resource", title: "[TEST] C++ STL Cheat Sheet", body: "Quick reference for map, set, priority_queue, and custom comparators.", offsetDays: null, pinned: false },
        { kind: "announcement", title: "[TEST] Office Hours Schedule", body: "Trainers are available Sunday & Tuesday 14:00–16:00.", offsetDays: null, pinned: false },
      ];
      await db.insert(trackItems).values(
        samples.slice(0, config.lectureCount).map((s, i) => ({
          semesterId: currentSem.id,
          trackSlug: effectiveTracks[i % effectiveTracks.length],
          kind: s.kind,
          title: s.title,
          body: s.body,
          links: [{ label: "Slides", url: "https://psutacm.com" }],
          happensAt: s.offsetDays != null ? new Date(now + s.offsetDays * 86400_000) : null,
          pinned: s.pinned,
          authorId: primary.id,
          testGroupId: groupId,
        })),
      );
    }
  }

  // 4. Coaching (only paired with companion test accounts)
  if (config.cfVerified && config.coachingRole !== "none") {
    if (config.coachingRole === "pool") {
      await db.insert(coachPool).values({ userId: primary.id, note: "Looking to reach Specialist this semester!" }).onConflictDoNothing();
    } else if (config.coachingRole === "pending-coach") {
      await db.insert(coaches).values({ userId: primary.id, capacity: 3, bio: "Happy to help with DP & Graphs." }).onConflictDoNothing();
    } else if (config.coachingRole === "trainee" && currentSem) {
      const compCoach = await createCompanionUser(groupId, expiresAt, "Coach", 1950, "trainer", pool, rand);
      await db.insert(coaches).values({ userId: compCoach.id, capacity: 3, approvedAt: new Date(), bio: "Sandbox companion coach." }).onConflictDoNothing();
      if (config.seedCoachingWorkspace) {
        await seedCoachingPair(compCoach.id, primary.id, currentSem.id, pool);
      } else {
        await db.insert(coachings).values({ coachId: compCoach.id, traineeId: primary.id, startedSemesterId: currentSem.id });
      }
    } else if (config.coachingRole === "coach" && currentSem) {
      await db.insert(coaches).values({ userId: primary.id, capacity: 4, approvedAt: new Date(), bio: "Test coach account." }).onConflictDoNothing();
      const tA = await createCompanionUser(groupId, expiresAt, "Trainee A", 1250, "student", pool, rand);
      const tB = await createCompanionUser(groupId, expiresAt, "Trainee B", 1420, "student", pool, rand);
      if (config.seedCoachingWorkspace) {
        await seedCoachingPair(primary.id, tA.id, currentSem.id, pool);
        await seedCoachingPair(primary.id, tB.id, currentSem.id, pool);
      } else {
        await db.insert(coachings).values([
          { coachId: primary.id, traineeId: tA.id, startedSemesterId: currentSem.id },
          { coachId: primary.id, traineeId: tB.id, startedSemesterId: currentSem.id },
        ]);
      }
    }
  }

  // 5. Duels, Adaptive Ladder & IDE files
  if (config.cfVerified && (config.duelCount > 0 || config.activeDuel)) {
    const opp = await createCompanionUser(groupId, expiresAt, "Rival", (config.cfRating ?? 1400) - 50, "student", pool, rand);
    const now = Date.now();
    for (let i = 0; i < config.duelCount; i++) {
      const p = pool[(i + 10) % pool.length];
      const won = i % 2 === 0;
      const start = new Date(now - (i + 1) * 2 * 86400_000);
      await db.insert(duels).values({
        challengerId: primary.id,
        opponentId: opp.id,
        status: "finished",
        targetRating: p.rating,
        durationMin: 30,
        rated: true,
        problemKey: p.key,
        problemName: p.name,
        problemRating: p.rating,
        startsAt: start,
        endsAt: new Date(start.getTime() + 30 * 60_000),
        challengerSolvedAt: won ? new Date(start.getTime() + 12 * 60_000) : null,
        opponentSolvedAt: !won ? new Date(start.getTime() + 15 * 60_000) : null,
        winnerId: won ? primary.id : opp.id,
        challengerDelta: won ? 18 : -14,
        opponentDelta: won ? -18 : 14,
        finishedAt: new Date(start.getTime() + 16 * 60_000),
      });
    }
    if (config.activeDuel) {
      const p = pool[Math.min(14, pool.length - 1)];
      const start = new Date(now - 5 * 60_000);
      await db.insert(duels).values({
        challengerId: primary.id,
        opponentId: opp.id,
        status: "active",
        targetRating: p.rating,
        durationMin: 45,
        rated: true,
        problemKey: p.key,
        problemName: p.name,
        problemRating: p.rating,
        startsAt: start,
        endsAt: new Date(start.getTime() + 45 * 60_000),
      });
    }
  }

  if (config.cfVerified && config.ladderRun) {
    const p = pool[Math.min(12, pool.length - 1)];
    await db.insert(trainings).values({
      userId: primary.id,
      mode: "survival",
      active: true,
      score: 4,
      lives: 2,
      rating: p.rating,
      peakRating: p.rating + 100,
      problemKey: p.key,
      problemName: p.name,
      seen: [p.key],
    });
  }

  if (config.ideFileCount > 0) {
    const samples = [
      {
        title: "Watermelon (4A)",
        language: "cpp" as const,
        code: `#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n  int w; cin >> w;\n  cout << (w > 2 && w % 2 == 0 ? "YES" : "NO") << "\\n";\n}\n`,
        stdin: "8\n",
        tests: [{ input: "8\n", expected: "YES\n" }, { input: "2\n", expected: "NO\n" }],
        problemKey: "4-A",
      },
      {
        title: "Fast Power Template",
        language: "python" as const,
        code: `MOD = 10**9 + 7\ndef modpow(a, b):\n    return pow(a, b, MOD)\n\na, b = map(int, input().split())\nprint(modpow(a, b))\n`,
        stdin: "2 10\n",
        tests: [{ input: "2 10\n", expected: "1024\n" }],
        problemKey: null,
      },
      {
        title: "BFS Grid Scratchpad",
        language: "cpp" as const,
        code: `#include <bits/stdc++.h>\nusing namespace std;\nint main() {\n  cout << "Ready to test!\\n";\n}\n`,
        stdin: "",
        tests: [],
        problemKey: null,
      },
    ];
    await db.insert(codeFiles).values(samples.slice(0, config.ideFileCount).map((s) => ({ userId: primary.id, ...s })));
  }

  await recordTestReaction(
    primary,
    "sandbox",
    "test.created",
    `Created ephemeral ${kind} account "${displayName}" (${config.ttlMinutes}m TTL)`,
    {
      isAdmin: config.isAdmin,
      isDeveloper: config.isDeveloper,
      cfRating: config.cfRating,
      solves: config.solveCount,
      lectures: config.lectureCount,
      coachingRole: config.coachingRole,
    },
  );

  return primary;
}

// ---------------------------------------------------------------------------
// Live Test Controls (mutate the active test account without recreating it)
// ---------------------------------------------------------------------------

export type LiveMutation =
  | "add-solves"
  | "bump-rating"
  | "drop-rating"
  | "add-gp"
  | "add-lecture"
  | "add-assignment"
  | "toggle-admin"
  | "toggle-cf"
  | "extend-ttl";

export async function mutateTestAccount(
  user: { id: string; testGroupId: string | null; testExpiresAt: Date | null; cfHandle: string | null; cfRating: number | null; isAdmin: boolean },
  mutation: LiveMutation,
): Promise<string> {
  if (!user.testExpiresAt) throw new Error("Only available for test accounts.");
  const groupId = user.testGroupId ?? user.id;
  const pool = await problemPool();

  if (mutation === "add-solves") {
    const existing = await db.select({ k: solves.problemKey }).from(solves).where(eq(solves.userId, user.id));
    const have = new Set(existing.map((e) => e.k));
    const fresh = pool.filter((p) => !have.has(p.key)).slice(0, 5);
    const now = Date.now();
    if (fresh.length) {
      await db.insert(solves).values(
        fresh.map((p, i) => ({
          userId: user.id,
          problemKey: p.key,
          contestId: p.contestId,
          problemIndex: p.index,
          problemName: p.name,
          problemRating: p.rating,
          tags: p.tags,
          submissionId: nextFakeSubId(),
          solvedAt: new Date(now - i * 15 * 60_000),
          points: 80,
        })),
      );
    }
    await recordTestReaction(user, "sandbox", "mutate.add-solves", `Injected ${fresh.length} fresh solves today`);
    return `Added ${fresh.length} solves today.`;
  }

  if (mutation === "bump-rating" || mutation === "drop-rating") {
    const delta = mutation === "bump-rating" ? 120 : -100;
    const oldRating = user.cfRating ?? 1200;
    const newRating = Math.max(700, oldRating + delta);
    await db
      .update(users)
      .set({ cfRating: newRating, cfMaxRating: Math.max(newRating, oldRating), cfRank: cfRankForRating(newRating) })
      .where(eq(users.id, user.id));
    await db
      .insert(ratingChanges)
      .values({
        userId: user.id,
        contestId: 2500 + Math.floor(Math.random() * 400),
        contestName: `Codeforces Sandbox Round (${delta > 0 ? "+" : ""}${delta})`,
        rank: delta > 0 ? 410 : 2800,
        oldRating,
        newRating,
        at: new Date(),
      })
      .onConflictDoNothing();
    await recordTestReaction(user, "sandbox", `mutate.${mutation}`, `Simulated contest rating change: ${oldRating} → ${newRating}`);
    return `Rating updated: ${oldRating} → ${newRating}.`;
  }

  if (mutation === "add-gp") {
    const p = pool[Math.floor(Math.random() * pool.length)];
    await db.insert(quests).values({
      userId: user.id,
      status: "solved",
      chosenRating: p.rating,
      problemKey: p.key,
      problemName: p.name,
      problemRating: p.rating,
      tags: p.tags,
      ratingAtRoll: user.cfRating ?? 1200,
      solvedAt: new Date(),
      submissionId: nextFakeSubId(),
      gp: 500,
      endedAt: new Date(),
    });
    await recordTestReaction(user, "sandbox", "mutate.add-gp", "Added +500 GP via simulated GIT GUD solve");
    return "Added +500 GP.";
  }

  if (mutation === "add-lecture") {
    const [sem] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
    const [tr] = await db.select({ slug: tracks.slug, name: tracks.name }).from(tracks).limit(1);
    if (!sem || !tr) return "No semester or track exists yet.";
    const title = `[TEST] Live Lecture #${Math.floor(Math.random() * 90 + 10)}`;
    await db.insert(trackItems).values({
      semesterId: sem.id,
      trackSlug: tr.slug,
      kind: "lecture",
      title,
      body: "Injected from Test Controls. Only visible to this test account group.",
      links: [{ label: "Slides", url: "https://psutacm.com" }],
      happensAt: new Date(Date.now() + 24 * 3600_000),
      authorId: user.id,
      testGroupId: groupId,
    });
    await recordTestReaction(user, "discord", "discord.postLecture", `Simulated Discord lecture post for "${title}" in ${tr.name}`);
    return `Added sandboxed lecture in ${tr.name}.`;
  }

  if (mutation === "add-assignment") {
    const [pair] = await db
      .select({ id: coachings.id })
      .from(coachings)
      .where(or(eq(coachings.coachId, user.id), eq(coachings.traineeId, user.id)))
      .limit(1);
    if (!pair) return "No active coaching pair on this test account.";
    const p = pool[Math.floor(Math.random() * pool.length)];
    await db.insert(coachAssignments).values({
      coachingId: pair.id,
      problemKey: p.key,
      name: p.name,
      rating: p.rating,
      tags: p.tags,
      note: "Added via Test Controls.",
      dueAt: new Date(Date.now() + 3 * 86400_000),
    });
    await recordTestReaction(user, "coaching", "mutate.add-assignment", `Assigned ${p.name} (${p.key}) to coaching pair`);
    return `Assigned ${p.name} to coaching pair.`;
  }

  if (mutation === "toggle-admin") {
    const next = !user.isAdmin;
    await db.update(users).set({ isAdmin: next }).where(eq(users.id, user.id));
    await recordTestReaction(user, "sandbox", "mutate.toggle-admin", `Switched test account admin flag to ${next}`);
    return next ? "Enabled sandboxed admin view." : "Disabled admin view.";
  }

  if (mutation === "toggle-cf") {
    if (user.cfHandle) {
      await db.update(users).set({ cfHandle: null, cfHandleLower: null, cfVerifiedAt: null }).where(eq(users.id, user.id));
      await recordTestReaction(user, "sandbox", "mutate.toggle-cf", "Unlinked test CF handle (onboarding view)");
      return "Unlinked CF handle.";
    }
    const handle = `test_${shortTag()}`;
    await db
      .update(users)
      .set({ cfHandle: handle, cfHandleLower: handle, cfVerifiedAt: new Date(), cfRating: user.cfRating ?? 1400, cfRank: cfRankForRating(user.cfRating ?? 1400) })
      .where(eq(users.id, user.id));
    await recordTestReaction(user, "sandbox", "mutate.toggle-cf", `Linked test CF handle ${handle}`);
    return `Linked handle ${handle}.`;
  }

  // extend-ttl
  const maxExpiry = Date.now() + 24 * 3600_000;
  const nextExpiry = new Date(Math.min(maxExpiry, user.testExpiresAt.getTime() + 3600_000));
  await db.update(users).set({ testExpiresAt: nextExpiry }).where(eq(users.testGroupId, groupId));
  await recordTestReaction(user, "sandbox", "mutate.extend-ttl", "Extended test account TTL by +1 hour");
  return "Extended TTL by 1 hour.";
}
