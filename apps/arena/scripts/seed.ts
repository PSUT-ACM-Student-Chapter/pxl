/**
 * Local development seed script for PXL Arena.
 *
 * Usage:
 *   npm run db:seed            # idempotent: inserts demo data if not already present
 *   npm run db:seed -- --reset # wipes previously seeded @seed.local data and re-seeds
 *
 * Safety: refuses to run unless DATABASE_URL points to localhost / 127.0.0.1 / ::1
 * and NODE_ENV !== "production".
 */
import fs from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/db/schema";
import { dayKey, solvePoints } from "../src/lib/scoring";
import {
  buildRatingCurve,
  cfRankForRating,
  FIXTURE_PROBLEMS,
  mulberry32,
  type RatingTrend,
} from "../src/lib/test-presets";

const DEFAULT_LOCAL_DB = "postgres://postgres:postgres@localhost:5434/postgres";

function loadDotEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

function assertLocalDatabaseUrl(url: string) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed when NODE_ENV=production.");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid DATABASE_URL: ${url}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "::1") {
    throw new Error(
      `Refusing to seed non-local database host "${host}". Point DATABASE_URL at local PGlite (localhost:5434).`,
    );
  }
}

type SeedMember = {
  email: string;
  name: string;
  handle: string;
  kind: string;
  batch: number | null;
  rating: number;
  trend: RatingTrend;
  isAdmin?: boolean;
  isDeveloper?: boolean;
  isCommittee?: boolean;
  solveCount: number;
  duelRating: number;
  duelWins: number;
  duelLosses: number;
  questCombo: number;
};

const SEED_MEMBERS: SeedMember[] = [
  {
    email: "admin@seed.local",
    name: "Local Admin",
    handle: "pxl_admin",
    kind: "student",
    batch: 2023,
    rating: 1720,
    trend: "rising",
    isAdmin: true,
    isDeveloper: true,
    isCommittee: true,
    solveCount: 28,
    duelRating: 1310,
    duelWins: 5,
    duelLosses: 2,
    questCombo: 3,
  },
  {
    email: "trainer@seed.local",
    name: "Tariq Trainer",
    handle: "pxl_trainer",
    kind: "trainer",
    batch: 2022,
    rating: 2040,
    trend: "rising",
    isCommittee: true,
    solveCount: 34,
    duelRating: 1420,
    duelWins: 8,
    duelLosses: 1,
    questCombo: 4,
  },
  {
    email: "sara@seed.local",
    name: "Sara Al-Mansour",
    handle: "sara_cp",
    kind: "student",
    batch: 2024,
    rating: 1510,
    trend: "rising",
    solveCount: 24,
    duelRating: 1265,
    duelWins: 4,
    duelLosses: 3,
    questCombo: 2,
  },
  {
    email: "omar@seed.local",
    name: "Omar Haddad",
    handle: "omar_h",
    kind: "student",
    batch: 2024,
    rating: 1320,
    trend: "volatile",
    solveCount: 18,
    duelRating: 1185,
    duelWins: 2,
    duelLosses: 4,
    questCombo: 1,
  },
  {
    email: "lina@seed.local",
    name: "Lina Khoury",
    handle: "lina_k",
    kind: "student",
    batch: 2025,
    rating: 1080,
    trend: "rising",
    solveCount: 12,
    duelRating: 1210,
    duelWins: 2,
    duelLosses: 2,
    questCombo: 1,
  },
  {
    email: "zaid@seed.local",
    name: "Zaid Nassar",
    handle: "zaid_n",
    kind: "student",
    batch: 2025,
    rating: 920,
    trend: "flat",
    solveCount: 8,
    duelRating: 1160,
    duelWins: 1,
    duelLosses: 3,
    questCombo: 0,
  },
];

const SEED_HIIT_SLUG = "seed-hiit-2026";
const SEED_TOURNAMENT_TITLE = "Seed Knockout Cup";
const SEED_PUBLIC_FORM_SLUG = "seed-public-feedback";
const SEED_LECTURE_TITLES = [
  "Seed Lecture 1: Binary Search & Monotonicity",
  "Seed Lecture 2: Prefix Sums & Two Pointers",
  "Seed Lecture 3: Shortest Paths & Dijkstra",
];

