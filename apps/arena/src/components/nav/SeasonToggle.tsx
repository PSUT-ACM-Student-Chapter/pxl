"use client";

import { useState } from "react";
import type { Season } from "@/lib/season";
import { savePref, setHtmlData } from "./prefs";

const ICON: Record<Season, string> = { fall: "🍂", winter: "❄", spring: "🌸", summer: "☀" };

/** The footer switch for the seasonal effects (falling leaves, PXL's outfit). */
export function SeasonToggle({ season, initialOn }: { season: Season; initialOn: boolean }) {
  const [on, setOn] = useState(initialOn);
  const toggle = () => {
    setOn(!on);
    setHtmlData("season", on ? null : season);
    savePref("pxl-season", on ? "off" : "auto");
  };
  return (
    <button type="button" onClick={toggle} aria-pressed={on} className="underline hover:text-paper">
      <span aria-hidden>{ICON[season]}</span> {season} effects: {on ? "on" : "off"}
    </button>
  );
}
