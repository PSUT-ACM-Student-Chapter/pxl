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

// The two written answers every review must include (so the trainer always
// gets something to act on). A short sentence at least: "ok" doesn't count.
export const COMMENTS = [
  { key: "liked", label: "What was nice?", hint: "Something the trainer should keep doing." },
  { key: "improve", label: "What could be better?", hint: "One thing that would make the next lecture better." },
] as const;
export const COMMENT_MIN = 10;
export const COMMENT_MAX = 1000;

/** Why a written answer can't be sent yet, or null if it's fine. */
export function commentIssue(text: string | null | undefined): "empty" | "short" | null {
  const t = (text ?? "").trim();
  if (!t) return "empty";
  if (t.length < COMMENT_MIN) return "short";
  return null;
}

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
