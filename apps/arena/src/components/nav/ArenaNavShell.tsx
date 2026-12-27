"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isStaffRoute, type NavGroup } from "@/lib/nav";
import {
  NAV_PREFS_STORAGE_KEY,
  buildAllowedNavMap,
  computeHybridTopItems,
  computeTopMruItems,
  isDoubleSidebarRoute,
  readScopedNavPrefs,
  recordNavVisit,
  serializeScopedNavPrefs,
  togglePinnedHref,
  type NavLayoutVariant,
  type NavMruVariant,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";
import { isChromelessArenaRoute } from "@/lib/route-chrome";
import { Dropdown, isCurrent, type NavItem } from "./Dropdown";
import { LoadingBar } from "./LoadingBar";
import {
  trackNavAbandoned,
  trackNavClicked,
  trackNavFeedback,
  trackNavOpened,
  type NavSurface,
} from "./nav-analytics";

const RAIL_SHORT_LABEL: Record<string, string> = {
  practice: "Prac",
  learn: "Learn",
  compete: "Comp",
  community: "Comm",
  manage: "Staff",
};

const FOCUS_RING = "focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";

type ArenaNavShellProps = {
  initialPathname: string;
  /** Opaque viewer ID (`user.id` or `"anon"`) used to clear/isolate prefs on shared lab PCs. */
  viewerScope: string;
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  /** True when user is actively enrolled in a non-control nav experiment (shows quiet optional feedback strip). */
  showFeedbackPrompt: boolean;
  dev: boolean;
  isContestLockedForUser: boolean;
  contestLockdown: boolean;
  icpcIsStaff: boolean;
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
  icpcIsStaff: boolean,
): boolean {
  const onStaff = isStaffRoute(pathname, icpcIsStaff);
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
  compact = false,
  onSelect,
  onTogglePin,
}: {
  item: NavItem;
  pathname: string;
  pinned: boolean;
  canPin: boolean;
  compact?: boolean;
  onSelect: () => void;
  onTogglePin?: () => void;
}) {
  const here = !item.external && !item.event && isCurrent(pathname, item.href, item.match);
  const baseCls = `flex min-w-0 flex-1 items-start gap-2 rounded-[2px] border-l-[3px] px-2.5 ${
    compact ? "py-1.5" : "py-2"
  } text-left transition-colors ${FOCUS_RING} ${
    here
      ? "border-acm bg-navy font-semibold text-paper dark:bg-sky/50 dark:text-title"
      : "border-transparent text-ink hover:border-line/35 hover:bg-surface"
  }`;

  const content = (
    <>
      {item.icon && (
        <span aria-hidden="true" className="mt-0.5 w-4 shrink-0 text-center text-xs leading-none">
          {item.icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 font-sans text-xs font-semibold leading-snug">
          <span className="truncate">{item.label}</span>
          {item.badge ? (
            <span className="shrink-0 border border-line bg-signal px-1 font-mono text-[10px] leading-tight text-white">
              {item.badge}
            </span>
          ) : item.dot ? (
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 ${here ? "bg-phosphor" : "bg-signal"}`}
            />
          ) : null}
        </span>
        {!compact && item.hint && (
          <span className={`mt-0.5 block line-clamp-1 font-sans text-[11px] ${here ? "text-paper/80 dark:text-title/80" : "text-ink/70"}`}>
            {item.hint}
          </span>
        )}
      </span>
    </>
  );

  const linkEl = item.event ? (
    <button
      type="button"
      onClick={() => {
        onSelect();
        document.dispatchEvent(new Event(item.event!));
      }}
      className={`${baseCls} cursor-pointer`}
    >
      {content}
    </button>
  ) : item.external ? (
    <a href={item.href} rel="noreferrer noopener" onClick={onSelect} className={baseCls}>
      {content}
    </a>
  ) : (
    <Link href={item.href} aria-current={here ? "page" : undefined} onClick={onSelect} className={baseCls}>
      {content}
    </Link>
  );

  return (
    <div className="group/item flex items-center gap-0.5">
      {linkEl}
      {canPin && onTogglePin && (
        <button
          type="button"
          onClick={onTogglePin}
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
          title={pinned ? "Unpin shortcut" : "Pin shortcut"}
          className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-[2px] text-xs transition-opacity pointer-coarse:min-h-10 pointer-coarse:min-w-10 ${FOCUS_RING} ${
            pinned
              ? "text-acm-dark opacity-100 dark:text-amber"
              : "text-ink/55 opacity-45 hover:text-ink hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-75 group-hover/item:opacity-100"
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
  compact,
  pathname,
  allowedMap,
  pinnedHrefs,
  recentHrefs,
  onNavClick,
  onTogglePin,
}: {
  group: NavGroup;
  surface: NavSurface;
  compact: boolean;
  pathname: string;
  allowedMap: ReadonlyMap<string, { href: string }>;
  pinnedHrefs: readonly string[];
  recentHrefs: readonly string[];
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
}) {
  return (
    <>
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
            compact={compact}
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
    </>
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
  if (pinnedItems.length === 0 && recentOnlyItems.length === 0) return null;
  return (
    <div className="space-y-2 border-b border-line-soft pb-3">
      {pinnedItems.length > 0 && (
        <div className="space-y-0.5">
          <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/65">
            ★ Pinned ({pinnedItems.length}/4)
          </p>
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
              compact
              onSelect={() => onNavClick(surface, it.href, { group: "pinned", isPinned: true })}
              onTogglePin={() => onTogglePin(it.href)}
            />
          ))}
        </div>
      )}
      {recentOnlyItems.length > 0 && (
        <div className="space-y-1">
          <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/65">↺ Recent</p>
          <div className="flex flex-wrap gap-1 px-1.5">
            {recentOnlyItems.map((it) => (
              <Link
                key={`rec-${it.href}`}
                href={it.href}
                onClick={() => onNavClick(surface, it.href, { group: "recent", isRecent: true })}
                className={`inline-flex min-h-8 items-center gap-1 rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-xs text-ink hover:border-control pointer-coarse:min-h-10 ${FOCUS_RING}`}
              >
                <span>{it.shortLabel}</span>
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
  compact,
  pathname,
  allSections,
  allowedMap,
  pinnedHrefs,
  recentHrefs,
  pinnedItems,
  recentOnlyItems,
  showTour,
  feedbackFooter,
  onNavClick,
  onTogglePin,
}: {
  surface: NavSurface;
  compact: boolean;
  pathname: string;
  allSections: readonly { group: NavGroup; staffMode: "exclude" | "only" }[];
  allowedMap: ReadonlyMap<string, { href: string }>;
  pinnedHrefs: readonly string[];
  recentHrefs: readonly string[];
  pinnedItems: readonly { href: string; label: string; shortLabel: string; icon?: string; dot?: boolean; badge?: number; match?: NavItem["match"] }[];
  recentOnlyItems: readonly { href: string; shortLabel: string }[];
  showTour: boolean;
  feedbackFooter: ReactNode;
  onNavClick: (surface: NavSurface, targetPath: string, meta?: { group?: string; isPinned?: boolean; isRecent?: boolean }) => void;
  onTogglePin: (href: string) => void;
}) {
  return (
    <div className="space-y-3">
      <NavQuickBlock
        surface={surface}
        pathname={pathname}
        pinnedItems={pinnedItems}
        recentOnlyItems={recentOnlyItems}
        onNavClick={onNavClick}
        onTogglePin={onTogglePin}
      />
      {allSections.map(({ group }) => (
        <div key={group.label} data-tour={`nav-${group.label}`} className="space-y-0.5">
          <p className="flex items-center gap-1.5 px-2 font-mono text-[10px] font-bold uppercase tracking-widest text-ink/65">
            <span aria-hidden="true">{group.icon}</span>
            <span>{group.label}</span>
          </p>
          <NavGroupItemList
            group={group}
            surface={surface}
            compact={compact}
            pathname={pathname}
            allowedMap={allowedMap}
            pinnedHrefs={pinnedHrefs}
            recentHrefs={recentHrefs}
            onNavClick={onNavClick}
            onTogglePin={onTogglePin}
          />
        </div>
      ))}
      {showTour && (
        <div className="border-t border-line-soft pt-2">
          <SidebarNavEntry
            item={{ href: "#tour", label: "Tour with PXL", icon: "🗺", event: "pxl:tour" }}
            pathname={pathname}
            pinned={false}
            canPin={false}
            compact
            onSelect={() => onNavClick(surface, "#tour", { group: "utility" })}
          />
        </div>
      )}
      {feedbackFooter}
    </div>
  );
}

function CollapsedSidebarIcons({
  pathname,
  allSections,
  icpcIsStaff,
  onNavClick,
  onToggleSidebar,
}: {
  pathname: string;
  allSections: readonly { group: NavGroup; staffMode: "exclude" | "only" }[];
  icpcIsStaff: boolean;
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
        const active = groupIsCurrent(group, pathname, staffMode, icpcIsStaff);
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
  layoutVariant,
  mruVariant,
  showFeedbackPrompt,
  dev,
  isContestLockedForUser,
  contestLockdown,
  icpcIsStaff,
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

  // Client-side browser-local prefs (stored under one fixed key, cleared on account switch/logout).
  const [recentHrefs, setRecentHrefs] = useState<string[]>([]);
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [forceExpandDouble, setForceExpandDouble] = useState(false);
  const [railOpenGroup, setRailOpenGroup] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [feedbackDone, setFeedbackDone] = useState(true);
  const [headerHeight, setHeaderHeight] = useState(59);

  const prefsRef = useRef<StoredNavPrefs>({ recent: [], pins: [], collapsed: false, feedbackDone: true });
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

  const persistPrefs = useCallback(
    (next: StoredNavPrefs) => {
      prefsRef.current = next;
      try {
        window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serializeScopedNavPrefs(viewerScope, next));
      } catch {
        // Ignore restricted storage errors.
      }
    },
    [viewerScope],
  );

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

  // Hydrate or clear single-key scoped nav prefs on mount / viewerScope change (shared lab PC hygiene).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        const { prefs, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (mismatch) {
          window.localStorage.removeItem(NAV_PREFS_STORAGE_KEY);
        }
        prefsRef.current = prefs;
        if (!usesNavPrefs) return;
        setRecentHrefs(prefs.recent);
        setPinnedHrefs(prefs.pins);
        setSidebarCollapsed(prefs.collapsed);
        setFeedbackDone(prefs.feedbackDone);
      } catch {
        // Ignore restricted storage environments.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [viewerScope, usesNavPrefs]);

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

  // Record visited route into browser-local recents ONLY when non-control / MRU is active.
  useEffect(() => {
    if (!usesNavPrefs || chromeless || isContestLockedForUser) return;
    const timer = window.setTimeout(() => {
      const prev = prefsRef.current.recent;
      const nextRecent = recordNavVisit(prev, pathname, allowedMap, 6);
      if (nextRecent.length !== prev.length || nextRecent.some((v, i) => v !== prev[i])) {
        const nextPrefs = { ...prefsRef.current, recent: nextRecent };
        setRecentHrefs(nextRecent);
        persistPrefs(nextPrefs);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [pathname, allowedMap, usesNavPrefs, chromeless, isContestLockedForUser, persistPrefs]);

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
      const nextPins = togglePinnedHref(prefsRef.current.pins, href, allowedMap, 4);
      setPinnedHrefs(nextPins);
      persistPrefs({ ...prefsRef.current, pins: nextPins });
    },
    [allowedMap, persistPrefs],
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

  const pinnedItems = pinnedHrefs.map((h) => allowedMap.get(h)).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const recentOnlyItems = recentHrefs
    .filter((h) => !pinnedHrefs.includes(h))
    .map((h) => allowedMap.get(h))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 3);

  const topStripItems =
    activeMru === "mru_3"
      ? computeTopMruItems({ recentHrefs, allowedMap, hasLiveContest, maxItems: 3 }).map((i) => ({
          ...i,
          surface: "top_mru" as const,
          isPinned: pinnedHrefs.includes(i.href),
        }))
      : activeLayout === "hybrid"
        ? computeHybridTopItems({ pinnedHrefs, allowedMap, hasLiveContest, maxItems: 3 }).map((i) => ({
            ...i,
            surface: "hybrid_strip" as const,
            isRecent: recentHrefs.includes(i.href),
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
    <div className="mt-3 border-t border-line-soft pt-2.5 text-xs text-ink/75">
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

  const showTourEntry = !contestLockdown && !isContestLockedForUser;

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
      data-tour={activeLayout === "drawer" ? "nav" : "menu"}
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
        aria-label={activeMru === "mru_3" ? "Recent Arena pages" : "Quick Arena shortcuts"}
        className="hidden min-w-0 items-center gap-1.5 overflow-hidden border-l border-paper/20 pl-3 font-mono text-xs lg:flex"
      >
        {activeMru === "mru_3" && (
          <span className="hidden shrink-0 text-[11px] text-paper/70 2xl:inline">Recent:</span>
        )}
        {topStripItems.map((it, idx) => {
          const here = isCurrent(pathname, it.href, it.match);
          const showDot = Boolean(it.dot && !it.badge && !it.shortLabel.startsWith("●"));
          return (
            <Link
              key={`top-${it.href}`}
              href={it.href}
              aria-current={here ? "page" : undefined}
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
                  ? "border-phosphor bg-acm font-semibold text-white"
                  : "border-paper/25 bg-paper/10 text-paper hover:border-paper/60 hover:bg-paper/20"
              }`}
            >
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
        className={`site-header print:hidden sticky top-0 z-40 border-b-[3px] border-line bg-navy pt-[env(safe-area-inset-top)] text-paper${
          dev ? " border-t-4 border-t-amber" : ""
        }`}
      >
        <div
          className={`mx-auto flex items-center gap-x-3 px-3 py-2 sm:gap-x-4 sm:px-4 sm:py-2.5 ${
            activeLayout === "rail" || activeLayout === "sidebar" ? "max-w-none" : "max-w-7xl lg:gap-x-4 xl:gap-x-6"
          }`}
        >
          {activeLayout === "hybrid" ? (
            <div data-tour="nav" className="flex min-w-0 items-center gap-x-3">
              {hamburgerButton}
              {brandLink}
              {topQuickNav}
            </div>
          ) : (
            <>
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
                        icpcIsStaff={icpcIsStaff}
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
                        match={staff.match}
                        align="right"
                        staffMode="only"
                        icpcIsStaff={icpcIsStaff}
                        tour="nav-manage"
                        layoutVariant={activeLayout}
                        mruVariant={activeMru}
                      />
                    )}
                  </nav>
                </>
              )}

              {topQuickNav}
            </>
          )}

          {/* Right utility controls (Search, Theme, Bell, Account) */}
          <div className="ml-auto flex shrink-0 items-center gap-2.5 font-term text-xl sm:gap-3">
            {rightControls}
          </div>
        </div>
        <Suspense>
          <LoadingBar />
        </Suspense>
      </header>

      {banners}

      {/* Main workspace row (left rail/sidebar on desktop for `rail` & `sidebar` variants) */}
      <div className="relative flex min-h-0 flex-1">
        {/* VARIANT 1: ICPC ACTIVITY RAIL + EXPANDABLE FLYOUT */}
        {activeLayout === "rail" && (
          <>
            <aside
              aria-label="Arena navigation rail"
              data-tour="nav"
              className="print:hidden hidden w-14 shrink-0 border-r-2 border-line bg-console text-paper md:block"
            >
              <nav style={stickyRailStyle} className="sticky flex flex-col items-stretch overflow-y-auto py-1">
                <Link
                  href="/"
                  aria-label="Home"
                  title="Home"
                  aria-current={pathname === "/" ? "page" : undefined}
                  onClick={() => handleNavClick("rail", "/", { group: "home" })}
                  className={`flex flex-col items-center gap-0.5 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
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
                  aria-label="Quick access (pinned and recent)"
                  title="Quick access"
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
                  className={`flex cursor-pointer flex-col items-center gap-0.5 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
                    railOpenGroup === "quick"
                      ? "border-acm bg-panel font-bold text-title"
                      : "border-transparent text-paper/80 hover:bg-paper/10 hover:text-paper"
                  }`}
                >
                  <span aria-hidden="true" className="text-sm leading-none">
                    ★
                  </span>
                  <span>Quick</span>
                </button>

                {allSections.map(({ group, staffMode }) => {
                  const open = railOpenGroup === group.label;
                  const active = groupIsCurrent(group, pathname, staffMode, icpcIsStaff);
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
                      className={`relative flex cursor-pointer flex-col items-center gap-0.5 border-l-[3px] px-1 py-2.5 font-mono text-[10px] transition-colors ${FOCUS_RING} ${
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
                      <span aria-hidden="true" className="truncate">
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
                  className="print:hidden fixed inset-x-0 bottom-0 left-14 z-20 hidden bg-console/30 md:block"
                />
                <aside
                  id={railFlyoutId}
                  aria-label={railOpenGroup === "quick" ? "Quick access panel" : `${railOpenGroup} menu`}
                  style={{ top: `${headerHeight}px` }}
                  className="print:hidden fixed bottom-0 left-14 z-30 hidden w-64 overflow-y-auto border-r-[3px] border-line bg-panel p-3 text-ink shadow-[4px_0_0_0_var(--color-shadow)] md:block"
                >
                  <div className="mb-2.5 flex items-center justify-between border-b border-line-soft pb-2">
                    <span className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                      {railOpenGroup === "quick"
                        ? "★ Quick Access"
                        : `${railSelectedGroup?.icon ?? ""} ${railSelectedGroup?.label ?? railOpenGroup}`}
                    </span>
                    <button
                      ref={railCloseRef}
                      type="button"
                      onClick={() => closeOverlayWithAbandonCheck(true)}
                      aria-label="Collapse panel"
                      className={`grid h-8 w-8 cursor-pointer place-items-center font-mono text-sm text-ink/75 hover:bg-surface hover:text-ink ${FOCUS_RING}`}
                    >
                      «
                    </button>
                  </div>

                  {railOpenGroup === "quick" ? (
                    <div className="space-y-3">
                      {pinnedItems.length > 0 || recentOnlyItems.length > 0 ? (
                        <NavQuickBlock
                          surface="rail"
                          pathname={pathname}
                          pinnedItems={pinnedItems}
                          recentOnlyItems={recentOnlyItems}
                          onNavClick={handleNavClick}
                          onTogglePin={handlePinToggle}
                        />
                      ) : (
                        <p className="px-2 text-xs text-ink/75">
                          Visit pages or click <strong>☆</strong> next to any item to pin your favorites here.
                        </p>
                      )}
                      {feedbackFooter}
                    </div>
                  ) : railSelectedGroup ? (
                    <div className="space-y-1">
                      <NavGroupItemList
                        group={railSelectedGroup}
                        surface="rail"
                        compact={false}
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
            className={`print:hidden hidden shrink-0 border-r-2 border-line bg-panel text-ink md:block ${
              effectiveSidebarCollapsed ? "w-14" : "w-14 lg:w-56"
            }`}
          >
            <div style={stickyRailStyle} className="sticky overflow-y-auto p-2">
              {effectiveSidebarCollapsed ? (
                <CollapsedSidebarIcons
                  pathname={pathname}
                  allSections={allSections}
                  icpcIsStaff={icpcIsStaff}
                  onNavClick={handleNavClick}
                  onToggleSidebar={handleToggleSidebar}
                />
              ) : (
                <>
                  <div className="lg:hidden">
                    <CollapsedSidebarIcons
                      pathname={pathname}
                      allSections={allSections}
                      icpcIsStaff={icpcIsStaff}
                      onNavClick={handleNavClick}
                      onToggleSidebar={handleToggleSidebar}
                    />
                  </div>
                  <div className="hidden lg:block">
                    <NavGroupedMenu
                      surface="sidebar"
                      compact
                      pathname={pathname}
                      allSections={allSections}
                      allowedMap={allowedMap}
                      pinnedHrefs={pinnedHrefs}
                      recentHrefs={recentHrefs}
                      pinnedItems={pinnedItems}
                      recentOnlyItems={recentOnlyItems}
                      showTour={showTourEntry}
                      feedbackFooter={feedbackFooter}
                      onNavClick={handleNavClick}
                      onTogglePin={handlePinToggle}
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
                <div className="flex items-center justify-between border-b-2 border-line bg-navy px-3 py-2.5 text-paper">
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
                <div className="flex-1 overflow-y-auto p-3">
                  <NavGroupedMenu
                    surface="drawer"
                    compact
                    pathname={pathname}
                    allSections={allSections}
                    allowedMap={allowedMap}
                    pinnedHrefs={pinnedHrefs}
                    recentHrefs={recentHrefs}
                    pinnedItems={pinnedItems}
                    recentOnlyItems={recentOnlyItems}
                    showTour={showTourEntry}
                    feedbackFooter={feedbackFooter}
                    onNavClick={handleNavClick}
                    onTogglePin={handlePinToggle}
                  />
                </div>
              </div>
            )}
          </dialog>
        )}

        {/* Primary content column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {children}
          {footerChrome}
        </div>
      </div>
    </>
  );
}
