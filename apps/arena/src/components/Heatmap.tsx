"use client";

import { useState } from "react";
import { type DayActivity, RANKS, rankInk } from "@/lib/scoring";

// Unified activity map for the last year, one column per week (Sunday first).
// Defaults to max (hardest) solved problem rating per day in Codeforces rank
// colors, with a toggle to switch to solves/day. Columns stretch to fill the
// card; phones show the last 26 weeks. Includes a summary line and a per-month
// table so nothing depends on hovering tiny squares or telling colors apart.

const WEEKS = 53;
const MOBILE_WEEKS = 26;
const LEVELS = [
  { cls: "bg-(--heat-0)", label: "0" },
  { cls: "bg-(--heat-1)", label: "1" },
  { cls: "bg-(--heat-2)", label: "2–3" },
  { cls: "bg-(--heat-3)", label: "4–6" },
  { cls: "bg-(--heat-4)", label: "7+" },
];
const RATING_TIERS = RANKS.map((r, i) => ({
  name: r.name,
  label: i === 0 ? "<1200" : i === RANKS.length - 1 ? `${r.min}+` : `${r.min}`,
  color: rankInk(r.min === 0 ? 800 : r.min),
}));
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

type Mode = "rating" | "solves";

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

export function Heatmap({ days, todayKey }: { days: Record<string, DayActivity>; todayKey: string }) {
  const [mode, setMode] = useState<Mode>("rating");

  const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  const firstKey = addDays(todayKey, -weekday - (WEEKS - 1) * 7);

  const columns = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const key = addDays(firstKey, w * 7 + d);
      const entry = days[key];
      return {
        key,
        n: entry?.count ?? 0,
        maxRating: entry?.maxRating ?? null,
        future: key > todayKey,
      };
    }),
  );

  // Summary over the visible year.
  const visible = columns.flat().filter((c) => !c.future);
  const total = visible.reduce((s, c) => s + c.n, 0);
  const active = visible.filter((c) => c.n > 0).length;
  const hasUnratedOnly = visible.some((c) => c.n > 0 && c.maxRating == null);
  const bestCount = visible.reduce((b, c) => (c.n > b.n ? c : b), { key: "", n: 0 });
  const hardest = visible.reduce<{ key: string; maxRating: number } | null>(
    (b, c) => (c.maxRating != null && (!b || c.maxRating > b.maxRating) ? { key: c.key, maxRating: c.maxRating } : b),
    null,
  );
  const months = new Map<string, { solves: number; maxRating: number | null }>();
  for (const c of visible) {
    const m = c.key.slice(0, 7);
    const cur = months.get(m) ?? { solves: 0, maxRating: null };
    cur.solves += c.n;
    if (c.maxRating != null && (cur.maxRating == null || c.maxRating > cur.maxRating)) {
      cur.maxRating = c.maxRating;
    }
    months.set(m, cur);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-term text-xl">
          &gt; <strong>{total}</strong> solve{total === 1 ? "" : "s"} in the last year · <strong>{active}</strong> active day
          {active === 1 ? "" : "s"}
          {mode === "rating" && hardest && (
            <>
              {" "}
              · hardest day {longFmt.format(new Date(`${hardest.key}T00:00:00Z`))} ({hardest.maxRating})
            </>
          )}
          {mode === "solves" && bestCount.n > 0 && (
            <>
              {" "}
              · best day {longFmt.format(new Date(`${bestCount.key}T00:00:00Z`))} ({bestCount.n})
            </>
          )}
        </p>

        <div className="flex gap-1" role="group" aria-label="Activity map color scale">
          <button
            type="button"
            aria-pressed={mode === "rating"}
            onClick={() => setMode("rating")}
            className={mode === "rating" ? "btn !py-1 !text-[9px]" : "chip"}
          >
            MAX RATING
          </button>
          <button
            type="button"
            aria-pressed={mode === "solves"}
            onClick={() => setMode("solves")}
            className={mode === "solves" ? "btn !py-1 !text-[9px]" : "chip"}
          >
            SOLVES
          </button>
        </div>
      </div>

      <div
        className="flex gap-2"
        role="img"
        aria-label={`Activity map: ${total} solves on ${active} days in the last year${hardest ? `, hardest ${hardest.maxRating}` : ""}.`}
      >
        {/* Weekday labels (Mon / Wed / Fri). Absolutely positioned so they follow
            the cells' height instead of stretching the row on small screens. */}
        <div className="relative w-7 shrink-0" aria-hidden>
          <div className="absolute inset-0 grid grid-rows-[1rem_repeat(7,minmax(0,1fr))] gap-[3px] font-term text-sm leading-none text-ink/75">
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
                <span className="h-4 overflow-visible whitespace-nowrap font-term text-sm leading-none text-ink/75">
                  {newMonth && w < WEEKS - 1 ? monthFmt.format(new Date(`${first}T00:00:00Z`)) : ""}
                </span>
                {col.map((c) => {
                  const dateLabel = c.future ? "" : longFmt.format(new Date(`${c.key}T00:00:00Z`));
                  const title = c.future
                    ? undefined
                    : `${dateLabel}: ${c.n} solve${c.n === 1 ? "" : "s"}${c.n > 0 ? (c.maxRating != null ? ` · max ${c.maxRating}` : " · unrated") : ""}`;
                  const ratingBg = !c.future && mode === "rating" && c.n > 0 && c.maxRating != null ? rankInk(c.maxRating) : undefined;
                  const cellCls = c.future
                    ? "invisible"
                    : mode === "rating"
                      ? c.n === 0
                        ? "bg-(--heat-0)"
                        : c.maxRating == null
                          ? "bg-(--heat-1)"
                          : ""
                      : LEVELS[level(c.n)].cls;
                  return (
                    <span
                      key={c.key}
                      title={title}
                      style={ratingBg ? { backgroundColor: ratingBg } : undefined}
                      className={`aspect-square w-full border border-ink/50 ${cellCls} ${c.key === todayKey ? "outline-2 outline-amber" : ""}`}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {mode === "rating" ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-term text-base text-ink/70">
            <span>max rating:</span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 border border-ink/50 bg-(--heat-0)" />
              <span>0</span>
            </span>
            {RATING_TIERS.map((t) => (
              <span key={t.name} className="flex items-center gap-1" title={t.name}>
                <span className="inline-block h-3 w-3 border border-ink/50" style={{ backgroundColor: t.color }} />
                <span>{t.label}</span>
              </span>
            ))}
            {hasUnratedOnly && (
              <span className="flex items-center gap-1" title="Active day with only unrated solves">
                <span className="inline-block h-3 w-3 border border-ink/50 bg-(--heat-1)" />
                <span>unrated</span>
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1 font-term text-base text-ink/70">
            <span>solves/day:</span>
            {LEVELS.map((l) => (
              <span key={l.label} className="flex items-center gap-1">
                <span className={`inline-block h-3 w-3 border border-ink/50 ${l.cls}`} />
                <span className="mr-1">{l.label}</span>
              </span>
            ))}
          </div>
        )}
        <details className="text-sm">
          <summary className="chip">VIEW AS TABLE</summary>
          <table className="mt-2 border-2 border-line bg-surface text-left">
            <caption className="sr-only">Solves and max rating per month</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="px-3 py-1">Month</th>
                <th className="px-3 py-1 text-right">Solves</th>
                <th className="px-3 py-1 text-right">Max rating</th>
              </tr>
            </thead>
            <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
              {[...months.entries()].reverse().map(([m, stats]) => (
                <tr key={m} className="border-t border-ink/10">
                  <td className="px-3 py-1">{longFmt.format(new Date(`${m}-01T00:00:00Z`)).replace(/^1 /, "")}</td>
                  <td className="px-3 py-1 text-right">{stats.solves}</td>
                  <td className="px-3 py-1 text-right">{stats.maxRating ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
