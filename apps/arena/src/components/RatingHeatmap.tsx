"use client";

import { useMemo, useState } from "react";
import {
  availableYears,
  buildHeatmapColumns,
  type DayRatingSummary,
  EMPTY_HEAT_TIER,
  RATING_HEAT_TIERS,
  ratingHeatTier,
  UNRATED_HEAT_TIER,
} from "@/lib/rating-heatmap";

// Rating-based calendar heatmap: each day's cell is colored by the highest
// Codeforces problem rating solved that day (Sunday-first weeks). Includes a
// year selector (rolling last year + each calendar year with solves), a summary
// line, a rating legend, and a per-month table alternative.

const MOBILE_WEEKS = 26;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SOLVE_LEVELS = [
  { cls: "bg-(--heat-0)", label: "0" },
  { cls: "bg-(--heat-1)", label: "1" },
  { cls: "bg-(--heat-2)", label: "2–3" },
  { cls: "bg-(--heat-3)", label: "4–6" },
  { cls: "bg-(--heat-4)", label: "7+" },
];

type Mode = "rating" | "solves";

function solveLevel(n: number) {
  return n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4;
}

const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const longFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function formatDayTooltip(key: string, count: number, maxRating: number | null) {
  const date = longFmt.format(new Date(`${key}T00:00:00Z`));
  if (count === 0) return `${date}: 0 solves`;
  const solvesLabel = `${count} solve${count === 1 ? "" : "s"}`;
  if (maxRating != null) {
    return `${date}: ${solvesLabel} · ${count === 1 ? maxRating : `max ${maxRating}`}`;
  }
  return `${date}: ${solvesLabel} · unrated`;
}

