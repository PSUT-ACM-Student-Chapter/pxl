import { dayKey } from "@/lib/scoring";

// Solves per day for the last year, one column per week (Sunday first). The
// columns stretch to fill the card; phones show the last 26 weeks. Single-hue
// sequential scale (white → navy), with a summary line and a per-month table so
// nothing depends on hovering tiny squares or telling blues apart.

const WEEKS = 53;
const MOBILE_WEEKS = 26;
const LEVELS = [
  { cls: "bg-white", label: "0" },
  { cls: "bg-sky", label: "1" },
  { cls: "bg-acm/60", label: "2–3" },
  { cls: "bg-acm", label: "4–6" },
  { cls: "bg-navy", label: "7+" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function level(n: number) {
  return n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4;
}

function addDays(key: string, n: number) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function Heatmap({ perDay }: { perDay: Map<string, number> }) {
  const todayKey = dayKey(new Date());
  const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  const firstKey = addDays(todayKey, -weekday - (WEEKS - 1) * 7);

  const columns = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const key = addDays(firstKey, w * 7 + d);
      return { key, n: perDay.get(key) ?? 0, future: key > todayKey };
    }),
  );

  // Summary over the visible year.
  const days = columns.flat().filter((c) => !c.future);
  const total = days.reduce((s, c) => s + c.n, 0);
  const active = days.filter((c) => c.n > 0).length;
  const best = days.reduce((b, c) => (c.n > b.n ? c : b), { key: "", n: 0 });
  const months = new Map<string, number>();
  for (const c of days) {
    const m = c.key.slice(0, 7);
    months.set(m, (months.get(m) ?? 0) + c.n);
  }

  return (
    <div className="space-y-3">
      <p className="font-term text-xl">
        &gt; <strong>{total}</strong> solve{total === 1 ? "" : "s"} in the last year · <strong>{active}</strong> active day
        {active === 1 ? "" : "s"}
        {best.n > 0 && (
          <>
            {" "}
            · best day {longFmt.format(new Date(`${best.key}T00:00:00Z`))} ({best.n})
          </>
        )}
      </p>

      <div className="flex gap-2" role="img" aria-label={`Activity map: ${total} solves on ${active} days in the last year.`}>
        {/* Weekday labels (Mon / Wed / Fri). Absolutely positioned so they follow
            the cells' height instead of stretching the row on small screens. */}
        <div className="relative w-7 shrink-0" aria-hidden>
          <div className="absolute inset-0 grid grid-rows-[1rem_repeat(7,minmax(0,1fr))] gap-[3px] font-term text-sm leading-none text-ink/60">
            <span />
            {DAYS.map((d, i) => (
              <span key={d} className="flex items-center">{i % 2 === 1 ? d : ""}</span>
            ))}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 gap-[3px]" aria-hidden>
          {columns.map((col, w) => {
            const first = col[0].key;
            const newMonth = w === 0 || first.slice(5, 7) !== columns[w - 1][0].key.slice(5, 7);
            return (
              <div key={first} className={`min-w-0 flex-1 flex-col gap-[3px] ${w < WEEKS - MOBILE_WEEKS ? "hidden sm:flex" : "flex"}`}>
                <span className="h-4 overflow-visible whitespace-nowrap font-term text-sm leading-none text-ink/60">
                  {newMonth && w < WEEKS - 1 ? monthFmt.format(new Date(`${first}T00:00:00Z`)) : ""}
                </span>
                {col.map((c) => (
                  <span
                    key={c.key}
                    title={c.future ? undefined : `${longFmt.format(new Date(`${c.key}T00:00:00Z`))}: ${c.n} solve${c.n === 1 ? "" : "s"}`}
                    className={`aspect-square w-full border border-ink/50 ${c.future ? "invisible" : LEVELS[level(c.n)].cls} ${c.key === todayKey ? "outline-2 outline-amber" : ""}`}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 font-term text-base text-ink/70">
          <span>solves/day:</span>
          {LEVELS.map((l) => (
            <span key={l.label} className="flex items-center gap-1">
              <span className={`inline-block h-3 w-3 border border-ink/50 ${l.cls}`} />
              <span className="mr-1">{l.label}</span>
            </span>
          ))}
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer font-term text-lg text-acm-dark underline">view as table</summary>
          <table className="mt-2 border-2 border-ink bg-white text-left">
            <caption className="sr-only">Solves per month</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="px-3 py-1">Month</th>
                <th className="px-3 py-1 text-right">Solves</th>
              </tr>
            </thead>
            <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
              {[...months.entries()].reverse().map(([m, n]) => (
                <tr key={m} className="border-t border-ink/10">
                  <td className="px-3 py-1">{longFmt.format(new Date(`${m}-01T00:00:00Z`)).replace(/^1 /, "")}</td>
                  <td className="px-3 py-1 text-right">{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
