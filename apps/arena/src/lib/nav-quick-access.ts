import type { NavItem } from "@/components/nav/Dropdown";
import { sanitizePostHogPath } from "./posthog";
import type { NavGroup } from "./nav";

export const NAV_PREFS_STORAGE_KEY = "pxl:nav:prefs:v1";

export type NavLayoutVariant = "control" | "rail" | "sidebar" | "drawer" | "hybrid";
export type NavMruVariant = "off" | "mru_3";

export function isNavLayoutVariant(v: string | undefined): v is NavLayoutVariant {
  return v === "control" || v === "rail" || v === "sidebar" || v === "drawer" || v === "hybrid";
}

export function isNavMruVariant(v: string | undefined): v is NavMruVariant {
  return v === "off" || v === "mru_3";
}

/**
 * Normalize a navigation target for analytics without leaking query tokens/PII
 * and without conflating external URLs, `#event` triggers, or unsafe schemes with Home (`/`).
 */
export function sanitizeNavTarget(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  if (trimmed.startsWith("#")) {
    return trimmed.slice(0, 40);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const host = new URL(trimmed).hostname.toLowerCase();
      return host ? `external:${host}` : "external";
    } catch {
      return "external";
    }
  }
  if (!isSafeRelativeHref(trimmed)) {
    return "/";
  }
  return sanitizePostHogPath(trimmed) ?? "/";
}

export type NavQuickItem = {
  href: string;
  label: string;
  shortLabel: string;
  icon?: string;
  group?: string;
  dot?: boolean;
  badge?: number;
  external?: boolean;
  match?: NavItem["match"];
};

export const NAV_GROUP_KEYS = ["practice", "learn", "compete", "community", "manage"] as const;
export type NavGroupKey = (typeof NAV_GROUP_KEYS)[number];

export const MAX_PINNED_FAVORITES = 3;
export const MAX_RECENT_NAV_ITEMS = 6;

const NAV_GROUP_KEY_SET: ReadonlySet<string> = new Set(NAV_GROUP_KEYS);

export function isNavGroupKey(v: unknown): v is NavGroupKey {
  return typeof v === "string" && NAV_GROUP_KEY_SET.has(v);
}

export type StoredNavPrefs = {
  recent: string[];
  pins: string[];
  openGroups: NavGroupKey[];
  /** True once user toggles or route activity has established an explicit open-groups state. */
  hasCustomOpenGroups: boolean;
  collapsed: boolean;
  feedbackDone: boolean;
};

export const EMPTY_NAV_PREFS: StoredNavPrefs = {
  recent: [],
  pins: [],
  openGroups: [],
  hasCustomOpenGroups: false,
  collapsed: false,
  feedbackDone: false,
};

const SHORT_LABELS: Readonly<Record<string, string>> = {
  "/daily": "Daily",
  "/hiit": "HIIT",
  "/gitgud": "Gitgud",
  "/shop": "Shop",
  "/gifts": "Gifts",
  "/training": "Training",
  "/coach": "Coaching",
  "/contests": "Rounds",
  "/duels": "Duels",
  "/tournaments": "Tournaments",
  "/minidiv": "Mini Div",
  "/teams": "Teams",
  "/icpc": "ICPC",
  "/leaderboard": "Boards",
  "/u": "Players",
  "/forms": "Forms",
  "/todo": "To-do",
  "/wrapped": "Rewind",
  "/me": "Settings",
  "/admin": "Admin",
  "/coach/manage": "Coach Ops",
  "/hiit/manage": "HIIT Ops",
  "/teams/manage": "Teams Ops",
  "/forms/new": "New Form",
  "/contest-mode": "Contest Mode",
};

export const PUBLIC_STATIC_NAV_HREFS: readonly string[] = Object.keys(SHORT_LABELS);

const COLD_START_HREFS = ["/daily", "/contests", "/training", "/gitgud", "/leaderboard", "/duels"] as const;

const COACH_SUB_RE = /^\/coach\/[^/]+(?:\/|$)/;
const ICPC_ADMIN_RE = /^\/icpc\/[^/]+\/admin(?:\/|$)/;
const TRAINING_NAV_HREF_RE = /^\/training\/[a-z0-9_-]{1,64}(?:\/manage)?$/i;
const COACH_NAV_HREF_RE = /^\/coach\/[a-z0-9_.-]{1,64}$/i;

/** Strictly validate an internal relative Arena path (blocks protocol-relative `//`, backslashes, and control chars). */
export function isSafeRelativeHref(raw: string): boolean {
  return (
    raw.startsWith("/") &&
    !raw.startsWith("//") &&
    !raw.includes("\\") &&
    !/[\r\n\0]/.test(raw) &&
    raw.length <= 120
  );
}

