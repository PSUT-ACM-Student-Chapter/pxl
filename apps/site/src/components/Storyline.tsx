"use client";

import { useState } from "react";
import type { Year } from "@/data/timeline";

// The chapter's history as a "level select": pick a year, read its moments.
export function Storyline({ years }: { years: Year[] }) {
  const [year, setYear] = useState(years[0].year);
  const current = years.find((y) => y.year === year)!;

  return (
    <div className="grid gap-6 lg:grid-cols-[180px_1fr]">
      <div role="tablist" aria-label="Year" className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {years.map((y) => {
          const on = y.year === year;
          const stars = y.moments.filter((m) => m.star).length;
          return (
            <button
              key={y.year}
              role="tab"
              aria-selected={on}
              aria-controls="story-panel"
              onClick={() => setYear(y.year)}
              className={`flex shrink-0 items-center justify-between gap-3 border-[3px] border-ink px-3 py-2 font-pixel text-[10px] ${
                on ? "bg-navy text-paper shadow-none" : "bg-paper shadow-pixel-sm hover:bg-sky"
              }`}
            >
              <span>{y.year}</span>
              {stars > 0 && (
                <span className={on ? "text-amber" : "text-acm-dark"} aria-label={`${stars} highlights`}>
                  {"★".repeat(Math.min(stars, 3))}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <ol id="story-panel" role="tabpanel" aria-label={String(year)} className="relative space-y-4 border-l-[3px] border-dashed border-ink/40 pl-6">
        {current.moments.map((m, i) => (
          <li key={i} className="relative">
            <span
              aria-hidden
              className={`absolute top-3 -left-[34px] grid h-5 w-5 place-items-center border-[3px] border-ink text-[10px] ${m.star ? "bg-amber" : "bg-paper"}`}
            >
              {m.star ? "★" : ""}
            </span>
            <article className={`window lift ${m.photo ? "grid sm:grid-cols-[1fr_220px]" : ""}`}>
              <div className="p-4">
                <p className="font-term text-lg text-acm-dark">
                  {m.month.toUpperCase()} {year}
                  {m.star && <span className="ml-2 text-signal">· HIGHLIGHT</span>}
                </p>
                <h3 className="mt-1 font-semibold">{m.title}</h3>
                {m.text && <p className="mt-1 text-sm text-ink/80">{m.text}</p>}
                {m.list && (
                  <ul className="mt-2 space-y-0.5 text-sm">
                    {m.list.map((l) => (
                      <li key={l} className="before:mr-2 before:text-acm before:content-['▸']">
                        {l}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {m.photo && (
                // width/height: the usual 1368 × 600 photo, so the space is kept before it loads.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.photo} alt="" loading="lazy" decoding="async" width={1368} height={600} className="h-full max-h-56 w-full border-t-[3px] border-ink object-cover sm:border-t-0 sm:border-l-[3px]" />
              )}
            </article>
          </li>
        ))}
      </ol>
    </div>
  );
}
