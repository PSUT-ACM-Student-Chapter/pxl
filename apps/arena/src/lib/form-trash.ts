// Pure retention helpers for the Forms Trash Bin (no server-only import so unit tests can run directly).

export const FORM_TRASH_RETENTION_DAYS = 365;
export const FORM_TRASH_RETENTION_MS = FORM_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** Timestamp before which trashed forms are eligible for automatic permanent deletion. */
export function formTrashCutoff(now = new Date()): Date {
  return new Date(now.getTime() - FORM_TRASH_RETENTION_MS);
}

/** Date when a trashed form will be automatically permanently deleted. */
export function formTrashPurgeDate(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + FORM_TRASH_RETENTION_MS);
}

/** Whole days remaining before automatic permanent deletion (clamped at 0). */
export function formTrashDaysLeft(deletedAt: Date, nowMs: number): number {
  const remainingMs = deletedAt.getTime() + FORM_TRASH_RETENTION_MS - nowMs;
  if (remainingMs <= 0) return 0;
  return Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
}
