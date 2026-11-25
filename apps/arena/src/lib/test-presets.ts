// Pure types, prefilled templates, fixture problems and deterministic helpers
// for ephemeral test accounts. Safe to import from client components and unit tests.

export type RatingTrend = "rising" | "flat" | "volatile";
export type TrainingRole = "none" | "student" | "trainer" | "head";
export type CoachingRole = "none" | "pool" | "trainee" | "coach" | "pending-coach";

export type TestAccountConfig = {
  // Identity & permissions
  name: string;
  ttlMinutes: number; // 15..1440
  kind: string; // slug from member_kinds (e.g. "student", "trainer", "alumni")
  isAdmin: boolean;
  isDeveloper: boolean;
  batch: number | null;
  discordLinked: boolean;

  // Codeforces data
  cfVerified: boolean;
  cfRating: number | null; // null = unrated
  ratingTrend: RatingTrend;
  contestCount: number; // 0..12
  solveCount: number; // 0..150
  solveSpreadDays: number; // 7 | 30 | 180
  includeStruggles: boolean;

  // GIT GUD, Daily Gud, Badges & Shop
  solvedQuests: number; // 0..25
  activeQuest: boolean;
  questCombo: number; // 0..10
  dailyStreak: number; // 0..7
  seedBadges: boolean;
  seedShop: boolean;

  // Training & Lectures (isolated via testGroupId)
  trainingRole: TrainingRole;
  trackSlugs: string[];
  lectureCount: number; // 0..8

  // Coaching (paired only with companion test users in same testGroupId)
  coachingRole: CoachingRole;
  seedCoachingWorkspace: boolean;

  // Duels, Adaptive Ladder & IDE
  duelCount: number; // 0..5
  activeDuel: boolean;
  ideFileCount: number; // 0..3
  ladderRun: boolean;
};

export type TestTemplate = {
  id: string;
  label: string;
  badge: string;
  description: string;
  config: TestAccountConfig;
};

export const TTL_OPTIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 360, label: "6 hours" },
  { minutes: 1440, label: "24 hours" },
] as const;

export const MAX_ACTIVE_TEST_GROUPS = 12;

export const DEFAULT_CONFIG: TestAccountConfig = {
  name: "",
  ttlMinutes: 60,
  kind: "student",
  isAdmin: false,
  isDeveloper: false,
  batch: 2024,
  discordLinked: true,
  cfVerified: true,
  cfRating: 1450,
  ratingTrend: "rising",
  contestCount: 5,
  solveCount: 35,
  solveSpreadDays: 30,
  includeStruggles: true,
  solvedQuests: 6,
  activeQuest: true,
  questCombo: 3,
  dailyStreak: 3,
  seedBadges: true,
  seedShop: true,
  trainingRole: "student",
  trackSlugs: ["beginner"],
  lectureCount: 3,
  coachingRole: "none",
  seedCoachingWorkspace: false,
  duelCount: 2,
  activeDuel: false,
  ideFileCount: 2,
  ladderRun: true,
};

