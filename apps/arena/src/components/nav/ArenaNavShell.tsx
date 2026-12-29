"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isStaffRoute, type NavGroup } from "@/lib/nav";
import {
  EMPTY_NAV_PREFS,
  MAX_PINNED_FAVORITES,
  NAV_PREFS_STORAGE_KEY,
  buildAllowedNavMap,
  computeUnifiedQuickItems,
  isDoubleSidebarRoute,
  isNavGroupKey,
  navPrefsEqual,
  readScopedNavPrefs,
  recordGroupActivity,
  recordNavVisit,
  resolveEffectiveOpenGroups,
  sanitizeNavPrefs,
  serializeScopedNavPrefs,
  toggleOpenGroup,
  togglePinnedHref,
  type NavGroupKey,
  type NavLayoutVariant,
  type NavMruVariant,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";
import { FOCUS_MODE_DATA_KEY, isChromelessArenaRoute } from "@/lib/route-chrome";
import { Dropdown, isCurrent, type NavItem } from "./Dropdown";
import { LoadingBar } from "./LoadingBar";
import { setHtmlData } from "./prefs";
import {
  trackNavAbandoned,
  trackNavClicked,
  trackNavFeedback,
  trackNavGroupToggled,
  trackNavOpened,
  trackNavStateSnapshot,
  type NavSurface,
} from "./nav-analytics";

const NAV_SNAPSHOT_SESSION_KEY = "pxl:nav:snap:v1";
const NAV_SYNC_DEBOUNCE_MS = 800;
const NAV_PASSIVE_SYNC_DEBOUNCE_MS = 6000;

const RAIL_SHORT_LABEL: Record<string, string> = {
  practice: "Practice",
  learn: "Learn",
  compete: "Compete",
  community: "Social",
  manage: "Staff",
};

const FOCUS_RING = "focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";

type ArenaNavShellProps = {
  initialPathname: string;
  /** Opaque viewer ID (`user.id` or `"anon"`) used to clear/isolate prefs on shared lab PCs. */
  viewerScope: string;
  isSignedIn: boolean;
  /** Server-loaded per-user nav prefs (`users.nav_prefs`) for zero-flicker cross-session persistence. */
  initialPrefs?: StoredNavPrefs | null;
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  /** True when user is actively enrolled in a non-control nav experiment (shows quiet optional feedback strip). */
  showFeedbackPrompt: boolean;
  dev: boolean;
  isContestLockedForUser: boolean;
  contestLockdown: boolean;
  hasLiveContest: boolean;
  groups: NavGroup[];
  staff: NavGroup | null;
  rightControls: ReactNode;
  banners: ReactNode;
  footerChrome: ReactNode;
  children: ReactNode;
};

function groupIsCurrent(
  g: NavGroup,
  pathname: string,
  staffMode: "exclude" | "only",
): boolean {
  const onStaff = isStaffRoute(pathname);
  const base =
    g.items.some((i) => !i.external && isCurrent(pathname, i.href, i.match)) ||
    g.match.some((m) => isCurrent(pathname, m));
  return staffMode === "exclude" ? !onStaff && base : onStaff || base;
}

function SidebarNavEntry({
  item,
  pathname,
  pinned,
  canPin,
  pinsFull,
  onSelect,
  onTogglePin,
}: {
  item: NavItem;
  pathname: string;
  pinned: boolean;
  canPin: boolean;
  pinsFull: boolean;
  onSelect: () => void;
  onTogglePin?: () => void;
}) {
  const here = !item.external && !item.event && isCurrent(pathname, item.href, item.match);
  const baseCls = `flex min-w-0 flex-1 items-center gap-2.5 rounded-[2px] border-l-[3px] px-2.5 py-2 text-left transition-colors pointer-coarse:min-h-10 ${FOCUS_RING} ${
    here
      ? "border-acm bg-navy font-semibold text-paper dark:bg-sky/50 dark:text-title"
      : "border-transparent text-ink hover:border-line/30 hover:bg-surface"
  }`;

  const content = (
    <>
      {item.icon && (
        <span
          aria-hidden="true"
          className={`w-4 shrink-0 text-center text-xs leading-none ${here ? "opacity-100" : "opacity-75"}`}
        >
          {item.icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 font-sans text-[13px] leading-snug">
        <span className="truncate">{item.label}</span>
        {item.badge ? (
          <span className="shrink-0 border border-line bg-signal px-1.5 font-mono text-[10px] font-bold leading-tight text-white">
            {item.badge}
          </span>
        ) : item.dot ? (
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${here ? "bg-phosphor" : "bg-signal"}`}
          />
        ) : null}
      </span>
    </>
  );

  const linkEl = item.event ? (
    <button
      type="button"
      title={item.hint || undefined}
      onClick={() => {
        onSelect();
        document.dispatchEvent(new Event(item.event!));
      }}
      className={`${baseCls} cursor-pointer`}
    >
      {content}
    </button>
  ) : item.external ? (
    <a href={item.href} title={item.hint || undefined} rel="noreferrer noopener" onClick={onSelect} className={baseCls}>
      {content}
    </a>
  ) : (
    <Link
      href={item.href}
      title={item.hint || undefined}
      aria-current={here ? "page" : undefined}
      onClick={onSelect}
      className={baseCls}
    >
      {content}
    </Link>
  );

  const pinDisabled = !pinned && pinsFull;
  const pinLabel = pinned
    ? `Remove ${item.label} from Favorites`
    : pinDisabled
      ? `Favorites full (${MAX_PINNED_FAVORITES}/${MAX_PINNED_FAVORITES}) — unpin one first`
      : `Add ${item.label} to Favorites`;

  return (
    <div className="group/item flex items-center gap-0.5">
      {linkEl}
      {canPin && onTogglePin && (
        <button
          type="button"
          onClick={pinDisabled ? undefined : onTogglePin}
          aria-disabled={pinDisabled || undefined}
          aria-pressed={pinned}
          aria-label={pinLabel}
          title={pinLabel}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-[2px] text-xs transition-opacity pointer-coarse:min-h-10 pointer-coarse:min-w-10 ${FOCUS_RING} ${
            pinned
              ? "cursor-pointer text-acm-dark opacity-100 dark:text-amber"
              : pinDisabled
                ? "cursor-not-allowed text-ink/50 opacity-0 group-hover/item:opacity-65 focus-visible:opacity-75 pointer-coarse:opacity-55"
                : "cursor-pointer text-ink/75 opacity-0 hover:text-ink group-hover/item:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          }`}
        >
          {pinned ? "★" : "☆"}
        </button>
      )}
    </div>
  );
}

function NavGroupItemList({
  group,
  surface,
  pathname,
  allowedMap,
  pinnedHrefs,
  recentHrefs,
  onNavClick,
  onTogglePin,
}: {
  group: NavGroup;
  surface: NavSurface;
  pathname: string;
  allowedMap: ReadonlyMap<string, { href: string }>;
  pinnedHrefs: readonly string[];
  recentHrefs: readonly string[];
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
}) {
  const pinsFull = pinnedHrefs.length >= MAX_PINNED_FAVORITES;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerId = useId();
  return (
    <div className="space-y-0.5">
      {group.items.map((item) => {
        const canPin = !item.external && !item.event && allowedMap.has(item.href);
        const isPinned = canPin && pinnedHrefs.includes(item.href);
        return (
          <SidebarNavEntry
            key={`${group.label}-${item.href}-${item.label}`}
            item={item}
            pathname={pathname}
            pinned={isPinned}
            canPin={canPin}
            pinsFull={pinsFull}
            onSelect={() =>
              onNavClick(surface, item.href, {
                group: group.label,
                isPinned,
                isRecent: recentHrefs.includes(item.href),
              })
            }
            onTogglePin={canPin ? () => onTogglePin(item.href) : undefined}
          />
        );
      })}
      {group.drawer && group.drawer.items.length > 0 && (
        <div className={group.items.length > 0 ? "mt-1.5 border-t border-line-soft pt-1.5" : ""}>
          <button
            type="button"
            aria-expanded={drawerOpen}
            aria-controls={drawerOpen ? drawerId : undefined}
            onClick={() => setDrawerOpen((v) => !v)}
            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left font-mono text-[11px] font-bold tracking-wider text-ink/75 uppercase transition-colors hover:bg-surface hover:text-ink pointer-coarse:min-h-10 ${FOCUS_RING}`}
          >
            <span className="flex items-center gap-1.5">
              <span>{group.drawer.label}</span>
              <span className="border border-line-soft bg-surface px-1 font-mono text-[10px] font-semibold text-ink/75">
                {group.drawer.items.length}
              </span>
            </span>
            <span aria-hidden="true" className="text-xs leading-none">
              {drawerOpen ? "▾" : "▸"}
            </span>
          </button>
          {drawerOpen && (
            <div id={drawerId} className="mt-0.5 space-y-0.5 pl-1">
              {group.drawer.items.map((item) => (
                <SidebarNavEntry
                  key={`${group.label}-drawer-${item.href}-${item.label}`}
                  item={item}
                  pathname={pathname}
                  pinned={false}
                  canPin={false}
                  pinsFull={pinsFull}
                  onSelect={() =>
                    onNavClick(surface, item.href, {
                      group: group.label,
                      isPinned: false,
                      isRecent: false,
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type RecentVisibility = "always" | "below-lg" | "none";

function NavQuickBlock({
  surface,
  pathname,
  pinnedItems,
  recentOnlyItems,
  recentVisibility,
  showEmptyHint = false,
  onNavClick,
  onTogglePin,
}: {
  surface: NavSurface;
  pathname: string;
  pinnedItems: readonly { href: string; label: string; shortLabel: string; icon?: string; dot?: boolean; badge?: number; match?: NavItem["match"] }[];
  recentOnlyItems: readonly { href: string; shortLabel: string }[];
  recentVisibility: RecentVisibility;
  showEmptyHint?: boolean;
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
}) {
  const showFavorites = pinnedItems.length > 0 || showEmptyHint;
  const showRecentList = recentVisibility !== "none" && recentOnlyItems.length > 0;
  if (!showFavorites && !showRecentList) return null;
  const pinsFull = pinnedItems.length >= MAX_PINNED_FAVORITES;
  const onlyRecentBelowLg = !showFavorites && recentVisibility === "below-lg";

  return (
    <div className={`space-y-3 border-b border-line-soft pb-3.5 ${onlyRecentBelowLg ? "lg:hidden" : ""}`}>
      {showFavorites && (
        <div className="space-y-1">
          <div className="flex items-center justify-between px-2.5">
            <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">
              Favorites
            </span>
            <span className="font-mono text-[11px] text-ink/70">
              {pinnedItems.length}/{MAX_PINNED_FAVORITES}
            </span>
          </div>
          {pinnedItems.length > 0 ? (
            <div className="space-y-0.5">
              {pinnedItems.map((it) => (
                <SidebarNavEntry
                  key={`pin-${it.href}`}
                  item={{
                    href: it.href,
                    label: it.label,
                    icon: it.icon,
                    dot: it.dot,
                    badge: it.badge,
                    match: it.match,
                  }}
                  pathname={pathname}
                  pinned
                  canPin
                  pinsFull={pinsFull}
                  onSelect={() => onNavClick(surface, it.href, { group: "pinned", isPinned: true })}
                  onTogglePin={() => onTogglePin(it.href)}
                />
              ))}
            </div>
          ) : (
            <p className="px-2.5 text-xs text-ink/75">
              Select <strong>☆</strong> next to any page to pin up to {MAX_PINNED_FAVORITES} favorites.
            </p>
          )}
        </div>
      )}
      {showRecentList && (
        <div className={`space-y-1.5 ${recentVisibility === "below-lg" ? "lg:hidden" : ""}`}>
          <p className="px-2.5 font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">Recent</p>
          <div className="flex flex-wrap gap-1.5 px-2">
            {recentOnlyItems.map((it) => (
              <Link
                key={`rec-${it.href}`}
                href={it.href}
                onClick={() => onNavClick(surface, it.href, { group: "recent", isRecent: true })}
                className={`inline-flex min-h-8 items-center rounded-[2px] border border-line-soft bg-surface px-2.5 py-0.5 font-mono text-xs text-ink hover:border-control pointer-coarse:min-h-10 ${FOCUS_RING}`}
              >
                {it.shortLabel}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function NavGroupedMenu({
  surface,
  pathname,
  allSections,
  openGroups,
  allowedMap,
  pinnedHrefs,
  recentHrefs,
  pinnedItems,
  recentOnlyItems,
  recentVisibility,
  feedbackFooter,
  onNavClick,
  onTogglePin,
  onToggleGroup,
}: {
  surface: NavSurface;
  pathname: string;
  allSections: readonly { group: NavGroup; staffMode: "exclude" | "only" }[];
  openGroups: readonly NavGroupKey[];
  allowedMap: ReadonlyMap<string, { href: string }>;
  pinnedHrefs: readonly string[];
  recentHrefs: readonly string[];
  pinnedItems: readonly { href: string; label: string; shortLabel: string; icon?: string; dot?: boolean; badge?: number; match?: NavItem["match"] }[];
  recentOnlyItems: readonly { href: string; shortLabel: string }[];
  recentVisibility: RecentVisibility;
  feedbackFooter: ReactNode;
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
  onToggleGroup: (group: NavGroupKey, surface: NavSurface) => void;
}) {
  const openSet = useMemo(() => new Set<string>(openGroups), [openGroups]);
  const panelPrefix = useId();

  return (
    <div className="space-y-4">
      <NavQuickBlock
        surface={surface}
        pathname={pathname}
        pinnedItems={pinnedItems}
        recentOnlyItems={recentOnlyItems}
        recentVisibility={recentVisibility}
        onNavClick={onNavClick}
        onTogglePin={onTogglePin}
      />
      <div className="space-y-2.5">
        {allSections.map(({ group, staffMode }) => {
          const groupKey = isNavGroupKey(group.label) ? group.label : null;
          const isOpen = groupKey ? openSet.has(groupKey) : true;
          const isActiveGroup = groupIsCurrent(group, pathname, staffMode);
          const hasAlert = group.items.some((i) => i.dot || i.badge);
          const regionId = `${panelPrefix}-${group.label}`;
          const headingText = group.label.charAt(0).toUpperCase() + group.label.slice(1);

          return (
            <div key={group.label} data-tour={`nav-${group.label}`} className="space-y-1">
              {groupKey ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? regionId : undefined}
                  onClick={() => onToggleGroup(groupKey, surface)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-[2px] px-2.5 py-1.5 text-left transition-colors hover:bg-surface pointer-coarse:min-h-10 ${FOCUS_RING}`}
                >
                  <span
                    className={`flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider ${
                      isActiveGroup ? "text-title" : "text-ink/70"
                    }`}
                  >
                    <span>{headingText}</span>
                    {!isOpen && hasAlert && (
                      <span className="h-2 w-2 rounded-full bg-signal">
                        <span className="sr-only"> (updates)</span>
                      </span>
                    )}
                  </span>
                  <span aria-hidden="true" className="font-mono text-xs text-ink/70">
                    {isOpen ? "−" : "+"}
                  </span>
                </button>
              ) : (
                <p className="px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">
                  {headingText}
                </p>
              )}
              {isOpen && (
                <div id={regionId}>
                  <NavGroupItemList
                    group={group}
                    surface={surface}
                    pathname={pathname}
                    allowedMap={allowedMap}
                    pinnedHrefs={pinnedHrefs}
                    recentHrefs={recentHrefs}
                    onNavClick={onNavClick}
                    onTogglePin={onTogglePin}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {feedbackFooter}
    </div>
  );
}

function CollapsedSidebarIcons({
  pathname,
  allSections,
  onNavClick,
  onToggleSidebar,
}: {
  pathname: string;
  allSections: readonly { group: NavGroup; staffMode: "exclude" | "only" }[];
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string }) => void;
  onToggleSidebar: (trigger: HTMLElement | null) => void;
}) {
  return (
    <div className="flex flex-col items-center gap-1">
      <Link
        href="/"
        title="Home"
        aria-label="Home"
        aria-current={pathname === "/" ? "page" : undefined}
        onClick={() => onNavClick("sidebar", "/", { group: "home" })}
        className={`grid h-9 w-9 place-items-center rounded-[2px] border text-sm transition-colors ${FOCUS_RING} ${
          pathname === "/"
            ? "border-acm bg-navy text-paper dark:bg-sky/50 dark:text-title"
            : "border-transparent text-ink/80 hover:border-line-soft hover:bg-surface"
        }`}
      >
        ⌂
      </Link>
      {allSections.map(({ group, staffMode }) => {
        const active = groupIsCurrent(group, pathname, staffMode);
        const hasAlert = group.items.some((i) => i.dot || i.badge);
        return (
          <button
            key={group.label}
            type="button"
            data-tour={`nav-${group.label}`}
            title={group.label}
            aria-label={`Open ${group.label} navigation`}
            aria-current={active ? "true" : undefined}
            onClick={(e) => onToggleSidebar(e.currentTarget)}
            className={`relative grid h-9 w-9 cursor-pointer place-items-center rounded-[2px] border text-sm transition-colors ${FOCUS_RING} ${
              active
                ? "border-acm bg-navy text-paper dark:bg-sky/50 dark:text-title"
                : "border-transparent text-ink/80 hover:border-line-soft hover:bg-surface"
            }`}
          >
            <span aria-hidden="true">{group.icon}</span>
            {hasAlert && (
              <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-signal">
                <span className="sr-only"> (updates)</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Unified Arena Navigation Shell supporting all 5 `arena_nav_layout` experiment variants
 * (`control`, `rail`, `sidebar`, `drawer`, `hybrid`) plus the composable `arena_nav_top_mru`
 * (`off`, `mru_3`) header quick-return strip with zero SSR flicker.
 */
export function ArenaNavShell({
  initialPathname,
  viewerScope,
  isSignedIn,
  initialPrefs,
  layoutVariant,
  mruVariant,
  showFeedbackPrompt,
  dev,
  isContestLockedForUser,
  contestLockdown,
  hasLiveContest,
  groups,
  staff,
  rightControls,
  banners,
  footerChrome,
  children,
}: ArenaNavShellProps) {
  const pathname = usePathname() || initialPathname;
  const chromeless = isChromelessArenaRoute(pathname);
  const railFlyoutId = useId();

  // Safety guard: if SSR set data-focus-mode="on" for Zen Practice on a route that
  // fell back to 404, a feature gate, or an empty state with no active FocusModeShell,
  // clear the attribute immediately after hydration so navigation is never hidden.
  useEffect(() => {
    if (
      document.documentElement.dataset[FOCUS_MODE_DATA_KEY] === "on" &&
      !document.querySelector("[data-focus-shell='active']")
    ) {
      setHtmlData(FOCUS_MODE_DATA_KEY, null);
    }
  }, [pathname]);

  // During contest lockdown, always keep the minimal locked top header regardless of experiment arm.
  const activeLayout: NavLayoutVariant = isContestLockedForUser ? "control" : layoutVariant;
  const activeMru: NavMruVariant = isContestLockedForUser || activeLayout === "control" ? "off" : mruVariant;
  const usesNavPrefs = activeLayout !== "control" || activeMru !== "off";

  const allowedMap = useMemo(() => buildAllowedNavMap(groups, staff), [groups, staff]);
  const allSections = useMemo(
    () => [
      ...groups.map((g) => ({ group: g, staffMode: "exclude" as const })),
      ...(staff ? [{ group: staff, staffMode: "only" as const }] : []),
    ],
    [groups, staff],
  );
  const availableGroups = useMemo<NavGroupKey[]>(
    () => allSections.map((s) => s.group.label).filter(isNavGroupKey),
    [allSections],
  );

  const activeRouteGroup = useMemo<NavGroupKey | null>(() => {
    for (const { group, staffMode } of allSections) {
      if (isNavGroupKey(group.label) && groupIsCurrent(group, pathname, staffMode)) {
        return group.label;
      }
    }
    return null;
  }, [allSections, pathname]);

  const serverPrefs = useMemo(
    () => (initialPrefs ? sanitizeNavPrefs(initialPrefs) : null),
    [initialPrefs],
  );
  const serverPrefsKey = useMemo(
    () => (serverPrefs ? JSON.stringify(serverPrefs) : null),
    [serverPrefs],
  );
  const seedPrefs = serverPrefs ?? EMPTY_NAV_PREFS;

  // Server-hydrated per-user prefs (zero SSR flicker for signed-in users; localStorage fallback for guests).
  const [recentHrefs, setRecentHrefs] = useState<string[]>(() => seedPrefs.recent);
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>(() => seedPrefs.pins);
  const [openGroups, setOpenGroups] = useState<NavGroupKey[]>(() =>
    resolveEffectiveOpenGroups({ prefs: seedPrefs, activeGroup: activeRouteGroup, availableGroups }),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => seedPrefs.collapsed);
  const [forceExpandDouble, setForceExpandDouble] = useState(false);
  const [railOpenGroup, setRailOpenGroup] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [feedbackDone, setFeedbackDone] = useState<boolean>(() =>
    serverPrefs ? serverPrefs.feedbackDone : !isSignedIn,
  );
  const [headerHeight, setHeaderHeight] = useState(59);

  const prefsRef = useRef<StoredNavPrefs>(seedPrefs);
  const selfDispatchRef = useRef(false);
  const lastSyncedPrefsRef = useRef<StoredNavPrefs | null>(serverPrefs);
  const hydratedScopeRef = useRef<string | null>(null);
  const hydratedServerKeyRef = useRef<string | null>(serverPrefsKey);
  const syncSeqRef = useRef(0);
  const inFlightSyncCountRef = useRef(0);
  const syncTimerRef = useRef<number | null>(null);
  const pendingSyncRef = useRef<StoredNavPrefs | null>(null);
  const activeRouteGroupRef = useRef<NavGroupKey | null>(activeRouteGroup);
  const availableGroupsRef = useRef<NavGroupKey[]>(availableGroups);
  const lastActivityKeyRef = useRef<string | null>(null);
  const didMountActivityRef = useRef(false);
  const prevPathnameRef = useRef(pathname);
  const menuOpenedAtRef = useRef<number | null>(null);
  const menuSurfaceRef = useRef<NavSurface | null>(null);
  const menuGroupRef = useRef<string | undefined>(undefined);
  const headerRef = useRef<HTMLElement | null>(null);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const railCloseRef = useRef<HTMLButtonElement | null>(null);
  const drawerDialogRef = useRef<HTMLDialogElement | null>(null);

  const isDoublePage = isDoubleSidebarRoute(pathname);

  useEffect(() => {
    activeRouteGroupRef.current = activeRouteGroup;
    availableGroupsRef.current = availableGroups;
  }, [activeRouteGroup, availableGroups]);

  const flushPrefsToServer = useCallback(
    (prefs: StoredNavPrefs) => {
      if (!isSignedIn) return;
      const clean = sanitizeNavPrefs(prefs);
      if (lastSyncedPrefsRef.current && navPrefsEqual(lastSyncedPrefsRef.current, clean)) {
        pendingSyncRef.current = null;
        return;
      }
      const seq = ++syncSeqRef.current;
      pendingSyncRef.current = null;
      inFlightSyncCountRef.current += 1;
      void fetch("/api/nav-prefs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(clean),
        keepalive: true,
      })
        .then((res) => {
          if (res.ok && syncSeqRef.current === seq) {
            lastSyncedPrefsRef.current = clean;
          }
        })
        .catch(() => {
          // Keep localStorage copy; lastSyncedPrefsRef stays stale so next interaction retries.
        })
        .finally(() => {
          inFlightSyncCountRef.current = Math.max(0, inFlightSyncCountRef.current - 1);
        });
    },
    [isSignedIn],
  );

  const persistPrefs = useCallback(
    (rawNext: StoredNavPrefs, { debounceMs = NAV_SYNC_DEBOUNCE_MS }: { debounceMs?: number } = {}) => {
      const next = sanitizeNavPrefs(rawNext);
      prefsRef.current = next;
      try {
        window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serializeScopedNavPrefs(viewerScope, next));
        selfDispatchRef.current = true;
        window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
        selfDispatchRef.current = false;
      } catch {
        selfDispatchRef.current = false;
      }
      if (!isSignedIn) return;
      if (lastSyncedPrefsRef.current && navPrefsEqual(lastSyncedPrefsRef.current, next)) {
        pendingSyncRef.current = null;
        return;
      }
      pendingSyncRef.current = next;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        if (pendingSyncRef.current) {
          flushPrefsToServer(pendingSyncRef.current);
        }
      }, debounceMs);
    },
    [viewerScope, isSignedIn, flushPrefsToServer],
  );

  // Flush queued nav-prefs ONLY on pagehide (tab close/navigation); cancel without flushing on account switch/logout.
  useEffect(() => {
    if (!isSignedIn) return;
    const onPageHide = () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      if (pendingSyncRef.current) {
        flushPrefsToServer(pendingSyncRef.current);
      }
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      // Cancel pending timer on scope/auth change so User A's prefs are never written into User B's row.
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      pendingSyncRef.current = null;
      syncSeqRef.current += 1;
    };
  }, [viewerScope, isSignedIn, flushPrefsToServer]);

  // Measure `<header>` height ONLY for layouts that mount a sticky/fixed left rail or sidebar.
  useEffect(() => {
    if (chromeless || (activeLayout !== "rail" && activeLayout !== "sidebar")) return;
    const el = headerRef.current;
    if (!el) return;
    const syncHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) setHeaderHeight(h);
    };
    const timer = window.setTimeout(syncHeight, 0);
    if (typeof ResizeObserver === "undefined") {
      return () => window.clearTimeout(timer);
    }
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [chromeless, activeLayout, dev]);

  // Hydrate or reconcile scoped nav prefs ONLY on mount / viewerScope / auth / genuinely new serverPrefs changes.
  // Never depends on route/pathname so soft `<Link>` navigations never wipe client edits back to initial SSR props.
  useEffect(() => {
    const scopeKey = `${viewerScope}:${isSignedIn ? "1" : "0"}`;
    const isScopeChange = hydratedScopeRef.current !== scopeKey;
    const isServerUpdate = hydratedServerKeyRef.current !== serverPrefsKey;
    if (
      !isScopeChange &&
      (!isServerUpdate || pendingSyncRef.current !== null || inFlightSyncCountRef.current > 0)
    ) {
      return;
    }
    hydratedScopeRef.current = scopeKey;
    hydratedServerKeyRef.current = serverPrefsKey;

    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        const { prefs: localPrefs, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (mismatch) {
          window.localStorage.removeItem(NAV_PREFS_STORAGE_KEY);
          try {
            window.sessionStorage.removeItem(NAV_SNAPSHOT_SESSION_KEY);
          } catch {
            // Ignore restricted sessionStorage environments.
          }
        }

        const parsedServer = serverPrefsKey ? sanitizeNavPrefs(JSON.parse(serverPrefsKey)) : null;
        let effective = localPrefs;
        if (isSignedIn && parsedServer) {
          // On the control layout arm, Recent visits stay browser-local (0 DB writes) while pins
          // sync to Postgres; preserve newer browser-local Recents instead of clobbering on reload.
          effective =
            !usesNavPrefs && !mismatch && raw && localPrefs.recent.length > 0
              ? { ...parsedServer, recent: localPrefs.recent }
              : parsedServer;
          lastSyncedPrefsRef.current = parsedServer;
          window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serializeScopedNavPrefs(viewerScope, effective));
          selfDispatchRef.current = true;
          window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
          selfDispatchRef.current = false;
        } else if (isSignedIn && !parsedServer && !mismatch && raw && usesNavPrefs) {
          // One-time seamless migration of pre-existing browser-local prefs into `users.nav_prefs`.
          effective = localPrefs;
          lastSyncedPrefsRef.current = null;
          persistPrefs(localPrefs);
        } else if (!isSignedIn) {
          lastSyncedPrefsRef.current = null;
        }

        prefsRef.current = effective;
        if (!usesNavPrefs) return;
        setRecentHrefs(effective.recent);
        setPinnedHrefs(effective.pins);
        setOpenGroups(
          resolveEffectiveOpenGroups({
            prefs: effective,
            activeGroup: activeRouteGroupRef.current,
            availableGroups: availableGroupsRef.current,
          }),
        );
        setSidebarCollapsed(effective.collapsed);
        setFeedbackDone(effective.feedbackDone);
      } catch {
        // Ignore restricted storage environments.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [viewerScope, isSignedIn, serverPrefsKey, usesNavPrefs, persistPrefs]);

  // Dedicated pathname-only effect: closes transient overlays ONLY on real route navigation (never on RSC refreshes).
  useEffect(() => {
    if (prevPathnameRef.current === pathname) return;
    prevPathnameRef.current = pathname;
    const timer = window.setTimeout(() => {
      menuOpenedAtRef.current = null;
      menuSurfaceRef.current = null;
      menuGroupRef.current = undefined;
      setRailOpenGroup(null);
      setDrawerOpen(false);
      setForceExpandDouble(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    const onExternalUpdate = () => {
      if (selfDispatchRef.current) return;
      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        if (!raw) return;
        const { prefs: stored, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (mismatch) return;
        const next: StoredNavPrefs = { ...prefsRef.current, pins: stored.pins };
        if (navPrefsEqual(prefsRef.current, next)) return;
        setPinnedHrefs(next.pins);
        persistPrefs(next, { debounceMs: 500 });
      } catch {
        // ignore storage read errors
      }
    };
    window.addEventListener("pxl:nav-prefs-updated", onExternalUpdate);
    return () => window.removeEventListener("pxl:nav-prefs-updated", onExternalUpdate);
  }, [viewerScope, persistPrefs]);

  // Activity-driven persistence: runs ONLY on genuine route/layout/scope changes (never on same-route RSC refreshes)
  // so collapsing the active section stays collapsed until the user navigates to another route or re-opens it.
  // On the control layout arm (`!usesNavPrefs`), we still record browser-local Recent visits (0 DB writes)
  // so Home Quick-Access and Cmd+K Recent stay fresh for every user.
  useEffect(() => {
    if (chromeless || isContestLockedForUser) return;
    const activityKey = `${viewerScope}:${activeLayout}:${pathname}`;
    if (lastActivityKeyRef.current === activityKey) return;
    lastActivityKeyRef.current = activityKey;

    const isInitialMount = !didMountActivityRef.current;
    didMountActivityRef.current = true;
    const timer = window.setTimeout(() => {
      if (!usesNavPrefs) {
        try {
          const { prefs: stored, mismatch } = readScopedNavPrefs(
            window.localStorage.getItem(NAV_PREFS_STORAGE_KEY),
            viewerScope,
          );
          const base = mismatch ? EMPTY_NAV_PREFS : stored;
          const nextRecent = recordNavVisit(base.recent, pathname, allowedMap, 6);
          const changed =
            mismatch ||
            nextRecent.length !== base.recent.length ||
            nextRecent.some((v, i) => v !== base.recent[i]);
          if (changed) {
            const nextLocal: StoredNavPrefs = { ...base, recent: nextRecent };
            prefsRef.current = nextLocal;
            window.localStorage.setItem(
              NAV_PREFS_STORAGE_KEY,
              serializeScopedNavPrefs(viewerScope, nextLocal),
            );
            selfDispatchRef.current = true;
            window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
            selfDispatchRef.current = false;
          }
        } catch {
          selfDispatchRef.current = false;
        }
        return;
      }

      const current = prefsRef.current;
      const nextRecent = recordNavVisit(current.recent, pathname, allowedMap, 6);
      const recentChanged =
        nextRecent.length !== current.recent.length || nextRecent.some((v, i) => v !== current.recent[i]);

      // Only persist accordion `openGroups` for layouts that render collapsible groups (not `rail`, where flyouts can't be untoggled).
      const persistGroups = activeLayout !== "rail";
      const seedOpen = current.hasCustomOpenGroups ? current.openGroups : [];
      const activity = persistGroups
        ? recordGroupActivity(seedOpen, activeRouteGroup, availableGroups)
        : { openGroups: current.openGroups, changed: false };
      const groupChanged =
        persistGroups &&
        (activity.changed ||
          (!current.hasCustomOpenGroups && activeRouteGroup !== null && availableGroups.includes(activeRouteGroup)));

      if (recentChanged || groupChanged) {
        const nextOpenGroups = groupChanged ? activity.openGroups : current.openGroups;
        const nextPrefs: StoredNavPrefs = {
          ...current,
          recent: nextRecent,
          openGroups: groupChanged ? nextOpenGroups : current.openGroups,
          hasCustomOpenGroups: current.hasCustomOpenGroups || groupChanged,
        };
        if (recentChanged) setRecentHrefs(nextRecent);
        if (groupChanged) {
          setOpenGroups(nextOpenGroups);
          if (!isInitialMount && activeRouteGroup && activity.changed) {
            trackNavGroupToggled({
              layoutVariant: activeLayout,
              mruVariant: activeMru,
              surface: activeLayout === "sidebar" ? "sidebar" : "drawer",
              group: activeRouteGroup,
              open: true,
              openGroups: nextOpenGroups,
              trigger: "activity",
            });
          }
        }
        // Longer debounce for passive MRU-only route visits to avoid write churn on `users` during busy rounds.
        persistPrefs(nextPrefs, {
          debounceMs: groupChanged ? NAV_SYNC_DEBOUNCE_MS : NAV_PASSIVE_SYNC_DEBOUNCE_MS,
        });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    viewerScope,
    pathname,
    allowedMap,
    availableGroups,
    activeRouteGroup,
    activeLayout,
    activeMru,
    usesNavPrefs,
    chromeless,
    isContestLockedForUser,
    persistPrefs,
  ]);

  // Emit one lightweight open-tab state snapshot per browser session so PostHog shows which tabs are usually open.
  useEffect(() => {
    if (!usesNavPrefs || chromeless || isContestLockedForUser) return;
    const timer = window.setTimeout(() => {
      const sessionStamp = `${viewerScope}:${activeLayout}:${activeMru}`;
      try {
        if (window.sessionStorage.getItem(NAV_SNAPSHOT_SESSION_KEY) === sessionStamp) {
          return;
        }
        window.sessionStorage.setItem(NAV_SNAPSHOT_SESSION_KEY, sessionStamp);
      } catch {
        // If sessionStorage is unavailable, skip duplicate-prone snapshot.
        return;
      }
      const current = prefsRef.current;
      const effectiveOpen = resolveEffectiveOpenGroups({
        prefs: current,
        activeGroup: activeRouteGroup,
        availableGroups,
      });
      trackNavStateSnapshot({
        layoutVariant: activeLayout,
        mruVariant: activeMru,
        openGroups: effectiveOpen,
        sidebarCollapsed: current.collapsed,
        pinnedCount: current.pins.length,
        recentCount: current.recent.length,
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [viewerScope, activeLayout, activeMru, activeRouteGroup, availableGroups, usesNavPrefs, chromeless, isContestLockedForUser]);

  // Sync native modal `<dialog>` for the slide-over drawer (automatic focus trap, scroll lock, Escape).
  useEffect(() => {
    const dialog = drawerDialogRef.current;
    if (!dialog) return;
    if (drawerOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [drawerOpen]);

  // Focus rail flyout close button when opened so keyboard users enter the panel cleanly.
  useEffect(() => {
    if (!railOpenGroup) return;
    const timer = window.setTimeout(() => railCloseRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [railOpenGroup]);

  const clearOverlayTiming = useCallback(() => {
    menuOpenedAtRef.current = null;
    menuSurfaceRef.current = null;
    menuGroupRef.current = undefined;
  }, []);

  const recordMenuOpen = useCallback(
    (surface: NavSurface, group?: string) => {
      menuOpenedAtRef.current = performance.now();
      menuSurfaceRef.current = surface;
      menuGroupRef.current = group;
      trackNavOpened({ layoutVariant: activeLayout, mruVariant: activeMru, surface, group });
    },
    [activeLayout, activeMru],
  );

  const closeOverlayWithAbandonCheck = useCallback(
    (restoreFocus = false) => {
      if (menuOpenedAtRef.current !== null && menuSurfaceRef.current) {
        trackNavAbandoned({
          layoutVariant: activeLayout,
          mruVariant: activeMru,
          surface: menuSurfaceRef.current,
          group: menuGroupRef.current,
          timeOpenMs: performance.now() - menuOpenedAtRef.current,
        });
      }
      clearOverlayTiming();
      setDrawerOpen(false);
      setRailOpenGroup(null);
      if (restoreFocus) {
        (lastTriggerRef.current ?? hamburgerRef.current)?.focus();
      }
    },
    [activeLayout, activeMru, clearOverlayTiming],
  );

  const openDrawer = useCallback(
    (trigger: HTMLElement | null, group?: string) => {
      lastTriggerRef.current = trigger;
      setDrawerOpen(true);
      recordMenuOpen("drawer", group);
    },
    [recordMenuOpen],
  );

  const handleToggleSidebar = useCallback(
    (trigger?: HTMLElement | null) => {
      if (typeof window !== "undefined" && !window.matchMedia("(min-width: 768px)").matches) {
        return;
      }
      const targetTrigger = trigger ?? hamburgerRef.current;
      const isTabletBelowLg =
        typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;

      if (activeLayout === "sidebar") {
        // On tablet (<lg), full sidebar isn't mounted inline, so open the unified slide-over drawer directly in 1 click.
        if (isTabletBelowLg) {
          if (drawerOpen) closeOverlayWithAbandonCheck(true);
          else openDrawer(targetTrigger);
          return;
        }
        if (isDoublePage) {
          const next = !forceExpandDouble;
          setForceExpandDouble(next);
          if (next) recordMenuOpen("sidebar");
          else clearOverlayTiming();
        } else {
          const next = !prefsRef.current.collapsed;
          setSidebarCollapsed(next);
          persistPrefs({ ...prefsRef.current, collapsed: next });
          if (!next) recordMenuOpen("sidebar");
          else clearOverlayTiming();
        }
        return;
      }

      if (activeLayout === "rail") {
        if (railOpenGroup) {
          closeOverlayWithAbandonCheck(true);
        } else {
          lastTriggerRef.current = targetTrigger;
          const firstId = groups[0]?.label ?? "quick";
          setRailOpenGroup(firstId);
          recordMenuOpen("rail", firstId);
        }
        return;
      }

      if (activeLayout === "drawer" || activeLayout === "hybrid") {
        if (drawerOpen) {
          closeOverlayWithAbandonCheck(true);
        } else {
          openDrawer(targetTrigger);
        }
      }
    },
    [
      activeLayout,
      drawerOpen,
      isDoublePage,
      forceExpandDouble,
      railOpenGroup,
      groups,
      persistPrefs,
      recordMenuOpen,
      clearOverlayTiming,
      closeOverlayWithAbandonCheck,
      openDrawer,
    ],
  );

  // Global keyboard shortcuts: Escape closes rail flyout; Alt+B toggles sidebar/drawer on md+ viewports.
  useEffect(() => {
    if (chromeless || activeLayout === "control") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && railOpenGroup) {
        e.preventDefault();
        closeOverlayWithAbandonCheck(true);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "b") {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
          return;
        }
        e.preventDefault();
        handleToggleSidebar(hamburgerRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chromeless, activeLayout, railOpenGroup, closeOverlayWithAbandonCheck, handleToggleSidebar]);

  const handlePinToggle = useCallback(
    (href: string) => {
      const nextPins = togglePinnedHref(prefsRef.current.pins, href, allowedMap, MAX_PINNED_FAVORITES);
      setPinnedHrefs(nextPins);
      persistPrefs({ ...prefsRef.current, pins: nextPins });
    },
    [allowedMap, persistPrefs],
  );

  const handleToggleGroup = useCallback(
    (group: NavGroupKey, surface: NavSurface) => {
      const current = prefsRef.current;
      const baseOpen = resolveEffectiveOpenGroups({
        prefs: current,
        activeGroup: activeRouteGroup,
        availableGroups,
      });
      const { openGroups: nextOpen, open } = toggleOpenGroup(baseOpen, group, availableGroups);
      setOpenGroups(nextOpen);
      persistPrefs({
        ...current,
        openGroups: nextOpen,
        hasCustomOpenGroups: true,
      });
      trackNavGroupToggled({
        layoutVariant: activeLayout,
        mruVariant: activeMru,
        surface,
        group,
        open,
        openGroups: nextOpen,
        trigger: "toggle",
      });
    },
    [activeRouteGroup, availableGroups, activeLayout, activeMru, persistPrefs],
  );

  const handleNavClick = useCallback(
    (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => {
      const elapsed = menuOpenedAtRef.current !== null ? performance.now() - menuOpenedAtRef.current : undefined;
      clearOverlayTiming();
      trackNavClicked({
        layoutVariant: activeLayout,
        mruVariant: activeMru,
        surface,
        targetPath,
        group: meta?.group,
        timeOpenMs: elapsed,
        isPinned: meta?.isPinned,
        isRecent: meta?.isRecent,
      });
      setDrawerOpen(false);
      setRailOpenGroup(null);
    },
    [activeLayout, activeMru, clearOverlayTiming],
  );

  const handleFeedbackVote = useCallback(
    (vote: "like" | "prefer_classic" | "dismiss") => {
      if (vote !== "dismiss") {
        trackNavFeedback({ layoutVariant: activeLayout, mruVariant: activeMru, vote });
      }
      setFeedbackDone(true);
      persistPrefs({ ...prefsRef.current, feedbackDone: true });
    },
    [activeLayout, activeMru, persistPrefs],
  );

  // Chromeless routes (e.g. Judge Console) render only the page content without Arena chrome.
  if (chromeless) {
    return <>{children}</>;
  }

  const pinnedItems = pinnedHrefs
    .slice(0, MAX_PINNED_FAVORITES)
    .map((h) => allowedMap.get(h))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const recentOnlyItems = recentHrefs
    .filter((h) => !pinnedHrefs.includes(h))
    .map((h) => allowedMap.get(h))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 3);

  // Unified 3-slot top bar: up to 3 ★ Favorites take priority, ↺ Recent auto-fills any remaining slots.
  const topStripItems =
    activeMru === "mru_3" || activeLayout === "hybrid"
      ? computeUnifiedQuickItems({ pinnedHrefs, recentHrefs, allowedMap, hasLiveContest, maxItems: 3 }).map((i) => ({
          ...i,
          surface: activeMru === "mru_3" ? ("top_mru" as const) : ("hybrid_strip" as const),
        }))
      : [];

  // Double-sidebar pages always start collapsed independently of saved normal-page collapse state so users can expand cleanly.
  const effectiveSidebarCollapsed = isDoublePage ? !forceExpandDouble : sidebarCollapsed;
  const showHamburger = activeLayout !== "control";
  const showFeedbackStrip = showFeedbackPrompt && activeLayout !== "control" && !feedbackDone;

  const stickyRailStyle = {
    top: `${headerHeight}px`,
    maxHeight: `calc(100dvh - ${headerHeight}px)`,
  };

  const feedbackFooter = showFeedbackStrip ? (
    <div className="mt-4 border-t border-line-soft pt-3 text-xs text-ink/75">
      <div className="flex items-center justify-between gap-1">
        <span className="font-mono font-semibold text-title">New menu test</span>
        <button
          type="button"
          onClick={() => handleFeedbackVote("dismiss")}
          aria-label="Dismiss feedback prompt"
          className={`grid h-8 w-8 cursor-pointer place-items-center text-ink/65 hover:text-ink pointer-coarse:min-h-10 pointer-coarse:min-w-10 ${FOCUS_RING}`}
        >
          ✕
        </button>
      </div>
      <div className="mt-1.5 flex gap-1.5">
        <button
          type="button"
          onClick={() => handleFeedbackVote("like")}
          className={`min-h-8 flex-1 cursor-pointer border border-line-soft bg-surface px-2 py-1 font-mono text-xs font-semibold text-ink hover:border-control pointer-coarse:min-h-10 ${FOCUS_RING}`}
        >
          Helpful
        </button>
        <button
          type="button"
          onClick={() => handleFeedbackVote("prefer_classic")}
          className={`min-h-8 flex-1 cursor-pointer border border-line-soft bg-surface px-2 py-1 font-mono text-xs text-ink/85 hover:border-control pointer-coarse:min-h-10 ${FOCUS_RING}`}
        >
          Prefer classic
        </button>
      </div>
    </div>
  ) : null;

  const railSelectedGroup =
    railOpenGroup && railOpenGroup !== "quick"
      ? allSections.find((s) => s.group.label === railOpenGroup)?.group ?? null
      : null;

  const brandLink = (
    <Link
      href={isContestLockedForUser ? "/icpc" : "/"}
      className={`flex shrink-0 items-center gap-2.5 ${FOCUS_RING}`}
      aria-label={dev ? "PXL Arena DEV home" : "PXL Arena home"}
    >
      <span
        className={`grid h-8 w-8 rotate-45 place-items-center border-2 ${
          dev ? "border-amber bg-white" : "border-line bg-acm"
        }`}
      >
        <span className={`font-pixel -rotate-45 text-[7px] ${dev ? "text-acm" : "text-white"}`}>acm</span>
      </span>
      <span className="font-pixel text-[10px] leading-relaxed sm:hidden">
        <span className={dev ? "text-amber" : "text-phosphor"}>ARENA</span>
      </span>
      <span className="font-pixel hidden text-[10px] leading-relaxed sm:inline">
        PSUT ACM <span className={dev ? "text-amber" : "text-phosphor"}>{"// ARENA"}</span>
      </span>
      {dev && (
        <span className="border-2 border-console bg-amber px-1.5 py-0.5 font-pixel text-[9px] leading-none tracking-wider text-console">
          DEV
        </span>
      )}
    </Link>
  );

  const hamburgerButton = showHamburger ? (
    <button
      ref={hamburgerRef}
      type="button"
      data-tour={activeLayout === "drawer" || activeLayout === "hybrid" ? "nav" : "menu"}
      aria-label={
        activeLayout === "sidebar"
          ? effectiveSidebarCollapsed
            ? "Expand navigation sidebar (Alt+B)"
            : "Collapse navigation sidebar (Alt+B)"
          : drawerOpen || railOpenGroup
            ? "Close navigation menu"
            : "Open navigation menu (Alt+B)"
      }
      aria-expanded={
        activeLayout === "sidebar"
          ? !effectiveSidebarCollapsed || drawerOpen
          : activeLayout === "rail"
            ? Boolean(railOpenGroup)
            : drawerOpen
      }
      title={activeLayout === "sidebar" ? "Toggle sidebar (Alt+B)" : "Menu (Alt+B)"}
      onClick={(e) => handleToggleSidebar(e.currentTarget)}
      className={`hidden h-9 w-9 shrink-0 cursor-pointer place-items-center border-2 border-paper/35 font-mono text-base font-bold text-paper transition-colors hover:border-phosphor hover:text-phosphor md:grid ${FOCUS_RING}`}
    >
      ☰
    </button>
  ) : null;

  const topQuickNav =
    topStripItems.length > 0 ? (
      <nav
        aria-label="Quick Arena shortcuts (favorites and recent)"
        className="hidden min-w-0 items-center gap-1.5 overflow-hidden border-l border-paper/20 pl-3 font-mono text-xs lg:flex"
      >
        {topStripItems.map((it, idx) => {
          const here = isCurrent(pathname, it.href, it.match);
          const showDot = Boolean(it.dot && !it.badge && !it.shortLabel.startsWith("●"));
          return (
            <Link
              key={`top-${it.href}`}
              href={it.href}
              aria-current={here ? "page" : undefined}
              title={it.isPinned ? `${it.label} (Favorite)` : it.isRecent ? `${it.label} (Recent)` : it.label}
              onClick={() =>
                handleNavClick(it.surface, it.href, {
                  group: it.group,
                  isPinned: it.isPinned,
                  isRecent: it.isRecent,
                })
              }
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-[2px] border px-2.5 py-1 whitespace-nowrap transition-colors ${
                idx === 2 ? "hidden xl:inline-flex" : ""
              } ${FOCUS_RING} ${
                here
                  ? "border-phosphor bg-paper font-semibold text-navy dark:bg-sky dark:text-title"
                  : "border-paper/25 bg-paper/10 text-paper hover:border-paper/60 hover:bg-paper/20"
              }`}
            >
              {it.isPinned ? (
                <span aria-hidden="true" className={here ? "text-acm-dark dark:text-amber" : "text-amber"}>
                  ★
                </span>
              ) : it.isRecent ? (
                <span aria-hidden="true" className="opacity-70">
                  ↺
                </span>
              ) : null}
              <span className="max-w-28 truncate">{it.shortLabel}</span>
              {it.badge ? (
                <span className="bg-signal px-1 text-[10px] font-bold leading-tight text-white">
                  {it.badge}
                </span>
              ) : showDot ? (
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-phosphor" />
              ) : null}
            </Link>
          );
        })}
      </nav>
    ) : null;

  return (
    <>
      <header
        ref={headerRef}
        data-focus-hide="true"
        className={`site-header print:hidden sticky top-0 z-40 border-b-[3px] border-line bg-navy pt-[env(safe-area-inset-top)] text-paper${
          dev ? " border-t-4 border-t-amber" : ""
        }`}
      >
        <div
          className={`mx-auto flex items-center gap-x-3 px-3 py-2 sm:gap-x-4 sm:px-4 sm:py-2.5 ${
            activeLayout === "rail" || activeLayout === "sidebar" ? "max-w-none" : "max-w-7xl lg:gap-x-4 xl:gap-x-6"
          }`}
        >
          {hamburgerButton}
          {brandLink}

          {/* CONTROL LAYOUT: original top dropdown menus */}
          {activeLayout === "control" && (
                <>
                  <nav aria-label="Site" className="hidden font-term text-xl md:block lg:hidden">
                    <Dropdown
                      icon="☰"
                      label="menu"
                      tour="menu"
                      layoutVariant={activeLayout}
                      mruVariant={activeMru}
                      match={[...groups.flatMap((g) => g.match), ...(staff?.match ?? [])]}
                      drawer={staff?.drawer}
                      items={[
                        ...groups.flatMap((g) => g.items.map((i) => ({ ...i, hint: `${g.label} · ${i.hint ?? ""}` }))),
                        ...(staff ? staff.items.map((i) => ({ ...i, hint: `manage · ${i.hint ?? ""}` })) : []),
                        ...(!contestLockdown && !isContestLockedForUser
                          ? [{ href: "#tour", label: "Tour with PXL", hint: "lost? a quick walk around the Arena", event: "pxl:tour" }]
                          : []),
                      ]}
                    />
                  </nav>
                  <nav
                    aria-label="Site"
                    data-tour="nav"
                    className="hidden items-center gap-x-3 font-term text-lg lg:flex xl:gap-x-6 xl:text-xl"
                  >
                    {groups.map((g) => (
                      <Dropdown
                        key={g.label}
                        icon={g.icon}
                        label={g.label}
                        items={g.items}
                        match={g.match}
                        staffMode="exclude"
                        tour={`nav-${g.label}`}
                        layoutVariant={activeLayout}
                        mruVariant={activeMru}
                      />
                    ))}
                    {staff && (
                      <Dropdown
                        key="manage"
                        icon={staff.icon}
                        label={staff.label}
                        items={staff.items}
                        drawer={staff.drawer}
                        match={staff.match}
                        align="right"
                        staffMode="only"
                        tour="nav-manage"
                        layoutVariant={activeLayout}
                        mruVariant={activeMru}
                      />
                    )}
                  </nav>
                </>
              )}

          {topQuickNav}

          {/* Right utility controls (Search, Theme, Bell, Account) */}
          <div className="ml-auto flex shrink-0 items-center gap-2.5 font-term text-xl sm:gap-3">
            {rightControls}
          </div>
        </div>
        <Suspense>
          <LoadingBar />
        </Suspense>
      </header>

      <div data-focus-hide="true">{banners}</div>

      {/* Main workspace row (left rail/sidebar on desktop for `rail` & `sidebar` variants) */}
      <div className="relative flex min-h-0 flex-1">
        {/* VARIANT 1: ICPC ACTIVITY RAIL + EXPANDABLE FLYOUT */}
        {activeLayout === "rail" && (
          <>
            <aside
              aria-label="Arena navigation rail"
              data-tour="nav"
              data-focus-hide="true"
              className="print:hidden hidden w-16 shrink-0 border-r-2 border-line bg-console text-paper md:block"
            >
              <nav style={stickyRailStyle} className="sticky flex flex-col items-stretch gap-0.5 overflow-y-auto py-1.5">
                <Link
                  href="/"
                  aria-label="Home"
                  title="Home"
                  aria-current={pathname === "/" ? "page" : undefined}
                  onClick={() => handleNavClick("rail", "/", { group: "home" })}
                  className={`flex flex-col items-center gap-1 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
                    pathname === "/"
                      ? "border-acm bg-paper/15 font-bold text-phosphor"
                      : "border-transparent text-paper/80 hover:bg-paper/10 hover:text-paper"
                  }`}
                >
                  <span aria-hidden="true" className="text-sm leading-none">
                    ⌂
                  </span>
                  <span>Home</span>
                </Link>

                <button
                  type="button"
                  aria-label="Favorites and recent shortcuts"
                  title="Favorites"
                  aria-expanded={railOpenGroup === "quick"}
                  aria-controls={railOpenGroup === "quick" ? railFlyoutId : undefined}
                  onClick={(e) => {
                    if (railOpenGroup === "quick") {
                      closeOverlayWithAbandonCheck(false);
                    } else {
                      lastTriggerRef.current = e.currentTarget;
                      setRailOpenGroup("quick");
                      recordMenuOpen("rail", "quick");
                    }
                  }}
                  className={`flex cursor-pointer flex-col items-center gap-1 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
                    railOpenGroup === "quick"
                      ? "border-acm bg-panel font-bold text-title"
                      : "border-transparent text-paper/80 hover:bg-paper/10 hover:text-paper"
                  }`}
                >
                  <span aria-hidden="true" className="text-sm leading-none">
                    ★
                  </span>
                  <span>Favs</span>
                </button>

                {allSections.map(({ group, staffMode }) => {
                  const open = railOpenGroup === group.label;
                  const active = groupIsCurrent(group, pathname, staffMode);
                  const hasAlert = group.items.some((i) => i.dot || i.badge);
                  const groupTitle = group.label.charAt(0).toUpperCase() + group.label.slice(1);
                  return (
                    <button
                      key={group.label}
                      type="button"
                      data-tour={`nav-${group.label}`}
                      aria-label={groupTitle}
                      title={groupTitle}
                      aria-expanded={open}
                      aria-controls={open ? railFlyoutId : undefined}
                      aria-current={active ? "true" : undefined}
                      onClick={(e) => {
                        if (open) {
                          closeOverlayWithAbandonCheck(false);
                        } else {
                          lastTriggerRef.current = e.currentTarget;
                          setRailOpenGroup(group.label);
                          recordMenuOpen("rail", group.label);
                        }
                      }}
                      className={`relative flex cursor-pointer flex-col items-center gap-1 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
                        open
                          ? "border-acm bg-panel font-bold text-title"
                          : active
                            ? "border-phosphor bg-paper/15 font-semibold text-phosphor hover:bg-paper/20"
                            : "border-transparent text-paper/80 hover:bg-paper/10 hover:text-paper"
                      }`}
                    >
                      <span aria-hidden="true" className="text-sm leading-none">
                        {group.icon}
                      </span>
                      <span aria-hidden="true" className="max-w-full truncate">
                        {RAIL_SHORT_LABEL[group.label] ?? group.label}
                      </span>
                      {hasAlert && !open && (
                        <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-signal">
                          <span className="sr-only"> (updates)</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </aside>

            {railOpenGroup && (
              <>
                <div
                  aria-hidden="true"
                  style={{ top: `${headerHeight}px` }}
                  onClick={() => closeOverlayWithAbandonCheck(false)}
                  className="print:hidden fixed inset-x-0 bottom-0 left-16 z-20 hidden bg-console/30 md:block"
                />
                <aside
                  id={railFlyoutId}
                  aria-label={railOpenGroup === "quick" ? "Favorites panel" : `${railOpenGroup} menu`}
                  style={{ top: `${headerHeight}px` }}
                  className="print:hidden fixed bottom-0 left-16 z-30 hidden w-64 overflow-y-auto border-r-[3px] border-line bg-panel p-4 text-ink shadow-[4px_0_0_0_var(--color-shadow)] md:block"
                >
                  <div className="mb-3 flex items-center justify-between border-b border-line-soft pb-2.5">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                      {railOpenGroup === "quick"
                        ? "Favorites & Recent"
                        : railSelectedGroup?.label ?? railOpenGroup}
                    </span>
                    <button
                      ref={railCloseRef}
                      type="button"
                      onClick={() => closeOverlayWithAbandonCheck(true)}
                      aria-label="Collapse panel"
                      className={`grid h-8 w-8 cursor-pointer place-items-center font-mono text-sm text-ink/75 hover:bg-surface hover:text-ink pointer-coarse:h-10 pointer-coarse:w-10 ${FOCUS_RING}`}
                    >
                      «
                    </button>
                  </div>

                  {railOpenGroup === "quick" ? (
                    <div className="space-y-3">
                      <NavQuickBlock
                        surface="rail"
                        pathname={pathname}
                        pinnedItems={pinnedItems}
                        recentOnlyItems={recentOnlyItems}
                        recentVisibility="always"
                        showEmptyHint
                        onNavClick={handleNavClick}
                        onTogglePin={handlePinToggle}
                      />
                      {feedbackFooter}
                    </div>
                  ) : railSelectedGroup ? (
                    <div className="space-y-2">
                      <NavGroupItemList
                        group={railSelectedGroup}
                        surface="rail"
                        pathname={pathname}
                        allowedMap={allowedMap}
                        pinnedHrefs={pinnedHrefs}
                        recentHrefs={recentHrefs}
                        onNavClick={handleNavClick}
                        onTogglePin={handlePinToggle}
                      />
                      {feedbackFooter}
                    </div>
                  ) : null}
                </aside>
              </>
            )}
          </>
        )}

        {/* VARIANT 2: COLLAPSIBLE FULL SIDEBAR (AUTO-COLLAPSES ON DOUBLE-SIDEBAR PAGES & TABLETS) */}
        {activeLayout === "sidebar" && (
          <aside
            aria-label="Arena sidebar navigation"
            data-tour="nav"
            data-focus-hide="true"
            className={`print:hidden hidden shrink-0 border-r-2 border-line bg-panel text-ink md:block ${
              effectiveSidebarCollapsed ? "w-14" : "w-14 lg:w-60"
            }`}
          >
            <div style={stickyRailStyle} className="sticky overflow-y-auto p-2 lg:p-3.5">
              {effectiveSidebarCollapsed ? (
                <CollapsedSidebarIcons
                  pathname={pathname}
                  allSections={allSections}
                  onNavClick={handleNavClick}
                  onToggleSidebar={handleToggleSidebar}
                />
              ) : (
                <>
                  <div className="lg:hidden">
                    <CollapsedSidebarIcons
                      pathname={pathname}
                      allSections={allSections}
                      onNavClick={handleNavClick}
                      onToggleSidebar={handleToggleSidebar}
                    />
                  </div>
                  <div className="hidden lg:block">
                    <NavGroupedMenu
                      surface="sidebar"
                      pathname={pathname}
                      allSections={allSections}
                      openGroups={openGroups}
                      allowedMap={allowedMap}
                      pinnedHrefs={pinnedHrefs}
                      recentHrefs={recentHrefs}
                      pinnedItems={pinnedItems}
                      recentOnlyItems={recentOnlyItems}
                      recentVisibility={topStripItems.length === 0 ? "always" : "none"}
                      feedbackFooter={feedbackFooter}
                      onNavClick={handleNavClick}
                      onTogglePin={handlePinToggle}
                      onToggleGroup={handleToggleGroup}
                    />
                  </div>
                </>
              )}
            </div>
          </aside>
        )}

        {/* VARIANT 3 & 4 (and tablet fallback for `sidebar`): NATIVE MODAL SLIDE-OVER LEFT DRAWER */}
        {(activeLayout === "drawer" || activeLayout === "hybrid" || activeLayout === "sidebar") && (
          <dialog
            ref={drawerDialogRef}
            aria-label="Arena navigation menu"
            onCancel={(e) => {
              e.preventDefault();
              closeOverlayWithAbandonCheck(true);
            }}
            onClick={(e) => {
              if (e.target === drawerDialogRef.current) {
                closeOverlayWithAbandonCheck(true);
              }
            }}
            className="print:hidden m-0 h-dvh max-h-none w-72 max-w-[85vw] overflow-hidden border-0 border-r-[3px] border-line bg-panel p-0 text-ink shadow-[6px_0_0_0_var(--color-shadow)] backdrop:bg-console/55"
          >
            {drawerOpen && (
              <div className="flex h-full flex-col">
                <div className="flex items-center justify-between border-b-2 border-line bg-navy px-4 py-3 text-paper">
                  <span className="font-pixel text-[10px] tracking-wider text-phosphor">ARENA MENU</span>
                  <button
                    type="button"
                    onClick={() => closeOverlayWithAbandonCheck(true)}
                    aria-label="Close navigation menu"
                    className={`grid h-9 w-9 cursor-pointer place-items-center font-mono text-base text-paper hover:bg-paper/15 ${FOCUS_RING}`}
                  >
                    ✕
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                  <NavGroupedMenu
                    surface="drawer"
                    pathname={pathname}
                    allSections={allSections}
                    openGroups={openGroups}
                    allowedMap={allowedMap}
                    pinnedHrefs={pinnedHrefs}
                    recentHrefs={recentHrefs}
                    pinnedItems={pinnedItems}
                    recentOnlyItems={recentOnlyItems}
                    recentVisibility={topStripItems.length === 0 ? "always" : "below-lg"}
                    feedbackFooter={feedbackFooter}
                    onNavClick={handleNavClick}
                    onTogglePin={handlePinToggle}
                    onToggleGroup={handleToggleGroup}
                  />
                </div>
              </div>
            )}
          </dialog>
        )}

        {/* Primary content column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {children}
          <div data-focus-hide="true">{footerChrome}</div>
        </div>
      </div>
    </>
  );
}
