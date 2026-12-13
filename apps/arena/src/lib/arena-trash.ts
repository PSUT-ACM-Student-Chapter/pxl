// Pure retention & type helpers for Arena Unified Trash (no server-only import so unit tests run directly).

export const ARENA_TRASH_RETENTION_DAYS = 30;
export const ARENA_TRASH_RETENTION_MS = ARENA_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type ArenaTrashKind =
  | "form"
  | "todo_block"
  | "todo_task"
  | "track_item"
  | "track_template"
  | "hiit_edition"
  | "hiit_day"
  | "coach_goal"
  | "coach_topic"
  | "coach_note"
  | "trainee_note"
  | "coach_chart";

const VALID_KINDS = new Set<string>([
  "form",
  "todo_block",
  "todo_task",
  "track_item",
  "track_template",
  "hiit_edition",
  "hiit_day",
  "coach_goal",
  "coach_topic",
  "coach_note",
  "trainee_note",
  "coach_chart",
]);

export function isArenaTrashKind(v: unknown): v is ArenaTrashKind {
  return typeof v === "string" && VALID_KINDS.has(v);
}

export type ArenaTrashCategory = "all" | "todo" | "forms" | "training" | "hiit" | "coach" | "ide";

export function categoryForArenaTrashKind(kind: ArenaTrashKind): Exclude<ArenaTrashCategory, "all" | "ide"> {
  if (kind === "form") return "forms";
  if (kind === "todo_block" || kind === "todo_task") return "todo";
  if (kind === "track_item" || kind === "track_template") return "training";
  if (kind === "hiit_edition" || kind === "hiit_day") return "hiit";
  return "coach";
}

/** Timestamp before which 30-day Arena trashed items are eligible for automatic permanent deletion. */
export function arenaTrashCutoff(now = new Date()): Date {
  return new Date(now.getTime() - ARENA_TRASH_RETENTION_MS);
}

/** Whole days remaining before automatic permanent deletion (clamped at 0). */
export function arenaTrashDaysLeft(deletedAt: Date, nowMs: number, retentionDays = ARENA_TRASH_RETENTION_DAYS): number {
  const remainingMs = deletedAt.getTime() + retentionDays * 24 * 60 * 60 * 1000 - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
}
