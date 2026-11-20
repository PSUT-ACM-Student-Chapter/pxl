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

/** A length of time as "1h 20m", "25m" or "<1m". */
export function hm(ms: number) {
  const m = Math.floor(ms / 60_000);
  return m < 1 ? "<1m" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How long ago `d` was, in the largest unit that fits ("just now", "7 min ago", "3h ago", "2d ago"). */
export function agoShort(d: Date, now: Date) {
  const m = Math.max(0, Math.round((now.getTime() - d.getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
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
/** "8 Nov, 21:00:30" (a hint's unlock time: a minute early would look broken) */
export const dateTimeSecFmt = amman({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** "Sun 8 Nov, 21:00" */
export const weekdayTimeFmt = amman({ weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
