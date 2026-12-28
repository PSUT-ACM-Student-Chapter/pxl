"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { VizType } from "@/lib/datasets";

const SERIES_COLORS = [
  "var(--color-acm)",
  "var(--color-phosphor)",
  "var(--color-amber)",
  "var(--color-grape)",
  "var(--color-signal)",
  "var(--color-acm-dark)",
];

function prettyLabel(key: string): string {
  return key.replace(/_/g, " ");
}

function toChartNumber(val: unknown): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function shortAxisTick(val: unknown): string {
  const s = String(val ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(5);
  return s.length > 14 ? `${s.slice(0, 12)}…` : s;
}

function compactNumberTick(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val ?? "");
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

function renderLegendText(value: string) {
  return <span className="text-ink">{value}</span>;
}

export function CalmChart({
  vizType,
  columns,
  rows,
  xColumn,
  yColumns,
}: {
  vizType: Exclude<VizType, "kpi" | "funnel" | "table">;
  columns: string[];
  rows: unknown[][];
  xColumn: string;
  yColumns: string[];
}) {
  const data = useMemo(() => {
    const xIdx = Math.max(0, columns.indexOf(xColumn));
    const yIndices = yColumns
      .map((col) => ({ key: col, idx: columns.indexOf(col) }))
      .filter((entry) => entry.idx >= 0);

    return rows.map((row) => {
      const point: Record<string, string | number> = {
        __x: String(row[xIdx] ?? ""),
      };
      for (const entry of yIndices) {
        point[entry.key] = toChartNumber(row[entry.idx]);
      }
      return point;
    });
  }, [columns, rows, xColumn, yColumns]);

  if (data.length === 0 || yColumns.length === 0) {
    return <p className="py-10 text-center text-xs text-ink/70">No data points available for this date range.</p>;
  }

  const tooltipStyle = {
    backgroundColor: "var(--color-surface)",
    border: "2px solid var(--color-line)",
    color: "var(--color-ink)",
    fontSize: "12px",
    borderRadius: "0px",
  };
  const tooltipItemStyle = { color: "var(--color-ink)" };
  const tooltipLabelStyle = { color: "var(--color-title)", fontWeight: 600, marginBottom: "2px" };

  const axisTick = { fill: "var(--color-ink)", fontSize: 11, opacity: 0.82 };
  const axisLine = { stroke: "var(--color-line-soft)" };
  const gridStroke = "var(--color-line-soft)";

  return (
    <div className="h-64 w-full min-w-0 sm:h-72">
      <ResponsiveContainer width="100%" height="100%">
        {vizType === "line" ? (
          <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="__x" tickFormatter={shortAxisTick} tick={axisTick} axisLine={axisLine} tickLine={false} minTickGap={18} />
            <YAxis tickFormatter={compactNumberTick} tick={axisTick} axisLine={axisLine} tickLine={false} width={48} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ stroke: "var(--color-line)", strokeDasharray: "3 3" }}
            />
            {yColumns.length > 1 && <Legend formatter={renderLegendText} wrapperStyle={{ fontSize: "12px" }} />}
            {yColumns.map((col, idx) => (
              <Line
                key={col}
                type="monotone"
                dataKey={col}
                name={prettyLabel(col)}
                stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                strokeWidth={2.25}
                dot={data.length <= 24 ? { r: 3 } : false}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        ) : vizType === "area" ? (
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="__x" tickFormatter={shortAxisTick} tick={axisTick} axisLine={axisLine} tickLine={false} minTickGap={18} />
            <YAxis tickFormatter={compactNumberTick} tick={axisTick} axisLine={axisLine} tickLine={false} width={48} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ stroke: "var(--color-line)", strokeDasharray: "3 3" }}
            />
            {yColumns.length > 1 && <Legend formatter={renderLegendText} wrapperStyle={{ fontSize: "12px" }} />}
            {yColumns.map((col, idx) => (
              <Area
                key={col}
                type="monotone"
                dataKey={col}
                name={prettyLabel(col)}
                stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                fillOpacity={0.18}
                strokeWidth={2}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        ) : vizType === "dual_overlay" ? (
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="__x" tickFormatter={shortAxisTick} tick={axisTick} axisLine={axisLine} tickLine={false} minTickGap={18} />
            <YAxis yAxisId="left" tickFormatter={compactNumberTick} tick={axisTick} axisLine={axisLine} tickLine={false} width={48} />
            <YAxis yAxisId="right" orientation="right" tickFormatter={compactNumberTick} tick={axisTick} axisLine={axisLine} tickLine={false} width={48} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ fill: "var(--color-line-soft)" }}
            />
            <Legend formatter={renderLegendText} wrapperStyle={{ fontSize: "12px" }} />
            <Bar
              yAxisId="left"
              dataKey={yColumns[0]}
              name={prettyLabel(yColumns[0])}
              fill="var(--color-acm)"
              fillOpacity={0.78}
              maxBarSize={36}
              isAnimationActive={false}
            />
            {yColumns[1] && (
              <Line
                yAxisId="right"
                type="monotone"
                dataKey={yColumns[1]}
                name={prettyLabel(yColumns[1])}
                stroke="var(--color-phosphor)"
                strokeWidth={2.5}
                dot={data.length <= 24 ? { r: 3 } : false}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        ) : (
          <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="__x" tickFormatter={shortAxisTick} tick={axisTick} axisLine={axisLine} tickLine={false} minTickGap={14} />
            <YAxis tickFormatter={compactNumberTick} tick={axisTick} axisLine={axisLine} tickLine={false} width={48} />
            <Tooltip
              contentStyle={tooltipStyle}
              itemStyle={tooltipItemStyle}
              labelStyle={tooltipLabelStyle}
              cursor={{ fill: "var(--color-line-soft)" }}
            />
            {yColumns.length > 1 && <Legend formatter={renderLegendText} wrapperStyle={{ fontSize: "12px" }} />}
            {yColumns.map((col, idx) => (
              <Bar
                key={col}
                dataKey={col}
                name={prettyLabel(col)}
                stackId={vizType === "stacked_bar" ? "stack" : undefined}
                fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                maxBarSize={42}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
