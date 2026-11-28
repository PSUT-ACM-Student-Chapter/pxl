// Pure types, prefilled templates and FormData parser for ephemeral test accounts in PXL Reviews.

export type ReviewsTestRole = "trainer" | "admin";
export type ScoreProfile = "high" | "mixed" | "low";

export type ReviewsTestConfig = {
  role: ReviewsTestRole;
  name: string;
  ttlMinutes: number; // 15..1440
  lectureCount: number; // 0..8
  openLectures: number; // 0..2
  reviewsPerLecture: number; // 0..20
  scoreProfile: ScoreProfile;
  heldComments: number; // 0..5
  reportedComments: number; // 0..3
};

export type ReviewsTestTemplate = {
  id: string;
  label: string;
  badge: string;
  description: string;
  config: ReviewsTestConfig;
};

export const TTL_OPTIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 360, label: "6 hours" },
  { minutes: 1440, label: "24 hours" },
] as const;

export const MAX_ACTIVE_TEST_ACCOUNTS = 12;

export const DEFAULT_REVIEWS_CONFIG: ReviewsTestConfig = {
  role: "trainer",
  name: "",
  ttlMinutes: 60,
  lectureCount: 3,
  openLectures: 1,
  reviewsPerLecture: 8,
  scoreProfile: "mixed",
  heldComments: 1,
  reportedComments: 0,
};

export const REVIEWS_TEST_TEMPLATES: ReviewsTestTemplate[] = [
  {
    id: "new-trainer",
    label: "New Trainer",
    badge: "EMPTY",
    description: "Trainer portal with zero lectures — tests empty states and creating your first lecture.",
    config: {
      ...DEFAULT_REVIEWS_CONFIG,
      role: "trainer",
      name: "Test New Trainer",
      lectureCount: 0,
      openLectures: 0,
      reviewsPerLecture: 0,
      heldComments: 0,
      reportedComments: 0,
    },
  },
  {
    id: "active-trainer",
    label: "Active Trainer",
    badge: "TRAINER",
    description: "4 lectures across levels (1 currently open with live code) + ~10 mixed reviews each for trends.",
    config: {
      ...DEFAULT_REVIEWS_CONFIG,
      role: "trainer",
      name: "Test Active Trainer",
      lectureCount: 4,
      openLectures: 1,
      reviewsPerLecture: 10,
      scoreProfile: "mixed",
      heldComments: 1,
      reportedComments: 0,
    },
  },
  {
    id: "moderation-demo",
    label: "Moderation Queue",
    badge: "MODERATION",
    description: "2 lectures with filter-held and trainer-reported comments plus varied scores.",
    config: {
      ...DEFAULT_REVIEWS_CONFIG,
      role: "trainer",
      name: "Test Moderation Trainer",
      lectureCount: 2,
      openLectures: 1,
      reviewsPerLecture: 12,
      scoreProfile: "low",
      heldComments: 3,
      reportedComments: 2,
    },
  },
  {
    id: "test-admin",
    label: "Sandboxed Admin",
    badge: "ADMIN",
    description: "Ephemeral admin account — all prod mutations, invites and moderation actions are intercepted.",
    config: {
      ...DEFAULT_REVIEWS_CONFIG,
      role: "admin",
      name: "Test Admin",
      lectureCount: 0,
      openLectures: 0,
      reviewsPerLecture: 0,
      heldComments: 0,
      reportedComments: 0,
    },
  },
];

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(n)));

export function parseReviewsTestConfig(form: FormData): ReviewsTestConfig {
  const num = (key: string, fallback: number, min: number, max: number) => {
    const raw = form.get(key);
    const n = raw === null || raw === "" ? fallback : Number(raw);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  };
  const str = (key: string, fallback = "") => String(form.get(key) ?? fallback).trim();

  const role: ReviewsTestRole = str("role") === "admin" ? "admin" : "trainer";
  const profileRaw = str("scoreProfile", "mixed");
  const scoreProfile: ScoreProfile = profileRaw === "high" || profileRaw === "low" ? profileRaw : "mixed";

  const lectureCount = role === "trainer" ? num("lectureCount", 3, 0, 8) : 0;
  const openLectures = role === "trainer" ? num("openLectures", 1, 0, Math.min(2, lectureCount)) : 0;

  return {
    role,
    name: str("name").slice(0, 60),
    ttlMinutes: num("ttlMinutes", 60, 15, 1440),
    lectureCount,
    openLectures,
    reviewsPerLecture: role === "trainer" ? num("reviewsPerLecture", 8, 0, 20) : 0,
    scoreProfile,
    heldComments: role === "trainer" ? num("heldComments", 0, 0, 5) : 0,
    reportedComments: role === "trainer" ? num("reportedComments", 0, 0, 3) : 0,
  };
}
