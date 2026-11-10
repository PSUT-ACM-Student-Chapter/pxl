"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CRITERIA, type CriterionKey } from "@/lib/criteria";
import { lectureTrend, MIN_LECTURES, type TrendVerdict } from "@/lib/trend";

// Lecture-to-lecture progress: one dot per reviewed lecture (oldest left) at
// its average for the chosen question. The shaded spans are the first and
// latest lectures the verdict compares. Hover / arrow keys show one lecture;
// clicking a dot opens it.

export type ProgressPoint = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  level: string;
  reviews: number;
  averages: Record<CriterionKey, number | null>;
};

const H = 240;
const PAD = { l: 34, r: 16, t: 18, b: 28 };
/** Lectures with fewer reviews than this are drawn hollow: one opinion can swing them. */
const FEW = 3;

const VERDICTS: Record<TrendVerdict, { icon: string; title: string }> = {
  improving: { icon: "▲", title: "IMPROVING" },
  steady: { icon: "■", title: "HOLDING STEADY" },
  dipping: { icon: "▼", title: "DIPPING" },
  new: { icon: "?", title: "TOO EARLY TO TELL" },
};

export function ProgressChart({ points, base }: { points: ProgressPoint[]; base: string }) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [key, setKey] = useState<CriterionKey>("overall");
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series = useMemo(() => points.filter((p) => p.averages[key] != null), [points, key]);
  const trend = useMemo(() => lectureTrend(series.map((p) => ({ reviews: p.reviews, value: p.averages[key] }))), [series, key]);
  const label = CRITERIA.find((c) => c.key === key)!.label;
  const v = VERDICTS[trend.verdict];
  const delta = trend.first != null && trend.latest != null ? trend.latest - trend.first : null;

  const n = series.length;
  const x = (i: number) => (n === 1 ? (PAD.l + width - PAD.r) / 2 : PAD.l + (i / (n - 1)) * (width - PAD.l - PAD.r));
  const y = (val: number) => PAD.t + ((5 - val) / 4) * (H - PAD.t - PAD.b);
  const path = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.averages[key]!).toFixed(1)}`).join("");
  // Date labels: first, last, and a few between, never crowding.
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((width - PAD.l - PAD.r) / 90))));
  const ticks = series.map((_, i) => i).filter((i) => i === 0 || i === n - 1 || (i % every === 0 && n - 1 - i >= every / 2));
  const spans =
    trend.window > 0
      ? [
          { label: "FIRST", from: 0, to: trend.window - 1 },
          { label: "LATEST", from: n - trend.window, to: n - 1 },
        ]
      : [];
  const half = n > 1 ? (width - PAD.l - PAD.r) / (n - 1) / 2 : 20;

  const nearest = (px: number) => {
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    return best;
  };
  const a = active == null ? null : series[active];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Question to chart">
        {CRITERIA.map((c) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={key === c.key}
            onClick={() => {
              setKey(c.key);
              setActive(null);
            }}
            className={`border-2 border-ink px-3 py-1.5 font-pixel text-[9px] uppercase ${key === c.key ? "bg-navy text-paper" : "bg-white hover:bg-sky"}`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="crt flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 text-xl" role="status">
        <span className="font-pixel text-[10px]">
          {v.icon} {v.title}
        </span>
        <span className="text-lg opacity-90">
          &gt;{" "}
          {trend.verdict === "new"
            ? `${label.toLowerCase()} trend shows after ${MIN_LECTURES} reviewed lectures (${n} so far)`
            : `${label.toLowerCase()}: first ${trend.window === 1 ? "lecture" : `${trend.window} lectures`} ${trend.first!.toFixed(2)} → latest ${trend.window === 1 ? "" : `${trend.window} `}${trend.latest!.toFixed(2)} (${delta! >= 0 ? "+" : ""}${delta!.toFixed(2)})`}
        </span>
      </div>

      {n === 0 ? null : (
        <div ref={wrap} className="relative">
          <svg
            width={width}
            height={H}
            className="block cursor-pointer border-[3px] border-ink bg-white outline-none focus-visible:outline-3 focus-visible:outline-amber"
            role="img"
            tabIndex={0}
            aria-label={`Average ${label} rating per lecture, oldest to newest, ${n} lectures, on a 1 to 5 scale. ${v.title}. Use the arrow keys to step through lectures and Enter to open one.`}
            onMouseMove={(e) => setActive(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
            onMouseLeave={() => setActive(null)}
            onClick={() => active != null && router.push(`${base}/lectures/${series[active].id}`)}
            onBlur={() => setActive(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && active != null) router.push(`${base}/lectures/${series[active].id}`);
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const d = e.key === "ArrowRight" ? 1 : -1;
                setActive((i) => Math.min(n - 1, Math.max(0, i == null ? (d > 0 ? 0 : n - 1) : i + d)));
              }
            }}
          >
            {spans.map((s) => (
              <g key={s.label}>
                <rect
                  x={x(s.from) - Math.min(half, 14)}
                  y={PAD.t}
                  width={x(s.to) - x(s.from) + 2 * Math.min(half, 14)}
                  height={H - PAD.t - PAD.b}
                  fill="var(--color-sky)"
                  fillOpacity={s.label === "LATEST" ? 0.7 : 0.35}
                />
                <text x={x(s.from) - Math.min(half, 14) + 3} y={H - PAD.b - 5} fontSize="8" fontFamily="var(--font-pixel)" fill="#5b5f73">
                  {s.label}
                </text>
              </g>
            ))}
            {[1, 2, 3, 4, 5].map((r) => (
              <g key={r}>
                <line x1={PAD.l} x2={width - PAD.r} y1={y(r)} y2={y(r)} stroke="#13162b" strokeOpacity="0.08" />
                <text x={PAD.l - 8} y={y(r) + 4} textAnchor="end" fontSize="11" fill="#5b5f73">
                  {r}
                </text>
              </g>
            ))}
            {ticks.map((i) => (
              <text key={i} x={x(i)} y={H - 9} textAnchor={n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="11" fill="#5b5f73">
                {series[i].date.slice(5).replace("-", "/")}
              </text>
            ))}
            {a && <line x1={x(active!)} x2={x(active!)} y1={PAD.t} y2={H - PAD.b} stroke="#13162b" strokeOpacity="0.35" />}
            <path d={path} fill="none" stroke="var(--color-navy)" strokeWidth="2" strokeLinejoin="round" />
            {series.map((p, i) => {
              const few = p.reviews < FEW;
              return (
                <circle
                  key={p.id}
                  cx={x(i)}
                  cy={y(p.averages[key]!)}
                  r={i === active ? 6.5 : 5}
                  fill={few ? "white" : "var(--color-acm)"}
                  stroke={few ? "var(--color-acm)" : "white"}
                  strokeWidth="2"
                />
              );
            })}
          </svg>

          {a && (
            <div
              className="pointer-events-none absolute top-2 z-10 w-56 border-2 border-ink bg-paper px-2 py-1.5 text-xs shadow-[2px_2px_0_0_var(--color-ink)]"
              style={{ left: Math.min(Math.max(0, x(active!) - 112), width - 224) }}
              aria-live="polite"
            >
              <div className="font-pixel text-[9px] text-navy">
                {a.date} · {a.level}
              </div>
              <div className="mt-1 truncate font-semibold">{a.title}</div>
              <div>
                {label} <strong>{a.averages[key]!.toFixed(2)}</strong> / 5 · {a.reviews} review{a.reviews === 1 ? "" : "s"}
                {a.reviews < FEW && " (few)"}
              </div>
              <div className="text-ink/70">
                {CRITERIA.filter((c) => c.key !== key)
                  .map((c) => `${c.label} ${a.averages[c.key]?.toFixed(1) ?? "—"}`)
                  .join(" · ")}
              </div>
            </div>
          )}
        </div>
      )}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink/75">
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-acm" /> one lecture&apos;s average
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-acm bg-white" /> fewer than {FEW} reviews
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-4 bg-sky" /> lectures compared
        </span>
        <span className="ml-auto">click a dot to open that lecture</span>
      </p>
    </div>
  );
}
