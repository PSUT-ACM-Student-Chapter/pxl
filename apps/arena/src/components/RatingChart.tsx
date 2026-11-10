"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

// Codeforces rating history: one 2px line over pale rank bands, with a
// crosshair + tooltip on hover, arrow-key navigation, range presets and a
// table view, so nothing is reachable only by pointer or only by color.

type Point = { at: string; newRating: number; oldRating: number; contestName: string; contestId: number; rank: number };

const BANDS = [
  { from: 0, to: 1200, color: "var(--band-newbie)", name: "newbie" },
  { from: 1200, to: 1400, color: "var(--band-pupil)", name: "pupil" },
  { from: 1400, to: 1600, color: "var(--band-specialist)", name: "specialist" },
  { from: 1600, to: 1900, color: "var(--band-expert)", name: "expert" },
  { from: 1900, to: 2100, color: "var(--band-cm)", name: "candidate master" },
  { from: 2100, to: 2400, color: "var(--band-master)", name: "master" },
  { from: 2400, to: 3000, color: "var(--band-gm)", name: "grandmaster" },
  { from: 3000, to: 5000, color: "var(--band-legendary)", name: "legendary" },
];

const RANGES = [
  { id: "all", label: "ALL", days: Infinity },
  { id: "1y", label: "1Y", days: 365 },
  { id: "6m", label: "6M", days: 182 },
] as const;

const H = 260;
const PAD = { l: 44, r: 12, t: 16, b: 26 };
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Amman" });

