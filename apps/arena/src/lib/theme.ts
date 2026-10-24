import "server-only";
import { cookies } from "next/headers";

// Light or dark: every member picks light, dark or "system" (follow the
// device), kept in the `pxl-theme` cookie so pages render in the right colors.

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export async function currentTheme(): Promise<Theme> {
  const v = (await cookies()).get("pxl-theme")?.value;
  return (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "system";
}
