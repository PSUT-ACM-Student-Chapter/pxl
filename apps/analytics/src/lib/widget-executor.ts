import "server-only";
import {
  compileDatasetQuery,
  joinDualSeries,
  pivotSeriesRows,
  resolveFunnelSteps,
  type DateRangeId,
  type GlobalDashboardFilters,
  type VizType,
  type WidgetQuerySpec,
} from "./datasets";
import { DEFAULT_DASHBOARD_MAX_CONCURRENCY, runWithConcurrencyLimit } from "./query-cache";
import { runAnalyticsQuery, type AnalyticsQueryActor } from "./query-runner";

export type WidgetInput = {
  id: string;
  title: string;
  vizType: VizType;
  querySpec: WidgetQuerySpec;
};

export type KpiSummary = {
  total: number;
  deltaPct: number | null;
  sparkline: number[];
  metricLabel: string;
};

export type FunnelStepDatum = {
  step: string;
  users: number;
  pctOfFirst: number;
  pctOfPrev: number;
};

export type WidgetExecutionResult =
  | {
      widgetId: string;
      ok: true;
      sourceLabel: string;
      columns: string[];
      rows: unknown[][];
      xColumn: string;
      yColumns: string[];
      truncated: boolean;
      cached: boolean;
      cachedAt: number;
      durationMs: number;
      kpi?: KpiSummary;
      funnel?: FunnelStepDatum[];
    }
  | {
      widgetId: string;
      ok: false;
      sourceLabel: string;
      error: string;
      durationMs: number;
    };

