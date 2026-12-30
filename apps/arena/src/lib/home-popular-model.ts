import type { SearchEntry } from "./nav";
import type { StoredNavPrefs } from "./nav-quick-access";
import type { ArenaFeatureKey } from "./policy-catalog";

export type PopularHighlight = {
  id: string;
  href: string;
  label: string;
  detail: string;
  icon: string;
  live?: boolean;
  featureKey: ArenaFeatureKey | null;
};

export type PopularSignals = {
  liveIcpc: { slug: string; title: string } | null;
  liveRound: { count: number; title: string } | null;
  hiit: {
    dayNumber: number;
    editionName: string;
    solversToday: number;
  } | null;
  daily: {
    number: number;
    solversToday: number;
  } | null;
  tournament: {
    id: string;
    title: string;
    status: "running" | "registration";
    currentRound: number;
    totalRounds: number;
  } | null;
  openMinidiv: {
    id: string;
    title: string;
    status: "lobby" | "running";
  } | null;
  openForm: {
    slug: string;
    title: string;
  } | null;
  recentLecture: {
    trackSlug: string;
    trackName: string;
    title: string;
  } | null;
};

export type PaletteQuickItem = {
  href: string;
  label: string;
  hint: string;
  group: "Pinned" | "Recent";
  external?: boolean;
};

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

/**
 * Rank up to `maxItems` (default 4) live club highlights for Home's "Popular Right Now"
 * strip from 5-minute cached club signals, strictly filtering by `@pxl/policy` feature visibility.
 */
export function rankPopularHighlights(
  signals: PopularSignals,
  isFeatureVisible: (key: ArenaFeatureKey) => boolean,
  maxItems = 4,
): PopularHighlight[] {
  const candidates: PopularHighlight[] = [];

  if (signals.liveIcpc && isFeatureVisible("icpc")) {
    candidates.push({
      id: `icpc:${signals.liveIcpc.slug}`,
      href: `/icpc/${encodeURIComponent(signals.liveIcpc.slug)}`,
      label: signals.liveIcpc.title,
      detail: "ICPC live now",
      icon: "🏆",
      live: true,
      featureKey: "icpc",
    });
  } else if (signals.liveRound) {
    candidates.push({
      id: "live-round",
      href: "/live",
      label: signals.liveRound.count > 1 ? `${signals.liveRound.count} live rounds` : signals.liveRound.title,
      detail: "Live scoreboard",
      icon: "●",
      live: true,
      featureKey: null,
    });
  }

  if (signals.hiit && signals.hiit.dayNumber > 0) {
    candidates.push({
      id: `hiit:${signals.hiit.dayNumber}`,
      href: "/hiit",
      label: `HIIT Day #${signals.hiit.dayNumber}`,
      detail:
        signals.hiit.solversToday > 0
          ? `${plural(signals.hiit.solversToday, "member")} solved`
          : signals.hiit.editionName,
      icon: "🌙",
      featureKey: "hiit",
    });
  }

  if (signals.daily) {
    candidates.push({
      id: `daily:${signals.daily.number}`,
      href: "/daily",
      label: `Daily Gud #${signals.daily.number}`,
      detail:
        signals.daily.solversToday > 0
          ? `${plural(signals.daily.solversToday, "solver")} today`
          : "4 unseen problems today",
      icon: "⚡",
      featureKey: "daily",
    });
  }

  if (signals.tournament && isFeatureVisible("tournaments")) {
    candidates.push({
      id: `tournament:${signals.tournament.id}`,
      href: `/tournaments/${encodeURIComponent(signals.tournament.id)}`,
      label: signals.tournament.title,
      detail:
        signals.tournament.status === "running"
          ? `Round ${signals.tournament.currentRound}/${signals.tournament.totalRounds} live`
          : "Lobby open",
      icon: "🏆",
      live: signals.tournament.status === "running",
      featureKey: "tournaments",
    });
  } else if (signals.openMinidiv && isFeatureVisible("minidiv")) {
    candidates.push({
      id: `minidiv:${signals.openMinidiv.id}`,
      href: `/minidiv/${encodeURIComponent(signals.openMinidiv.id)}`,
      label: signals.openMinidiv.title,
      detail: signals.openMinidiv.status === "running" ? "Mini Div live" : "Mini Div lobby open",
      icon: "⚔",
      live: signals.openMinidiv.status === "running",
      featureKey: "minidiv",
    });
  }

  if (signals.openForm) {
    candidates.push({
      id: `form:${signals.openForm.slug}`,
      href: `/forms/${encodeURIComponent(signals.openForm.slug)}`,
      label: signals.openForm.title,
      detail: "Registration open",
      icon: "📋",
      featureKey: "forms",
    });
  }

  if (signals.recentLecture) {
    candidates.push({
      id: `lecture:${signals.recentLecture.trackSlug}`,
      href: `/training/${encodeURIComponent(signals.recentLecture.trackSlug)}`,
      label: signals.recentLecture.trackName,
      detail: `New: ${signals.recentLecture.title}`,
      icon: "📚",
      featureKey: "training",
    });
  }

  return candidates
    .filter((item) => item.featureKey === null || isFeatureVisible(item.featureKey))
    .slice(0, Math.max(0, maxItems));
}

