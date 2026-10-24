import "server-only";
import { cookies } from "next/headers";

// Which look the Arena wears, and light/dark.
//
// DESIGN: while the committee compares the three redesigns, DESIGN_PREVIEW=1
// lets a `pxl-design` cookie (set by the switcher in the corner) pick one.
// Without it everyone gets DEFAULT_DESIGN.
//
// THEME: every member picks light, dark or "system" (follow the device), kept
// in the `pxl-theme` cookie so the page is rendered in the right colors.

export const DESIGNS = { a: "Refined retro", b: "Arcade", c: "Clean modern" } as const;
export type Design = keyof typeof DESIGNS;
export const DEFAULT_DESIGN: Design = "a";
export const designPreview = () => process.env.DESIGN_PREVIEW === "1";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export async function currentDesign(): Promise<Design> {
  if (!designPreview()) return DEFAULT_DESIGN;
  const v = (await cookies()).get("pxl-design")?.value;
  return v && v in DESIGNS ? (v as Design) : DEFAULT_DESIGN;
}

export async function currentTheme(): Promise<Theme> {
  const v = (await cookies()).get("pxl-theme")?.value;
  return (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "system";
}
