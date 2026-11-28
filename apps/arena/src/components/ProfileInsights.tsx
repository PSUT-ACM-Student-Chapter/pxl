"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fullDateFmt } from "@/components/format";
import { performances, solveCurve, thin } from "@/lib/chart-data";
import { rankColor, RANKS } from "@/lib/scoring";

export type HistoryPoint = {
  at: string;
  oldRating: number;
  newRating: number;
  contestName: string;
  rank: number;
};

export type SolvePoint = {
  at: number;
  rating: number | null;
};

type View = "perf" | "trend" | "curve";

const H = 250;
const PAD = { l: 46, r: 16, t: 16, b: 28 };

/** Rolling median over a window of sorted-by-time values (always includes the final point). */
function rollingMedian(points: { at: number; rating: number }[], window = 15): { at: number; med: number }[] {
  if (points.length < 3) return [];
  const half = Math.floor(window / 2);
  const step = Math.max(1, Math.floor(points.length / 80));
  const out: { at: number; med: number }[] = [];
  const sampleAt = (i: number) => {
    const slice = points
      .slice(Math.max(0, i - half), Math.min(points.length, i + half + 1))
      .map((p) => p.rating)
      .sort((a, b) => a - b);
    const mid = Math.floor(slice.length / 2);
    const med = slice.length % 2 ? slice[mid] : Math.round((slice[mid - 1] + slice[mid]) / 2);
    out.push({ at: points[i].at, med });
  };
  let lastIdx = -1;
  for (let i = 0; i < points.length; i += step) {
    sampleAt(i);
    lastIdx = i;
  }
  if (lastIdx !== points.length - 1) sampleAt(points.length - 1);
  return out;
}

function yearOrMonthTicks(t0: number, t1: number, innerW: number) {
  const ticks: { t: number; label: string }[] = [];
  const longSpan = t1 - t0 > 540 * 86400_000;
  const cursor = new Date(t0);
  cursor.setUTCDate(1);
  if (longSpan) cursor.setUTCMonth(0);
  for (let i = 0; i < 200; i++) {
    if (longSpan) cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
    else cursor.setUTCMonth(cursor.getUTCMonth() + (t1 - t0 > 200 * 86400_000 ? 2 : 1));
    if (cursor.getTime() > t1) break;
    ticks.push({
      t: cursor.getTime(),
      label: longSpan ? String(cursor.getUTCFullYear()) : cursor.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
    });
  }
  const every = Math.max(1, Math.ceil(ticks.length / Math.max(2, Math.floor(innerW / 72))));
  return ticks.filter((_, i) => i % every === 0);
}

/**
 * Interactive, theme-aware student analytics replacing the static PNGs in
 * MORE_CHARTS.EXE: Performance vs. Rating (with 5-round moving average),
 * Problem Difficulty Trend (with rolling median), and Cumulative Solves.
 */
