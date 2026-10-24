"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { type GitGudTrend, type TrendVerdict, rollingRating } from "@/lib/scoring";

// Is this member getting better at GIT GUD? Each solved quest is a dot at its
// problem rating; the line is the average of the last 5; the dashed step is
// their Codeforces rating when they rolled it. The shaded spans are the two
// windows the verdict compares. Hover / arrow keys show one quest at a time.

export type ProgressQuest = {
  key: string;
  name: string;
  solvedAt: number;
  problemRating: number;
  ratingAtRoll: number | null;
  hours: number;
  gp: number;
};

const H = 240;
const PAD = { l: 44, r: 12, t: 14, b: 26 };
const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Amman" });

const VERDICTS: Record<TrendVerdict, { icon: string; title: string; line: (t: GitGudTrend) => string }> = {
  improving: {
    icon: "▲",
    title: "LEVELLING UP",
    line: (t) => `cracking harder problems: avg ${t.before!.avgRating} → ${t.recent!.avgRating} (+${t.recent!.avgRating - t.before!.avgRating})`,
  },
  faster: {
    icon: "▲",
    title: "GETTING FASTER",
    line: (t) => `same level, quicker kills: median ${fmtH(t.before!.medianHours)} → ${fmtH(t.recent!.medianHours)}`,
  },
  steady: {
    icon: "■",
    title: "HOLDING STEADY",
    line: (t) => `about the same difficulty (${t.before!.avgRating} → ${t.recent!.avgRating}). roll ~100 higher to push the line up`,
  },
  slower: {
    icon: "▼",
    title: "SLOWING DOWN",
    line: (t) => `same level, taking longer: median ${fmtH(t.before!.medianHours)} → ${fmtH(t.recent!.medianHours)}`,
  },
  easing: {
    icon: "▼",
    title: "EASING OFF",
    line: (t) => `picking easier problems: avg ${t.before!.avgRating} → ${t.recent!.avgRating} (${t.recent!.avgRating - t.before!.avgRating})`,
  },
  quiet: { icon: "z", title: "GONE QUIET", line: () => "no gitgud solved in 3 weeks. the trend is frozen until the next one" },
  new: { icon: "?", title: "NOT ENOUGH DATA", line: () => "solve 6+ gitguds and PXL will tell you if you're improving" },
};

function fmtH(h: number) {
  return h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : `${h < 10 ? h.toFixed(1) : Math.round(h)}h`;
}

