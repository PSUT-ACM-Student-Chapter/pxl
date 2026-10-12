/** "+120" for rating deltas, plain numbers otherwise. */
export function formatValue(value: number, unit: string) {
  return `${unit === "delta" && value > 0 ? "+" : ""}${value}`;
}

export function unitLabel(unit: string) {
  return unit === "delta" ? "" : unit;
}