/**
 * Resolve pinned & recently visited entries for `Cmd+K` Command Palette and Home Quick-Access.
 * Strictly filters against the viewer's policy-authorized `pages` list so disabled or revoked
 * routes never appear, and deduplicates pinned entries from the Recent list.
 */
export function resolveQuickPaletteEntries(
  pages: readonly SearchEntry[],
  prefs: Pick<StoredNavPrefs, "pins" | "recent"> | null | undefined,
  maxPerGroup = 4,
): {
  pinned: PaletteQuickItem[];
  recent: PaletteQuickItem[];
  seenHrefs: Set<string>;
} {
  if (!prefs) {
    return { pinned: [], recent: [], seenHrefs: new Set() };
  }
  const byHref = new Map<string, SearchEntry>();
  for (const p of pages) {
    if (!p.external && !p.href.startsWith("#") && !byHref.has(p.href)) {
      byHref.set(p.href, p);
    }
  }

  const seenHrefs = new Set<string>();
  const pinned: PaletteQuickItem[] = [];
  for (const href of prefs.pins) {
    if (pinned.length >= maxPerGroup) break;
    const entry = byHref.get(href);
    if (!entry || seenHrefs.has(entry.href)) continue;
    seenHrefs.add(entry.href);
    pinned.push({ href: entry.href, label: entry.label, hint: entry.hint, group: "Pinned" });
  }

  const recent: PaletteQuickItem[] = [];
  for (const href of prefs.recent) {
    if (recent.length >= maxPerGroup) break;
    const entry = byHref.get(href);
    if (!entry || seenHrefs.has(entry.href)) continue;
    seenHrefs.add(entry.href);
    recent.push({ href: entry.href, label: entry.label, hint: entry.hint, group: "Recent" });
  }

  return { pinned, recent, seenHrefs };
}

/**
 * Toggle a pinned shortcut without dropping valid pins that live outside the current surface
 * (e.g. a coaching plan or trainer panel pinned from the sidebar while toggling on Home).
 */
export function toggleQuickPin(
  currentPins: readonly string[],
  href: string,
  allowedHrefs: ReadonlySet<string>,
  maxPins: number,
): string[] {
  if (!allowedHrefs.has(href)) return [...currentPins];
  if (currentPins.includes(href)) {
    return currentPins.filter((p) => p !== href);
  }
  if (currentPins.length >= maxPins) {
    return [...currentPins];
  }
  return [...currentPins, href];
}

export type QuickAccessPageOption = {
  href: string;
  label: string;
  hint: string;
};

