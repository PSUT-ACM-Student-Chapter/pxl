/** Pure pagination helpers shared by client and server list views. */

export type PageSlice<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  /** 1-indexed first item number on this page (0 when total === 0). */
  start: number;
  /** 1-indexed last item number on this page (0 when total === 0). */
  end: number;
};

/** Parse a `?page=` query param safely into a positive integer (defaults to 1). */
export function parsePageParam(raw: unknown): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** Clamp a 1-indexed page number and slice `items` for that page. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): PageSlice<T> {
  const size = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Number.isFinite(page) ? Math.min(Math.max(1, Math.floor(page)), totalPages) : 1;
  const offset = (safePage - 1) * size;
  const slice = items.slice(offset, offset + size);
  return {
    items: slice,
    page: safePage,
    pageSize: size,
    total,
    totalPages,
    start: total === 0 ? 0 : offset + 1,
    end: total === 0 ? 0 : offset + slice.length,
  };
}

export type PageToken = number | "ellipsis";

/**
 * Compact page number strip with ellipses, e.g. [1, "ellipsis", 4, 5, 6, "ellipsis", 12].
 * Always includes first, last, current, and `siblings` pages around current.
 */
export function pageTokens(current: number, totalPages: number, siblings = 1): PageToken[] {
  if (totalPages <= 1) return [1];
  const safe = Math.min(Math.max(1, current), totalPages);
  // If everything fits comfortably without ellipses, show all page numbers.
  if (totalPages <= siblings * 2 + 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const left = Math.max(2, safe - siblings);
  const right = Math.min(totalPages - 1, safe + siblings);
  const tokens: PageToken[] = [1];
  if (left > 2) tokens.push("ellipsis");
  for (let p = left; p <= right; p++) tokens.push(p);
  if (right < totalPages - 1) tokens.push("ellipsis");
  tokens.push(totalPages);
  return tokens;
}
