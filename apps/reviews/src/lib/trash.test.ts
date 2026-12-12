import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REVIEWS_TRASH_RETENTION_DAYS,
  REVIEWS_TRASH_RETENTION_MS,
  isReviewsTrashKind,
  reviewsTrashCutoff,
  reviewsTrashDaysLeft,
} from "./trash";

test("reviewsTrashCutoff subtracts 30 days from now", () => {
  const now = new Date("2026-12-12T00:00:00.000Z");
  const cutoff = reviewsTrashCutoff(now);
  assert.equal(now.getTime() - cutoff.getTime(), REVIEWS_TRASH_RETENTION_MS);
  assert.equal(REVIEWS_TRASH_RETENTION_DAYS, 30);
});

test("reviewsTrashDaysLeft clamps at 0 and rounds up partial days", () => {
  const deletedAt = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(reviewsTrashDaysLeft(deletedAt, deletedAt.getTime()), 30);
  assert.equal(reviewsTrashDaysLeft(deletedAt, deletedAt.getTime() + 29 * 86_400_000 + 1000), 1);
  assert.equal(reviewsTrashDaysLeft(deletedAt, deletedAt.getTime() + REVIEWS_TRASH_RETENTION_MS + 1000), 0);
});

test("isReviewsTrashKind accepts valid kinds only", () => {
  assert.equal(isReviewsTrashKind("lecture"), true);
  assert.equal(isReviewsTrashKind("review"), true);
  assert.equal(isReviewsTrashKind("trainer"), true);
  assert.equal(isReviewsTrashKind("role"), true);
  assert.equal(isReviewsTrashKind("admin"), false);
});
