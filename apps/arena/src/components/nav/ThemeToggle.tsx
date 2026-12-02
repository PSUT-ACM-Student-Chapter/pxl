"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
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
export function ThemeToggle({ initial, variant = "icon" }: { initial: Theme; variant?: "icon" | "menu" }) {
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
    const next: Theme = dark ? "light" : "dark";
    setTheme(next);
    setHtmlData("theme", next);
    savePref("pxl-theme", next);
    document.dispatchEvent(new CustomEvent<Theme>("pxl:theme", { detail: next }));
  };
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  if (variant === "menu") {
    return (
      <button
        type="button"
        onClick={toggle}
        data-tour="theme"
        aria-pressed={dark}
        className="flex w-full items-center justify-between px-3 py-2 font-sans text-sm font-semibold hover:bg-sky/60"
      >
        <span>{dark ? "☀ Light mode" : "☾ Dark mode"}</span>
        <span className="text-xs font-normal text-ink/60">{dark ? "on" : "off"}</span>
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
