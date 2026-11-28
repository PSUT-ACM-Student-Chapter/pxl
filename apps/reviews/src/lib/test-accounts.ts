import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { admins, db, lectures, reviews, semesters, testReactions, trainers } from "@/db";
import { hmac } from "./crypto";
import { MAX_ACTIVE_TEST_ACCOUNTS, type ReviewsTestConfig, type ScoreProfile } from "./test-presets";

export type ReviewsReactionKind = "admin" | "email" | "moderation" | "sandbox";

export async function recordTestReaction(
  testGroupId: string,
  kind: ReviewsReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
) {
  try {
    await db.insert(testReactions).values({
      testGroupId,
      kind,
      action,
      summary: summary.slice(0, 400),
      payload,
    });
  } catch (e) {
    console.error("[reviews test-accounts] failed to record reaction", e);
  }
}

export async function recentTestReactions(testGroupId: string, limit = 30) {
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

/** Delete all expired ephemeral test trainers, test admins, and their reaction logs. */
export async function purgeExpiredTestAccounts() {
  const now = new Date();
  const [expTrainers, expAdmins] = await Promise.all([
    db.select({ id: trainers.id, groupId: trainers.testGroupId }).from(trainers).where(and(isNotNull(trainers.testExpiresAt), lte(trainers.testExpiresAt, now))),
    db.select({ id: admins.id, groupId: admins.testGroupId }).from(admins).where(and(isNotNull(admins.testExpiresAt), lte(admins.testExpiresAt, now))),
  ]);
  const groupIds = [
    ...new Set([...expTrainers, ...expAdmins].map((r) => r.groupId).filter((g): g is string => Boolean(g))),
  ];
  if (!expTrainers.length && !expAdmins.length) return 0;

  await db.transaction(async (tx) => {
    if (groupIds.length) await tx.delete(testReactions).where(inArray(testReactions.testGroupId, groupIds));
    // Deleting a test trainer cascades to their lectures and reviews.
    if (expTrainers.length) await tx.delete(trainers).where(inArray(trainers.id, expTrainers.map((t) => t.id)));
    if (expAdmins.length) await tx.delete(admins).where(inArray(admins.id, expAdmins.map((a) => a.id)));
  });
  return expTrainers.length + expAdmins.length;
}

export async function deleteTestAccountGroup(testGroupId: string) {
  await db.transaction(async (tx) => {
    await tx.delete(testReactions).where(eq(testReactions.testGroupId, testGroupId));
    await tx.delete(trainers).where(and(eq(trainers.testGroupId, testGroupId), isNotNull(trainers.testExpiresAt)));
    await tx.delete(admins).where(and(eq(admins.testGroupId, testGroupId), isNotNull(admins.testExpiresAt)));
  });
}

export async function listActiveTestAccounts() {
  await purgeExpiredTestAccounts();
  const [tRows, aRows] = await Promise.all([
    db
      .select({
        id: trainers.id,
        name: trainers.name,
        email: trainers.email,
        testExpiresAt: trainers.testExpiresAt,
        testGroupId: trainers.testGroupId,
        createdAt: trainers.createdAt,
      })
      .from(trainers)
      .where(isNotNull(trainers.testExpiresAt))
      .orderBy(desc(trainers.createdAt)),
    db
      .select({
        id: admins.id,
        name: admins.name,
        email: admins.email,
        testExpiresAt: admins.testExpiresAt,
        testGroupId: admins.testGroupId,
        createdAt: admins.createdAt,
      })
      .from(admins)
      .where(isNotNull(admins.testExpiresAt))
      .orderBy(desc(admins.createdAt)),
  ]);
  return { trainers: tRows, admins: aRows };
}

/** Open lecture codes for a test trainer so the banner can link straight to /r/<code>. */
export async function openTestLectureCodes(trainerId: string) {
  return db
    .select({ id: lectures.id, title: lectures.title, code: lectures.code })
    .from(lectures)
    .where(and(eq(lectures.trainerId, trainerId), eq(lectures.isOpen, true)));
}

function shortTag() {
  return crypto.randomBytes(3).toString("hex");
}

function scoreFor(profile: ScoreProfile, i: number) {
  if (profile === "high") return 4 + (i % 2);
  if (profile === "low") return 2 + (i % 2);
  return 2 + (i % 4);
}

function difficultyFor(profile: ScoreProfile, i: number): "too_easy" | "just_right" | "too_hard" {
  if (profile === "high") return i % 4 === 0 ? "too_easy" : "just_right";
  if (profile === "low") return i % 3 === 0 ? "just_right" : "too_hard";
  return i % 5 === 0 ? "too_easy" : i % 4 === 0 ? "too_hard" : "just_right";
}

function dayFloor(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const LECTURE_TITLES = [
  "[TEST] Intro to Complexity & STL",
  "[TEST] Binary Search & Two Pointers",
  "[TEST] Dynamic Programming Foundations",
  "[TEST] BFS, DFS & Shortest Paths",
  "[TEST] Segment Trees Workshop",
  "[TEST] Number Theory & Combinatorics",
  "[TEST] Greedy Proofs & Exchange Arguments",
  "[TEST] Mock ICPC Review Session",
];

const LIKED_COMMENTS = [
  "Clear step-by-step walkthrough on the board.",
  "Live coding the edge cases made it click immediately.",
  "Great examples and pace, especially the dry run.",
  "Really helpful visual explanation of the transitions.",
];

const IMPROVE_COMMENTS = [
  "Could share the practice sheet a bit earlier.",
  "A few more minutes on the last problem would help.",
  "Slightly slower pace during the implementation part.",
  null,
];

/** Create a customized ephemeral test trainer or test admin in PXL Reviews. */
export async function createReviewsTestAccount(config: ReviewsTestConfig) {
  await purgeExpiredTestAccounts();
  const active = await listActiveTestAccounts();
  if (active.trainers.length + active.admins.length >= MAX_ACTIVE_TEST_ACCOUNTS) {
    throw new Error(`At most ${MAX_ACTIVE_TEST_ACCOUNTS} active test accounts at once. Delete an old one first.`);
  }

  const groupId = crypto.randomUUID();
  const tag = shortTag();
  const expiresAt = new Date(Date.now() + config.ttlMinutes * 60_000);

  if (config.role === "admin") {
    const name = config.name.trim() || `Test Admin (${tag})`;
    const [created] = await db
      .insert(admins)
      .values({
        name,
        email: `test+admin-${tag}@test.reviews.local`,
        // Non-scrypt placeholder so password login is impossible, while cookie sessions stay valid.
        passwordHash: "test-account-no-password",
        active: true,
        testExpiresAt: expiresAt,
        testGroupId: groupId,
      })
      .returning();
    await recordTestReaction(groupId, "sandbox", "test.created", `Created ephemeral test admin "${name}" (${config.ttlMinutes}m TTL)`);
    return { role: "admin" as const, account: created };
  }

  // Ensure a current semester exists in local dev.
  const [sem] = await db.select({ id: semesters.id }).from(semesters).where(eq(semesters.isCurrent, true));
  const semesterId =
    sem?.id ??
    (
      await db
        .insert(semesters)
        .values({ slug: "dev-semester", name: "Dev Semester", startsAt: new Date(Date.now() - 30 * 86400_000), isCurrent: true })
        .returning({ id: semesters.id })
    )[0].id;

  const name = config.name.trim() || `Test Trainer (${tag})`;
  const [created] = await db
    .insert(trainers)
    .values({
      name,
      email: `test+trainer-${tag}@test.reviews.local`,
      passwordHash: "test-account-no-password",
      active: true,
      testExpiresAt: expiresAt,
      testGroupId: groupId,
    })
    .returning();

  const levels: ("level_0" | "level_1" | "level_2")[] = ["level_0", "level_1", "level_2"];
  let remainingHeld = config.heldComments;
  let remainingReported = config.reportedComments;

  for (let i = 0; i < config.lectureCount; i++) {
    const isOpen = i < config.openLectures;
    const heldOn = new Date(Date.now() - (config.lectureCount - 1 - i) * 5 * 86400_000);
    const code = `T${crypto.randomBytes(3).toString("hex").slice(0, 5).toUpperCase()}`;
    const [lec] = await db
      .insert(lectures)
      .values({
        trainerId: created.id,
        semesterId,
        title: LECTURE_TITLES[i % LECTURE_TITLES.length],
        level: levels[i % levels.length],
        heldOn,
        code,
        isOpen,
        closesAt: isOpen ? expiresAt : new Date(heldOn.getTime() + 30 * 60_000),
        attendance: Math.max(config.reviewsPerLecture + 5, 15),
      })
      .returning();

    if (config.reviewsPerLecture > 0) {
      const reviewRows = Array.from({ length: config.reviewsPerLecture }, (_, j) => {
        let commentStatus: "visible" | "held" | "hidden" = "visible";
        let commentFlag: "filter" | "report" | null = null;
        let liked: string | null = LIKED_COMMENTS[(i + j) % LIKED_COMMENTS.length];
        let improve: string | null = IMPROVE_COMMENTS[(i + j) % IMPROVE_COMMENTS.length];

        if (remainingHeld > 0) {
          commentStatus = "held";
          commentFlag = "filter";
          improve = "[TEST] Auto-flagged comment sample for moderation queue testing.";
          remainingHeld--;
        } else if (remainingReported > 0) {
          commentStatus = "held";
          commentFlag = "report";
          improve = "[TEST] Trainer-reported comment sample for moderation queue testing.";
          remainingReported--;
        } else if (j % 3 === 2) {
          liked = null;
          improve = null;
        }

        const base = scoreFor(config.scoreProfile, i + j);
        return {
          lectureId: lec.id,
          clarity: base,
          pace: Math.max(1, Math.min(5, base + ((j % 3) - 1))),
          interactivity: base,
          overall: base,
          difficulty: difficultyFor(config.scoreProfile, i + j),
          liked,
          improve,
          commentStatus,
          commentFlag,
          submissionKey: hmac(`test-sub:${lec.id}:${j}:${crypto.randomBytes(6).toString("hex")}`),
          createdOn: dayFloor(heldOn),
        };
      });
      await db.insert(reviews).values(reviewRows);
    }
  }

  await recordTestReaction(
    groupId,
    "sandbox",
    "test.created",
    `Created ephemeral test trainer "${name}" with ${config.lectureCount} lecture(s) (${config.ttlMinutes}m TTL)`,
    { lectureCount: config.lectureCount, openLectures: config.openLectures, reviewsPerLecture: config.reviewsPerLecture },
  );

  return { role: "trainer" as const, account: created };
}
