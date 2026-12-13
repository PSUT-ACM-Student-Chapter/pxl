import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time comparison for a contest's private projector URL secret (`?key=...`).
 * Returns false if either value is missing or lengths differ.
 */
export function verifyProjectorKey(
  expected: string | null | undefined,
  provided: string | null | undefined,
): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}