export const TEST_TEMPLATES: TestTemplate[] = [
  {
    id: "fresh-student",
    label: "Fresh Student",
    badge: "ONBOARDING",
    description: "Unverified Codeforces handle, no batch, zero solves. Tests onboarding and empty states.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Fresh Student",
      kind: "student",
      batch: null,
      discordLinked: false,
      cfVerified: false,
      cfRating: null,
      contestCount: 0,
      solveCount: 0,
      includeStruggles: false,
      solvedQuests: 0,
      activeQuest: false,
      questCombo: 0,
      dailyStreak: 0,
      seedBadges: false,
      seedShop: false,
      trainingRole: "none",
      trackSlugs: [],
      lectureCount: 0,
      coachingRole: "none",
      seedCoachingWorkspace: false,
      duelCount: 0,
      activeDuel: false,
      ideFileCount: 0,
      ladderRun: false,
    },
  },
  {
    id: "active-competitor",
    label: "Active Competitor",
    badge: "STUDENT",
    description: "1550 Specialist, 50 solves, rising graph, active GIT GUD, Daily Gud streak, badges, shop & duels.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Competitor",
      cfRating: 1550,
      ratingTrend: "rising",
      contestCount: 7,
      solveCount: 50,
      solveSpreadDays: 30,
      solvedQuests: 10,
      activeQuest: true,
      questCombo: 4,
      dailyStreak: 4,
      seedBadges: true,
      seedShop: true,
      trainingRole: "student",
      trackSlugs: ["intermediate"],
      lectureCount: 3,
      duelCount: 3,
      activeDuel: true,
      ideFileCount: 2,
      ladderRun: true,
    },
  },
  {
    id: "coaching-trainee",
    label: "Coaching Trainee",
    badge: "TRAINEE",
    description: "Paired with a companion test coach: active block, assignments with hints, goals, topics, rules & notes.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Trainee",
      cfRating: 1320,
      ratingTrend: "rising",
      contestCount: 5,
      solveCount: 40,
      solveSpreadDays: 30,
      solvedQuests: 5,
      activeQuest: true,
      questCombo: 2,
      dailyStreak: 2,
      coachingRole: "trainee",
      seedCoachingWorkspace: true,
      lectureCount: 2,
      duelCount: 1,
      ideFileCount: 1,
    },
  },
  {
    id: "coaching-coach",
    label: "Coaching Coach",
    badge: "COACH",
    description: "Approved coach paired with 2 companion test trainees and full coaching dashboards.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Coach",
      kind: "trainer",
      cfRating: 1920,
      ratingTrend: "flat",
      contestCount: 8,
      solveCount: 80,
      solveSpreadDays: 180,
      solvedQuests: 12,
      activeQuest: false,
      questCombo: 5,
      dailyStreak: 3,
      coachingRole: "coach",
      seedCoachingWorkspace: true,
      trainingRole: "trainer",
      trackSlugs: ["intermediate"],
      lectureCount: 4,
      duelCount: 2,
      ideFileCount: 2,
    },
  },
  {
    id: "track-trainer",
    label: "Track Trainer",
    badge: "TRAINER",
    description: "Trainer on Beginner & Intermediate with 6 sandboxed lectures, resources & announcements.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Track Trainer",
      kind: "trainer",
      cfRating: 1760,
      contestCount: 6,
      solveCount: 45,
      trainingRole: "trainer",
      trackSlugs: ["beginner", "intermediate"],
      lectureCount: 6,
      coachingRole: "none",
      seedCoachingWorkspace: false,
      duelCount: 1,
      ideFileCount: 2,
    },
  },
  {
    id: "full-admin",
    label: "Full Admin / Dev",
    badge: "ADMIN",
    description: "Full admin + developer access with sandboxed reactions. Every prod mutation is intercepted safely.",
    config: {
      ...DEFAULT_CONFIG,
      name: "Test Admin",
      kind: "trainer",
      isAdmin: true,
      isDeveloper: true,
      cfRating: 2050,
      ratingTrend: "rising",
      contestCount: 8,
      solveCount: 75,
      solveSpreadDays: 180,
      solvedQuests: 15,
      activeQuest: true,
      questCombo: 6,
      dailyStreak: 5,
      seedBadges: true,
      seedShop: true,
      trainingRole: "head",
      trackSlugs: ["beginner", "intermediate"],
      lectureCount: 5,
      coachingRole: "coach",
      seedCoachingWorkspace: true,
      duelCount: 3,
      activeDuel: true,
      ideFileCount: 3,
      ladderRun: true,
    },
  },
];

export type FixtureProblem = {
  key: string;
  contestId: number;
  index: string;
  name: string;
  rating: number;
  tags: string[];
};

