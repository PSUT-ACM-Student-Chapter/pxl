"use client";

import type { KpiSummary } from "@/lib/widget-executor";

function formatMetric(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function KpiCard({ kpi }: { kpi: KpiSummary }) {
  const points = kpi.sparkline;
  const maxVal = points.length > 0 ? Math.max(...points, 1) : 1;
  const minVal = points.length > 0 ? Math.min(...points, 0) : 0;
  const span = Math.max(maxVal - minVal, 1);

  const width = 240;
  const height = 44;
  const polyPoints =
    points.length >= 2
      ? points
          .map((v, idx) => {
            const x = (idx / (points.length - 1)) * width;
            const y = height - ((v - minVal) / span) * (height - 8) - 4;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ")
      : "";

  const isPositive = kpi.deltaPct !== null && kpi.deltaPct >= 0;

  return (
    <div className="flex flex-col justify-between gap-3 py-1">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-3xl font-bold tracking-tight text-title sm:text-4xl">
          {formatMetric(kpi.total)}
        </p>
        {kpi.deltaPct !== null && (
          <span
            className={`chip whitespace-nowrap text-[11px] font-semibold ${
              isPositive ? "bg-phosphor/20 text-title" : "bg-signal/15 text-title"
            }`}
            title="Change between second half and first half of selected range"
          >
            {isPositive ? "▲" : "▼"} {Math.abs(kpi.deltaPct).toFixed(1)}%
          </span>
        )}
      </div>

      <p className="text-xs capitalize text-ink/70">{kpi.metricLabel}</p>

      {polyPoints ? (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-11 w-full overflow-visible"
          role="img"
          aria-label={`Trend sparkline across ${points.length} data points`}
        >
          <polyline
            fill="none"
            stroke="var(--color-acm)"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polyPoints}
          />
        </svg>
      ) : (
        <p className="text-xs text-ink/60">Not enough daily points for sparkline yet.</p>
      )}
    </div>
  );
}
