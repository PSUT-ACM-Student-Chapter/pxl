"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  normalizeThemePreference,
  resolveThemeMode,
  sanitizePostHogPath,
} from "@pxl/analytics/config";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { savePref, setHtmlData } from "@/components/nav/prefs";
import {
  EMPTY_NAV_PREFS,
  NAV_PREFS_STORAGE_KEY,
  readScopedNavPrefs,
  sanitizeNavPrefs,
  serializeScopedNavPrefs,
  type NavLayoutPref,
  type StoredNavPrefs,
} from "@/lib/nav-quick-access";
import type { Look } from "@/lib/looks";

type Theme = "system" | "light" | "dark";

const THEME_OPTIONS: { id: Theme; icon: string; label: string }[] = [
  { id: "system", icon: "◐", label: "System" },
  { id: "light", icon: "☀", label: "Light" },
  { id: "dark", icon: "☾", label: "Dark" },
];

const NAV_LAYOUT_OPTIONS: { id: NavLayoutPref; icon: string; label: string }[] = [
  { id: "top", icon: "▬", label: "Top bar" },
  { id: "sidebar", icon: "◧", label: "Left sidebar" },
];

function readZenCookie(): boolean | null {
  const match = document.cookie.match(/(?:^|;\s*)pxl-zen=([^;]+)/);
  if (!match) return null;
  return match[1] === "1";
}

/**
 * Interactive Theme (System / Light / Dark), Desktop Navigation Layout (Top bar / Left sidebar),
 * Seasonal Effects, and Calm / Zen Practice controls for `/me` Appearance & Privacy.
 */
