"use client";

import { useState, useSyncExternalStore } from "react";

export type AnalyticsTheme = "system" | "light" | "dark";

const THEME_COOKIE = "pxl-analytics-theme";
const ONE_YEAR_S = 60 * 60 * 24 * 365;

const queryDark = () => window.matchMedia("(prefers-color-scheme: dark)");
const subscribeDark = (onChange: () => void) => {
  const mq = queryDark();
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};

function persistThemeCookie(next: AnalyticsTheme) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${THEME_COOKIE}=${encodeURIComponent(next)}; Path=/; Max-Age=${ONE_YEAR_S}; SameSite=Lax${secure}`;
}

export function ThemeToggle({ initial }: { initial: AnalyticsTheme }) {
  const [theme, setTheme] = useState<AnalyticsTheme>(initial);
  const deviceDark = useSyncExternalStore(subscribeDark, () => queryDark().matches, () => false);
  const isDark = theme === "dark" || (theme === "system" && deviceDark);

  const toggle = () => {
    const next: AnalyticsTheme = isDark ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    persistThemeCookie(next);
  };

  const tooltip = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={isDark}
      aria-label="Dark mode"
      title={tooltip}
      className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 border-2 border-paper/35 bg-navy/60 px-2.5 py-1 text-xs font-medium text-paper transition-colors hover:border-paper/70 hover:text-phosphor"
    >
      <span aria-hidden="true">{isDark ? "☀" : "☾"}</span>
      <span className="hidden sm:inline">{isDark ? "Light" : "Dark"}</span>
    </button>
  );
}
