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

// Reviews close automatically this long after a lecture is created (or reopened).
export const REVIEW_WINDOW_MINUTES = 30;

/** Open and not past its auto-close time. */
export function acceptingReviews(lecture: { isOpen: boolean; closesAt: Date | null }, now = new Date()) {
  return lecture.isOpen && (lecture.closesAt == null || lecture.closesAt > now);
}
