"use client";

import { useState, type ReactNode } from "react";

export type DonutSlice = {
  label: string;
  value: number;
  color: string;
  sublabel?: string;
};

/**
 * Lightweight, dark-mode-safe SVG donut/pie chart with a scannable legend.
 */
export function DonutChart({
  title,
  slices,
  centerLabel,
  centerValue,
  emptyText = "No data in this period yet.",
}: {
  title?: string;
  slices: DonutSlice[];
  centerLabel?: string;
  centerValue?: string | number;
  emptyText?: string;
}) {
  const nonZero = slices.filter((s) => s.value > 0);
  const total = nonZero.reduce((sum, s) => sum + s.value, 0);

  if (total === 0) {
    return (
      <div className="border-2 border-line/25 bg-surface p-3.5 text-sm">
        {title && <p className="font-pixel text-[8px] uppercase text-title">{title}</p>}
        <p className="mt-2 font-term text-lg text-ink/70">&gt; {emptyText}</p>
      </div>
    );
  }

  const radius = 38;
  const strokeWidth = 16;
  const circumference = 2 * Math.PI * radius;
  const segments = nonZero.reduce<Array<{ slice: DonutSlice; frac: number; dash: number; offset: number }>>(
    (acc, slice) => {
      const frac = slice.value / total;
      const dash = frac * circumference;
      const prev = acc.at(-1);
      const segOffset = prev ? prev.offset + prev.dash : 0;
      acc.push({ slice, frac, dash, offset: segOffset });
      return acc;
    },
    [],
  );

  return (
    <div className="border-2 border-line/25 bg-surface p-3.5">
      {title && <p className="mb-3 font-pixel text-[8px] uppercase text-title">{title}</p>}
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <div className="relative h-28 w-28 shrink-0">
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={title ?? "Chart"}>
            <circle
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={strokeWidth}
              className="text-ink/10"
            />
            {segments.map(({ slice, frac, dash, offset }) => (
              <circle
                key={slice.label}
                cx="50"
                cy="50"
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              >
                <title>{`${slice.label}: ${slice.value} (${Math.round(frac * 100)}%)`}</title>
              </circle>
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-term text-xl font-bold leading-none text-title">
              {centerValue ?? total}
            </span>
            {centerLabel && <span className="mt-0.5 font-pixel text-[6px] uppercase text-ink/65">{centerLabel}</span>}
          </div>
        </div>

        <ul className="min-w-0 flex-1 space-y-1.5 text-xs w-full">
          {slices.map((s) => {
            const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
            return (
              <li key={s.label} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 border border-line/40"
                    style={{ backgroundColor: s.color }}
                    aria-hidden
                  />
                  <span className="truncate font-medium text-title">{s.label}</span>
                </span>
                <span className="shrink-0 font-term text-sm text-ink/85">
                  <strong>{s.value}</strong> <span className="text-ink/60">({pct}%)</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export type SlideCard = {
  id: string;
  label: string;
  content: ReactNode;
};

/**
 * Clean sliding card deck for grouping related analytics views without a long
 * vertical wall of windows. Supports pill tabs, prev/next arrows, and dot nav.
 */
export function SlidingCardDeck({
  kicker,
  slides,
}: {
  kicker: string;
  slides: SlideCard[];
}) {
  const [index, setIndex] = useState(0);
  const safeIndex = Math.min(index, Math.max(0, slides.length - 1));
  const prev = () => setIndex((i) => (i - 1 + slides.length) % slides.length);
  const next = () => setIndex((i) => (i + 1) % slides.length);

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-pixel text-[9px] uppercase text-acm">{kicker}</span>
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={kicker}>
            {slides.map((s, i) => {
              const active = i === safeIndex;
              return (
                <button
                  key={s.id}
                  id={`deck-tab-${s.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`deck-panel-${s.id}`}
                  onClick={() => setIndex(i)}
                  className={`border-2 px-2 py-0.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-line bg-acm text-white shadow-[2px_2px_0_var(--color-shadow)]"
                      : "border-line/25 bg-surface text-ink/75 hover:border-line hover:text-title"
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-pixel text-[8px] text-ink/65">
            {safeIndex + 1}/{slides.length}
          </span>
          <button
            type="button"
            onClick={prev}
            aria-label={`Previous ${kicker} card`}
            className="chip px-2 py-0.5 text-xs"
          >
            ◀
          </button>
          <button
            type="button"
            onClick={next}
            aria-label={`Next ${kicker} card`}
            className="chip px-2 py-0.5 text-xs"
          >
            ▶
          </button>
        </div>
      </div>

      {/* Sliding track */}
      <div className="overflow-hidden">
        <div
          className="flex items-start transition-transform duration-300 ease-out"
          style={{ transform: `translateX(-${safeIndex * 100}%)` }}
        >
          {slides.map((s, i) => {
            const active = i === safeIndex;
            return (
              <div
                key={s.id}
                id={`deck-panel-${s.id}`}
                role="tabpanel"
                aria-labelledby={`deck-tab-${s.id}`}
                aria-hidden={!active}
                inert={!active}
                className="w-full shrink-0 min-w-0"
              >
                {s.content}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
