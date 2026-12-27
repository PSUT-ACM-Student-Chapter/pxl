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

export type StoredNavPrefs = {
  recent: string[];
  pins: string[];
  collapsed: boolean;
  feedbackDone: boolean;
};

const EMPTY_PREFS: StoredNavPrefs = {
  recent: [],
  pins: [],
  collapsed: false,
  feedbackDone: false,
};

const SHORT_LABELS: Readonly<Record<string, string>> = {
  "/daily": "Daily",
  "/hiit": "HIIT",
  "/gitgud": "Gitgud",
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
  "/admin": "Admin",
  "/coach/manage": "Coach Ops",
  "/hiit/manage": "HIIT Ops",
  "/teams/manage": "Teams Ops",
  "/forms/new": "New Form",
  "/contest-mode": "Contest Mode",
};

const COLD_START_HREFS = ["/daily", "/contests", "/training", "/gitgud", "/leaderboard", "/duels"] as const;

const COACH_SUB_RE = /^\/coach\/[^/]+(?:\/|$)/;
const ICPC_ADMIN_RE = /^\/icpc\/[^/]+\/admin(?:\/|$)/;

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

/** Toggle a pinned href (capped at `maxPins`). */
export function togglePinnedHref(
  currentPins: readonly string[],
  href: string,
  allowedMap: ReadonlyMap<string, NavQuickItem>,
  maxPins = 4,
): string[] {
  const valid = currentPins.filter((h) => allowedMap.has(h));
  if (valid.includes(href)) {
    return valid.filter((h) => h !== href);
  }
  if (!allowedMap.has(href)) return valid;
  return [...valid, href].slice(0, maxPins);
}

function buildQuickStrip(
  primaryHrefs: readonly string[],
  allowedMap: ReadonlyMap<string, NavQuickItem>,
  hasLiveContest: boolean,
  maxItems: number,
): Array<NavQuickItem & { fromPrimary: boolean }> {
  const result: Array<NavQuickItem & { fromPrimary: boolean }> = [];
  const seen = new Set<string>();

  const tryPush = (href: string, fromPrimary: boolean) => {
    if (result.length >= maxItems || seen.has(href)) return;
    const item = allowedMap.get(href);
    if (!item) return;
    seen.add(href);
    result.push({ ...item, fromPrimary });
  };

  for (const href of primaryHrefs) tryPush(href, true);
  const defaults = hasLiveContest
    ? ["/contests", ...COLD_START_HREFS.filter((h) => h !== "/contests")]
    : [...COLD_START_HREFS];
  for (const href of defaults) tryPush(href, false);
  return result;
}

/** Compute up to `maxItems` (default 3) Most Recently Used header shortcuts with cold-start defaults. */
export function computeTopMruItems({
  recentHrefs,
  allowedMap,
  hasLiveContest = false,
  maxItems = 3,
}: {
  recentHrefs: readonly string[];
  allowedMap: ReadonlyMap<string, NavQuickItem>;
  hasLiveContest?: boolean;
  maxItems?: number;
}): Array<NavQuickItem & { isRecent: boolean }> {
  return buildQuickStrip(recentHrefs, allowedMap, hasLiveContest, maxItems).map(({ fromPrimary, ...item }) => ({
    ...item,
    isRecent: fromPrimary,
  }));
}

/** Compute top-bar quick chips for the `hybrid` layout (pinned items first, backfilled with core defaults). */
export function computeHybridTopItems({
  pinnedHrefs,
  allowedMap,
  hasLiveContest = false,
  maxItems = 3,
}: {
  pinnedHrefs: readonly string[];
  allowedMap: ReadonlyMap<string, NavQuickItem>;
  hasLiveContest?: boolean;
  maxItems?: number;
}): Array<NavQuickItem & { isPinned: boolean }> {
  return buildQuickStrip(pinnedHrefs, allowedMap, hasLiveContest, maxItems).map(({ fromPrimary, ...item }) => ({
    ...item,
    isPinned: fromPrimary,
  }));
}

/** Safely parse a JSON string array of relative Arena paths from browser `localStorage`. */
export function parseStoredHrefList(raw: string | null, maxItems = 8): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string" && isSafeRelativeHref(v))
      .slice(0, maxItems);
  } catch {
    return [];
  }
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
  if (!raw) return { prefs: { ...EMPTY_PREFS }, mismatch: false };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { prefs: { ...EMPTY_PREFS }, mismatch: true };
    }
    if (parsed.scope !== viewerScope) {
      return { prefs: { ...EMPTY_PREFS }, mismatch: true };
    }
    const recent = Array.isArray(parsed.recent)
      ? parsed.recent.filter((v): v is string => typeof v === "string" && isSafeRelativeHref(v)).slice(0, 6)
      : [];
    const pins = Array.isArray(parsed.pins)
      ? parsed.pins.filter((v): v is string => typeof v === "string" && isSafeRelativeHref(v)).slice(0, 4)
      : [];
    return {
      prefs: {
        recent,
        pins,
        collapsed: parsed.collapsed === true,
        feedbackDone: parsed.feedbackDone === true,
      },
      mismatch: false,
    };
  } catch {
    return { prefs: { ...EMPTY_PREFS }, mismatch: true };
  }
}

export function serializeScopedNavPrefs(viewerScope: string, prefs: StoredNavPrefs): string {
  return JSON.stringify({
    scope: viewerScope,
    recent: prefs.recent.filter(isSafeRelativeHref).slice(0, 6),
    pins: prefs.pins.filter(isSafeRelativeHref).slice(0, 4),
    collapsed: Boolean(prefs.collapsed),
    feedbackDone: Boolean(prefs.feedbackDone),
  });
}
