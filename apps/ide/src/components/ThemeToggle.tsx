"use client";

import { useEffect, useState } from "react";

// Light or dark: follows the device until pressed, then the choice is kept in
// this browser (the layout's head script applies it before the first paint).
export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      const set = document.documentElement.dataset.theme;
      setDark(set ? set === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("pxl-theme", next);
    } catch {}
    setDark(!dark);
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      aria-label="Dark mode"
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="grid h-9 w-9 place-items-center border-2 border-current/40 text-lg hover:text-phosphor"
    >
      {dark ? "☀" : "☾"}
    </button>
  );
}
