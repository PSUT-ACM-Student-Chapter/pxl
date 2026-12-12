export const STUDENT_DOMAIN = "std.psut.edu.jo";
export const BATCH_MIN_YEAR = 2000;

const STUDENT_LOCAL_RE = /^[a-z]{3}(\d{4})\d{4}$/;

/**
 * Extract the intake batch year from a PSUT student email (`abcYYYYNNNN@std.psut.edu.jo`:
 * 3 letters followed by 8 digits, where the first 4 digits are the intake year).
 * Returns null if the email doesn't match or the year is outside `BATCH_MIN_YEAR..maxYear`.
 */
export function batchFromStudentEmail(
  email: string | null | undefined,
  maxYear = new Date().getFullYear(),
): number | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  if (at <= 0 || trimmed.indexOf("@", at + 1) !== -1) return null;
  if (trimmed.slice(at + 1) !== STUDENT_DOMAIN) return null;
  const m = STUDENT_LOCAL_RE.exec(trimmed.slice(0, at));
  if (!m) return null;
  const year = Number(m[1]);
  if (!Number.isInteger(year) || year < BATCH_MIN_YEAR || year > maxYear) return null;
  return year;
}
