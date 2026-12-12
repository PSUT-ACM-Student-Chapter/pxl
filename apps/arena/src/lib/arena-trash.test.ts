import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ARENA_TRASH_RETENTION_DAYS,
  ARENA_TRASH_RETENTION_MS,
  arenaTrashCutoff,
  arenaTrashDaysLeft,
  categoryForArenaTrashKind,
  isArenaTrashKind,
} from "./arena-trash";

test("arenaTrashCutoff subtracts 30 days", () => {
  const now = new Date("2026-12-12T00:00:00.000Z");
  assert.equal(now.getTime() - arenaTrashCutoff(now).getTime(), ARENA_TRASH_RETENTION_MS);
  assert.equal(ARENA_TRASH_RETENTION_DAYS, 30);
});

test("arenaTrashDaysLeft supports default 30-day and custom 365-day retention", () => {
  const deletedAt = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(arenaTrashDaysLeft(deletedAt, deletedAt.getTime()), 30);
  assert.equal(arenaTrashDaysLeft(deletedAt, deletedAt.getTime(), 365), 365);
  assert.equal(arenaTrashDaysLeft(deletedAt, deletedAt.getTime() + ARENA_TRASH_RETENTION_MS + 1000), 0);
});

test("isArenaTrashKind and categoryForArenaTrashKind classify all kinds cleanly", () => {
  assert.equal(isArenaTrashKind("todo_task"), true);
  assert.equal(isArenaTrashKind("hiit_day"), true);
  assert.equal(isArenaTrashKind("unknown"), false);
  assert.equal(categoryForArenaTrashKind("form"), "forms");
  assert.equal(categoryForArenaTrashKind("todo_block"), "todo");
  assert.equal(categoryForArenaTrashKind("track_item"), "training");
  assert.equal(categoryForArenaTrashKind("hiit_edition"), "hiit");
  assert.equal(categoryForArenaTrashKind("coach_goal"), "coach");
});