/**
 * Build the viewer's policy-authorized Quick-Access page directory (used by Home's
 * Quick-Access Strip to validate localStorage Pinned/Recent hrefs with zero extra DB queries).
 */
export function buildQuickAccessPages({
  signedIn,
  hasHandle,
  isFeatureVisible,
  can,
  hasAdminAccess,
  canManageHiitFlag,
  wrappedYear = null,
  tracks = [],
}: {
  signedIn: boolean;
  hasHandle: boolean;
  isFeatureVisible: (key: ArenaFeatureKey) => boolean;
  can: (cap: string) => boolean;
  hasAdminAccess: boolean;
  canManageHiitFlag?: boolean;
  wrappedYear?: number | null;
  tracks?: ReadonlyArray<{ slug: string; name: string }>;
}): QuickAccessPageOption[] {
  const pages: QuickAccessPageOption[] = [];
  const add = (href: string, label: string, hint: string, show = true) => {
    if (show) pages.push({ href, label, hint });
  };

  add("/daily", "Daily Gud", "4 unseen problems today", isFeatureVisible("daily"));
  add("/hiit", "HIIT", "Daily question campaign", isFeatureVisible("hiit"));
  add("/gitgud", "Gitgud", "Roll a quest at your rating", hasHandle && isFeatureVisible("gitgud"));
  add("/shop", "Shop", "Spend GP on cosmetics", hasHandle && isFeatureVisible("shop"));
  add("/training", "Training", "Tracks, lectures & problem sets", isFeatureVisible("training"));
  for (const tr of tracks) {
    add(`/training/${encodeURIComponent(tr.slug)}`, tr.name, "Your training track", isFeatureVisible("training"));
  }
  add("/coach", "Coaching", "1:1 & self-coaching workspace", signedIn && isFeatureVisible("coaching"));
  add("/contests", "Contests", "Upcoming & live rounds", true);
  add("/duels", "1v1 Duels", "Head-to-head problem races", hasHandle && isFeatureVisible("duels"));
  add("/minidiv", "Mini Div", "Quick multi-problem contests", isFeatureVisible("minidiv"));
  add("/tournaments", "Tournaments", "Knockout & Swiss brackets", isFeatureVisible("tournaments"));
  add("/teams", "Teams", "ICPC teams & rosters", signedIn && isFeatureVisible("teams"));
  add("/icpc", "ICPC", "Hosted ICPC contests", isFeatureVisible("icpc"));
  add("/leaderboard", "Leaderboard", "Weekly & club standings", isFeatureVisible("leaderboard"));
  add("/u", "Members", "PSUT member directory", isFeatureVisible("leaderboard"));
  add("/forms", "Forms", "Registrations & events", isFeatureVisible("forms"));
  add("/todo", "To-do", "Personal study checklist", signedIn && isFeatureVisible("todo"));
  add("/wrapped", "Rewind", "Annual Arena Wrapped", Boolean(wrappedYear) && isFeatureVisible("wrapped"));
  add("/me", "Settings", "Profile, handle & preferences", signedIn);

  // Staff ops shortcuts (strictly feature- and capability-gated)
  add("/admin", "Admin", "Committee dashboard", hasAdminAccess);
  add("/hiit/manage", "HIIT Ops", "Manage HIIT editions", isFeatureVisible("hiit") && (canManageHiitFlag ?? can("hiit.manage")));
  add("/coach/manage", "Coach Ops", "Manage coaching pairs", isFeatureVisible("coaching") && can("coaching.manage"));
  add("/teams/manage", "Teams Ops", "Manage teams", isFeatureVisible("teams") && can("teams.manage"));
  add("/forms/new", "New Form", "Create event form", isFeatureVisible("forms") && can("forms.manage"));
  add("/contest-mode", "Contest Mode", "IDE proctor dashboard", can("contests.proctor"));

  return pages;
}
