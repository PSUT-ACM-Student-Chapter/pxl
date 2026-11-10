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