export const FIXTURE_PROBLEMS: FixtureProblem[] = [
  { key: "4-A", contestId: 4, index: "A", name: "Watermelon", rating: 800, tags: ["brute force", "math"] },
  { key: "71-A", contestId: 71, index: "A", name: "Way Too Long Words", rating: 800, tags: ["strings"] },
  { key: "231-A", contestId: 231, index: "A", name: "Team", rating: 800, tags: ["brute force", "greedy"] },
  { key: "158-A", contestId: 158, index: "A", name: "Next Round", rating: 800, tags: ["implementation"] },
  { key: "50-A", contestId: 50, index: "A", name: "Domino piling", rating: 800, tags: ["greedy", "math"] },
  { key: "282-A", contestId: 282, index: "A", name: "Bit++", rating: 800, tags: ["implementation"] },
  { key: "118-A", contestId: 118, index: "A", name: "String Task", rating: 1000, tags: ["implementation", "strings"] },
  { key: "1-A", contestId: 1, index: "A", name: "Theatre Square", rating: 1000, tags: ["math"] },
  { key: "69-A", contestId: 69, index: "A", name: "Young Physicist", rating: 1000, tags: ["implementation", "math"] },
  { key: "58-A", contestId: 58, index: "A", name: "Chat room", rating: 1000, tags: ["greedy", "strings"] },
  { key: "131-A", contestId: 131, index: "A", name: "cAPS lOCK", rating: 1000, tags: ["implementation", "strings"] },
  { key: "479-A", contestId: 479, index: "A", name: "Expression", rating: 1000, tags: ["brute force", "math"] },
  { key: "492-B", contestId: 492, index: "B", name: "Vanya and Lanterns", rating: 1200, tags: ["binary search", "sortings"] },
  { key: "466-A", contestId: 466, index: "A", name: "Cheap Travel", rating: 1200, tags: ["implementation"] },
  { key: "489-B", contestId: 489, index: "B", name: "BerSU Ball", rating: 1200, tags: ["dp", "greedy", "two pointers"] },
  { key: "1352-C", contestId: 1352, index: "C", name: "K-th Not Divisible by n", rating: 1200, tags: ["binary search", "math"] },
  { key: "1363-A", contestId: 1363, index: "A", name: "Odd Selection", rating: 1200, tags: ["implementation", "math"] },
  { key: "520-B", contestId: 520, index: "B", name: "Two Buttons", rating: 1400, tags: ["dfs and similar", "graphs", "greedy", "shortest paths"] },
  { key: "489-C", contestId: 489, index: "C", name: "Given Length and Sum of Digits", rating: 1400, tags: ["dp", "greedy"] },
  { key: "279-B", contestId: 279, index: "B", name: "Books", rating: 1400, tags: ["binary search", "two pointers"] },
  { key: "1348-B", contestId: 1348, index: "B", name: "Phoenix and Beauty", rating: 1400, tags: ["constructive algorithms", "greedy"] },
  { key: "1374-D", contestId: 1374, index: "D", name: "Zero Remainder Array", rating: 1400, tags: ["math", "sortings", "two pointers"] },
  { key: "455-A", contestId: 455, index: "A", name: "Boredom", rating: 1500, tags: ["dp"] },
  { key: "580-C", contestId: 580, index: "C", name: "Kefa and Park", rating: 1500, tags: ["dfs and similar", "graphs", "trees"] },
  { key: "550-A", contestId: 550, index: "A", name: "Two Substrings", rating: 1500, tags: ["dp", "greedy", "strings"] },
  { key: "1338-A", contestId: 1338, index: "A", name: "Powered Addition", rating: 1500, tags: ["greedy", "math"] },
  { key: "371-C", contestId: 371, index: "C", name: "Hamburgers", rating: 1600, tags: ["binary search", "brute force"] },
  { key: "1398-C", contestId: 1398, index: "C", name: "Good Subarrays", rating: 1600, tags: ["data structures", "dp", "math"] },
  { key: "1353-D", contestId: 1353, index: "D", name: "Constructing the Array", rating: 1600, tags: ["constructive algorithms", "data structures"] },
  { key: "466-C", contestId: 466, index: "C", name: "Number of Ways", rating: 1700, tags: ["binary search", "dp", "two pointers"] },
  { key: "339-D", contestId: 339, index: "D", name: "Xenia and Bit Operations", rating: 1700, tags: ["data structures", "trees"] },
  { key: "1365-D", contestId: 1365, index: "D", name: "Solve The Maze", rating: 1700, tags: ["constructive algorithms", "dfs and similar", "graphs"] },
  { key: "1324-E", contestId: 1324, index: "E", name: "Sleeping Schedule", rating: 1700, tags: ["dp"] },
  { key: "474-D", contestId: 474, index: "D", name: "Flowers", rating: 1700, tags: ["dp"] },
  { key: "380-C", contestId: 380, index: "C", name: "Sereja and Brackets", rating: 2000, tags: ["data structures", "trees"] },
  { key: "161-D", contestId: 161, index: "D", name: "Distance in Tree", rating: 1800, tags: ["dfs and similar", "dp", "trees"] },
  { key: "600-E", contestId: 600, index: "E", name: "Lomsat gelral", rating: 2300, tags: ["data structures", "dfs and similar", "dsu", "trees"] },
  { key: "438-D", contestId: 438, index: "D", name: "The Child and Sequence", rating: 2300, tags: ["data structures", "math"] },
];

/** Deterministic PRNG (mulberry32) so seeded charts & curves look consistent. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Codeforces rank label for a given rating. */
export function cfRankForRating(rating: number | null): string | null {
  if (rating == null) return null;
  if (rating < 1200) return "newbie";
  if (rating < 1400) return "pupil";
  if (rating < 1600) return "specialist";
  if (rating < 1900) return "expert";
  if (rating < 2100) return "candidate master";
  if (rating < 2300) return "master";
  if (rating < 2400) return "international master";
  return "grandmaster";
}

