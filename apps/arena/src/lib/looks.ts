// The Arena's side of the seasonal and holiday looks. The calendar, PXL's
// outfits and the browser effects (drifting sprites, the Halloween ghost,
// music) live in look-fx.ts, shared with Reviews and psutacm.com; here are the
// Arena-only bits: PXL's greeting and the checker strip's colors.

import { type Holiday, holidayOf, holidaysOn, isLook, type Look, LOOK_FX, lookOf, seasonOf, type Season } from "@pxl/ui/look-fx";

export { HOLIDAYS, SEASONS } from "@pxl/ui/look-fx";
export { holidayOf, holidaysOn, LOOK_FX, seasonOf };
export type { Holiday, Look, Season };

export type LookInfo = {
  /** What PXL says on the home page (seasons keep "ready player 1?"). */
  greeting?: string;
  /** The checker strip under the top bar: [light mode, dark mode]. */
  check: [string, string];
};

export const LOOKS: Record<Look, LookInfo> = {
  fall: { check: ["#d9772b", "#8a4a1c"] },
  winter: { check: ["#7fb8e0", "#3d6488"] },
  spring: { check: ["#e889a9", "#8a4a63"] },
  summer: { check: ["#f2b134", "#8a6620"] },
  ramadan: { greeting: "Ramadan Kareem!", check: ["#5b4b9a", "#3a2f66"] },
  "eid-al-fitr": { greeting: "Eid Mubarak!", check: ["#3ddc5f", "#1f6b33"] },
  "eid-al-adha": { greeting: "Eid al-Adha Mubarak!", check: ["#3ddc5f", "#1f6b33"] },
  "hijri-new-year": { greeting: "Happy Hijri New Year!", check: ["#007a3d", "#0f4a2a"] },
  mawlid: { greeting: "Blessed Mawlid an-Nabi!", check: ["#007a3d", "#0f4a2a"] },
  "isra-miraj": { greeting: "Blessed Isra and Mi'raj!", check: ["#0b1f4b", "#22306a"] },
  "independence-day": { greeting: "Happy Independence Day, Jordan!", check: ["#ce1126", "#7a1220"] },
  "army-day": { greeting: "Happy Army Day and Great Arab Revolt Day!", check: ["#007a3d", "#0f4a2a"] },
  "labour-day": { greeting: "Happy Labour Day! (keep grinding)", check: ["#f2b134", "#8a6620"] },
  "mothers-day": { greeting: "Happy Mother's Day! Call your mom.", check: ["#e889a9", "#8a4a63"] },
  "new-year": { greeting: "Happy New Year! New year, new rating.", check: ["#f2b134", "#8a6620"] },
  christmas: { greeting: "Merry Christmas!", check: ["#c4302b", "#7a1a1a"] },
  halloween: { greeting: "Happy Halloween! Boo.", check: ["#e07b24", "#8a4a1c"] },
  "april-fools": { greeting: "Your rating dropped 500 points. (April Fools!)", check: ["#9a8ae6", "#4f4580"] },
};

/**
 * What to show: the holiday or season, unless the member switched the effects
 * off. The `pxl-season` cookie can also name a look (handy for previewing).
 */
export function pickLook(cookie: string | undefined, now: number): { on: boolean; look: Look } {
  if (isLook(cookie)) return { on: true, look: cookie };
  return { on: cookie !== "off", look: lookOf(now) };
}
