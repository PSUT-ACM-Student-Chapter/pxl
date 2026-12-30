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
  type NavLayoutPref,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";
import { FOCUS_MODE_DATA_KEY, isChromelessArenaRoute } from "@/lib/route-chrome";
import { Dropdown, isCurrent, type NavItem } from "./Dropdown";
import { LoadingBar } from "./LoadingBar";
import { setHtmlData } from "./prefs";
import {
  trackNavAbandoned,
  trackNavClicked,
  trackNavGroupToggled,
  trackNavOpened,
  trackNavStateSnapshot,
  type NavSurface,
} from "./nav-analytics";

const NAV_SNAPSHOT_SESSION_KEY = "pxl:nav:snap:v1";
const NAV_SYNC_DEBOUNCE_MS = 800;
const NAV_PASSIVE_SYNC_DEBOUNCE_MS = 6000;

const FOCUS_RING = "focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";

type ArenaNavShellProps = {
  initialPathname: string;
  /** Opaque viewer ID (`user.id` or `"anon"`) used to clear/isolate prefs on shared lab PCs. */
  viewerScope: string;
  isSignedIn: boolean;
  /** Server-loaded per-user nav prefs (`users.nav_prefs`) for zero-flicker cross-session persistence. */
  initialPrefs?: StoredNavPrefs | null;
  dev: boolean;
  isContestLockedForUser: boolean;
  contestLockdown: boolean;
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

function NavQuickBlock({
  surface,
  pathname,
  pinnedItems,
  recentOnlyItems,
  onNavClick,
  onTogglePin,
}: {
  surface: NavSurface;
  pathname: string;
  pinnedItems: readonly { href: string; label: string; shortLabel: string; icon?: string; dot?: boolean; badge?: number; match?: NavItem["match"] }[];
  recentOnlyItems: readonly { href: string; shortLabel: string }[];
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
}) {
  const showFavorites = pinnedItems.length > 0;
  const showRecentList = recentOnlyItems.length > 0;
  if (!showFavorites && !showRecentList) return null;
  const pinsFull = pinnedItems.length >= MAX_PINNED_FAVORITES;

  return (
    <div className="space-y-3 border-b border-line-soft pb-3.5">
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
        </div>
      )}
      {showRecentList && (
        <div className="space-y-1.5">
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
 * Arena Navigation Shell:
 * - Default: Top dropdown header (`layout: "top"`).
 * - Opt-in via `/me` Appearance settings: Collapsible left sidebar (`layout: "sidebar"`)
 *   with Favorites, Recent, auto-collapse on double-sidebar pages, tablet slide-over drawer, and Alt+B.
 */
export function ArenaNavShell({
  initialPathname,
  viewerScope,
  isSignedIn,
  initialPrefs,
  dev,
  isContestLockedForUser,
  contestLockdown,
  groups,
  staff,
  rightControls,
  banners,
  footerChrome,
  children,
}: ArenaNavShellProps) {
  const pathname = usePathname() || initialPathname;
  const chromeless = isChromelessArenaRoute(pathname);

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

  // Server-hydrated per-user prefs (zero SSR flicker for signed-in users; default top bar for guests).
  const [navLayout, setNavLayout] = useState<NavLayoutPref>(() => (isSignedIn ? seedPrefs.layout : "top"));
  const [recentHrefs, setRecentHrefs] = useState<string[]>(() => seedPrefs.recent);
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>(() => seedPrefs.pins);
  const [openGroups, setOpenGroups] = useState<NavGroupKey[]>(() =>
    resolveEffectiveOpenGroups({ prefs: seedPrefs, activeGroup: activeRouteGroup, availableGroups }),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => seedPrefs.collapsed);
  const [forceExpandDouble, setForceExpandDouble] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(59);

  // During contest lockdown (or for guests), always use the top header.
  const activeLayout: NavLayoutPref = isContestLockedForUser || !isSignedIn ? "top" : navLayout;
  const usesSidebarPrefs = activeLayout === "sidebar";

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
  const tabletHamburgerRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const drawerDialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerStartedOnBackdropRef = useRef(false);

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

  // Measure `<header>` height ONLY when the sticky left sidebar is active.
  useEffect(() => {
    if (chromeless || activeLayout !== "sidebar") return;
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
          // On the default top bar, Recent visits stay browser-local (0 DB writes) while layout/pins
          // sync to Postgres; preserve newer browser-local Recents instead of clobbering on reload.
          effective =
            parsedServer.layout !== "sidebar" && !mismatch && raw && localPrefs.recent.length > 0
              ? { ...parsedServer, recent: localPrefs.recent }
              : parsedServer;
          lastSyncedPrefsRef.current = parsedServer;
          window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serializeScopedNavPrefs(viewerScope, effective));
          selfDispatchRef.current = true;
          window.dispatchEvent(new Event("pxl:nav-prefs-updated"));
          selfDispatchRef.current = false;
        } else if (!isSignedIn) {
          lastSyncedPrefsRef.current = null;
          effective = { ...localPrefs, layout: "top" };
        }

        prefsRef.current = effective;
        setNavLayout(isSignedIn ? effective.layout : "top");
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
      } catch {
        // Ignore restricted storage environments.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [viewerScope, isSignedIn, serverPrefsKey]);

  // Dedicated pathname-only effect: closes transient overlays ONLY on real route navigation (never on RSC refreshes).
  useEffect(() => {
    if (prevPathnameRef.current === pathname) return;
    prevPathnameRef.current = pathname;
    const timer = window.setTimeout(() => {
      menuOpenedAtRef.current = null;
      menuSurfaceRef.current = null;
      menuGroupRef.current = undefined;
      setDrawerOpen(false);
      setForceExpandDouble(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  // Stay in sync with Home Quick Access pin changes and `/me` Navigation Layout toggle.
  useEffect(() => {
    const onExternalUpdate = (e: Event) => {
      if (selfDispatchRef.current) return;
      const detail = (
        e as CustomEvent<{ prefs?: StoredNavPrefs; synced?: boolean; skipPersist?: boolean } | undefined>
      ).detail;
      if (detail?.prefs) {
        const incoming = sanitizeNavPrefs(detail.prefs);
        const next: StoredNavPrefs = {
          ...prefsRef.current,
          pins: incoming.pins,
          recent: incoming.recent.length > 0 ? incoming.recent : prefsRef.current.recent,
          layout: isSignedIn ? incoming.layout : "top",
        };
        prefsRef.current = next;
        setPinnedHrefs(next.pins);
        setRecentHrefs(next.recent);
        setNavLayout(next.layout);
        if (next.layout === "top") setDrawerOpen(false);
        if (detail.skipPersist || detail.synced) {
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
          pendingSyncRef.current = null;
          syncSeqRef.current += 1;
          if (detail.synced) {
            lastSyncedPrefsRef.current = next;
          }
          return;
        }
        persistPrefs(next, { debounceMs: 500 });
        return;
      }

      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        if (!raw) return;
        const { prefs: stored, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (mismatch) return;
        const next: StoredNavPrefs = {
          ...prefsRef.current,
          pins: stored.pins,
          recent: stored.recent.length > 0 ? stored.recent : prefsRef.current.recent,
          layout: isSignedIn ? stored.layout : "top",
        };
        if (navPrefsEqual(prefsRef.current, next)) return;
        prefsRef.current = next;
        setPinnedHrefs(next.pins);
        setRecentHrefs(next.recent);
        setNavLayout(next.layout);
        if (next.layout === "top") setDrawerOpen(false);
        persistPrefs(next, { debounceMs: 500 });
      } catch {
        // ignore storage read errors
      }
    };
    window.addEventListener("pxl:nav-prefs-updated", onExternalUpdate);
    return () => window.removeEventListener("pxl:nav-prefs-updated", onExternalUpdate);
  }, [viewerScope, isSignedIn, persistPrefs]);

  // Activity-driven persistence: runs ONLY on genuine route/layout/scope changes.
  // On the default top bar, Recent visits stay browser-local (0 DB writes) so Home Quick-Access and Cmd+K stay fresh.
  useEffect(() => {
    if (chromeless || isContestLockedForUser) return;
    const activityKey = `${viewerScope}:${activeLayout}:${pathname}`;
    if (lastActivityKeyRef.current === activityKey) return;
    lastActivityKeyRef.current = activityKey;

    const isInitialMount = !didMountActivityRef.current;
    didMountActivityRef.current = true;
    const timer = window.setTimeout(() => {
      if (!usesSidebarPrefs) {
        try {
          const { prefs: stored, mismatch } = readScopedNavPrefs(
            window.localStorage.getItem(NAV_PREFS_STORAGE_KEY),
            viewerScope,
          );
          const base = mismatch ? { ...EMPTY_NAV_PREFS, layout: prefsRef.current.layout } : stored;
          const nextRecent = recordNavVisit(base.recent, pathname, allowedMap, 6);
          const changed =
            mismatch ||
            nextRecent.length !== base.recent.length ||
            nextRecent.some((v, i) => v !== base.recent[i]);
          if (changed) {
            const nextLocal: StoredNavPrefs = { ...base, recent: nextRecent };
            prefsRef.current = nextLocal;
            setRecentHrefs(nextRecent);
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

      const seedOpen = current.hasCustomOpenGroups ? current.openGroups : [];
      const activity = recordGroupActivity(seedOpen, activeRouteGroup, availableGroups);
      const groupChanged =
        activity.changed ||
        (!current.hasCustomOpenGroups && activeRouteGroup !== null && availableGroups.includes(activeRouteGroup));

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
              layout: activeLayout,
              surface: "sidebar",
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
    usesSidebarPrefs,
    chromeless,
    isContestLockedForUser,
    persistPrefs,
  ]);

  // Emit one lightweight open-tab state snapshot per browser session when the sidebar is enabled.
  useEffect(() => {
    if (!usesSidebarPrefs || chromeless || isContestLockedForUser) return;
    const timer = window.setTimeout(() => {
      const sessionStamp = `${viewerScope}:${activeLayout}`;
      try {
        if (window.sessionStorage.getItem(NAV_SNAPSHOT_SESSION_KEY) === sessionStamp) {
          return;
        }
        window.sessionStorage.setItem(NAV_SNAPSHOT_SESSION_KEY, sessionStamp);
      } catch {
        return;
      }
      const current = prefsRef.current;
      const effectiveOpen = resolveEffectiveOpenGroups({
        prefs: current,
        activeGroup: activeRouteGroup,
        availableGroups,
      });
      trackNavStateSnapshot({
        layout: activeLayout,
        openGroups: effectiveOpen,
        sidebarCollapsed: current.collapsed,
        pinnedCount: current.pins.length,
        recentCount: current.recent.length,
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [viewerScope, activeLayout, activeRouteGroup, availableGroups, usesSidebarPrefs, chromeless, isContestLockedForUser]);

  // Sync native modal `<dialog>` for the tablet slide-over sidebar drawer (automatic focus trap, scroll lock, Escape).
  useEffect(() => {
    const dialog = drawerDialogRef.current;
    if (!dialog) return;
    if (drawerOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [drawerOpen]);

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
      trackNavOpened({ layout: activeLayout, surface, group });
    },
    [activeLayout],
  );

  const closeDrawerWithAbandonCheck = useCallback(
    (restoreFocus = false) => {
      if (menuOpenedAtRef.current !== null && menuSurfaceRef.current) {
        trackNavAbandoned({
          layout: activeLayout,
          surface: menuSurfaceRef.current,
          group: menuGroupRef.current,
          timeOpenMs: performance.now() - menuOpenedAtRef.current,
        });
      }
      clearOverlayTiming();
      setDrawerOpen(false);
      if (restoreFocus) {
        (lastTriggerRef.current ?? tabletHamburgerRef.current ?? hamburgerRef.current)?.focus();
      }
    },
    [activeLayout, clearOverlayTiming],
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
      if (activeLayout !== "sidebar") return;
      if (typeof window !== "undefined" && !window.matchMedia("(min-width: 768px)").matches) {
        return;
      }
      const targetTrigger = trigger ?? hamburgerRef.current;
      const isTabletBelowLg =
        typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;

      // On tablet (<lg), full sidebar isn't mounted inline, so open the slide-over drawer in 1 click.
      if (isTabletBelowLg) {
        if (drawerOpen) closeDrawerWithAbandonCheck(true);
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
    },
    [
      activeLayout,
      drawerOpen,
      isDoublePage,
      forceExpandDouble,
      persistPrefs,
      recordMenuOpen,
      clearOverlayTiming,
      closeDrawerWithAbandonCheck,
      openDrawer,
    ],
  );

  // Global keyboard shortcut: Alt+B toggles the sidebar/drawer on md+ viewports when sidebar mode is active.
  useEffect(() => {
    if (chromeless || activeLayout !== "sidebar") return;
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [chromeless, activeLayout, handleToggleSidebar]);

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
        layout: activeLayout,
        surface,
        group,
        open,
        openGroups: nextOpen,
        trigger: "toggle",
      });
    },
    [activeRouteGroup, availableGroups, activeLayout, persistPrefs],
  );

  const handleNavClick = useCallback(
    (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => {
      const elapsed = menuOpenedAtRef.current !== null ? performance.now() - menuOpenedAtRef.current : undefined;
      clearOverlayTiming();
      trackNavClicked({
        layout: activeLayout,
        surface,
        targetPath,
        group: meta?.group,
        timeOpenMs: elapsed,
        isPinned: meta?.isPinned,
        isRecent: meta?.isRecent,
      });
      setDrawerOpen(false);
    },
    [activeLayout, clearOverlayTiming],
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

  // Double-sidebar pages always start collapsed independently of saved normal-page collapse state so users can expand cleanly.
  const effectiveSidebarCollapsed = isDoublePage ? !forceExpandDouble : sidebarCollapsed;

  const stickyRailStyle = {
    top: `${headerHeight}px`,
    maxHeight: `calc(100dvh - ${headerHeight}px)`,
  };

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

  const hamburgerButton =
    activeLayout === "sidebar" ? (
      <>
        <button
          ref={tabletHamburgerRef}
          type="button"
          data-tour="menu"
          aria-label={drawerOpen ? "Close navigation menu" : "Open navigation menu (Alt+B)"}
          aria-expanded={drawerOpen}
          title="Menu (Alt+B)"
          onClick={(e) => handleToggleSidebar(e.currentTarget)}
          className={`hidden h-9 w-9 shrink-0 cursor-pointer place-items-center border-2 border-paper/35 font-mono text-base font-bold text-paper transition-colors hover:border-phosphor hover:text-phosphor md:grid lg:hidden ${FOCUS_RING}`}
        >
          ☰
        </button>
        <button
          ref={hamburgerRef}
          type="button"
          data-tour="menu"
          aria-label={
            effectiveSidebarCollapsed
              ? "Expand navigation sidebar (Alt+B)"
              : "Collapse navigation sidebar (Alt+B)"
          }
          aria-expanded={!effectiveSidebarCollapsed}
          title="Toggle sidebar (Alt+B)"
          onClick={(e) => handleToggleSidebar(e.currentTarget)}
          className={`hidden h-9 w-9 shrink-0 cursor-pointer place-items-center border-2 border-paper/35 font-mono text-base font-bold text-paper transition-colors hover:border-phosphor hover:text-phosphor lg:grid ${FOCUS_RING}`}
        >
          ☰
        </button>
      </>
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
            activeLayout === "sidebar" ? "max-w-none" : "max-w-7xl lg:gap-x-4 xl:gap-x-6"
          }`}
        >
          {hamburgerButton}
          {brandLink}

          {/* DEFAULT LAYOUT: Top dropdown menus */}
          {activeLayout === "top" && (
            <>
              <nav aria-label="Site" className="hidden font-term text-xl md:block lg:hidden">
                <Dropdown
                  icon="☰"
                  label="menu"
                  tour="menu"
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
                  />
                )}
              </nav>
            </>
          )}

          {/* Right utility controls (Search, Wallet, Theme, Bell, Account) */}
          <div className="ml-auto flex shrink-0 items-center gap-2.5 font-term text-xl sm:gap-3">
            {rightControls}
          </div>
        </div>
        <Suspense>
          <LoadingBar />
        </Suspense>
      </header>

      <div data-focus-hide="true">{banners}</div>

      {/* Main workspace row (opt-in collapsible left sidebar on md+ when enabled in /me) */}
      <div className="relative flex min-h-0 flex-1">
        {activeLayout === "sidebar" && (
          <>
            <aside
              aria-label="Arena sidebar navigation"
              data-tour="nav"
              data-focus-hide="true"
              className={`print:hidden hidden shrink-0 border-r-2 border-line bg-panel text-ink md:block ${
                effectiveSidebarCollapsed ? "w-14" : "w-14 lg:w-60"
              }`}
            >
              <div
                style={stickyRailStyle}
                className={`sticky overflow-y-auto p-2 ${effectiveSidebarCollapsed ? "" : "lg:p-3.5"}`}
              >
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
                        onNavClick={handleNavClick}
                        onTogglePin={handlePinToggle}
                        onToggleGroup={handleToggleGroup}
                      />
                    </div>
                  </>
                )}
              </div>
            </aside>

            {/* Tablet (<lg) native modal slide-over drawer when sidebar mode is active */}
            <dialog
              ref={drawerDialogRef}
              aria-label="Arena navigation menu"
              onCancel={(e) => {
                e.preventDefault();
                closeDrawerWithAbandonCheck(true);
              }}
              onPointerDown={(e) => {
                pointerStartedOnBackdropRef.current = e.target === drawerDialogRef.current;
              }}
              onClick={(e) => {
                if (pointerStartedOnBackdropRef.current && e.target === drawerDialogRef.current) {
                  closeDrawerWithAbandonCheck(true);
                }
                pointerStartedOnBackdropRef.current = false;
              }}
              className="print:hidden m-0 h-dvh max-h-none w-72 max-w-[85vw] overflow-hidden border-0 border-r-[3px] border-line bg-panel p-0 text-ink shadow-[6px_0_0_0_var(--color-shadow)] backdrop:bg-console/55"
            >
              {drawerOpen && (
                <div className="flex h-full flex-col">
                  <div className="flex items-center justify-between border-b-2 border-line bg-navy px-4 py-3 text-paper">
                    <span className="font-pixel text-[10px] tracking-wider text-phosphor">ARENA MENU</span>
                    <button
                      type="button"
                      onClick={() => closeDrawerWithAbandonCheck(true)}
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
                      onNavClick={handleNavClick}
                      onTogglePin={handlePinToggle}
                      onToggleGroup={handleToggleGroup}
                    />
                  </div>
                </div>
              )}
            </dialog>
          </>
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
