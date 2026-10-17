import { lectureTrend } from "@/lib/trend";

// A trainer's overall rating per lecture (oldest left) on one fixed scale for
// every row (2–5: almost every lecture average lands there; lower values sit on
// the bottom edge), so rows in the trainers table can be compared at a glance.
const W = 110;
const H = 32;
const LO = 2;
const ICON = { improving: "▲", steady: "■", dipping: "▼", new: "" } as const;

export function Sparkline({ points }: { points: { reviews: number; value: number }[] }) {
  if (points.length < 2) return <span className="text-xs text-ink/50">—</span>;
  const trend = lectureTrend(points);
  const x = (i: number) => 3 + (i / (points.length - 1)) * (W - 6);
  const y = (v: number) => 3 + ((5 - Math.max(LO, v)) / (5 - LO)) * (H - 6);
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const last = points[points.length - 1];
  const delta = trend.first != null && trend.latest != null ? trend.latest - trend.first : null;
  const summary =
    trend.verdict === "new"
      ? `${points.length} lectures, too early for a trend`
      : `${trend.verdict}: first ${trend.first!.toFixed(2)}, latest ${trend.latest!.toFixed(2)}`;

  return (
    <span className="inline-flex items-center gap-2" title={summary}>
      <svg width={W} height={H} role="img" aria-label={`Overall rating per lecture. ${summary}`} className="shrink-0">
        <line x1="0" x2={W} y1={y(4)} y2={y(4)} stroke="#13162b" strokeOpacity="0.12" strokeDasharray="2 2" />
        <path d={d} fill="none" stroke="var(--color-navy)" strokeWidth="1.5" strokeLinejoin="round" />
        <circle cx={x(points.length - 1)} cy={y(last.value)} r="3" fill="var(--color-acm)" />
      </svg>
      {trend.verdict !== "new" && (
        <span className="whitespace-nowrap font-term text-lg leading-none" style={{ fontVariantNumeric: "tabular-nums" }}>
          {ICON[trend.verdict]} {delta! >= 0 ? "+" : ""}
          {delta!.toFixed(1)}
        </span>
      )}
    </span>
  );
}