/** True only for known top-level static Arena nav paths (safe to aggregate in admin Top Favorites without PII/injection). */
export function isPublicStaticNavHref(raw: string): boolean {
  return Object.hasOwn(SHORT_LABELS, raw);
}

/** True for valid Arena navigation menu destinations stored in `users.nav_prefs` (pins/recent). */
export function isAllowedNavPrefHref(raw: string): boolean {
  if (!isSafeRelativeHref(raw) || raw.includes("#")) return false;
  if (isPublicStaticNavHref(raw) || raw === "/coach?tab=coach") return true;
  if (raw.includes("?")) return false;
  if (TRAINING_NAV_HREF_RE.test(raw)) return true;
  if (COACH_NAV_HREF_RE.test(raw)) {
    const slug = raw.slice("/coach/".length);
    return slug !== "." && slug !== "..";
  }
  return false;
}

/**
 * True on Arena routes that already render a page-level left sidebar (`WithSideMenu` or `StudioSidebar`).
 * Used by the `sidebar` layout variant to auto-collapse so pages never get squeezed by two sidebars.
 */
export function isDoubleSidebarRoute(pathname: string): boolean {
  const path = pathname.split("?")[0];
  if (path === "/admin" || path.startsWith("/admin/")) return true;
  if (path === "/gitgud" || path.startsWith("/gitgud/")) return true;
  if (path === "/todo" || path.startsWith("/todo/")) return true;
  if (ICPC_ADMIN_RE.test(path)) return true;
  if (COACH_SUB_RE.test(path)) return true;
  return false;
}

/** Derive a concise header-safe label for top-bar quick chips. */
export function shortNavLabel(item: Pick<NavItem, "href" | "label" | "dot">): string {
  const baseHref = item.href.split("?")[0];
  if (baseHref === "/contests" && item.dot) return "Live";
  if (Object.hasOwn(SHORT_LABELS, baseHref)) return SHORT_LABELS[baseHref];
  if (baseHref.startsWith("/training/")) {
    const cleaned = item.label.replace(/^My track:\s*/i, "").replace(/^Trainer panel:\s*/i, "").trim();
    return cleaned.length > 14 ? `${cleaned.slice(0, 13)}…` : cleaned;
  }
  const clean = item.label.replace(/^[●🌙🎁✨]\s*/u, "").trim();
  return clean.length > 14 ? `${clean.slice(0, 13)}…` : clean;
}

/** Build a lookup map of every policy-allowed internal nav destination for this viewer. */
export function buildAllowedNavMap(
  groups: readonly NavGroup[],
  staff: NavGroup | null,
): Map<string, NavQuickItem> {
  const map = new Map<string, NavQuickItem>();
  const allGroups = staff ? [...groups, staff] : [...groups];
  for (const g of allGroups) {
    for (const item of g.items) {
      if (item.external || item.event || !isSafeRelativeHref(item.href)) continue;
      if (!map.has(item.href)) {
        map.set(item.href, {
          href: item.href,
          label: item.label,
          shortLabel: shortNavLabel(item),
          icon: item.icon ?? g.icon,
          group: g.label,
          dot: item.dot,
          badge: item.badge,
          match: item.match,
        });
      }
    }
  }
  return map;
}

/** Resolve a visited pathname to its canonical allowed nav href (exact first, then longest matching base path). */
export function matchVisitedNavHref(
  pathname: string,
  allowedMap: ReadonlyMap<string, NavQuickItem>,
): string | null {
  const clean = pathname.split("?")[0];
  if (!clean || clean === "/") return null;
  if (allowedMap.has(clean)) return clean;

  let best: string | null = null;
  let bestBaseLen = -1;
  for (const href of allowedMap.keys()) {
    const base = href.split("?")[0];
    if (base === "/" || base === "/u") continue;
    if (clean === base || clean.startsWith(`${base}/`)) {
      if (base.length > bestBaseLen) {
        best = href;
        bestBaseLen = base.length;
      }
    }
  }
  return best;
}

/** Record a navigation visit into a bounded, deduplicated MRU href list. */
export function recordNavVisit(
  currentRecents: readonly string[],
  pathname: string,
  allowedMap: ReadonlyMap<string, NavQuickItem>,
  maxStored = 6,
): string[] {
  const matched = matchVisitedNavHref(pathname, allowedMap);
  if (!matched) return currentRecents.filter((h) => allowedMap.has(h)).slice(0, maxStored);
  const next = [matched, ...currentRecents.filter((h) => h !== matched && allowedMap.has(h))];
  return next.slice(0, maxStored);
}

/** Toggle a pinned href (capped at `maxPins`, default 3 favorites). */
export function togglePinnedHref(
  currentPins: readonly string[],
  href: string,
  allowedMap: ReadonlyMap<string, NavQuickItem>,
  maxPins = MAX_PINNED_FAVORITES,
): string[] {
  const valid = currentPins.filter((h) => allowedMap.has(h));
  if (valid.includes(href)) {
    return valid.filter((h) => h !== href);
  }
  if (!allowedMap.has(href)) return valid;
  return [...valid, href].slice(0, maxPins);
}