async function main() {
  loadDotEnvLocal();
  const url = process.env.DATABASE_URL || DEFAULT_LOCAL_DB;
  assertLocalDatabaseUrl(url);

  const reset = process.argv.includes("--reset");
  const client = postgres(url, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    const seedEmails = SEED_MEMBERS.map((m) => m.email);

    if (reset) {
      console.log("[seed] --reset: removing previous seeded records...");
      await db.delete(schema.teams).where(inArray(schema.teams.slug, ["psut-dragons", "secret-bitmasks", "amman-graphs"]));
      await db.delete(schema.forms).where(eq(schema.forms.slug, SEED_PUBLIC_FORM_SLUG));
      await db.delete(schema.hiitEditions).where(eq(schema.hiitEditions.slug, SEED_HIIT_SLUG));
      await db.delete(schema.tournaments).where(eq(schema.tournaments.title, SEED_TOURNAMENT_TITLE));
      await db.delete(schema.trackItems).where(inArray(schema.trackItems.title, SEED_LECTURE_TITLES));
      await db.delete(schema.users).where(inArray(schema.users.email, seedEmails));
    }

    // 1. Ensure fixture problems exist in `problems`.
    await db
      .insert(schema.problems)
      .values(
        FIXTURE_PROBLEMS.map((p) => ({
          key: p.key,
          contestId: p.contestId,
          index: p.index,
          name: p.name,
          rating: p.rating,
          tags: p.tags,
        })),
      )
      .onConflictDoNothing();

    // 2. Ensure `member_kinds` has student & trainer (migrations seed these, but guard anyway).
    await db
      .insert(schema.memberKinds)
      .values([
        { slug: "student", label: "Student", builtIn: true },
        { slug: "trainer", label: "Trainer", builtIn: true },
      ])
      .onConflictDoNothing();

    // 3. Upsert seeded members.
    const now = new Date();
    const userByEmail = new Map<string, string>();

    for (const m of SEED_MEMBERS) {
      const existing = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, m.email))
        .limit(1);

      if (existing[0]) {
        userByEmail.set(m.email, existing[0].id);
        continue;
      }

      const [inserted] = await db
        .insert(schema.users)
        .values({
          email: m.email,
          name: m.name,
          kind: m.kind,
          batch: m.batch,
          isAdmin: Boolean(m.isAdmin),
          isDeveloper: Boolean(m.isDeveloper),
          isCommittee: Boolean(m.isCommittee),
          cfHandle: m.handle,
          cfHandleLower: m.handle.toLowerCase(),
          cfVerifiedAt: new Date(now.getTime() - 45 * 86_400_000),
          cfRating: m.rating,
          cfMaxRating: m.rating + 60,
          cfRank: cfRankForRating(m.rating),
          cfLastOnline: now,
          cfSyncedAt: now,
          duelRating: m.duelRating,
          duelWins: m.duelWins,
          duelLosses: m.duelLosses,
          questCombo: m.questCombo,
          lastSolvedAt: new Date(now.getTime() - 3 * 3_600_000),
        })
        .returning({ id: schema.users.id });
      userByEmail.set(m.email, inserted.id);
    }

    // Allowlist @seed.local demo accounts so DEV_LOGIN=1 can sign in as any of them
    // without failing the @std.psut.edu.jo domain check in admit().
    await db
      .insert(schema.allowlist)
      .values(
        SEED_MEMBERS.map((m) => ({
          email: m.email,
          kind: m.kind,
          note: "Local dev seed account",
        })),
      )
      .onConflictDoNothing();

    const adminId = userByEmail.get("admin@seed.local")!;
    const trainerId = userByEmail.get("trainer@seed.local")!;
    const saraId = userByEmail.get("sara@seed.local")!;
    const omarId = userByEmail.get("omar@seed.local")!;
    const linaId = userByEmail.get("lina@seed.local")!;
    const zaidId = userByEmail.get("zaid@seed.local")!;

    // 4. Solves, rating changes, and badges per member.
    const rand = mulberry32(20261202);
    let subId = 900_000_000;

    for (const m of SEED_MEMBERS) {
      const userId = userByEmail.get(m.email)!;

      // Pick deterministic subset of fixture problems around the member's rating.
      const pool = [...FIXTURE_PROBLEMS].sort(
        (a, b) => Math.abs(a.rating - m.rating) - Math.abs(b.rating - m.rating),
      );
      const picked = pool.slice(0, Math.min(m.solveCount, pool.length));

      const solveRows = picked.map((p, idx) => {
        const daysAgo = Math.floor((idx / Math.max(1, picked.length)) * 28);
        const solvedAt = new Date(now.getTime() - daysAgo * 86_400_000 - Math.floor(rand() * 36_000_000));
        return {
          userId,
          problemKey: p.key,
          contestId: p.contestId,
          problemIndex: p.index,
          problemName: p.name,
          problemRating: p.rating,
          tags: p.tags,
          submissionId: ++subId,
          solvedAt,
          points: solvePoints(p.rating, m.rating),
        };
      });
      if (solveRows.length) {
        await db.insert(schema.solves).values(solveRows).onConflictDoNothing();
      }

      // Rating curve (6 contests).
      const curve = buildRatingCurve(m.rating, 6, m.trend, rand);
      const rcRows = curve.map((c, idx) => ({
        userId,
        contestId: 1980 + idx * 5,
        contestName: `Codeforces Round ${950 + idx} (Div. 2)`,
        rank: 450 + Math.floor(rand() * 1800),
        oldRating: c.oldRating,
        newRating: c.newRating,
        at: new Date(now.getTime() - (6 - idx) * 14 * 86_400_000),
      }));
      if (rcRows.length) {
        await db.insert(schema.ratingChanges).values(rcRows).onConflictDoNothing();
      }

      // A few automatic badges.
      await db
        .insert(schema.userBadges)
        .values([
          { userId, badgeId: "solves:0", announced: true, earnedAt: new Date(now.getTime() - 20 * 86_400_000) },
          { userId, badgeId: "streak:0", announced: true, earnedAt: new Date(now.getTime() - 10 * 86_400_000) },
        ])
        .onConflictDoNothing();
    }

    // 5. Quests (GIT GUD): solved history + active quest for admin & sara.
    const existingAdminQuests = await db
      .select({ id: schema.quests.id })
      .from(schema.quests)
      .where(eq(schema.quests.userId, adminId))
      .limit(1);

    if (!existingAdminQuests.length) {
      const qProblems = FIXTURE_PROBLEMS.filter((p) => p.rating >= 1400 && p.rating <= 1800);
      await db.insert(schema.quests).values([
        {
          userId: adminId,
          status: "solved",
          chosenRating: 1600,
          problemKey: qProblems[0].key,
          problemName: qProblems[0].name,
          problemRating: qProblems[0].rating,
          tags: qProblems[0].tags,
          ratingAtRoll: 1700,
          rolledAt: new Date(now.getTime() - 4 * 86_400_000),
          solvedAt: new Date(now.getTime() - 4 * 86_400_000 + 25 * 60_000),
          endedAt: new Date(now.getTime() - 4 * 86_400_000 + 25 * 60_000),
          submissionId: ++subId,
          gp: 36,
          comboBefore: 1,
        },
        {
          userId: adminId,
          status: "active",
          chosenRating: 1700,
          problemKey: qProblems[1].key,
          problemName: qProblems[1].name,
          problemRating: qProblems[1].rating,
          tags: qProblems[1].tags,
          ratingAtRoll: 1720,
          rolledAt: new Date(now.getTime() - 2 * 3_600_000),
          comboBefore: 3,
        },
        {
          userId: saraId,
          status: "solved",
          chosenRating: 1500,
          problemKey: qProblems[2].key,
          problemName: qProblems[2].name,
          problemRating: qProblems[2].rating,
          tags: qProblems[2].tags,
          ratingAtRoll: 1490,
          rolledAt: new Date(now.getTime() - 2 * 86_400_000),
          solvedAt: new Date(now.getTime() - 2 * 86_400_000 + 40 * 60_000),
          endedAt: new Date(now.getTime() - 2 * 86_400_000 + 40 * 60_000),
          submissionId: ++subId,
          gp: 28,
          comboBefore: 1,
        },
      ]);
    }

    // 6. Daily Gud for today & yesterday (Amman time).
    const tiers = [800, 1200, 1600, 2000] as const;
    const today = dayKey(now);
    const yesterday = dayKey(new Date(now.getTime() - 86_400_000));
    for (const [dayIdx, day] of [yesterday, today].entries()) {
      for (const tier of tiers) {
        const candidates = FIXTURE_PROBLEMS.filter((p) => p.rating === tier);
        const prob = candidates[dayIdx % candidates.length] ?? FIXTURE_PROBLEMS[0];
        await db
          .insert(schema.dailyProblems)
          .values({
            day,
            tier,
            problemKey: prob.key,
            problemName: prob.name,
            problemRating: prob.rating,
          })
          .onConflictDoNothing();
      }
    }
    await db
      .insert(schema.dailySolves)
      .values([
        { day: today, tier: 800, userId: saraId, solvedAt: new Date(now.getTime() - 4 * 3_600_000), seconds: 1420 },
        { day: today, tier: 1200, userId: adminId, solvedAt: new Date(now.getTime() - 3 * 3_600_000), seconds: 2890 },
        { day: today, tier: 1600, userId: trainerId, solvedAt: new Date(now.getTime() - 2 * 3_600_000), seconds: 4100 },
        { day: yesterday, tier: 800, userId: linaId, solvedAt: new Date(now.getTime() - 26 * 3_600_000), seconds: 1950 },
      ])
      .onConflictDoNothing();

    // 7. Duels (1 finished + 1 pending challenge to Local Admin).
    const existingDuels = await db
      .select({ id: schema.duels.id })
      .from(schema.duels)
      .where(eq(schema.duels.challengerId, adminId))
      .limit(1);

    if (!existingDuels.length) {
      const duelProb = FIXTURE_PROBLEMS.find((p) => p.rating === 1500) ?? FIXTURE_PROBLEMS[0];
      const duelStart = new Date(now.getTime() - 3 * 86_400_000);
      await db.insert(schema.duels).values([
        {
          challengerId: adminId,
          opponentId: saraId,
          status: "finished",
          targetRating: 1500,
          durationMin: 45,
          rated: true,
          problemKey: duelProb.key,
          problemName: duelProb.name,
          problemRating: duelProb.rating,
          problemUrl: `https://codeforces.com/problemset/problem/${duelProb.contestId}/${duelProb.index}`,
          startsAt: duelStart,
          endsAt: new Date(duelStart.getTime() + 45 * 60_000),
          challengerSolvedAt: new Date(duelStart.getTime() + 18 * 60_000),
          opponentSolvedAt: new Date(duelStart.getTime() + 27 * 60_000),
          winnerId: adminId,
          challengerDelta: 14,
          opponentDelta: -14,
          finishedAt: new Date(duelStart.getTime() + 27 * 60_000),
        },
        {
          challengerId: omarId,
          opponentId: adminId,
          status: "pending",
          targetRating: 1400,
          durationMin: 45,
          rated: true,
        },
      ]);
    }

    // 8. Upcoming & recent mock Codeforces contests.
    await db
      .insert(schema.contests)
      .values([
        {
          id: 9901,
          name: "Codeforces Round 1001 (Div. 2) [Seed]",
          startsAt: new Date(now.getTime() + 2 * 86_400_000),
          durationSec: 7200,
        },
        {
          id: 9902,
          name: "Educational Codeforces Round 180 [Seed]",
          startsAt: new Date(now.getTime() + 5 * 86_400_000),
          durationSec: 7200,
        },
      ])
      .onConflictDoNothing();

    // 9. Training: enroll trainer & students + seed lectures & problems on Beginner & Intermediate.
    await db
      .insert(schema.trackTrainers)
      .values([
        { trackSlug: "beginner", userId: trainerId },
        { trackSlug: "intermediate", userId: trainerId },
      ])
      .onConflictDoNothing();

    await db
      .insert(schema.trackStudents)
      .values([
        { trackSlug: "beginner", userId: linaId, addedBy: trainerId },
        { trackSlug: "beginner", userId: zaidId, addedBy: trainerId },
        { trackSlug: "intermediate", userId: saraId, addedBy: trainerId },
        { trackSlug: "intermediate", userId: omarId, addedBy: trainerId },
      ])
      .onConflictDoNothing();

    const existingLectures = await db
      .select({ id: schema.trackItems.id })
      .from(schema.trackItems)
      .where(inArray(schema.trackItems.title, SEED_LECTURE_TITLES))
      .limit(1);

    if (!existingLectures.length) {
      const [lec1] = await db
        .insert(schema.trackItems)
        .values([
          {
            trackSlug: "beginner",
            kind: "lecture",
            status: "published",
            position: 1,
            title: SEED_LECTURE_TITLES[0],
            body: "Covers binary search on sorted arrays and binary search on the answer.",
            topics: ["binary search"],
            happensAt: new Date(now.getTime() - 7 * 86_400_000),
            authorId: trainerId,
          },
          {
            trackSlug: "beginner",
            kind: "lecture",
            status: "published",
            position: 2,
            title: SEED_LECTURE_TITLES[1],
            body: "1D/2D prefix sums, sliding windows, and two-pointer patterns.",
            topics: ["two pointers", "prefix sums"],
            happensAt: new Date(now.getTime() - 2 * 86_400_000),
            authorId: trainerId,
          },
          {
            trackSlug: "intermediate",
            kind: "lecture",
            status: "published",
            position: 1,
            title: SEED_LECTURE_TITLES[2],
            body: "Weighted graphs, priority-queue Dijkstra, and path reconstruction.",
            topics: ["graphs", "shortest paths"],
            happensAt: new Date(now.getTime() + 3 * 86_400_000),
            authorId: trainerId,
          },
        ])
        .returning({ id: schema.trackItems.id });

      const sampleProb = FIXTURE_PROBLEMS.find((p) => p.rating === 1200) ?? FIXTURE_PROBLEMS[0];
      if (lec1) {
        await db.insert(schema.trackProblems).values([
          {
            itemId: lec1.id,
            position: 0,
            role: "homework",
            url: `https://codeforces.com/problemset/problem/${sampleProb.contestId}/${sampleProb.index}`,
            problemKey: sampleProb.key,
            contestId: sampleProb.contestId,
            title: sampleProb.name,
            rating: sampleProb.rating,
            hints: ["Think about whether the predicate is monotonic.", "Binary search on the answer in [0, 1e9]."],
          },
        ]);
      }
    }

    // 10. HIIT campaign (active edition with 5 daily problems).
    const existingHiit = await db
      .select({ id: schema.hiitEditions.id })
      .from(schema.hiitEditions)
      .where(eq(schema.hiitEditions.slug, SEED_HIIT_SLUG))
      .limit(1);

    if (!existingHiit.length) {
      const startsOn = dayKey(new Date(now.getTime() - 2 * 86_400_000));
      const endsOn = dayKey(new Date(now.getTime() + 12 * 86_400_000));
      const [edition] = await db
        .insert(schema.hiitEditions)
        .values({
          slug: SEED_HIIT_SLUG,
          name: "Seed HIIT 2026",
          description: "Local demo HIIT campaign with 5 curated daily problems.",
          startsOn,
          endsOn,
          status: "active",
          createdBy: adminId,
        })
        .returning({ id: schema.hiitEditions.id });

      const hiitProbs = FIXTURE_PROBLEMS.slice(0, 5);
      await db.insert(schema.hiitDays).values(
        hiitProbs.map((p, idx) => ({
          editionId: edition.id,
          dayNumber: idx + 1,
          day: dayKey(new Date(now.getTime() + (idx - 2) * 86_400_000)),
          title: p.name,
          topic: p.tags[0] ?? "implementation",
          url: `https://codeforces.com/problemset/problem/${p.contestId}/${p.index}`,
          problemKey: p.key,
          contestId: p.contestId,
          rating: p.rating,
          hints: ["Start by checking small inputs by hand.", `Key idea involves ${p.tags[0] ?? "greedy"}.`],
          editorial: idx < 2 ? "Sort the input and process elements greedily in O(n log n)." : null,
        })),
      );
    }

    // 11. Tournament in registration state with 4 registered players.
    const existingTourney = await db
      .select({ id: schema.tournaments.id })
      .from(schema.tournaments)
      .where(eq(schema.tournaments.title, SEED_TOURNAMENT_TITLE))
      .limit(1);

    if (!existingTourney.length) {
      const [tourney] = await db
        .insert(schema.tournaments)
        .values({
          title: SEED_TOURNAMENT_TITLE,
          description: "Local demo knockout tournament open for registration.",
          format: "knockout",
          status: "registration",
          maxPlayers: 8,
          matchDurationMin: 45,
          regClosesAt: new Date(now.getTime() + 3 * 86_400_000),
          startsAt: new Date(now.getTime() + 4 * 86_400_000),
          createdBy: adminId,
        })
        .returning({ id: schema.tournaments.id });

      await db
        .insert(schema.tournamentPlayers)
        .values([
          { tournamentId: tourney.id, userId: trainerId, ratingAtReg: 2040 },
          { tournamentId: tourney.id, userId: adminId, ratingAtReg: 1720 },
          { tournamentId: tourney.id, userId: saraId, ratingAtReg: 1510 },
          { tournamentId: tourney.id, userId: omarId, ratingAtReg: 1320 },
        ])
        .onConflictDoNothing();
    }

    // 12. To-do list for the admin: Mid 1 tomorrow (low), Mid 2 next week (high), and a loose task.
    const hasTodo = await db.select({ id: schema.todoBlocks.id }).from(schema.todoBlocks).where(eq(schema.todoBlocks.userId, adminId)).limit(1);
    if (!hasTodo.length) {
      const at10 = (days: number) => new Date(Math.floor(now.getTime() / 86_400_000) * 86_400_000 + days * 86_400_000 + 7 * 3600_000); // 10:00 Amman
      const [mid1, mid2] = await db
        .insert(schema.todoBlocks)
        .values([
          { userId: adminId, name: "Mid 1 · Mobile Apps", priority: "low", examAt: at10(1) },
          { userId: adminId, name: "Mid 2 · Algorithms", priority: "high", examAt: at10(7) },
        ])
        .returning({ id: schema.todoBlocks.id });
      await db.insert(schema.todoTasks).values([
        { userId: adminId, blockId: mid1.id, title: "flutter 1", status: "done", estimateMin: 60, position: 1 },
        { userId: adminId, blockId: mid1.id, title: "flutter 2", status: "doing", estimateMin: 90, position: 2, links: ["Lecture 2 recording | https://example.com/flutter-2"] },
        { userId: adminId, blockId: mid1.id, title: "state management slides", position: 3, notes: "Skip the **Bloc** part, focus on `setState` and Provider." },
        { userId: adminId, blockId: mid2.id, title: "dp lecture recording", estimateMin: 120, position: 1 },
        { userId: adminId, blockId: mid2.id, title: "graphs sheet", estimateMin: 180, position: 2 },
        { userId: adminId, blockId: null, title: "email the TA about the bonus", position: 1 },
      ]);
    }

    // 13. Public test form (no email-type question, for testing guest vs signed-in email collection).
    const existingForm = await db
      .select({ id: schema.forms.id })
      .from(schema.forms)
      .where(eq(schema.forms.slug, SEED_PUBLIC_FORM_SLUG))
      .limit(1);
    if (!existingForm.length) {
      await db.insert(schema.forms).values({
        slug: SEED_PUBLIC_FORM_SLUG,
        title: "PSUT ACM Open Feedback (Seed Test)",
        description: "Public test form for verifying guest email collection and signed-in read-only email display.",
        category: "event",
        status: "open",
        access: "public",
        allowMultiple: true,
        confirmationMessage: "Thanks! Your test feedback has been recorded.",
        createdBy: adminId,
        schema: {
          version: 1,
          sections: [
            {
              id: "sec_main",
              title: "",
              afterAction: "submit",
              questions: [
                {
                  id: "q_name",
                  type: "short_text",
                  label: "Your name",
                  required: true,
                  prefill: "full_name",
                },
                {
                  id: "q_topic",
                  type: "single_choice",
                  label: "Which workshop topic would you like next?",
                  required: true,
                  options: [
                    { id: "opt_dp", label: "Dynamic Programming" },
                    { id: "opt_graphs", label: "Graph Algorithms" },
                    { id: "opt_trees", label: "Trees & LCA" },
                  ],
                },
                {
                  id: "q_notes",
                  type: "long_text",
                  label: "Any suggestions or notes?",
                  required: false,
                },
              ],
            },
          ],
        },
      });
    }

    // 14. Demo competition teams (one public with IDE room + pending invite, one private).
    const existingSeedTeam = await db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(eq(schema.teams.slug, "psut-dragons"))
      .limit(1);
    if (!existingSeedTeam.length) {
      const [dragons] = await db
        .insert(schema.teams)
        .values({
          slug: "psut-dragons",
          name: "PSUT Dragons",
          contestLabel: "PCPC 2026",
          cfTeamName: "PSUT_Dragons",
          bio: "Practicing weekly 5-hour ICPC gyms ahead of PCPC and JCPC.",
          maxSize: 3,
          visibility: "public",
          joinCode: "DRGN2026",
          createdBy: saraId,
        })
        .returning({ id: schema.teams.id });

      await db
        .insert(schema.teamMembers)
        .values([
          { teamId: dragons.id, userId: saraId, role: "captain" },
          { teamId: dragons.id, userId: omarId, role: "member" },
        ])
        .onConflictDoNothing();

      await db
        .insert(schema.teamInvites)
        .values({
          teamId: dragons.id,
          inviteeId: linaId,
          invitedById: saraId,
          status: "pending",
        })
        .onConflictDoNothing();

      await db
        .insert(schema.teamIdeRooms)
        .values([
          {
            teamId: dragons.id,
            roomId: "tm-psut-dragons-pcpc1",
            title: "PCPC Practice #1",
            createdById: saraId,
          },
          {
            teamId: dragons.id,
            roomId: "tm-psut-dragons-gym105578",
            title: "Gym 105578 Virtual Session",
            createdById: adminId,
          },
        ])
        .onConflictDoNothing();

      const [bitmasks] = await db
        .insert(schema.teams)
        .values({
          slug: "secret-bitmasks",
          name: "Secret Bitmasks",
          contestLabel: "JCPC 2026",
          cfTeamName: "PSUT_Bitmasks",
          bio: "Private scrimmage team.",
          maxSize: 3,
          visibility: "private",
          joinCode: "MASK2026",
          createdBy: adminId,
        })
        .returning({ id: schema.teams.id });

      await db
        .insert(schema.teamMembers)
        .values([
          { teamId: bitmasks.id, userId: adminId, role: "captain" },
          { teamId: bitmasks.id, userId: zaidId, role: "member" },
        ])
        .onConflictDoNothing();

      const [ammanGraphs] = await db
        .insert(schema.teams)
        .values({
          slug: "amman-graphs",
          name: "Amman Graphs",
          contestLabel: "PCPC 2026",
          bio: "Sophomore team looking for a coach ahead of PCPC qualifiers.",
          maxSize: 3,
          visibility: "public",
          joinCode: "GRPH2026",
          createdBy: linaId,
        })
        .returning({ id: schema.teams.id });

      await db
        .insert(schema.teamMembers)
        .values([
          { teamId: ammanGraphs.id, userId: linaId, role: "captain" },
          { teamId: ammanGraphs.id, userId: zaidId, role: "member" },
        ])
        .onConflictDoNothing();

      // 15. Demo Team Coaching (Phase 2) on PSUT Dragons (unified with 1:1 student pairs)
      await db
        .insert(schema.roles)
        .values({
          slug: "team-coach",
          name: "Team Coach",
          description: "Assigned to coach competition teams on PXL Arena.",
          color: "bg-amber text-console",
          isSystem: false,
          isSuper: false,
          capabilities: ["team_coaching.coach"],
          priority: 40,
        })
        .onConflictDoNothing();

      await db
        .insert(schema.userRoles)
        .values({ userId: trainerId, roleSlug: "team-coach", assignedBy: adminId })
        .onConflictDoNothing();

      await db
        .insert(schema.coaches)
        .values([
          { userId: adminId, capacity: 5, approvedAt: new Date(), approvedBy: adminId },
          { userId: trainerId, capacity: 4, approvedAt: new Date(), approvedBy: adminId },
        ])
        .onConflictDoNothing();

      const insertedPairs = await db
        .insert(schema.coachings)
        .values([
          { coachId: adminId, traineeId: saraId },
          { coachId: adminId, traineeId: omarId },
        ])
        .onConflictDoNothing()
        .returning({ id: schema.coachings.id, traineeId: schema.coachings.traineeId });

      // Seed 1:1 assignments & goals on Sara's and Omar's pairs so "1:1 Plan ▶" is populated.
      for (const pair of insertedPairs) {
        const isSara = pair.traineeId === saraId;
        await db.insert(schema.coachAssignments).values([
          {
            coachingId: pair.id,
            problemKey: isSara ? "1950-E" : "1985-F",
            name: isSara ? "Nearly Shortest Repeating Substring" : "Final Boss",
            rating: isSara ? 1500 : 1500,
            tags: isSara ? ["strings", "number theory"] : ["binary search", "greedy"],
            note: isSara
              ? "Focus on clean divisor enumeration without TLE."
              : "Binary search on answer; watch out for 64-bit overflow.",
            dueAt: new Date(Date.now() + 4 * 86_400_000),
          },
        ]);
        await db.insert(schema.coachGoals).values({
          coachingId: pair.id,
          kind: "rating",
          title: isSara ? "Reach 1600 (Expert) before PCPC" : "Reach 1450 (Specialist) before PCPC",
          target: isSara ? 1600 : 1450,
          dueAt: new Date(Date.now() + 30 * 86_400_000),
        });
      }

      // Seed a CF solve for Sara on 1950-E so Team Coaching auto-tracks 1/2 solved!
      await db
        .insert(schema.solves)
        .values({
          userId: saraId,
          problemKey: "1950-E",
          contestId: 1950,
          problemIndex: "E",
          problemName: "Nearly Shortest Repeating Substring",
          problemRating: 1500,
          tags: ["strings", "number theory"],
          submissionId: 289900101,
          solvedAt: new Date(Date.now() - 18 * 3_600_000),
          points: 20,
        })
        .onConflictDoNothing();

      await db
        .insert(schema.teamCoaches)
        .values({
          teamId: dragons.id,
          coachId: adminId,
          assignedById: adminId,
        })
        .onConflictDoNothing();

      await db.insert(schema.teamCoachAssignments).values([
        {
          teamId: dragons.id,
          createdById: adminId,
          kind: "problem",
          title: "CF 1950-E · Nearly Shortest Repeating Substring",
          problemKey: "1950-E",
          url: "https://codeforces.com/problemset/problem/1950/E",
          note: "Warmup problem — make sure both teammates agree on divisor complexity before coding.",
          dueAt: new Date(Date.now() + 5 * 86_400_000),
        },
        {
          teamId: dragons.id,
          createdById: adminId,
          kind: "problem",
          title: "CF 1985-F · Final Boss",
          problemKey: "1985-F",
          url: "https://codeforces.com/problemset/problem/1985/F",
          note: "Binary search on answer — great for practicing overflow-safe checks.",
          dueAt: new Date(Date.now() + 4 * 86_400_000),
        },
        {
          teamId: dragons.id,
          createdById: adminId,
          kind: "problem",
          title: "CF 1915-G · Bicycles",
          problemKey: "1915-G",
          url: "https://codeforces.com/problemset/problem/1915/G",
          note: "Dijkstra on state graph (node, slowest bike so far). Upsolve from last week's virtual.",
          dueAt: new Date(Date.now() - 2 * 86_400_000),
        },
        {
          teamId: dragons.id,
          createdById: adminId,
          kind: "gym",
          title: "2024 ICPC Regional Virtual + Upsolve A-E",
          url: "https://codeforces.com/gym/105578",
          note: "Run a 5-hour virtual in the shared PXL IDE room, then debrief in coaching notes.",
          dueAt: new Date(Date.now() + 10 * 86_400_000),
        },
      ]);

      await db.insert(schema.teamCoachGoals).values([
        {
          teamId: dragons.id,
          createdById: adminId,
          title: "Set up shared C++ template & stress-testing script in PXL IDE",
          doneAt: new Date(Date.now() - 3 * 86_400_000),
        },
        {
          teamId: dragons.id,
          createdById: adminId,
          title: "Complete 3 full 5-hour ICPC virtual contests before PCPC",
          dueAt: new Date(Date.now() + 21 * 86_400_000),
        },
        {
          teamId: dragons.id,
          createdById: adminId,
          title: "Solve at least 6 problems in a single regional gym virtual",
          dueAt: new Date(Date.now() + 30 * 86_400_000),
        },
      ]);

      await db.insert(schema.teamCoachNotes).values([
        {
          teamId: dragons.id,
          authorId: adminId,
          visibility: "shared",
          body: "Strong first virtual! Next session, let's practice faster problem triage during the first 30 minutes and split implementation cleanly.",
        },
        {
          teamId: dragons.id,
          authorId: adminId,
          visibility: "shared",
          body: "Great job on CF 1950-E Sara — Omar, make sure to upsolve 1915-G before Thursday's IDE session so we can review state-graph Dijkstra together.",
        },
        {
          teamId: dragons.id,
          authorId: adminId,
          visibility: "coach_only",
          body: "Private coach note: Sara is quick on graphs; pair Omar on geometry/implementation next week.",
        },
        {
          teamId: dragons.id,
          authorId: adminId,
          visibility: "coach_only",
          body: "Watch penalty minutes during virtuals — they submitted 3 WAs on D before writing a brute-force stress test.",
        },
      ]);
    }

    console.log("");
    console.log("[seed] Arena local database seeded!");
    console.log("  Sign in at /login with DEV_LOGIN=1 using any of:");
    console.log("    - admin@seed.local   (Admin + Dev + Committee, handle: pxl_admin)");
    console.log("    - trainer@seed.local (Trainer + Committee, handle: pxl_trainer)");
    console.log("    - sara@seed.local    (Student, 1510, handle: sara_cp)");
    console.log("    - omar@seed.local    (Student, 1320, handle: omar_h)");
    console.log("    - lina@seed.local    (Student, 1080, handle: lina_k)");
    console.log("    - zaid@seed.local    (Student, 920,  handle: zaid_n)");
    console.log(`  Public test form: /forms/${SEED_PUBLIC_FORM_SLUG}`);
    console.log("  Re-run with `npm run db:seed -- --reset` to wipe & re-seed demo data.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
