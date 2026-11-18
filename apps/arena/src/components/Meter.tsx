/** A labelled progress bar (levels, rank progress). */
export function Meter({ label, value, max, color = "bg-phosphor", children }: { label: string; value: number; max: number; color?: string; children?: React.ReactNode }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span dir="auto" className="font-semibold">{label}</span>
        <span className="text-ink/75">{children}</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="mt-1 h-3 border-2 border-line bg-surface">
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