export function AppearanceControls({
  initialTheme,
  initialLook,
  initialLookOn,
  lookLabel,
  initialZenPractice = false,
  viewerScope,
  initialNavPrefs,
}: {
  initialTheme: Theme;
  initialLook: Look;
  initialLookOn: boolean;
  lookLabel: string;
  initialZenPractice?: boolean;
  viewerScope: string;
  initialNavPrefs: StoredNavPrefs;
}) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [navLayout, setNavLayout] = useState<NavLayoutPref>(initialNavPrefs.layout);
  const [navLayoutSaving, setNavLayoutSaving] = useState(false);
  const [navLayoutError, setNavLayoutError] = useState<string | null>(null);
  const [seasonOn, setSeasonOn] = useState<boolean>(initialLookOn);
  const [zenOn, setZenOn] = useState<boolean>(initialZenPractice);
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const navRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const navPrefsRef = useRef<StoredNavPrefs>(initialNavPrefs);
  const confirmedLayoutRef = useRef<NavLayoutPref>(initialNavPrefs.layout);
  const inFlightNavSaveRef = useRef(false);
  const selfNavDispatchRef = useRef(false);
  const navSaveSeqRef = useRef(0);

  useEffect(() => {
    const syncTimer = setTimeout(() => {
      const domTheme = document.documentElement.dataset.theme;
      if (domTheme === "light" || domTheme === "dark" || domTheme === "system") {
        setTheme(domTheme);
      }
      setSeasonOn(Boolean(document.documentElement.dataset.look));
      const zenCookie = readZenCookie();
      if (zenCookie !== null) setZenOn(zenCookie);
    }, 0);
    const onThemeSync = (e: Event) => {
      const next = (e as CustomEvent<Theme>).detail;
      if (next === "light" || next === "dark" || next === "system") setTheme(next);
    };
    const onSeasonSync = (e: Event) => {
      const next = (e as CustomEvent<boolean>).detail;
      if (typeof next === "boolean") setSeasonOn(next);
    };
    const onNavPrefsSync = (e: Event) => {
      if (selfNavDispatchRef.current) return;
      const detail = (
        e as CustomEvent<{ prefs?: StoredNavPrefs; synced?: boolean; skipPersist?: boolean } | undefined>
      ).detail;
      if (detail?.prefs) {
        const clean = sanitizeNavPrefs(detail.prefs);
        navPrefsRef.current = clean;
        if (!inFlightNavSaveRef.current || detail.synced) {
          confirmedLayoutRef.current = clean.layout;
        }
        setNavLayout(clean.layout);
        return;
      }
      try {
        const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
        if (!raw) return;
        const { prefs, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (!mismatch) {
          navPrefsRef.current = prefs;
          if (!inFlightNavSaveRef.current) {
            confirmedLayoutRef.current = prefs.layout;
          }
          setNavLayout(prefs.layout);
        }
      } catch {
        // Ignore restricted storage environments.
      }
    };
    document.addEventListener("pxl:theme", onThemeSync);
    window.addEventListener("pxl:fx", onSeasonSync);
    window.addEventListener("pxl:nav-prefs-updated", onNavPrefsSync);
    return () => {
      clearTimeout(syncTimer);
      document.removeEventListener("pxl:theme", onThemeSync);
      window.removeEventListener("pxl:fx", onSeasonSync);
      window.removeEventListener("pxl:nav-prefs-updated", onNavPrefsSync);
    };
  }, [viewerScope]);

  const broadcastNavPrefs = (
    prefs: StoredNavPrefs,
    opts: { synced?: boolean; skipPersist?: boolean },
  ) => {
    try {
      window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, serializeScopedNavPrefs(viewerScope, prefs));
    } catch {
      // Ignore restricted storage environments.
    }
    selfNavDispatchRef.current = true;
    try {
      window.dispatchEvent(
        new CustomEvent<{ prefs: StoredNavPrefs; synced?: boolean; skipPersist?: boolean }>(
          "pxl:nav-prefs-updated",
          { detail: { prefs, ...opts } },
        ),
      );
    } finally {
      selfNavDispatchRef.current = false;
    }
  };

  const pickNavLayout = (next: NavLayoutPref) => {
    if (next === navLayout) return;
    setNavLayoutError(null);

    let base = navPrefsRef.current ?? EMPTY_NAV_PREFS;
    try {
      const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY);
      if (raw) {
        const { prefs: stored, mismatch } = readScopedNavPrefs(raw, viewerScope);
        if (!mismatch) base = stored;
      }
    } catch {
      // Fall back to in-memory prefs.
    }

    const fromLayout = navLayout;
    const nextPrefs = sanitizeNavPrefs({ ...base, layout: next });
    navPrefsRef.current = nextPrefs;
    setNavLayout(next);
    // Apply optimistically in ArenaNavShell without triggering a duplicate PUT or marking server-synced yet.
    broadcastNavPrefs(nextPrefs, { skipPersist: true });

    const seq = ++navSaveSeqRef.current;
    inFlightNavSaveRef.current = true;
    setNavLayoutSaving(true);
    void fetch("/api/nav-prefs", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nextPrefs),
      keepalive: true,
    })
      .then(async (res) => {
        if (seq !== navSaveSeqRef.current) return;
        if (!res.ok) {
          throw new Error("Could not save navigation preference.");
        }
        confirmedLayoutRef.current = next;
        broadcastNavPrefs(nextPrefs, { synced: true });
        captureArenaEvent("nav_layout_changed", {
          from_layout: fromLayout,
          to_layout: next,
        });
      })
      .catch(() => {
        if (seq !== navSaveSeqRef.current) return;
        const latest = sanitizeNavPrefs(navPrefsRef.current ?? nextPrefs);
        const reverted = sanitizeNavPrefs({ ...latest, layout: confirmedLayoutRef.current });
        navPrefsRef.current = reverted;
        setNavLayout(reverted.layout);
        broadcastNavPrefs(reverted, { skipPersist: true });
        setNavLayoutError("Couldn't save navigation layout. Please try again.");
      })
      .finally(() => {
        if (seq === navSaveSeqRef.current) {
          inFlightNavSaveRef.current = false;
          setNavLayoutSaving(false);
        }
      });
  };

  const onNavRadioKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") nextIdx = (idx + 1) % NAV_LAYOUT_OPTIONS.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
      nextIdx = (idx - 1 + NAV_LAYOUT_OPTIONS.length) % NAV_LAYOUT_OPTIONS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = NAV_LAYOUT_OPTIONS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = NAV_LAYOUT_OPTIONS[nextIdx];
    if (!target) return;
    pickNavLayout(target.id);
    navRadioRefs.current[nextIdx]?.focus();
  };

  const pickTheme = (next: Theme) => {
    const changed = next !== theme;
    const fromPref = normalizeThemePreference(theme);
    const toPref = normalizeThemePreference(next);
    setTheme(next);
    setHtmlData("theme", next);
    savePref("pxl-theme", next);
    document.dispatchEvent(new CustomEvent<Theme>("pxl:theme", { detail: next }));
    if (changed) {
      const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
      captureArenaEvent("theme_toggled", {
        from_preference: fromPref,
        to_preference: toPref,
        resolved_theme: resolveThemeMode(toPref, prefersDark),
        pathname: sanitizePostHogPath(window.location.pathname) ?? "/",
      });
    }
  };

  const onRadioKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") nextIdx = (idx + 1) % THEME_OPTIONS.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") nextIdx = (idx - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = THEME_OPTIONS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = THEME_OPTIONS[nextIdx];
    if (!target) return;
    pickTheme(target.id);
    radioRefs.current[nextIdx]?.focus();
  };

  const toggleSeason = () => {
    const next = !seasonOn;
    setSeasonOn(next);
    savePref("pxl-season", next ? "auto" : "off");
    setHtmlData("look", next ? initialLook : null);
    window.dispatchEvent(new CustomEvent<boolean>("pxl:fx", { detail: next }));
  };

  const toggleZen = () => {
    const next = !zenOn;
    setZenOn(next);
    savePref("pxl-zen", next ? "1" : "0");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p id="color-theme-label" className="text-sm font-semibold text-title">
            Color theme
          </p>
          <p className="text-xs text-ink/70">Follows your device by default, or lock Light / Dark mode.</p>
        </div>
        <div
          role="radiogroup"
          aria-labelledby="color-theme-label"
          className="inline-flex rounded-[2px] border-2 border-line bg-surface p-0.5"
        >
          {THEME_OPTIONS.map((opt, idx) => {
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  radioRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                tabIndex={active ? 0 : -1}
                aria-checked={active}
                onClick={() => pickTheme(opt.id)}
                onKeyDown={(e) => onRadioKeyDown(e, idx)}
                className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[1px] px-3 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-8 ${
                  active
                    ? "bg-navy text-paper dark:bg-acm dark:text-white"
                    : "text-ink/80 hover:bg-panel hover:text-title"
                }`}
              >
                <span aria-hidden>{opt.icon}</span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div id="navigation" className="space-y-1.5 border-t border-line-soft pt-3 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p id="nav-layout-label" className="text-sm font-semibold text-title">
              Navigation layout <span className="font-normal text-ink/65">(Desktop)</span>
            </p>
            <p className="text-xs text-ink/70">
              Top dropdown bar by default, or switch to a collapsible left sidebar with Favorites (Alt+B). Phones always use the bottom bar.
            </p>
          </div>
          <div
            role="radiogroup"
            aria-labelledby="nav-layout-label"
            aria-busy={navLayoutSaving || undefined}
            className="inline-flex rounded-[2px] border-2 border-line bg-surface p-0.5"
          >
            {NAV_LAYOUT_OPTIONS.map((opt, idx) => {
              const active = navLayout === opt.id;
              return (
                <button
                  key={opt.id}
                  ref={(el) => {
                    navRadioRefs.current[idx] = el;
                  }}
                  type="button"
                  role="radio"
                  tabIndex={active ? 0 : -1}
                  aria-checked={active}
                  onClick={() => pickNavLayout(opt.id)}
                  onKeyDown={(e) => onNavRadioKeyDown(e, idx)}
                  className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-[1px] px-3 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-8 ${
                    active
                      ? "bg-navy text-paper dark:bg-acm dark:text-white"
                      : "text-ink/80 hover:bg-panel hover:text-title"
                  }`}
                >
                  <span aria-hidden>{opt.icon}</span>
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        {navLayoutError && (
          <p role="alert" className="text-xs font-medium text-signal dark:text-rose-400">
            {navLayoutError}
          </p>
        )}
      </div>

      <div id="zen" className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3 scroll-mt-20">
        <div>
          <p id="zen-practice-label" className="text-sm font-semibold text-title">
            Calm / Zen Practice
          </p>
          <p className="text-xs text-ink/70">
            Start Daily Gud, HIIT, Git Gud, and Training lectures in distraction-free Focus Mode automatically.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={zenOn}
          aria-labelledby="zen-practice-label"
          onClick={toggleZen}
          className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-[2px] border-2 px-3 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-8 ${
            zenOn ? "border-line bg-phosphor/30 text-title" : "border-line-soft bg-panel text-ink/75 hover:border-line"
          }`}
        >
          <span>{zenOn ? "ON" : "OFF"}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
        <div>
          <p id="season-fx-label" className="text-sm font-semibold text-title">
            Seasonal look &amp; ambient effects
          </p>
          <p className="text-xs text-ink/70">
            Currently <span className="font-semibold text-ink">{lookLabel}</span> — switch off for the cleanest minimal look.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={seasonOn}
          aria-labelledby="season-fx-label"
          onClick={toggleSeason}
          className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-[2px] border-2 px-3 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-8 ${
            seasonOn ? "border-line bg-phosphor/30 text-title" : "border-line-soft bg-panel text-ink/75 hover:border-line"
          }`}
        >
          <span>{seasonOn ? "ON" : "OFF"}</span>
        </button>
      </div>
    </div>
  );
}
