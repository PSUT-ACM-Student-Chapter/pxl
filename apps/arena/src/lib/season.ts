// The Arena dresses up for the season: falling leaves in fall, snow in winter,
// petals in spring, drifting sunlight in summer, and PXL wears something to
// match. Seasons follow Amman's calendar (meteorological: Dec–Feb is winter).

export const SEASONS = ["winter", "spring", "summer", "fall"] as const;
export type Season = (typeof SEASONS)[number];

/** The season in Amman at `now`. */
export function seasonOf(now: number): Season {
  const month = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", month: "numeric" }).format(new Date(now)));
  return SEASONS[Math.floor((month % 12) / 3)];
}

/**
 * What to show: the season, unless the member switched the effects off. The
 * `pxl-season` cookie can also name a season (handy for previewing the others).
 */
export function pickSeason(cookie: string | undefined, now: number): Season | "off" {
  if (cookie === "off") return "off";
  return (SEASONS as readonly string[]).includes(cookie ?? "") ? (cookie as Season) : seasonOf(now);
}