export function GitGudProgress({ quests, trend }: { quests: ProgressQuest[]; trend: GitGudTrend }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sorted = useMemo(() => [...quests].sort((a, b) => a.solvedAt - b.solvedAt), [quests]);
  const avg = useMemo(() => rollingRating(sorted), [sorted]);
  const v = VERDICTS[trend.verdict];

  const header = (
    <div className="crt flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 text-xl" role="status">
      <span className="font-pixel text-[10px]">
        {v.icon} {v.title}
      </span>
      <span className="text-lg opacity-90">&gt; {v.line(trend)}</span>
    </div>
  );

  if (sorted.length < 2) return header;

  const t0 = sorted[0].solvedAt;
  const t1 = Math.max(sorted[sorted.length - 1].solvedAt, t0 + 86400_000);
  const ratings = sorted.flatMap((q) => [q.problemRating, q.ratingAtRoll ?? q.problemRating]);
  const lo = Math.floor((Math.min(...ratings) - 100) / 100) * 100;
  const hi = Math.ceil((Math.max(...ratings) + 100) / 100) * 100;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * (width - PAD.l - PAD.r);
  const y = (r: number) => PAD.t + (1 - (r - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const step = hi - lo > 1200 ? 400 : hi - lo > 600 ? 200 : 100;
  const yTicks: number[] = [];
  for (let r = Math.ceil(lo / step) * step; r <= hi; r += step) yTicks.push(r);
  const xTicks = [0, 0.5, 1].map((f) => t0 + f * (t1 - t0));

  const avgPath = sorted.map((q, i) => `${i ? "L" : "M"}${x(q.solvedAt).toFixed(1)},${y(avg[i]).toFixed(1)}`).join("");
  const withRating = sorted.filter((q) => q.ratingAtRoll != null);
  const cfPath = withRating
    .map((q, i) => {
      const px = x(q.solvedAt).toFixed(1);
      const py = y(q.ratingAtRoll!).toFixed(1);
      return i ? `H${px}V${py}` : `M${px},${py}`;
    })
    .join("");

  // The two windows the verdict compares (last N quests vs the N before).
  const n = trend.recent?.n ?? 0;
  const spans =
    n > 0
      ? [
          { label: "BEFORE", from: sorted[sorted.length - 2 * n].solvedAt, to: sorted[sorted.length - n - 1].solvedAt },
          { label: "RECENT", from: sorted[sorted.length - n].solvedAt, to: sorted[sorted.length - 1].solvedAt },
        ]
      : [];

  const nearest = (px: number) => {
    let best = 0;
    for (let i = 1; i < sorted.length; i++) if (Math.abs(x(sorted[i].solvedAt) - px) < Math.abs(x(sorted[best].solvedAt) - px)) best = i;
    return best;
  };
  const a = active == null ? null : sorted[active];

  return (
    <div className="space-y-3">
      {header}

      {trend.recent && trend.before && (
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[
            { label: "avg problem", from: String(trend.before.avgRating), to: String(trend.recent.avgRating), up: trend.recent.avgRating > trend.before.avgRating, better: trend.recent.avgRating > trend.before.avgRating },
            { label: "median time", from: fmtH(trend.before.medianHours), to: fmtH(trend.recent.medianHours), up: trend.recent.medianHours > trend.before.medianHours, better: trend.recent.medianHours < trend.before.medianHours },
            { label: "gitguds / week", from: trend.before.perWeek.toFixed(1), to: trend.recent.perWeek.toFixed(1), up: trend.recent.perWeek > trend.before.perWeek, better: trend.recent.perWeek > trend.before.perWeek },
          ].map((s) => (
            <div key={s.label} className="border-2 border-line bg-surface px-2 py-1.5">
              <dt className="label text-ink/75">{s.label}</dt>
              <dd className="font-term text-xl" style={{ fontVariantNumeric: "tabular-nums" }}>
                <span className="text-ink/70">{s.from}</span> → <strong className="text-title">{s.to}</strong>
                <span aria-hidden className="ml-1 text-base">{s.from === s.to ? "" : s.up ? "▲" : "▼"}</span>
              </dd>
              <dd className="text-xs text-ink/75">{s.from === s.to ? "same" : s.better ? "better" : "worse"}</dd>
            </div>
          ))}
        </dl>
      )}

      <div ref={wrap} className="relative">
        <svg
          width={width}
          height={H}
          className="block border-[3px] border-line bg-surface outline-none focus-visible:outline-3 focus-visible:outline-amber"
          role="img"
          tabIndex={0}
          aria-label={`Problem rating of each solved gitgud over time, ${sorted.length} gitguds. ${v.title}. Use the arrow keys to step through them.`}
          onMouseMove={(e) => setActive(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
          onMouseLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              const d = e.key === "ArrowRight" ? 1 : -1;
              setActive((i) => Math.min(sorted.length - 1, Math.max(0, i == null ? (d > 0 ? 0 : sorted.length - 1) : i + d)));
            }
          }}
        >
          {spans.map((s) => (
            <g key={s.label}>
              <rect x={x(s.from) - 4} y={PAD.t} width={Math.max(8, x(s.to) - x(s.from) + 8)} height={H - PAD.t - PAD.b} fill="var(--color-sky)" fillOpacity={s.label === "RECENT" ? 0.7 : 0.35} />
              <text x={x(s.from) - 2} y={PAD.t + 10} fontSize="9" fontFamily="var(--font-pixel)" className="fill-(--chart-label)">{s.label}</text>
            </g>
          ))}
          {yTicks.map((r) => (
            <g key={r}>
              <line x1={PAD.l} x2={width - PAD.r} y1={y(r)} y2={y(r)} className="stroke-(--chart-grid)" />
              <text x={PAD.l - 6} y={y(r) + 4} textAnchor="end" fontSize="11" className="fill-(--chart-label)" style={{ fontVariantNumeric: "tabular-nums" }}>{r}</text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <text key={i} x={x(t)} y={H - 8} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fontSize="11" className="fill-(--chart-label)">
              {dateFmt.format(t)}
            </text>
          ))}
          {cfPath && <path d={cfPath} fill="none" stroke="var(--color-grape)" strokeWidth="2" strokeDasharray="5 4" />}
          {sorted.map((q, i) => (
            <circle key={q.key + q.solvedAt} cx={x(q.solvedAt)} cy={y(q.problemRating)} r={i === active ? 6 : 4} fill="var(--color-acm)" fillOpacity={i === active ? 1 : 0.5} stroke="white" strokeWidth="2" />
          ))}
          <path d={avgPath} fill="none" className="stroke-(--chart-line)" strokeWidth="2" strokeLinejoin="round" />
          {a && <line x1={x(a.solvedAt)} x2={x(a.solvedAt)} y1={PAD.t} y2={H - PAD.b} className="stroke-(--chart-cursor)" />}
        </svg>

        {a && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-56 border-2 border-line bg-panel px-2 py-1.5 text-xs shadow-[2px_2px_0_0_var(--color-shadow)]"
            style={{ left: Math.min(Math.max(0, x(a.solvedAt) - 112), width - 224) }}
            aria-live="polite"
          >
            <div className="font-pixel text-[9px] text-title">{dateFmt.format(a.solvedAt)}</div>
            <div className="mt-1 truncate font-semibold">{a.key.replace("-", "")} · {a.name}</div>
            <div style={{ fontVariantNumeric: "tabular-nums" }}>
              problem <strong>{a.problemRating}</strong>
              {a.ratingAtRoll != null && <> · you were {a.ratingAtRoll}</>}
            </div>
            <div style={{ fontVariantNumeric: "tabular-nums" }}>
              5-gitgud avg <strong>{avg[active!]}</strong> · {fmtH(a.hours)} · +{a.gp} GP
            </div>
          </div>
        )}
      </div>

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink/75">
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-acm/60" /> one gitgud (problem rating)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-(--chart-line)" /> average of last 5</span>
        <span className="flex items-center gap-1"><span className="inline-block w-4 border-t-2 border-dashed border-grape" /> your CF rating then</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-4 bg-sky" /> windows compared</span>
      </p>
    </div>
  );
}
