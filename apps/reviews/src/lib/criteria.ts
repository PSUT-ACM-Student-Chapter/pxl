// The questions every student answers. Keep keys in sync with the reviews table.
export const CRITERIA = [
  { key: "clarity", label: "Clarity", hint: "Were the ideas explained clearly?" },
  { key: "pace", label: "Pace", hint: "Was the speed right for the room?" },
  { key: "interactivity", label: "Interactivity", hint: "Did the trainer interact with the room & answer questions?" },
  { key: "overall", label: "Overall", hint: "Your overall rating of this lecture." },
] as const;

export type CriterionKey = (typeof CRITERIA)[number]["key"];

export const DIFFICULTY = [
  { key: "too_easy", label: "Too easy" },
  { key: "just_right", label: "Just right" },
  { key: "too_hard", label: "Too hard" },
] as const;

export const LEVELS = ["level_0", "level_1", "level_2"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  level_0: "Level 0",
  level_1: "Level 1",
  level_2: "Level 2",
};

// Lectures with fewer reviews than this are not exported to Drive, so a trainer
// cannot guess who wrote a review in a near-empty room.
export const MIN_REVIEWS_FOR_EXPORT = Number(process.env.MIN_REVIEWS_FOR_EXPORT ?? 3);

// How long a lecture accepts reviews after it is opened (admin can pick).
export const REVIEW_WINDOWS_HOURS = [1, 2, 3, 6, 12, 24] as const;
export const DEFAULT_REVIEW_WINDOW_HOURS = 3;

export function acceptingReviews(lecture: { isOpen: boolean; closesAt: Date | null }, now = new Date()) {
  return lecture.isOpen && (lecture.closesAt == null || lecture.closesAt > now);
}
