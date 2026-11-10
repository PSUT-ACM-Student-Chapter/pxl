// Pure: when December's gift pile shows (tested in gift-season.test.ts).

import { dayKey } from "./scoring";

/** Is it December in Amman? */
export function isDecember(now = new Date()) {
  return dayKey(now).slice(5, 7) === "12";
}

/** Days of November before the pile opens when the menu link and a countdown appear. */
export const GIFT_TEASER_DAYS = 3;

/**
 * When to show the 🎁 Gift pile link: all of December, plus the last few
 * days of November (the page counts down to December 1st then).
 */
export function giftSeason(now = new Date()) {
  const day = dayKey(now);
  const [, m, d] = day.split("-").map(Number);
  if (m === 12) return { show: true, open: true, daysLeft: 0 };
  if (m === 11 && d > 30 - GIFT_TEASER_DAYS) return { show: true, open: false, daysLeft: 31 - d };
  return { show: false, open: false, daysLeft: 0 };
}