export function ProfileInsights({ history, solves }: { history: HistoryPoint[]; solves: SolvePoint[] }) {
  const [view, setView] = useState<View>("perf");
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrap} className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Student analytics charts">
        {(
          [
            ["perf", "PERFORMANCE VS RATING"],
            ["trend", "DIFFICULTY TREND"],
            ["curve", "SOLVE VOLUME"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            onClick={() => setView(id)}
            className={view === id ? "btn !py-1 !text-[9px]" : "chip"}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "perf" && <PerfChart history={history} width={width} />}
      {view === "trend" && <DifficultyTrendChart solves={solves} width={width} />}
      {view === "curve" && <SolveCurveChart solves={solves} width={width} />}
    </div>
  );
}

function PerfChart({ history, width }: { history: HistoryPoint[]; width: number }) {
  const [active, setActive] = useState<number | null>(null);

  const data = useMemo(() => {
    const pts = history.map((h) => ({ at: new Date(h.at).getTime(), oldRating: h.oldRating, newRating: h.newRating }));
    const perfs = performances(pts);
    return history.map((h, i) => {
      const window = perfs.slice(Math.max(0, i - 4), i + 1);
      const avg5 = Math.round(window.reduce((a, p) => a + p.perf, 0) / window.length);
      return { ...h, t: pts[i].at, perf: perfs[i].perf, avg5 };
    });
  }, [history]);

  if (data.length < 2) {
    return <p className="font-term text-xl text-ink/70">&gt; play at least 2 rated rounds to see performance vs. rating.</p>;
  }

  const latest = data[data.length - 1];
  const gap = latest.avg5 - latest.newRating;
  const best = data.reduce((b, d) => (d.perf > b.perf ? d : b), data[0]);

  const allY = data.flatMap((d) => [d.perf, d.newRating]);
  const lo = Math.floor((Math.min(...allY) - 100) / 100) * 100;
  const hi = Math.ceil((Math.max(...allY) + 100) / 100) * 100;
  const t0 = data[0].t;
  const t1 = Math.max(data[data.length - 1].t, t0 + 1);
  const innerW = width - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * innerW;
  const y = (r: number) => PAD.t + (1 - (r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);

  const step = hi - lo <= 800 ? 200 : 400;
  const yTicks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) yTicks.push(v);
  const xTicks = yearOrMonthTicks(t0, t1, innerW);

  const ratingPath = data.map((d, i) => `${i ? "L" : "M"}${x(d.t).toFixed(1)},${y(d.newRating).toFixed(1)}`).join(" ");
  const avgPath = data.map((d, i) => `${i ? "L" : "M"}${x(d.t).toFixed(1)},${y(d.avg5).toFixed(1)}`).join(" ");
  const sel = active != null && active < data.length ? data[active] : null;
  const tipLeft = sel ? Math.min(Math.max(x(sel.t), 120), width - 120) : 0;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-term text-lg">
          &gt; 5-round avg perf: <strong className="text-title">{latest.avg5}</strong>{" "}
          <span className={gap >= 0 ? "text-acm-dark" : "text-signal"}>
            ({gap >= 0 ? `+${gap} above` : `${gap} below`} current rating)
          </span>{" "}
          · best: <strong>{best.perf}</strong>
        </span>
        <div className="flex items-center gap-3 text-xs text-ink/75">
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 bg-acm" /> 5-round avg
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-ink/50" /> actual rating
          </span>
        </div>
      </div>

      <div className="relative">
        <svg
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          className="block w-full select-none"
          role="img"
          aria-label={`Performance per round vs actual rating across ${data.length} contests`}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * width;
            let bestIdx = 0;
            for (let i = 1; i < data.length; i++) {
              if (Math.abs(x(data[i].t) - px) < Math.abs(x(data[bestIdx].t) - px)) bestIdx = i;
            }
            setActive(bestIdx);
          }}
          onMouseLeave={() => setActive(null)}
        >
          {RANKS.map((k, i) => {
            const top = Math.min(hi, RANKS[i + 1]?.min ?? 5000);
            const bottom = Math.max(lo, k.min);
            if (top <= bottom) return null;
            return <rect key={k.name} x={PAD.l} y={y(top)} width={innerW} height={y(bottom) - y(top)} fill={k.color} fillOpacity={0.1} />;
          })}
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--chart-grid)" />
              <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--chart-label)">
                {v}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t.t} x={x(t.t)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--chart-label)">
              {t.label}
            </text>
          ))}
          <path d={ratingPath} fill="none" stroke="var(--chart-line)" strokeWidth="1.75" strokeDasharray="4 3" strokeOpacity="0.55" />
          <path d={avgPath} fill="none" stroke="var(--color-acm)" strokeWidth="2.5" />
          {data.map((d, i) => (
            <circle
              key={`${d.t}-${i}`}
              cx={x(d.t)}
              cy={y(d.perf)}
              r={active === i ? 5.5 : 3.5}
              fill={rankColor(d.perf)}
              stroke="var(--color-surface)"
              strokeWidth="1.5"
            />
          ))}
          {sel && <line x1={x(sel.t)} x2={x(sel.t)} y1={PAD.t} y2={H - PAD.b} stroke="var(--chart-cursor)" strokeDasharray="3 3" />}
        </svg>

        {sel && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-56 -translate-x-1/2 border-2 border-line bg-panel px-2.5 py-1.5 text-xs shadow-[2px_2px_0_0_var(--color-shadow)]"
            style={{ left: tipLeft }}
          >
            <div className="truncate font-semibold text-title">{sel.contestName}</div>
            <div className="font-term text-sm text-ink/75">{fullDateFmt.format(new Date(sel.at))} · #{sel.rank}</div>
            <div className="mt-1 flex justify-between font-term text-sm">
              <span>perf <strong>{sel.perf}</strong></span>
              <span>rating {sel.newRating}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function DifficultyTrendChart({ solves, width }: { solves: SolvePoint[]; width: number }) {
  const rated = useMemo(
    () =>
      solves
        .filter((s): s is { at: number; rating: number } => s.rating != null)
        .sort((a, b) => a.at - b.at),
    [solves],
  );

  const dots = useMemo(() => thin(rated, 350), [rated]);
  const trend = useMemo(() => rollingMedian(rated, 15), [rated]);

  if (rated.length < 3) {
    return <p className="font-term text-xl text-ink/70">&gt; solve at least 3 rated problems to see your difficulty trend.</p>;
  }

  const recent20 = rated.slice(-20).map((r) => r.rating).sort((a, b) => a - b);
  const recentMed = recent20[Math.floor(recent20.length / 2)];
  const hardest = rated.reduce((m, r) => Math.max(m, r.rating), 0);

  const ratings = rated.map((r) => r.rating);
  const lo = Math.max(800, Math.floor((Math.min(...ratings) - 100) / 100) * 100);
  const hi = Math.ceil((Math.max(...ratings) + 100) / 100) * 100;
  const t0 = rated[0].at;
  const t1 = Math.max(rated[rated.length - 1].at, t0 + 1);
  const innerW = width - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * innerW;
  const y = (r: number) => PAD.t + (1 - (r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);

  const step = hi - lo <= 800 ? 200 : 400;
  const yTicks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) yTicks.push(v);
  const xTicks = yearOrMonthTicks(t0, t1, innerW);
  const trendPath = trend.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)},${y(p.med).toFixed(1)}`).join(" ");

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-term text-lg">
          &gt; last 20 solves median: <strong className="text-title">{recentMed}</strong> · hardest: <strong>{hardest}</strong> ({rated.length} rated)
        </span>
        <span className="flex items-center gap-1 text-ink/75">
          <span className="inline-block h-0.5 w-4 bg-ink" /> rolling median (15 solves)
        </span>
      </div>
      <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} className="block w-full" role="img" aria-label="Rated problems solved over time with rolling median difficulty">
        {RANKS.map((k, i) => {
          const top = Math.min(hi, RANKS[i + 1]?.min ?? 5000);
          const bottom = Math.max(lo, k.min);
          if (top <= bottom) return null;
          return <rect key={k.name} x={PAD.l} y={y(top)} width={innerW} height={y(bottom) - y(top)} fill={k.color} fillOpacity={0.1} />;
        })}
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--chart-grid)" />
            <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--chart-label)">
              {v}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t.t} x={x(t.t)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--chart-label)">
            {t.label}
          </text>
        ))}
        {dots.map((d, i) => (
          <circle key={`${d.at}-${i}`} cx={x(d.at)} cy={y(d.rating)} r="2.6" fill={rankColor(d.rating)} fillOpacity="0.65" />
        ))}
        {trend.length > 1 && <path d={trendPath} fill="none" stroke="var(--chart-line)" strokeWidth="2.5" />}
      </svg>
    </div>
  );
}

function SolveCurveChart({ solves, width }: { solves: SolvePoint[]; width: number }) {
  const [active, setActive] = useState<number | null>(null);
  const curve = useMemo(() => thin(solveCurve(solves.map((s) => s.at)), 180), [solves]);

  if (curve.length < 2) {
    return <p className="font-term text-xl text-ink/70">&gt; solve across at least 2 days to see your cumulative curve.</p>;
  }

  const total = curve[curve.length - 1].total;
  const t0 = curve[0].at;
  const t1 = Math.max(curve[curve.length - 1].at, t0 + 1);
  const days = Math.max(1, Math.round((t1 - t0) / 86400_000));
  const perWeek = ((total / days) * 7).toFixed(1);
  const innerW = width - PAD.l - PAD.r;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * innerW;
  const y = (v: number) => PAD.t + (1 - v / Math.max(1, total)) * (H - PAD.t - PAD.b);

  const step = Math.max(10, Math.ceil(total / 5 / 10) * 10);
  const yTicks: number[] = [];
  for (let v = 0; v <= total; v += step) yTicks.push(v);
  const xTicks = yearOrMonthTicks(t0, t1, innerW);

  const linePath = curve.map((c, i) => `${i ? "L" : "M"}${x(c.at).toFixed(1)},${y(c.total).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${x(t1).toFixed(1)},${(H - PAD.b).toFixed(1)} L${x(t0).toFixed(1)},${(H - PAD.b).toFixed(1)} Z`;
  const sel = active != null && active < curve.length ? curve[active] : null;
  const tipLeft = sel ? Math.min(Math.max(x(sel.at), 95), width - 95) : 0;

  return (
    <div className="space-y-2.5">
      <p className="font-term text-lg">
        &gt; <strong className="text-title">{total}</strong> total solves · avg <strong>{perWeek}</strong> solves/week
      </p>
      <div className="relative">
        <svg
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          className="block w-full select-none"
          role="img"
          aria-label={`Cumulative solves over time reaching ${total}`}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * width;
            let bestIdx = 0;
            for (let i = 1; i < curve.length; i++) {
              if (Math.abs(x(curve[i].at) - px) < Math.abs(x(curve[bestIdx].at) - px)) bestIdx = i;
            }
            setActive(bestIdx);
          }}
          onMouseLeave={() => setActive(null)}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--chart-grid)" />
              <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--chart-label)">
                {v}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t.t} x={x(t.t)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--chart-label)">
              {t.label}
            </text>
          ))}
          <path d={areaPath} fill="var(--color-acm)" fillOpacity="0.16" />
          <path d={linePath} fill="none" stroke="var(--color-acm)" strokeWidth="2.5" />
          {sel && (
            <>
              <line x1={x(sel.at)} x2={x(sel.at)} y1={PAD.t} y2={H - PAD.b} stroke="var(--chart-cursor)" strokeDasharray="3 3" />
              <circle cx={x(sel.at)} cy={y(sel.total)} r="4.5" fill="var(--color-acm)" stroke="var(--color-surface)" strokeWidth="2" />
            </>
          )}
        </svg>
        {sel && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-44 -translate-x-1/2 border-2 border-line bg-panel px-2.5 py-1.5 text-xs shadow-[2px_2px_0_0_var(--color-shadow)]"
            style={{ left: tipLeft }}
          >
            <div className="font-term text-sm text-ink/75">{fullDateFmt.format(new Date(sel.at))}</div>
            <div className="font-pixel text-[10px] text-title">{sel.total} SOLVED</div>
          </div>
        )}
      </div>
    </div>
  );
}