function toNum(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function buildKpiSummary(columns: string[], rows: unknown[][], yColumn: string): KpiSummary {
  const yIdx = Math.max(0, columns.indexOf(yColumn));
  const series = rows.map((r) => toNum(r[yIdx]));
  const total = series.reduce((acc, v) => acc + v, 0);

  let deltaPct: number | null = null;
  if (series.length >= 4) {
    const mid = Math.floor(series.length / 2);
    // Compare equal-sized windows so odd-length ranges (e.g. 7d) don't inflate delta by +33%.
    const firstHalf = series.slice(0, mid).reduce((a, b) => a + b, 0);
    const secondHalf = series.slice(series.length - mid).reduce((a, b) => a + b, 0);
    if (firstHalf > 0) {
      deltaPct = Math.round(((secondHalf - firstHalf) / firstHalf) * 1000) / 10;
    }
  }

  return {
    total: Math.round(total * 100) / 100,
    deltaPct,
    sparkline: series.slice(-30),
    metricLabel: yColumn.replace(/_/g, " "),
  };
}

/**
 * Build monotonic ordered funnel steps from the single-row HogQL result (`step_0`, `step_1`, ...).
 */
function buildOrderedFunnelSteps(
  columns: string[],
  rows: unknown[][],
  orderedSteps: readonly string[],
): { funnel: FunnelStepDatum[]; tableColumns: string[]; tableRows: unknown[][] } {
  const firstRow = rows[0] ?? [];
  const counts = orderedSteps.map((_, idx) => {
    const colIdx = columns.indexOf(`step_${idx}`);
    return colIdx >= 0 ? Math.max(0, toNum(firstRow[colIdx])) : 0;
  });

  const firstCount = counts[0] ?? 0;
  const funnel: FunnelStepDatum[] = orderedSteps.map((step, idx) => {
    const users = counts[idx] ?? 0;
    const prevCount = idx === 0 ? users : (counts[idx - 1] ?? 0);
    return {
      step,
      users,
      pctOfFirst: firstCount > 0 ? Math.min(100, Math.round((users / firstCount) * 1000) / 10) : 0,
      pctOfPrev: idx === 0 ? 100 : prevCount > 0 ? Math.min(100, Math.round((users / prevCount) * 1000) / 10) : 0,
    };
  });

  return {
    funnel,
    tableColumns: ["step", "users", "pct_of_start", "pct_of_prev"],
    tableRows: funnel.map((f) => [f.step, f.users, `${f.pctOfFirst}%`, `${f.pctOfPrev}%`]),
  };
}

/** Execute a single dashboard widget (single dataset, dual-source join, or raw query). */
export async function executeWidget(
  widget: WidgetInput,
  opts: {
    range: DateRangeId;
    filters: GlobalDashboardFilters;
    actor: AnalyticsQueryActor;
    bypassCache?: boolean;
    source?: "builder" | "digest";
    allowRawSql?: boolean;
  },
): Promise<WidgetExecutionResult> {
  const source = opts.source ?? "builder";
  const spec = widget.querySpec;

  if (spec.kind === "dual_join") {
    const leftCompiled = compileDatasetQuery(spec.left, opts.range, opts.filters);
    const rightCompiled = compileDatasetQuery(spec.right, opts.range, opts.filters);

    // Both legs share the process-wide upstream semaphore inside runAnalyticsQuery.
    const [leftRes, rightRes] = await Promise.all([
      runAnalyticsQuery({
        engine: leftCompiled.engine,
        query: leftCompiled.query,
        hogqlValues: leftCompiled.hogqlValues,
        pgParams: leftCompiled.pgParams,
        maxRows: leftCompiled.maxRows,
        source,
        actor: opts.actor,
        bypassCache: opts.bypassCache,
      }),
      runAnalyticsQuery({
        engine: rightCompiled.engine,
        query: rightCompiled.query,
        hogqlValues: rightCompiled.hogqlValues,
        pgParams: rightCompiled.pgParams,
        maxRows: rightCompiled.maxRows,
        source,
        actor: opts.actor,
        bypassCache: opts.bypassCache,
      }),
    ]);

    const combinedSource = `${leftCompiled.sourceLabel} + ${rightCompiled.sourceLabel}`;
    if (!leftRes.ok || !rightRes.ok) {
      const failures: string[] = [];
      if (!leftRes.ok) failures.push(`${leftCompiled.sourceLabel}: ${leftRes.error}`);
      if (!rightRes.ok) failures.push(`${rightCompiled.sourceLabel}: ${rightRes.error}`);
      return {
        widgetId: widget.id,
        ok: false,
        sourceLabel: combinedSource,
        error: failures.join(" · "),
        durationMs: leftRes.durationMs + rightRes.durationMs,
      };
    }

    const joined = joinDualSeries({
      leftColumns: leftRes.columns,
      leftRows: leftRes.rows,
      leftXCol: leftCompiled.xColumn,
      leftYCol: leftCompiled.yColumns[0] ?? "value",
      leftLabel: spec.leftLabel,
      rightColumns: rightRes.columns,
      rightRows: rightRes.rows,
      rightXCol: rightCompiled.xColumn,
      rightYCol: rightCompiled.yColumns[0] ?? "value",
      rightLabel: spec.rightLabel,
      joinKey: spec.joinKey,
    });

    return {
      widgetId: widget.id,
      ok: true,
      sourceLabel: combinedSource,
      columns: joined.columns,
      rows: joined.rows,
      xColumn: joined.xColumn,
      yColumns: [...joined.yColumns],
      truncated: Boolean(leftRes.truncated || rightRes.truncated),
      cached: Boolean(leftRes.cached && rightRes.cached),
      cachedAt: Math.min(leftRes.cachedAt, rightRes.cachedAt),
      durationMs: leftRes.durationMs + rightRes.durationMs,
    };
  }

  if (spec.kind === "raw") {
    const sourceLabel =
      spec.engine === "hogql"
        ? "PostHog HogQL"
        : spec.engine === "postgres_arena"
          ? "Arena DB"
          : spec.engine === "postgres_reviews"
            ? "Reviews DB"
            : "IDE DB";

    if (opts.allowRawSql === false) {
      return {
        widgetId: widget.id,
        ok: false,
        sourceLabel,
        error: "Custom SQL widgets are currently disabled by chapter policy.",
        durationMs: 0,
      };
    }

    const res = await runAnalyticsQuery({
      engine: spec.engine,
      query: spec.query,
      // Raw SQL widgets always audit via "lab" source so every execution is logged.
      source: source === "digest" ? "digest" : "lab",
      actor: opts.actor,
      bypassCache: opts.bypassCache,
    });

    if (!res.ok) {
      return {
        widgetId: widget.id,
        ok: false,
        sourceLabel,
        error: res.error,
        durationMs: res.durationMs,
      };
    }

    const xColumn = spec.xColumn && res.columns.includes(spec.xColumn) ? spec.xColumn : (res.columns[0] ?? "col_1");
    const yColumns =
      spec.yColumns && spec.yColumns.length > 0
        ? spec.yColumns.filter((c) => res.columns.includes(c))
        : res.columns.filter((c) => c !== xColumn).slice(0, 4);

    return {
      widgetId: widget.id,
      ok: true,
      sourceLabel,
      columns: res.columns,
      rows: res.rows,
      xColumn,
      yColumns,
      truncated: res.truncated,
      cached: res.cached,
      cachedAt: res.cachedAt,
      durationMs: res.durationMs,
      ...(widget.vizType === "kpi" && yColumns[0]
        ? { kpi: buildKpiSummary(res.columns, res.rows, yColumns[0]) }
        : {}),
    };
  }

  const compiled = compileDatasetQuery(spec, opts.range, opts.filters);
  const res = await runAnalyticsQuery({
    engine: compiled.engine,
    query: compiled.query,
    hogqlValues: compiled.hogqlValues,
    pgParams: compiled.pgParams,
    maxRows: compiled.maxRows,
    source,
    actor: opts.actor,
    bypassCache: opts.bypassCache,
  });

  if (!res.ok) {
    return {
      widgetId: widget.id,
      ok: false,
      sourceLabel: compiled.sourceLabel,
      error: res.error,
      durationMs: res.durationMs,
    };
  }

  let columns = res.columns;
  let rows = res.rows;
  let yColumns = compiled.yColumns;
  let funnel: FunnelStepDatum[] | undefined;

  if (compiled.pivotColumn && compiled.valueColumn && widget.vizType === "stacked_bar") {
    const pivoted = pivotSeriesRows(columns, rows, compiled.xColumn, compiled.pivotColumn, compiled.valueColumn);
    columns = pivoted.columns;
    rows = pivoted.rows;
    yColumns = pivoted.yColumns;
  }

  if (spec.datasetId === "ph_funnel") {
    const orderedSteps = resolveFunnelSteps(spec.funnelSteps);
    const built = buildOrderedFunnelSteps(columns, rows, orderedSteps);
    funnel = built.funnel;
    columns = built.tableColumns;
    rows = built.tableRows;
    yColumns = ["users"];
  }

  return {
    widgetId: widget.id,
    ok: true,
    sourceLabel: compiled.sourceLabel,
    columns,
    rows,
    xColumn: compiled.xColumn,
    yColumns,
    truncated: res.truncated,
    cached: res.cached,
    cachedAt: res.cachedAt,
    durationMs: res.durationMs,
    ...(widget.vizType === "kpi" && yColumns[0]
      ? { kpi: buildKpiSummary(columns, rows, yColumns[0]) }
      : {}),
    ...(funnel ? { funnel } : {}),
  };
}

/** Execute all widgets on a dashboard with bounded concurrency (max 3 simultaneous widgets). */
export async function executeDashboardWidgets(
  widgets: readonly WidgetInput[],
  opts: {
    range: DateRangeId;
    filters: GlobalDashboardFilters;
    actor: AnalyticsQueryActor;
    bypassCache?: boolean;
    source?: "builder" | "digest";
    allowRawSql?: boolean;
  },
): Promise<WidgetExecutionResult[]> {
  return runWithConcurrencyLimit(
    widgets.map((w) => () => executeWidget(w, opts)),
    DEFAULT_DASHBOARD_MAX_CONCURRENCY,
  );
}
