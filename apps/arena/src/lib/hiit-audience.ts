/**
 * HIIT edition audience & placement rules (#823). Pure, DB-free and unit-tested.
 *
 * - Audience: who may see and join an edition. Empty = everyone. Otherwise a viewer must match EVERY
 *   criterion that is set (rating range AND batch AND member kind); people on the `userIds` list always match.
 * - Placement: where an edition is promoted. `featured` = Home card, nav dot and /hiit list;
 *   `listed` = only the /hiit list; `unlisted` = reachable by direct link only.
 * - `showLocked`: people outside the audience see a "🔒 For 1400+" teaser on /hiit instead of nothing.
 */

export const HIIT_PLACEMENTS = ["featured", "listed", "unlisted"] as const;
export type HiitPlacement = (typeof HIIT_PLACEMENTS)[number];

export const HIIT_RATING_SOURCES = ["cf", "pxl", "either"] as const;
export type HiitRatingSource = (typeof HIIT_RATING_SOURCES)[number];

export const HIIT_RATING_MIN = 0;
export const HIIT_RATING_MAX = 4000;
export const HIIT_AUDIENCE_MAX_PEOPLE = 500;

export type HiitAudience = {
  minRating?: number;
  maxRating?: number;
  ratingSource?: HiitRatingSource;
  batches?: number[];
  memberKinds?: string[];
  userIds?: string[];
  showLocked?: boolean;
};

export type HiitAudienceViewer = {
  id: string;
  kind: string | null;
  batch: number | null;
  cfRating: number | null;
  arenaRating: number | null;
};

/** `open` = can see & join, `locked` = sees a teaser only, `hidden` = edition does not exist for them. */
export type HiitEditionAccess = "open" | "locked" | "hidden";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ratingOrUndefined(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() === "" ? NaN : Number(v);
  return Number.isInteger(n) && n >= HIIT_RATING_MIN && n <= HIIT_RATING_MAX ? n : undefined;
}

/** Sanitize an untrusted JSON/object into a canonical audience (drops unknown keys, bad values, duplicates). */
export function normalizeHiitAudience(raw: unknown): HiitAudience {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const out: HiitAudience = {};
  let min = ratingOrUndefined(obj.minRating);
  let max = ratingOrUndefined(obj.maxRating);
  if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
  if (min !== undefined && min > 0) out.minRating = min;
  if (max !== undefined) out.maxRating = max;
  if (out.minRating !== undefined || out.maxRating !== undefined) {
    const src = (HIIT_RATING_SOURCES as readonly string[]).includes(String(obj.ratingSource)) ? (obj.ratingSource as HiitRatingSource) : "cf";
    out.ratingSource = src;
  }
  if (Array.isArray(obj.batches)) {
    const batches = [...new Set(obj.batches.map(Number).filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100))].sort((x, y) => x - y);
    if (batches.length) out.batches = batches;
  }
  if (Array.isArray(obj.memberKinds)) {
    const kinds = [
      ...new Set(obj.memberKinds.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter((v) => v.length > 0 && v.length <= 64)),
    ];
    if (kinds.length) out.memberKinds = kinds;
  }
  if (Array.isArray(obj.userIds)) {
    const ids = [...new Set(obj.userIds.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)).map((v) => v.toLowerCase()))].slice(
      0,
      HIIT_AUDIENCE_MAX_PEOPLE,
    );
    if (ids.length) out.userIds = ids;
  }
  if (obj.showLocked === true && !isOpenHiitAudience(out)) out.showLocked = true;
  return out;
}

export function normalizeHiitPlacement(raw: unknown): HiitPlacement {
  return (HIIT_PLACEMENTS as readonly string[]).includes(String(raw)) ? (raw as HiitPlacement) : "featured";
}

/** Any rule set (rating, batch, member kind), ignoring hand-picked people. */
export function hasHiitAudienceCriteria(a: HiitAudience): boolean {
  return a.minRating !== undefined || a.maxRating !== undefined || Boolean(a.batches?.length) || Boolean(a.memberKinds?.length);
}

