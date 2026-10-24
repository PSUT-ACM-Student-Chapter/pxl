"use client";

import { useState } from "react";
import { savePref, setHtmlData } from "./prefs";

const NEXT = { system: "light", light: "dark", dark: "system" } as const;
const ICON = { system: "◐", light: "☀", dark: "☾" } as const;
type Theme = keyof typeof NEXT;

/** Light → dark → follow the device. Saved in a cookie so pages render in the right colors. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const change = () => {
    const next = NEXT[theme];
    setTheme(next);
    setHtmlData("theme", next);
    savePref("pxl-theme", next);
  };
  return (
    <button
      type="button"
      onClick={change}
      className="nav-link grid h-9 w-9 place-items-center border-2 border-current/40 text-lg hover:text-phosphor"
      aria-label={`Colors: ${theme === "system" ? "follow device" : theme}. Change`}
      title={`Colors: ${theme === "system" ? "follow device" : theme}`}
    >
      <span aria-hidden>{ICON[theme]}</span>
    </button>
  );
}
