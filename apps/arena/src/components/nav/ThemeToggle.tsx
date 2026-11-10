"use client";

import { useState, useSyncExternalStore } from "react";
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
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const deviceDark = useSyncExternalStore(subscribe, () => query().matches, () => false);
  const dark = theme === "dark" || (theme === "system" && deviceDark);
  const toggle = () => {
    const next = dark ? "light" : "dark";
    setTheme(next);
    setHtmlData("theme", next);
    savePref("pxl-theme", next);
  };
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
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