export function RatingHeatmap({
  days: entries,
  todayKey,
}: {
  days: [string, DayRatingSummary][];
  todayKey: string;
}) {
  const perDay = useMemo(() => new Map(entries), [entries]);
  const years = useMemo(() => availableYears(perDay.keys()), [perDay]);
  const [selected, setSelected] = useState<number | "last">("last");
  const [mode, setMode] = useState<Mode>("rating");

  const columns = useMemo(() => buildHeatmapColumns(perDay, todayKey, selected), [perDay, todayKey, selected]);

  const summary = useMemo(() => {
    const visible = columns.flat().filter((c) => !c.hidden && c.key <= todayKey);
    let total = 0;
    let active = 0;
    let hasUnratedOnly = false;
    let peak: { key: string; maxRating: number } | null = null;
    let bestCount = { key: "", count: 0 };
    const months = new Map<string, { count: number; maxRating: number | null }>();

    for (const c of visible) {
      total += c.count;
      if (c.count > 0) {
        active += 1;
        if (c.maxRating == null) hasUnratedOnly = true;
        if (c.count > bestCount.count) bestCount = { key: c.key, count: c.count };
        if (c.maxRating != null && (!peak || c.maxRating > peak.maxRating)) {
          peak = { key: c.key, maxRating: c.maxRating };
        }
      }
      const m = c.key.slice(0, 7);
      const prev = months.get(m);
      if (!prev) {
        months.set(m, { count: c.count, maxRating: c.maxRating });
      } else {
        prev.count += c.count;
        if (c.maxRating != null && (prev.maxRating == null || c.maxRating > prev.maxRating)) {
          prev.maxRating = c.maxRating;
        }
      }
    }

    return { total, active, hasUnratedOnly, peak, bestCount, months };
  }, [columns, todayKey]);

  const rangeLabel = selected === "last" ? "in the last year" : `in ${selected}`;
  const isRolling = selected === "last";

  // Precompute each column's representative month (first visible cell in the column).
  const colMonths = columns.map((col) => {
    const firstVisible = col.find((c) => !c.hidden);
    return firstVisible ? firstVisible.key.slice(0, 7) : "";
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-term text-xl">
          &gt; <strong>{summary.total}</strong> solve{summary.total === 1 ? "" : "s"} {rangeLabel} ·{" "}
          <strong>{summary.active}</strong> active day{summary.active === 1 ? "" : "s"}
          {mode === "rating" && summary.peak ? (
            <>
              {" "}
              · peak <strong>{summary.peak.maxRating}</strong> ({longFmt.format(new Date(`${summary.peak.key}T00:00:00Z`))})
            </>
          ) : summary.bestCount.count > 0 ? (
            <>
              {" "}
              · best day {longFmt.format(new Date(`${summary.bestCount.key}T00:00:00Z`))} ({summary.bestCount.count})
            </>
          ) : null}
        </p>

        <div className="flex flex-wrap items-center gap-2">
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

          {years.length > 0 && (
            <label className="flex items-center gap-2 font-term text-base text-ink/80">
              <span className="sr-only">Heatmap year</span>
              <select
                aria-label="Heatmap year"
                className="field py-1 pr-7 pl-2 font-term text-base"
                value={selected === "last" ? "last" : String(selected)}
                onChange={(e) => setSelected(e.target.value === "last" ? "last" : Number(e.target.value))}
              >
                <option value="last">Last year</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      <div className={isRolling ? "" : "overflow-x-auto pb-1"}>
        <div
          className={`flex gap-2 ${isRolling ? "" : "min-w-[640px] sm:min-w-0"}`}
          role="img"
          aria-label={`Activity heatmap: ${summary.total} solves on ${summary.active} days ${rangeLabel}${summary.peak ? `, peak rating ${summary.peak.maxRating}` : ""}.`}
        >
          {/* Weekday labels (Mon / Wed / Fri). Absolutely positioned so they follow
              the cells' height instead of stretching the row on small screens. */}
          <div className="relative w-7 shrink-0" aria-hidden>
            <div className="absolute inset-0 grid grid-rows-[1rem_repeat(7,minmax(0,1fr))] gap-[3px] font-term text-sm leading-none text-ink/75">
              <span />
              {DAYS.map((d, i) => (
                <span key={d} className="flex items-center">
                  {i % 2 === 1 ? d : ""}
                </span>
              ))}
            </div>
          </div>

          <div className="flex min-w-0 flex-1 gap-[3px]" aria-hidden>
            {columns.map((col, w) => {
              const colMonth = colMonths[w];
              const newMonth = colMonth !== "" && (w === 0 || colMonth !== colMonths[w - 1]);
              const showMonth = newMonth && (!isRolling || w < columns.length - 1);
              return (
                <div
                  key={col[0].key}
                  className={`min-w-0 flex-1 flex-col gap-[3px] ${isRolling && w < columns.length - MOBILE_WEEKS ? "hidden sm:flex" : "flex"}`}
                >
                  <span className="h-4 overflow-visible whitespace-nowrap font-term text-sm leading-none text-ink/75">
                    {showMonth ? monthFmt.format(new Date(`${colMonth}-01T00:00:00Z`)) : ""}
                  </span>
                  {col.map((c) => {
                    const cls =
                      mode === "rating"
                        ? ratingHeatTier(c.count > 0 ? { count: c.count, maxRating: c.maxRating } : undefined).cls
                        : SOLVE_LEVELS[solveLevel(c.count)].cls;
                    return (
                      <span
                        key={c.key}
                        title={c.hidden ? undefined : formatDayTooltip(c.key, c.count, c.maxRating)}
                        className={`aspect-square w-full border border-ink/50 ${c.hidden ? "invisible" : cls} ${!c.hidden && c.key === todayKey ? "outline-2 outline-amber" : ""}`}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {mode === "rating" ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-term text-base text-ink/75">
            <span>max rating/day:</span>
            <span className="flex items-center gap-1" title={EMPTY_HEAT_TIER.rank}>
              <span className={`inline-block h-3 w-3 border border-ink/50 ${EMPTY_HEAT_TIER.cls}`} />
              <span>{EMPTY_HEAT_TIER.label}</span>
            </span>
            {summary.hasUnratedOnly && (
              <span className="flex items-center gap-1" title={UNRATED_HEAT_TIER.rank}>
                <span className={`inline-block h-3 w-3 border border-ink/50 ${UNRATED_HEAT_TIER.cls}`} />
                <span>{UNRATED_HEAT_TIER.label}</span>
              </span>
            )}
            {RATING_HEAT_TIERS.map((t) => (
              <span key={t.id} className="flex items-center gap-1" title={t.rank}>
                <span className={`inline-block h-3 w-3 border border-ink/50 ${t.cls}`} />
                <span>{t.label}</span>
              </span>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1 font-term text-base text-ink/75">
            <span>solves/day:</span>
            {SOLVE_LEVELS.map((l) => (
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
            <caption className="sr-only">Solves and peak rating per month</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="px-3 py-1">Month</th>
                <th className="px-3 py-1 text-right">Solves</th>
                <th className="px-3 py-1 text-right">Max rating</th>
              </tr>
            </thead>
            <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
              {[...summary.months.entries()].reverse().map(([m, info]) => (
                <tr key={m} className="border-t border-ink/10">
                  <td className="px-3 py-1">{longFmt.format(new Date(`${m}-01T00:00:00Z`)).replace(/^1 /, "")}</td>
                  <td className="px-3 py-1 text-right">{info.count}</td>
                  <td className="px-3 py-1 text-right">{info.maxRating ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
