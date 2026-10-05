// The questions every student answers. Keep keys in sync with the reviews table.
export const CRITERIA = [
  { key: "clarity", label: "Clarity", hint: "Were the ideas explained clearly?" },
  { key: "pace", label: "Pace", hint: "Was the speed right for the room?" },
  { key: "problems", label: "Problem set", hint: "Were the problems well chosen?" },
  { key: "engagement", label: "Engagement", hint: "Did the trainer interact & answer questions?" },
  { key: "preparation", label: "Preparation", hint: "Did the session feel prepared?" },
  { key: "overall", label: "Overall", hint: "Your overall rating of this lecture." },
] as const;

export type CriterionKey = (typeof CRITERIA)[number]["key"];

export const DIFFICULTY = [
  { key: "too_easy", label: "Too easy" },
  { key: "just_right", label: "Just right" },
  { key: "too_hard", label: "Too hard" },
] as const;

export const LEVELS = ["beginner", "intermediate", "advanced"] as const;

// Lectures with fewer reviews than this are not exported to Drive, so a trainer
// cannot guess who wrote a review in a near-empty room.
export const MIN_REVIEWS_FOR_EXPORT = Number(process.env.MIN_REVIEWS_FOR_EXPORT ?? 3);