/** Build a realistic rating history ending at `targetRating`. */
export function buildRatingCurve(targetRating: number, count: number, trend: RatingTrend, rand: () => number) {
  if (count <= 0) return [];
  const start =
    trend === "rising"
      ? Math.max(800, targetRating - count * 55)
      : trend === "volatile"
        ? Math.max(800, targetRating - 80)
        : Math.max(800, targetRating - 20);
  const points: { oldRating: number; newRating: number }[] = [];
  let prev = start;
  for (let i = 0; i < count; i++) {
    const progress = (i + 1) / count;
    const base = start + (targetRating - start) * progress;
    const jitter = trend === "volatile" ? Math.round((rand() - 0.5) * 160) : Math.round((rand() - 0.5) * 50);
    const next = i === count - 1 ? targetRating : Math.max(700, Math.round(base + jitter));
    points.push({ oldRating: prev, newRating: next });
    prev = next;
  }
  return points;
}

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(n)));

/** Parse a creation/customization FormData into a validated TestAccountConfig. */
export function parseTestConfig(form: FormData): TestAccountConfig {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const raw = form.get(key);
    const n = raw === null || raw === "" ? fallback : Number(raw);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  };
  const bool = (key: string) => form.get(key) === "on" || form.get(key) === "true" || form.get(key) === "1";
  const str = (key: string, fallback = "") => String(form.get(key) ?? fallback).trim();

  const trendRaw = str("ratingTrend", "rising");
  const ratingTrend: RatingTrend = trendRaw === "flat" || trendRaw === "volatile" ? trendRaw : "rising";

  const trainingRaw = str("trainingRole", "none");
  const trainingRole: TrainingRole =
    trainingRaw === "student" || trainingRaw === "trainer" || trainingRaw === "head" ? trainingRaw : "none";

  const coachingRaw = str("coachingRole", "none");
  const coachingRole: CoachingRole =
    coachingRaw === "pool" || coachingRaw === "trainee" || coachingRaw === "coach" || coachingRaw === "pending-coach"
      ? coachingRaw
      : "none";

  const batchRaw = str("batch");
  const batchNum = batchRaw ? Number(batchRaw) : null;
  const batch = batchNum && Number.isInteger(batchNum) && batchNum >= 2000 && batchNum <= 2035 ? batchNum : null;

  const cfVerified = bool("cfVerified");
  const ratingRaw = str("cfRating");
  const cfRating = cfVerified && ratingRaw !== "" && ratingRaw !== "unrated" ? clamp(Number(ratingRaw) || 1400, 600, 3200) : null;

  const spreadRaw = num("solveSpreadDays", 30, 7, 180);
  const solveSpreadDays = spreadRaw <= 7 ? 7 : spreadRaw <= 30 ? 30 : 180;

  const trackSlugs = form
    .getAll("trackSlugs")
    .map((v) => String(v).trim())
    .filter(Boolean);

  return {
    name: str("name").slice(0, 60),
    ttlMinutes: num("ttlMinutes", 60, 15, 1440),
    kind: str("kind", "student") || "student",
    isAdmin: bool("isAdmin"),
    isDeveloper: bool("isDeveloper"),
    batch,
    discordLinked: bool("discordLinked"),
    cfVerified,
    cfRating,
    ratingTrend,
    contestCount: cfVerified && cfRating != null ? num("contestCount", 5, 0, 12) : 0,
    solveCount: cfVerified ? num("solveCount", 35, 0, 150) : 0,
    solveSpreadDays,
    includeStruggles: cfVerified && bool("includeStruggles"),
    solvedQuests: cfVerified ? num("solvedQuests", 6, 0, 25) : 0,
    activeQuest: cfVerified && bool("activeQuest"),
    questCombo: cfVerified ? num("questCombo", 3, 0, 10) : 0,
    dailyStreak: cfVerified ? num("dailyStreak", 3, 0, 7) : 0,
    seedBadges: cfVerified && bool("seedBadges"),
    seedShop: cfVerified && bool("seedShop"),
    trainingRole,
    trackSlugs,
    lectureCount: num("lectureCount", 0, 0, 8),
    coachingRole: cfVerified ? coachingRole : "none",
    seedCoachingWorkspace: cfVerified && bool("seedCoachingWorkspace"),
    duelCount: cfVerified ? num("duelCount", 0, 0, 5) : 0,
    activeDuel: cfVerified && bool("activeDuel"),
    ideFileCount: num("ideFileCount", 0, 0, 3),
    ladderRun: cfVerified && bool("ladderRun"),
  };
}
