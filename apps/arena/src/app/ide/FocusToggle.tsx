"use client";

import { useEffect, useState } from "react";
import { setHtmlData } from "@/components/nav/prefs";

const KEY = "pxl-ide-focus";

/**
 * Focus mode: hides the site's top bar, footer and tab bar so the editor gets
 * the whole screen. Remembered on this device; only applies on IDE pages.
 */
export function FocusToggle() {
  const [on, setOn] = useState(false);

  // Restore the saved choice, and leave focus mode when the IDE page closes.
  useEffect(() => {
    let saved = false;
    try {
      saved = localStorage.getItem(KEY) === "1";
    } catch {}
    setHtmlData("focus", saved ? "on" : "off");
    const t = setTimeout(() => setOn(saved), 0);
    return () => {
      clearTimeout(t);
      setHtmlData("focus", "off");
    };
  }, []);

  const toggle = () => {
    const next = !on;
    setOn(next);
    setHtmlData("focus", next ? "on" : "off");
    try {
      localStorage.setItem(KEY, next ? "1" : "0");
    } catch {}
  };

  return (
    <button type="button" onClick={toggle} aria-pressed={on} className="chip" title={on ? "Show the site's top bar again" : "Hide everything but the IDE"}>
      {on ? "⤡ EXIT FOCUS" : "⤢ FOCUS MODE"}
    </button>
  );
}
