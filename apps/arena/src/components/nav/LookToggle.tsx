"use client";

import { useState } from "react";
import { type Look, LOOKS } from "@/lib/looks";
import { savePref, setHtmlData } from "./prefs";

/** The footer switch for the seasonal and holiday effects (falling leaves, PXL's outfit). */
export function LookToggle({ look, initialOn }: { look: Look; initialOn: boolean }) {
  const [on, setOn] = useState(initialOn);
  const toggle = () => {
    setOn(!on);
    setHtmlData("look", on ? null : look);
    savePref("pxl-season", on ? "off" : "auto");
  };
  return (
    <button type="button" onClick={toggle} aria-pressed={on} className="underline hover:text-paper">
      <span aria-hidden>{LOOKS[look].icon}</span> {LOOKS[look].label} effects: {on ? "on" : "off"}
    </button>
  );
}