/**
 * Compute up to `maxItems` (default 3) unified top-bar quick shortcuts:
 * Favorites (`★`, pinned) come first, then Recent (`↺`) automatically fills remaining slots,
 * with cold-start defaults only when fewer than `maxItems` exist.
 */
export function computeUnifiedQuickItems({
  pinnedHrefs,
  recentHrefs,
  allowedMap,
  hasLiveContest = false,
  maxItems = 3,
}: {
  pinnedHrefs: readonly string[];
  recentHrefs: readonly string[];
  allowedMap: ReadonlyMap<string, NavQuickItem>;
  hasLiveContest?: boolean;
  maxItems?: number;
}): Array<NavQuickItem & { isPinned: boolean; isRecent: boolean }> {
  const result: Array<NavQuickItem & { isPinned: boolean; isRecent: boolean }> = [];
  const seen = new Set<string>();
  const recentSet = new Set(recentHrefs);

  const tryPush = (href: string, isPinned: boolean, isRecent: boolean) => {
    if (result.length >= maxItems || seen.has(href)) return;
    const item = allowedMap.get(href);
    if (!item) return;
    seen.add(href);
    result.push({ ...item, isPinned, isRecent });
  };

  for (const href of pinnedHrefs.slice(0, MAX_PINNED_FAVORITES)) {
    tryPush(href, true, recentSet.has(href));
  }
  for (const href of recentHrefs) {
    tryPush(href, false, true);
  }
  const defaults = hasLiveContest
    ? ["/contests", ...COLD_START_HREFS.filter((h) => h !== "/contests")]
    : [...COLD_START_HREFS];
  for (const href of defaults) {
    tryPush(href, false, false);
  }
  return result;
}

/** Keep open group keys deduplicated, allowlisted, and in canonical menu order. */
export function canonicalizeOpenGroups(
  groups: readonly unknown[],
  allowedGroups?: readonly NavGroupKey[],
): NavGroupKey[] {
  const allowedSet = allowedGroups ? new Set<string>(allowedGroups) : null;
  const picked = new Set<NavGroupKey>();
  for (const g of groups) {
    if (isNavGroupKey(g) && (!allowedSet || allowedSet.has(g))) {
      picked.add(g);
    }
  }
  return NAV_GROUP_KEYS.filter((k) => picked.has(k));
}

/**
 * Resolve which menu groups should render expanded right now:
 * - Once the user (or their route activity) has established saved `openGroups`, honor that exact list.
 * - For brand-new users with no saved state, calmly expand only the active route's group (or `practice` on Home),
 *   keeping `manage` and other groups collapsed by default.
 */
export function resolveEffectiveOpenGroups({
  prefs,
  activeGroup,
  availableGroups,
}: {
  prefs: Pick<StoredNavPrefs, "openGroups" | "hasCustomOpenGroups">;
  activeGroup: NavGroupKey | null;
  availableGroups: readonly NavGroupKey[];
}): NavGroupKey[] {
  if (prefs.hasCustomOpenGroups) {
    return canonicalizeOpenGroups(prefs.openGroups, availableGroups);
  }
  if (activeGroup && availableGroups.includes(activeGroup)) {
    return [activeGroup];
  }
  if (availableGroups.includes("practice")) {
    return ["practice"];
  }
  return availableGroups.slice(0, 1);
}

/** Toggle a single group open or closed while keeping all other open groups intact. */
export function toggleOpenGroup(
  currentOpenGroups: readonly NavGroupKey[],
  group: NavGroupKey,
  availableGroups: readonly NavGroupKey[],
): { openGroups: NavGroupKey[]; open: boolean } {
  const valid = canonicalizeOpenGroups(currentOpenGroups, availableGroups);
  if (valid.includes(group)) {
    return { openGroups: valid.filter((g) => g !== group), open: false };
  }
  if (!availableGroups.includes(group)) {
    return { openGroups: valid, open: false };
  }
  return { openGroups: canonicalizeOpenGroups([...valid, group], availableGroups), open: true };
}

/**
 * Activity-driven persistence: visiting a page inside `activeGroup` opens that group
 * without closing any groups the user already had open.
 */
export function recordGroupActivity(
  currentOpenGroups: readonly NavGroupKey[],
  activeGroup: NavGroupKey | null,
  availableGroups: readonly NavGroupKey[],
): { openGroups: NavGroupKey[]; changed: boolean } {
  const valid = canonicalizeOpenGroups(currentOpenGroups, availableGroups);
  if (!activeGroup || !availableGroups.includes(activeGroup) || valid.includes(activeGroup)) {
    return { openGroups: valid, changed: false };
  }
  return {
    openGroups: canonicalizeOpenGroups([...valid, activeGroup], availableGroups),
    changed: true,
  };
}

