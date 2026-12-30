"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";

const ONE_YEAR_S = 60 * 60 * 24 * 365;

const queryDark = () => window.matchMedia("(prefers-color-scheme: dark)");
const subscribeDark = (onChange: () => void) => {
  const mq = queryDark();
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};

function persistThemeCookie(cookieName: string, next: ThemePreference) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${cookieName}=${encodeURIComponent(next)}; Path=/; Max-Age=${ONE_YEAR_S}; SameSite=Lax${secure}`;
}

export type ThemeToggleProps = {
  initial: ThemePreference;
  /** Cookie key used to persist the user's light/dark choice across reloads. */
  cookieName?: string;
  /** Visual presentation: `"icon"` (Arena nav), `"menu"` (dropdown row), `"chip"` (compact pill), `"button"` (labeled bar button). */
  variant?: "icon" | "menu" | "chip" | "button";
  /** Optional `data-tour` attribute hook. */
  dataTour?: string;
  /** Optional callback fired after switching themes (e.g. analytics event). */
  onChange?: (next: "light" | "dark", prev: ThemePreference) => void;
};

/**
 * Shared light/dark theme toggle for Calm Retro PXL apps.
 * Follows device preference until clicked, persists to a 1-year SameSite=Lax cookie,
 * and stays synchronized across multiple mounted toggles via the `pxl:theme` event.
 */
export function ThemeToggle({
  initial,
  cookieName = "pxl-theme",
  variant = "icon",
  dataTour,
  onChange,
}: ThemeToggleProps) {
  const [theme, setTheme] = useState<ThemePreference>(initial);
  const deviceDark = useSyncExternalStore(subscribeDark, () => queryDark().matches, () => false);
  const dark = theme === "dark" || (theme === "system" && deviceDark);

  useEffect(() => {
    const onSync = (e: Event) => {
      const next = (e as CustomEvent<ThemePreference>).detail;
      if (next === "light" || next === "dark" || next === "system") setTheme(next);
    };
    document.addEventListener("pxl:theme", onSync);
    return () => document.removeEventListener("pxl:theme", onSync);
  }, []);

  const toggle = () => {
    const prev = theme;
    const next: "light" | "dark" = dark ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    persistThemeCookie(cookieName, next);
    document.dispatchEvent(new CustomEvent<ThemePreference>("pxl:theme", { detail: next }));
    onChange?.(next, prev);
  };

  const tooltip = dark ? "Switch to light mode" : "Switch to dark mode";

  if (variant === "menu") {
    return (
      <button
        type="button"
        onClick={toggle}
        data-tour={dataTour}
        aria-pressed={dark}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 font-sans text-sm font-semibold hover:bg-sky/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber sm:min-h-0"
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
        data-tour={dataTour}
        aria-pressed={dark}
        aria-label="Dark mode"
        title={tooltip}
        className="chip min-h-8 cursor-pointer px-2.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
      >
        <span aria-hidden>{dark ? "☀" : "☾"}</span>
        <span className="sr-only sm:not-sr-only">{dark ? "Light" : "Dark"}</span>
      </button>
    );
  }

  if (variant === "button") {
    return (
      <button
        type="button"
        onClick={toggle}
        data-tour={dataTour}
        aria-pressed={dark}
        aria-label="Dark mode"
        title={tooltip}
        className="inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-1.5 border-2 border-paper/35 bg-navy/60 px-2.5 py-1 text-xs font-medium text-paper transition-colors hover:border-paper/70 hover:text-phosphor focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
      >
        <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
        <span className="hidden sm:inline">{dark ? "Light" : "Dark"}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggle}
      data-tour={dataTour}
      aria-pressed={dark}
      aria-label="Dark mode"
      title={tooltip}
      className="nav-link grid h-9 w-9 cursor-pointer place-items-center border-2 border-current/40 text-lg pointer-coarse:min-h-11 pointer-coarse:min-w-11 hover:text-phosphor focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
    >
      <span aria-hidden>{dark ? "☀" : "☾"}</span>
    </button>
  );
}
