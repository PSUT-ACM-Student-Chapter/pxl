/**
 * Local development seed script for PXL Reviews.
 *
 * Usage:
 *   npm run db:seed            # idempotent: inserts demo admin, trainers, lectures & reviews
 *   npm run db:seed -- --reset # wipes previously seeded @seed.local data and re-seeds
 *
 * Safety: refuses to run unless DATABASE_URL points to localhost / 127.0.0.1 / ::1
 * and NODE_ENV !== "production".
 */
import { randomBytes, scrypt as scryptCb } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/db/schema";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const DEFAULT_LOCAL_DB = "postgres://postgres:postgres@localhost:5433/postgres";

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
      `Refusing to seed non-local database host "${host}". Point DATABASE_URL at local PGlite (localhost:5433).`,
    );
  }
}

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

const SEED_ADMIN = {
  name: "Local Admin",
  email: "admin@seed.local",
  password: "seed-admin-pass",
};

const SEED_TRAINERS = [
  { name: "Tariq Trainer", email: "trainer@seed.local", password: "seed-trainer-pass" },
  { name: "Dana Al-Khatib", email: "dana@seed.local", password: "seed-trainer-pass" },
  { name: "Yousef Mansour", email: "yousef@seed.local", password: "seed-trainer-pass" },
];

type SeedLecture = {
  trainerEmail: string;
  code: string;
  title: string;
  level: "level_0" | "level_1" | "level_2";
  daysAgo: number;
  isOpen: boolean;
  attendance: number;
  scores: [number, number, number, number][]; // [clarity, pace, interactivity, overall]
};

const SEED_LECTURES: SeedLecture[] = [
  {
    trainerEmail: "trainer@seed.local",
    code: "SEED10",
    title: "Intro to C++ & Complexity",
    level: "level_0",
    daysAgo: 28,
    isOpen: false,
    attendance: 32,
    scores: [
      [4, 4, 4, 4],
      [4, 3, 4, 4],
      [5, 4, 4, 4],
      [4, 4, 3, 4],
      [3, 4, 4, 4],
    ],
  },
  {
    trainerEmail: "trainer@seed.local",
    code: "SEED11",
    title: "Sorting & Binary Search",
    level: "level_0",
    daysAgo: 21,
    isOpen: false,
    attendance: 28,
    scores: [
      [5, 4, 5, 5],
      [4, 4, 4, 4],
      [5, 5, 4, 5],
      [4, 5, 4, 4],
      [5, 4, 5, 5],
    ],
  },
  {
    trainerEmail: "trainer@seed.local",
    code: "SEED12",
    title: "Prefix Sums & Two Pointers",
    level: "level_0",
    daysAgo: 14,
    isOpen: false,
    attendance: 26,
    scores: [
      [5, 5, 5, 5],
      [5, 4, 5, 5],
      [4, 5, 5, 5],
      [5, 5, 4, 5],
      [5, 4, 4, 5],
    ],
  },
  {
    trainerEmail: "trainer@seed.local",
    code: "SEED13",
    title: "STL Containers & Maps",
    level: "level_0",
    daysAgo: 7,
    isOpen: false,
    attendance: 24,
    scores: [
      [5, 5, 5, 5],
      [5, 5, 4, 5],
      [5, 4, 5, 5],
      [4, 5, 5, 5],
      [5, 5, 5, 5],
    ],
  },
  {
    trainerEmail: "dana@seed.local",
    code: "SEED20",
    title: "Graphs: BFS, DFS & Shortest Paths",
    level: "level_1",
    daysAgo: 10,
    isOpen: false,
    attendance: 20,
    scores: [
      [4, 3, 4, 4],
      [4, 4, 4, 4],
      [5, 4, 5, 5],
      [3, 3, 4, 4],
    ],
  },
  {
    trainerEmail: "yousef@seed.local",
    code: "SEED01",
    title: "Dynamic Programming on Trees (Open Demo)",
    level: "level_2",
    daysAgo: 0,
    isOpen: true,
    attendance: 18,
    scores: [
      [5, 4, 5, 5],
      [4, 4, 4, 4],
      [4, 3, 4, 4],
    ],
  },
];

const LIKED_SAMPLES = [
  "Clear step-by-step walkthrough and great live coding examples.",
  "Loved how you traced the edge cases on the board before coding.",
  "Very engaging Q&A and practical Codeforces problem picks.",
  "Good pacing and super approachable explanations for tricky ideas.",
  "The visual diagrams made the algorithm click immediately.",
];

const IMPROVE_SAMPLES = [
  "Maybe leave 5 extra minutes at the end for a quick practice problem.",
  "Could share the starter template link a bit earlier in the session.",
  "A few slides had small font from the back of the room.",
  "Would love one more medium-difficulty walkthrough before homework.",
  "Slightly slower transition between the brute force and optimal solution.",
];

