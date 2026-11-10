// Solves per problem rating (800, 900, … 3500), each column in the Codeforces
// rank color of its rating (legend underneath). Each column is focusable and
// shows its value on hover/focus; the busiest rating is labelled.

import { RANKS, rankColor } from "@/lib/scoring";

const H = 150;

export function DifficultyChart({ buckets, unrated }: { buckets: Map<number, number>; unrated: number }) {
  const keys = [...buckets.keys()];
  if (!keys.length) return <p className="font-term text-xl text-ink/70">&gt; no rated solves yet</p>;
  const lo = Math.min(800, ...keys);
  const hi = Math.max(...keys);
  const ratings: number[] = [];
  for (let r = lo; r <= hi; r += 100) ratings.push(r);
  const max = Math.max(...buckets.values());
  const busiest = ratings.reduce((b, r) => ((buckets.get(r) ?? 0) > (buckets.get(b) ?? 0) ? r : b), ratings[0]);

  return (
    <div className="space-y-2">
      <div
        className="flex items-end gap-[2px] border-b-2 border-ink/40"
        style={{ height: H }}
        role="list"
        aria-label="Solved problems by Codeforces difficulty rating"
      >
        {ratings.map((r) => {
          const n = buckets.get(r) ?? 0;
          const h = n ? Math.max(4, Math.round((n / max) * (H - 22))) : 0;
          return (
            <div key={r} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              {r === busiest && n > 0 && <span className="mb-1 font-term text-sm leading-none text-ink">{n}</span>}
              <span
                tabIndex={0}
                aria-label={`${r}: ${n} solved`}
                className="block w-full max-w-6 rounded-t-[4px] outline-none group-hover:brightness-90 focus-visible:outline-3 focus-visible:outline-amber"
                style={{ height: h || 2, opacity: n ? 1 : 0.15, backgroundColor: rankColor(r) }}
              />
              <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap border-2 border-line bg-panel px-2 py-1 text-xs shadow-[2px_2px_0_0_var(--color-shadow)] group-focus-within:block group-hover:block">
                <strong className="font-pixel text-[10px] text-title">{n}</strong> solved at {r}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex gap-[2px] font-term text-sm text-ink/75" aria-hidden>
        {ratings.map((r) => (
          <span key={r} className="min-w-0 flex-1 text-center">
            {r % 400 === 0 ? r : ""}
          </span>
        ))}
      </div>
      <ul aria-label="Colors: Codeforces rank of the problem rating" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink/80">
        {RANKS.filter((k) => k.min <= hi && (k.min >= lo - 400 || k.min === 0)).map((k) => (
          <li key={k.name} className="flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: k.color }} />
            {k.name}
          </li>
        ))}
      </ul>
      {unrated > 0 && <p className="text-xs text-ink/75">+ {unrated} solved problems without a rating yet (not shown).</p>}
    </div>
  );
}
