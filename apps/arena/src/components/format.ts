import { TIME_ZONE } from "@/lib/scoring";

/** "+120" for rating deltas, plain numbers otherwise. */
export function formatValue(value: number, unit: string) {
  return `${unit === "delta" && value > 0 ? "+" : ""}${value}`;
}

/** Seconds as "HH:MM:SS" for countdowns and clocks (negative values show 00:00:00). */
export function hms(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

export function unitLabel(unit: string) {
  return unit === "delta" ? "" : unit;
}

// Dates and times as members read them, in Amman time.
const amman = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: TIME_ZONE });
/** "8 Nov" */
export const dayMonthFmt = amman({ day: "numeric", month: "short" });
/** "8 Nov 2026" */
export const fullDateFmt = amman({ day: "numeric", month: "short", year: "numeric" });
/** "8 Nov, 21:00" */
export const dateTimeFmt = amman({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** "Sun 8 Nov, 21:00" */
export const weekdayTimeFmt = amman({ weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
