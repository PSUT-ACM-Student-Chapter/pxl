import "server-only";
import { cookies } from "next/headers";
import { pickSeason, seasonOf } from "./season";

// Light or dark: every member picks light, dark or "system" (follow the
// device), kept in the `pxl-theme` cookie so pages render in the right colors.

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export async function currentTheme(): Promise<Theme> {
  const v = (await cookies()).get("pxl-theme")?.value;
  return (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "system";
}

/** This season's look, and whether the member switched it off (the `pxl-season` cookie). */
export async function currentSeason() {
  const now = Date.now();
  const pick = pickSeason((await cookies()).get("pxl-season")?.value, now);
  return pick === "off" ? { on: false, season: seasonOf(now) } : { on: true, season: pick };
}
