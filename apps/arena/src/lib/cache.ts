import "server-only";
import { revalidateTag, unstable_cache } from "next/cache";

/**
 * Wrap an async loader in Next.js's cross-request data cache, falling back to
 * a direct call when running outside Next.js (e.g. characterization tests).
 *
 * Note: return values are JSON-serialized by Next.js, so Dates and Maps must
 * be reconstructed by the caller outside `cached(...)`.
 */
export function cached<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[],
  options: { revalidate?: number | false; tags?: string[] },
): (...args: A) => Promise<R> {
  const wrapped = unstable_cache(fn, keyParts, options);
  return async (...args: A) => {
    try {
      return await wrapped(...args);
    } catch (e) {
      if (e instanceof Error && (e.message.includes("incrementalCache") || e.message.includes("over 2MB"))) return fn(...args);
      throw e;
    }
  };
}

/** Invalidate a cache tag immediately, ignoring calls outside a Next.js server context. */
export function bustTag(tag: string) {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    // Outside a Next.js request (scripts/tests) — nothing to revalidate.
  }
}