/** Strictly sanitize untrusted nav preferences JSON (used by DB reads, PUT /api/nav-prefs, and localStorage). */
export function sanitizeNavPrefs(raw: unknown): StoredNavPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...EMPTY_NAV_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  const dedupeHrefs = (arr: unknown, max: number): string[] => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of arr) {
      if (typeof v !== "string" || !isAllowedNavPrefHref(v) || seen.has(v)) continue;
      seen.add(v);
      out.push(v);
      if (out.length >= max) break;
    }
    return out;
  };

  const openGroups = Array.isArray(obj.openGroups) ? canonicalizeOpenGroups(obj.openGroups) : [];
  const hasCustomOpenGroups =
    obj.hasCustomOpenGroups === true ||
    (obj.hasCustomOpenGroups !== false && Array.isArray(obj.openGroups) && openGroups.length > 0);

  return {
    recent: dedupeHrefs(obj.recent, MAX_RECENT_NAV_ITEMS),
    pins: dedupeHrefs(obj.pins, MAX_PINNED_FAVORITES),
    openGroups,
    hasCustomOpenGroups,
    collapsed: obj.collapsed === true,
    feedbackDone: obj.feedbackDone === true,
  };
}

/** Parse and validate a `PUT /api/nav-prefs` JSON payload. */
export function parseNavPrefsRequestJson(
  rawText: string,
): { ok: true; prefs: StoredNavPrefs } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Invalid JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Invalid nav preferences payload" };
  }
  return { ok: true, prefs: sanitizeNavPrefs(parsed) };
}

/** Lightweight bounded per-user fixed-window rate limiter for preference writes. */
export function createNavPrefsRateLimiter({
  windowMs = 60_000,
  maxWrites = 20,
  maxTrackedUsers = 1000,
}: {
  windowMs?: number;
  maxWrites?: number;
  maxTrackedUsers?: number;
} = {}) {
  const windows = new Map<string, { count: number; resetAt: number }>();

  return function allowWrite(userId: string, now = Date.now()): boolean {
    const existing = windows.get(userId);
    if (!existing || existing.resetAt <= now) {
      if (existing) windows.delete(userId);
      if (windows.size >= maxTrackedUsers) {
        for (const [key, entry] of windows) {
          if (entry.resetAt <= now) windows.delete(key);
        }
        if (windows.size >= maxTrackedUsers) {
          const oldestKey = windows.keys().next().value;
          if (oldestKey) windows.delete(oldestKey);
        }
      }
      windows.set(userId, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= maxWrites) {
      return false;
    }
    existing.count += 1;
    return true;
  };
}

/** Compare two sanitized StoredNavPrefs objects for deep equality (used to avoid redundant DB sync writes). */
export function navPrefsEqual(a: StoredNavPrefs, b: StoredNavPrefs): boolean {
  if (
    a.collapsed !== b.collapsed ||
    a.feedbackDone !== b.feedbackDone ||
    a.hasCustomOpenGroups !== b.hasCustomOpenGroups ||
    a.recent.length !== b.recent.length ||
    a.pins.length !== b.pins.length ||
    a.openGroups.length !== b.openGroups.length
  ) {
    return false;
  }
  return (
    a.recent.every((v, i) => v === b.recent[i]) &&
    a.pins.every((v, i) => v === b.pins[i]) &&
    a.openGroups.every((v, i) => v === b.openGroups[i])
  );
}

/**
 * Parse a single fixed-key `localStorage` nav prefs blob scoped to `viewerScope`.
 * Returns `mismatch: true` when stored data belongs to a different account (or signed-in user after logout)
 * so the caller clears/overwrites it cleanly on shared PSUT lab PCs.
 */
export function readScopedNavPrefs(
  raw: string | null,
  viewerScope: string,
): { prefs: StoredNavPrefs; mismatch: boolean } {
  if (!raw) return { prefs: { ...EMPTY_NAV_PREFS }, mismatch: false };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { prefs: { ...EMPTY_NAV_PREFS }, mismatch: true };
    }
    if (parsed.scope !== viewerScope) {
      return { prefs: { ...EMPTY_NAV_PREFS }, mismatch: true };
    }
    return {
      prefs: sanitizeNavPrefs(parsed),
      mismatch: false,
    };
  } catch {
    return { prefs: { ...EMPTY_NAV_PREFS }, mismatch: true };
  }
}

export function serializeScopedNavPrefs(viewerScope: string, prefs: StoredNavPrefs): string {
  const clean = sanitizeNavPrefs(prefs);
  return JSON.stringify({
    scope: viewerScope,
    ...clean,
  });
}