/** True when the edition is open to everyone (no rating, batch, kind, or people restriction). */
export function isOpenHiitAudience(a: HiitAudience | null | undefined): boolean {
  if (!a) return true;
  return !hasHiitAudienceCriteria(a) && !a.userIds?.length;
}

function ratingMatches(a: HiitAudience, v: HiitAudienceViewer): boolean {
  if (a.minRating === undefined && a.maxRating === undefined) return true;
  const src = a.ratingSource ?? "cf";
  const values = (src === "cf" ? [v.cfRating] : src === "pxl" ? [v.arenaRating] : [v.cfRating, v.arenaRating]).filter(
    (r): r is number => typeof r === "number" && r > 0,
  );
  // Unrated members only fit editions with no lower bound (e.g. "up to 1200" beginner tracks).
  if (!values.length) return a.minRating === undefined;
  return values.some((r) => (a.minRating === undefined || r >= a.minRating) && (a.maxRating === undefined || r <= a.maxRating));
}

/** Does `viewer` belong to this audience? Anonymous viewers only match open audiences. */
export function matchesHiitAudience(a: HiitAudience | null | undefined, viewer: HiitAudienceViewer | null): boolean {
  if (isOpenHiitAudience(a)) return true;
  if (!viewer || !a) return false;
  if (a.userIds?.includes(viewer.id.toLowerCase())) return true;
  if (!hasHiitAudienceCriteria(a)) return false;
  if (!ratingMatches(a, viewer)) return false;
  if (a.batches?.length && (viewer.batch == null || !a.batches.includes(viewer.batch))) return false;
  if (a.memberKinds?.length && (!viewer.kind || !a.memberKinds.includes(viewer.kind))) return false;
  return true;
}

/**
 * Effective access for one viewer. `bypass` covers people who must always see the edition
 * (its editors, global HIIT managers, and members who already joined before the rules changed).
 */
export function hiitEditionAccess(
  edition: { audience: HiitAudience | null | undefined },
  viewer: HiitAudienceViewer | null,
  bypass = false,
): HiitEditionAccess {
  if (bypass || matchesHiitAudience(edition.audience, viewer)) return "open";
  return edition.audience?.showLocked ? "locked" : "hidden";
}

const RATING_LABEL: Record<HiitRatingSource, string> = { cf: "Codeforces", pxl: "PXL", either: "Codeforces or PXL" };

/**
 * Short plain-English summary, e.g. "Codeforces rating 1400+ and Batch 2024 and Students".
 * `peopleCount` overrides the `userIds` count (the manage form previews handles before they are resolved).
 */
export function describeHiitAudience(
  a: HiitAudience | null | undefined,
  kindLabels?: ReadonlyMap<string, string>,
  peopleCount = a?.userIds?.length ?? 0,
): string {
  const parts: string[] = [];
  if (a && (a.minRating !== undefined || a.maxRating !== undefined)) {
    const src = RATING_LABEL[a.ratingSource ?? "cf"];
    const range =
      a.minRating !== undefined && a.maxRating !== undefined
        ? `${a.minRating}–${a.maxRating}`
        : a.minRating !== undefined
          ? `${a.minRating}+`
          : `up to ${a.maxRating}`;
    parts.push(`${src} rating ${range}`);
  }
  if (a?.batches?.length) parts.push(`Batch ${a.batches.join(", ")}`);
  if (a?.memberKinds?.length) parts.push(a.memberKinds.map((k) => kindLabels?.get(k) ?? k).join(", "));
  const people = `${peopleCount === 1 ? "1 person" : `${peopleCount} people`} picked by name`;
  if (!parts.length) return peopleCount ? people : "Everyone";
  // Rules are ANDed, so say "and" rather than a neutral separator.
  return peopleCount ? `${parts.join(" and ")} (plus ${people})` : parts.join(" and ");
}

/** Is this edition promoted on Home / the nav dot? Only featured editions are. */
export function isHiitFeatured(placement: string | null | undefined): boolean {
  return normalizeHiitPlacement(placement) === "featured";
}
