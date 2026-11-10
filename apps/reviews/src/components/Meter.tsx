// A 5-block "HP bar" used to show averages.
export function Meter({ value, max = 5 }: { value: number | null; max?: number }) {
  const filled = value == null ? 0 : Math.round(value);
  const color = value == null ? "" : value >= 4 ? "bg-phosphor" : value >= 3 ? "bg-amber" : "bg-signal";
  return (
    <span className="inline-flex gap-[3px]" aria-label={value == null ? "no data" : `${value} out of ${max}`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={`h-3 w-3 border-2 border-ink ${i < filled ? color : "bg-white"}`} />
      ))}
    </span>
  );
}
