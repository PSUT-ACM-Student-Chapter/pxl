import { dayKey } from "@/lib/scoring";

const WEEKS = 26;
const LEVELS = ["bg-white", "bg-sky", "bg-acm", "bg-acm-dark", "bg-navy"];

function level(n: number) {
  return n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4;
}

/** Solves per day for the last ~6 months, one column per week (Sunday first). */
export function Heatmap({ perDay }: { perDay: Map<string, number> }) {
  const today = new Date();
  const todayKey = dayKey(today);
  const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  const first = new Date(`${todayKey}T00:00:00Z`);
  first.setUTCDate(first.getUTCDate() - weekday - (WEEKS - 1) * 7);

  const columns = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = new Date(first);
      date.setUTCDate(first.getUTCDate() + w * 7 + d);
      const key = date.toISOString().slice(0, 10);
      return { key, n: perDay.get(key) ?? 0, future: key > todayKey };
    }),
  );

  return (
    <div>
      <div className="flex gap-[3px] overflow-x-auto pb-1" role="img" aria-label="Solves per day over the last 26 weeks">
        {columns.map((col, i) => (
          <div key={i} className="flex flex-col gap-[3px]">
            {col.map((c) => (
              <span
                key={c.key}
                title={c.future ? undefined : `${c.key}: ${c.n} solve${c.n === 1 ? "" : "s"}`}
                className={`h-[11px] w-[11px] border border-ink/60 ${c.future ? "opacity-0" : LEVELS[level(c.n)]}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1 font-term text-base">
        less {LEVELS.map((l) => <span key={l} className={`h-[11px] w-[11px] border border-ink/60 ${l}`} />)} more
      </div>
    </div>
  );
}
