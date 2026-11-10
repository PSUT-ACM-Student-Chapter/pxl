// A column chart. Each column is focusable and shows its value on hover/focus;
// only the largest is labelled directly. Columns can carry their own color
// (e.g. the Codeforces rank color of their rating); the default is ACM blue.

export type Column = { key: string; label: string; value: number; tip: string; tick?: boolean; color?: string };

export function Columns({ data, height = 130, ariaLabel }: { data: Column[]; height?: number; ariaLabel: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const top = data.reduce((b, d) => (d.value > b.value ? d : b), data[0]);
  return (
    <div>
      <div className="flex items-end gap-[2px] border-b-2 border-ink/40" style={{ height }} role="list" aria-label={ariaLabel}>
        {data.map((d) => {
          const h = d.value ? Math.max(4, Math.round((d.value / max) * (height - 22))) : 0;
          return (
            <div key={d.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              {d === top && d.value > 0 && <span className="mb-1 font-term text-sm leading-none">{d.value}</span>}
              <span
                tabIndex={0}
                aria-label={d.tip}
                className="block w-full max-w-6 rounded-t-[4px] bg-acm outline-none group-hover:brightness-90 focus-visible:outline-3 focus-visible:outline-amber"
                style={{ height: h || 2, opacity: d.value ? 1 : 0.15, backgroundColor: d.color }}
              />
              <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                {d.tip}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex gap-[2px] font-term text-sm text-ink/75" aria-hidden>
        {data.map((d) => (
          <span key={d.key} className="min-w-0 flex-1 truncate text-center">{d.tick === false ? "" : d.label}</span>
        ))}
      </div>
    </div>
  );
}
