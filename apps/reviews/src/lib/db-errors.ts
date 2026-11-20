// Drizzle wraps the driver's error (DrizzleQueryError, message "Failed query: …"),
// so the index name is only on its `cause`.

/** True when `e` is a unique-index violation of `index`. */
export function isUniqueViolation(e: unknown, index: string) {
  const cause = (e as { cause?: { code?: string; constraint_name?: string } } | null)?.cause;
  return cause?.code === "23505" && cause.constraint_name === index;
}