export function RatingChart({ history }: { history: Point[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("all");
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points = useMemo(() => {
    const days = RANGES.find((r) => r.id === range)!.days;
    const all = history.map((h) => ({ ...h, t: new Date(h.at).getTime() }));
    if (!Number.isFinite(days) || !all.length) return all;
    const cutoff = all[all.length - 1].t - days * 86400_000;
    const kept = all.filter((p) => p.t >= cutoff);
    return kept.length >= 2 ? kept : all.slice(-2);
  }, [history, range]);

  if (history.length < 2) {
    return <p className="font-term text-xl text-ink/70">&gt; not enough rated contests for a graph yet.</p>;
  }

  const ratings = points.map((p) => p.newRating);
  const lo = Math.max(0, Math.floor((Math.min(...ratings) - 100) / 100) * 100);
  const hi = Math.ceil((Math.max(...ratings) + 100) / 100) * 100;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const innerW = width - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
  const y = (r: number) => PAD.t + (1 - (r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);

  // Clean y ticks every 100/200/500 depending on the span.
  const span = hi - lo;
  const step = span <= 600 ? 100 : span <= 1400 ? 200 : 500;
  const yTicks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) yTicks.push(v);

  // X ticks: years, or months for short spans.
  const xTicks: { t: number; label: string }[] = [];
  const longSpan = t1 - t0 > 540 * 86400_000;
  const cursor = new Date(t0);
  cursor.setUTCDate(1);
  if (longSpan) cursor.setUTCMonth(0);
  for (let i = 0; i < 200; i++) {
    if (longSpan) cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else cursor.setUTCMonth(cursor.getUTCMonth() + (t1 - t0 > 200 * 86400_000 ? 2 : 1));
    if (cursor.getTime() > t1) break;
    xTicks.push({
      t: cursor.getTime(),
      label: longSpan ? String(cursor.getUTCFullYear()) : cursor.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
    });
  }
  const tickEvery = Math.max(1, Math.ceil(xTicks.length / Math.max(2, Math.floor(innerW / 70))));

  const peak = points.reduce((best, p, i) => (p.newRating > points[best].newRating ? i : best), 0);
  const sel = active != null && active < points.length ? points[active] : null;

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].t) - px) < Math.abs(x(points[best].t) - px)) best = i;
    return best;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const last = points.length - 1;
    const cur = active ?? last;
    const next =
      e.key === "ArrowLeft" ? Math.max(0, cur - 1) : e.key === "ArrowRight" ? Math.min(last, cur + 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (next == null) return;
    e.preventDefault();
    setActive(next);
  };

  const delta = (p: Point) => p.newRating - p.oldRating;
  const tipLeft = sel ? Math.min(Math.max(x(sel.t), 110), width - 110) : 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => {
                setRange(r.id);
                setActive(null);
              }}
              className={`border-2 border-line px-2 py-0.5 font-pixel text-[9px] ${range === r.id ? "bg-navy text-paper" : "bg-panel hover:bg-beige"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={showTable}
          aria-controls={tableId}
          onClick={() => setShowTable((v) => !v)}
          className="chip"
        >
          {showTable ? "HIDE TABLE" : "VIEW AS TABLE"}
        </button>
      </div>

      <div ref={wrap} className="relative">
        <svg
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          className="block w-full border-[3px] border-line bg-surface outline-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          role="img"
          aria-label={`Codeforces rating over ${points.length} contests, from ${points[0].newRating} to ${points[points.length - 1].newRating}, peak ${points[peak].newRating}. Use left and right arrow keys to read each contest.`}
          tabIndex={0}
          onKeyDown={onKey}
          onFocus={() => setActive((a) => a ?? points.length - 1)}
          onBlur={() => setActive(null)}
          onPointerMove={(e) => setActive(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
          onPointerLeave={() => setActive(null)}
        >
          {/* Rank bands, named at the right edge */}
          {BANDS.filter((b) => b.to > lo && b.from < hi).map((b) => {
            const top = y(Math.min(b.to, hi));
            const bottom = y(Math.max(b.from, lo));
            return (
              <g key={b.from}>
                <rect x={PAD.l} width={innerW} y={top} height={bottom - top} style={{ fill: b.color }} />
                {bottom - top >= 14 && (
                  <text x={width - PAD.r - 4} y={top + 12} textAnchor="end" fontSize="11" className="fill-(--chart-label)">
                    {b.name}
                  </text>
                )}
              </g>
            );
          })}

          {/* Recessive hairline grid + ticks */}
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} className="stroke-(--chart-grid)" />
              <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" className="fill-(--chart-label)" style={{ fontVariantNumeric: "tabular-nums" }}>
                {v}
              </text>
            </g>
          ))}
          {xTicks
            .filter((_, i) => i % tickEvery === 0)
            .map((tk) => (
              <text key={tk.t} x={x(tk.t)} y={H - 8} textAnchor="middle" fontSize="11" className="fill-(--chart-label)">
                {tk.label}
              </text>
            ))}

          {/* Crosshair */}
          {sel && <line x1={x(sel.t)} x2={x(sel.t)} y1={PAD.t} y2={H - PAD.b} className="stroke-(--chart-cursor)" />}

          <polyline
            points={points.map((p) => `${x(p.t)},${y(p.newRating)}`).join(" ")}
            fill="none"
            className="stroke-(--chart-line)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Markers only where they help: the peak, the latest, and the hovered one */}
          {[peak, points.length - 1, ...(active != null ? [active] : [])].map((i, k) => (
            <circle key={`${i}-${k}`} cx={x(points[i].t)} cy={y(points[i].newRating)} r={i === active ? 5 : 4} className="fill-(--chart-line) stroke-(--color-surface)" strokeWidth="2" />
          ))}
          {/* Direct label on the peak */}
          <text
            x={Math.min(x(points[peak].t), width - PAD.r - 40)}
            y={Math.max(y(points[peak].newRating) - 10, PAD.t + 10)}
            textAnchor="middle"
            fontSize="11"
            fontWeight="600"
            className="fill-(--color-ink)"
          >
            max {points[peak].newRating}
          </text>
        </svg>

        {sel && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-[210px] -translate-x-1/2 border-2 border-line bg-panel px-3 py-2 shadow-[3px_3px_0_0_var(--color-shadow)]"
            style={{ left: `${(tipLeft / width) * 100}%` }}
          >
            <div className="font-pixel text-xs text-title">
              {sel.newRating}{" "}
              <span className={delta(sel) >= 0 ? "text-acm-dark" : "text-signal"}>
                ({delta(sel) >= 0 ? "+" : ""}
                {delta(sel)})
              </span>
            </div>
            <div className="mt-1 line-clamp-2 text-xs">{sel.contestName}</div>
            <div className="text-xs text-ink/75">
              rank #{sel.rank} · {dateFmt.format(sel.t)}
            </div>
          </div>
        )}
        {/* Screen readers hear the focused contest */}
        <p className="sr-only" aria-live="polite">
          {sel ? `${sel.contestName}: rating ${sel.newRating}, ${delta(sel) >= 0 ? "up" : "down"} ${Math.abs(delta(sel))}, rank ${sel.rank}, ${dateFmt.format(sel.t)}` : ""}
        </p>
      </div>

      {showTable && (
        <div id={tableId} className="max-h-72 overflow-auto border-2 border-line bg-surface">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Rated contests</caption>
            <thead className="sticky top-0 bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="p-2">Date</th>
                <th className="p-2">Contest</th>
                <th className="p-2 text-right">Rank</th>
                <th className="p-2 text-right">Change</th>
                <th className="p-2 text-right">Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10" style={{ fontVariantNumeric: "tabular-nums" }}>
              {[...points].reverse().map((p) => (
                <tr key={p.contestId}>
                  <td className="whitespace-nowrap p-2">{dateFmt.format(p.t)}</td>
                  <td className="p-2">
                    <a href={`https://codeforces.com/contest/${p.contestId}`} target="_blank" rel="noreferrer" className="hover:underline">
                      {p.contestName}
                    </a>
                  </td>
                  <td className="p-2 text-right">{p.rank}</td>
                  <td className={`p-2 text-right ${delta(p) >= 0 ? "text-acm-dark" : "text-signal"}`}>
                    {delta(p) >= 0 ? "+" : ""}
                    {delta(p)}
                  </td>
                  <td className="p-2 text-right font-semibold">{p.newRating}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