async function main() {
  loadDotEnvLocal();
  const url = process.env.DATABASE_URL || DEFAULT_LOCAL_DB;
  assertLocalDatabaseUrl(url);

  const reset = process.argv.includes("--reset");
  const client = postgres(url, { max: 1, prepare: false });
  const db = drizzle(client, { schema });

  try {
    const trainerEmails = SEED_TRAINERS.map((t) => t.email);

    if (reset) {
      console.log("[seed] --reset: removing previous seeded records...");
      await db.delete(schema.trainers).where(inArray(schema.trainers.email, trainerEmails));
      await db.delete(schema.admins).where(eq(schema.admins.email, SEED_ADMIN.email));
    }

    // 1. Ensure a current semester exists (migration 0012 creates one, but guard anyway).
    const existingSem = await db
      .select({ id: schema.semesters.id })
      .from(schema.semesters)
      .where(eq(schema.semesters.isCurrent, true))
      .limit(1);

    let semesterId = existingSem[0]?.id;
    if (!semesterId) {
      const [sem] = await db
        .insert(schema.semesters)
        .values({
          slug: "seed-semester",
          name: "Local Seed Semester",
          startsAt: new Date(Date.now() - 45 * 86_400_000),
          isCurrent: true,
        })
        .returning({ id: schema.semesters.id });
      semesterId = sem.id;
    }

    // 2. Seed local admin.
    const existingAdmin = await db
      .select({ id: schema.admins.id })
      .from(schema.admins)
      .where(eq(schema.admins.email, SEED_ADMIN.email))
      .limit(1);

    if (!existingAdmin.length) {
      await db.insert(schema.admins).values({
        name: SEED_ADMIN.name,
        email: SEED_ADMIN.email,
        passwordHash: await hashPassword(SEED_ADMIN.password),
        active: true,
      });
    }

    // 3. Seed trainers.
    const trainerByEmail = new Map<string, string>();
    for (const t of SEED_TRAINERS) {
      const existing = await db
        .select({ id: schema.trainers.id })
        .from(schema.trainers)
        .where(eq(schema.trainers.email, t.email))
        .limit(1);
      if (existing[0]) {
        trainerByEmail.set(t.email, existing[0].id);
        continue;
      }
      const [inserted] = await db
        .insert(schema.trainers)
        .values({
          name: t.name,
          email: t.email,
          passwordHash: await hashPassword(t.password),
          active: true,
        })
        .returning({ id: schema.trainers.id });
      trainerByEmail.set(t.email, inserted.id);
    }

    // 4. Seed lectures & anonymous reviews (including 2 held comments for /admin/moderation).
    const now = new Date();
    for (const lec of SEED_LECTURES) {
      const trainerId = trainerByEmail.get(lec.trainerEmail)!;
      const existingLec = await db
        .select({ id: schema.lectures.id })
        .from(schema.lectures)
        .where(eq(schema.lectures.code, lec.code))
        .limit(1);

      let lectureId = existingLec[0]?.id;
      const heldOn = new Date(now.getTime() - lec.daysAgo * 86_400_000);

      if (!lectureId) {
        const [inserted] = await db
          .insert(schema.lectures)
          .values({
            trainerId,
            semesterId,
            title: lec.title,
            level: lec.level,
            heldOn,
            code: lec.code,
            isOpen: lec.isOpen,
            closesAt: lec.isOpen ? new Date(now.getTime() + 60 * 60_000) : new Date(heldOn.getTime() + 30 * 60_000),
            attendance: lec.attendance,
            reviewCount: lec.scores.length,
          })
          .returning({ id: schema.lectures.id });
        lectureId = inserted.id;
      }

      // Day precision only (anonymity rule).
      const createdOn = new Date(Date.UTC(heldOn.getUTCFullYear(), heldOn.getUTCMonth(), heldOn.getUTCDate()));

      const reviewRows = lec.scores.map(([clarity, pace, interactivity, overall], idx) => {
        // Hold 1 comment by auto-filter on SEED20 and 1 by trainer report on SEED12 for moderation testing.
        const isHeldFilter = lec.code === "SEED20" && idx === 0;
        const isHeldReport = lec.code === "SEED12" && idx === 0;
        const commentStatus: "visible" | "held" = isHeldFilter || isHeldReport ? "held" : "visible";
        const commentFlag: "filter" | "report" | null = isHeldFilter ? "filter" : isHeldReport ? "report" : null;
        const difficulties = ["too_easy", "just_right", "just_right", "too_hard"] as const;

        return {
          lectureId: lectureId!,
          clarity,
          pace,
          interactivity,
          overall,
          difficulty: difficulties[idx % difficulties.length],
          liked: LIKED_SAMPLES[(idx + lec.daysAgo) % LIKED_SAMPLES.length],
          improve: isHeldFilter
            ? "[Seeded sample held by auto-filter for moderation queue testing]"
            : isHeldReport
              ? "[Seeded sample reported by trainer for moderation queue testing]"
              : IMPROVE_SAMPLES[(idx + lec.daysAgo) % IMPROVE_SAMPLES.length],
          commentStatus,
          commentFlag,
          submissionKey: `seed-${lec.code}-${idx}`,
          createdOn,
        };
      });

      await db.insert(schema.reviews).values(reviewRows).onConflictDoNothing();
    }

    console.log("");
    console.log("[seed] Reviews local database seeded!");
    console.log("  Admin login (/admin/login):     admin@seed.local   / seed-admin-pass");
    console.log("  Trainer login (/trainer/login): trainer@seed.local / seed-trainer-pass");
    console.log("  Open demo lecture code:         SEED01 (open for 60 min; also view /admin/moderation for 2 held items)");
    console.log("  Re-run with `npm run db:seed -- --reset` to wipe & re-seed demo data.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
