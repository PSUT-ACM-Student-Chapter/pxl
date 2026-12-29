import "server-only";
import { cookies } from "next/headers";
import { pickLook } from "./looks";

// Light or dark: every member picks light, dark or "system" (follow the
// device), kept in the `pxl-theme` cookie so pages render in the right colors.

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export async function currentTheme(): Promise<Theme> {
  const v = (await cookies()).get("pxl-theme")?.value;
  return (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "system";
}

/** Today's look (season or holiday), and whether the member switched it off (the `pxl-season` cookie). */
export async function currentLook() {
  return pickLook((await cookies()).get("pxl-season")?.value, Date.now());
}

/** Whether the member opted into "Calm / Zen Practice" (auto-start practice pages in Focus Mode). */
export async function currentZenPractice(): Promise<boolean> {
  return (await cookies()).get("pxl-zen")?.value === "1";
}
