import assert from "node:assert/strict";
import test from "node:test";
import {
  FORM_TRASH_RETENTION_DAYS,
  FORM_TRASH_RETENTION_MS,
  formTrashCutoff,
  formTrashDaysLeft,
  formTrashPurgeDate,
} from "./form-trash";

const DAY_MS = 24 * 60 * 60 * 1000;

test("formTrashCutoff subtracts exactly FORM_TRASH_RETENTION_DAYS", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const cutoff = formTrashCutoff(now);
  assert.equal(now.getTime() - cutoff.getTime(), FORM_TRASH_RETENTION_MS);
  assert.equal(FORM_TRASH_RETENTION_DAYS, 365);
});

test("formTrashPurgeDate adds retention window to deletedAt", () => {
  const deletedAt = new Date("2026-01-01T00:00:00Z");
  const purge = formTrashPurgeDate(deletedAt);
  assert.equal(purge.toISOString(), "2027-01-01T00:00:00.000Z");
});

test("formTrashDaysLeft returns rounded-up days remaining and clamps to 0", () => {
  const deletedAt = new Date("2026-01-01T00:00:00Z");

  // Just deleted -> full 365 days left
  assert.equal(formTrashDaysLeft(deletedAt, deletedAt.getTime()), 365);

  // 10 days + 1 hour later -> 355 days left (ceil of 354.958)
  assert.equal(formTrashDaysLeft(deletedAt, deletedAt.getTime() + 10 * DAY_MS + 3600_000), 355);

  // Half a day before expiry -> 1 day left
  assert.equal(formTrashDaysLeft(deletedAt, deletedAt.getTime() + 364.5 * DAY_MS), 1);

  // Exactly at or past expiry -> 0 days left
  assert.equal(formTrashDaysLeft(deletedAt, deletedAt.getTime() + 365 * DAY_MS), 0);
  assert.equal(formTrashDaysLeft(deletedAt, deletedAt.getTime() + 400 * DAY_MS), 0);
});
