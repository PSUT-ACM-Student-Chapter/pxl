"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  normalizeThemePreference,
  resolveThemeMode,
  sanitizePostHogPath,
} from "@pxl/analytics/config";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { savePref, setHtmlData } from "@/components/nav/prefs";
import type { Look } from "@/lib/looks";

type Theme = "system" | "light" | "dark";

const THEME_OPTIONS: { id: Theme; icon: string; label: string }[] = [
  { id: "system", icon: "◐", label: "System" },
  { id: "light", icon: "☀", label: "Light" },
  { id: "dark", icon: "☾", label: "Dark" },
];

function readZenCookie(): boolean | null {
  const match = document.cookie.match(/(?:^|;\s*)pxl-zen=([^;]+)/);
  if (!match) return null;
  return match[1] === "1";
}

/**
 * Interactive Theme (System / Light / Dark), Seasonal Effects, and Calm / Zen Practice
 * controls for `/me` Appearance & Privacy, staying synced with navbar `ThemeToggle`, `LookFx`, and `FallingGifts`.
 */
export function AppearanceControls({
  initialTheme,
  initialLook,
  initialLookOn,
  lookLabel,
  initialZenPractice = false,
}: {
  initialTheme: Theme;
  initialLook: Look;
  initialLookOn: boolean;
  lookLabel: string;
  initialZenPractice?: boolean;
}) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [seasonOn, setSeasonOn] = useState<boolean>(initialLookOn);
  const [zenOn, setZenOn] = useState<boolean>(initialZenPractice);
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);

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
    document.addEventListener("pxl:theme", onThemeSync);
    window.addEventListener("pxl:fx", onSeasonSync);
    return () => {
      clearTimeout(syncTimer);
      document.removeEventListener("pxl:theme", onThemeSync);
      window.removeEventListener("pxl:fx", onSeasonSync);
    };
  }, []);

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
                  active ? "bg-navy text-paper" : "text-ink/80 hover:bg-panel hover:text-title"
                }`}
              >
                <span aria-hidden>{opt.icon}</span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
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
