"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { normalizeThemePreference, sanitizePostHogPath } from "@pxl/analytics/config";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { savePref, setHtmlData } from "./prefs";

type Theme = "system" | "light" | "dark";

// Whether the device itself is set to dark (for members who haven't picked yet).
const query = () => window.matchMedia("(prefers-color-scheme: dark)");
const subscribe = (onChange: () => void) => {
  const m = query();
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
};

/**
 * One button, two modes: it shows what a press switches to (☾ dark, ☀ light).
 * Until a member presses it the site follows their device; after that, their
 * choice is kept in a cookie so pages render in the right colors.
 */
export function ThemeToggle({
  initial,
  variant = "icon",
}: {
  initial: Theme;
  variant?: "icon" | "menu" | "chip";
}) {
  const [theme, setTheme] = useState<Theme>(initial);
  const deviceDark = useSyncExternalStore(subscribe, () => query().matches, () => false);
  const dark = theme === "dark" || (theme === "system" && deviceDark);

  useEffect(() => {
    const onSync = (e: Event) => {
      const next = (e as CustomEvent<Theme>).detail;
      if (next === "light" || next === "dark" || next === "system") setTheme(next);
    };
    document.addEventListener("pxl:theme", onSync);
    return () => document.removeEventListener("pxl:theme", onSync);
  }, []);

  const toggle = () => {
    const prevPref = normalizeThemePreference(theme);
    const next: Theme = dark ? "light" : "dark";
    setTheme(next);
    setHtmlData("theme", next);
    savePref("pxl-theme", next);
    document.dispatchEvent(new CustomEvent<Theme>("pxl:theme", { detail: next }));
    captureArenaEvent("theme_toggled", {
      from_preference: prevPref,
      to_preference: next,
      resolved_theme: next,
      pathname: sanitizePostHogPath(window.location.pathname) ?? "/",
    });
  };
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  if (variant === "menu") {
    return (
      <button
        type="button"
        onClick={toggle}
        data-tour="theme"
        aria-pressed={dark}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 font-sans text-sm font-semibold hover:bg-sky/60 sm:min-h-0"
      >
        <span className="flex items-center gap-2">
          <span aria-hidden className="w-4 text-center text-sm leading-none">
            {dark ? "☾" : "☀"}
          </span>
          <span>Dark mode</span>
        </span>
        <span
          className={`border border-line px-1.5 py-0.5 font-pixel text-[8px] leading-none uppercase ${
            dark ? "bg-acm text-white" : "bg-panel text-ink/70"
          }`}
        >
          {dark ? "ON" : "OFF"}
        </span>
      </button>
    );
  }
  if (variant === "chip") {
    return (
      <button
        type="button"
        onClick={toggle}
        data-tour="theme"
        aria-pressed={dark}
        className="chip min-h-8 px-2.5 text-xs"
        aria-label={label}
        title={label}
      >
        <span aria-hidden>{dark ? "☀" : "☾"}</span>
        <span className="sr-only sm:not-sr-only">{dark ? "Light" : "Dark"}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={toggle}
      data-tour="theme"
      aria-pressed={dark}
      className="nav-link grid h-9 w-9 place-items-center border-2 border-current/40 text-lg hover:text-phosphor"
      aria-label="Dark mode"
      title={label}
    >
      <span aria-hidden>{dark ? "☀" : "☾"}</span>
    </button>
  );
}
