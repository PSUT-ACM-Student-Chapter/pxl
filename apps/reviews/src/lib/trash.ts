// Pure retention & labeling helpers for PXL Reviews Trash (no server-only import so unit tests run directly).

export const REVIEWS_TRASH_RETENTION_DAYS = 30;
export const REVIEWS_TRASH_RETENTION_MS = REVIEWS_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type ReviewsTrashKind = "lecture" | "review" | "trainer" | "role";

export function isReviewsTrashKind(v: unknown): v is ReviewsTrashKind {
  return v === "lecture" || v === "review" || v === "trainer" || v === "role";
}

/** Timestamp before which trashed Reviews items are eligible for automatic permanent deletion. */
export function reviewsTrashCutoff(now = new Date()): Date {
  return new Date(now.getTime() - REVIEWS_TRASH_RETENTION_MS);
}

/** Whole days remaining before automatic permanent deletion (clamped at 0). */
export function reviewsTrashDaysLeft(deletedAt: Date, nowMs: number): number {
  const remainingMs = deletedAt.getTime() + REVIEWS_TRASH_RETENTION_MS - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
}
