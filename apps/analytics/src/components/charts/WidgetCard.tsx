"use client";

import { useState } from "react";
import type { VizType } from "@/lib/datasets";
import type { WidgetExecutionResult } from "@/lib/widget-executor";
import { CalmChart } from "./CalmChart";
import { CsvExportButton } from "./CsvExportButton";
import { DataTable } from "./DataTable";
import { FunnelChart } from "./FunnelChart";
import { KpiCard } from "./KpiCard";

export function WidgetCard({
  title,
  subtitle,
  vizType,
  span,
  result,
  loading,
  editable,
  canMoveUp,
  canMoveDown,
  onEdit,
  onDelete,
  onMove,
}: {
  title: string;
  subtitle?: string;
  vizType: VizType;
  span: 1 | 2;
  result?: WidgetExecutionResult;
  loading?: boolean;
  editable?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onEdit?: () => void;
  onDelete?: () => Promise<void> | void;
  onMove?: (dir: "up" | "down") => void;
}) {
  const [showTable, setShowTable] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  const isTableMode = showTable || vizType === "table";

  const handleConfirmDelete = async () => {
    if (!onDelete) return;
    setRemoving(true);
    try {
      await onDelete();
    } finally {
      setRemoving(false);
      setConfirmRemove(false);
    }
  };

  return (
    <article
      className={`surface-card flex min-w-0 flex-col p-4 sm:p-5 ${
        span === 2 ? "lg:col-span-2" : "lg:col-span-1"
      }`}
    >
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line-soft pb-3">
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-sm font-bold text-title sm:text-base">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-ink/70">{subtitle}</p>}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          {result?.ok && vizType !== "table" && (
            <button
              type="button"
              onClick={() => setShowTable((v) => !v)}
              className="chip min-h-8 cursor-pointer text-[11px] hover:bg-subtle"
              aria-pressed={showTable}
            >
              {showTable ? "Chart" : "Table"}
            </button>
          )}
          {result?.ok && result.rows.length > 0 && (
            <CsvExportButton filename={title} columns={result.columns} rows={result.rows} />
          )}
          {editable && (
            <div className="flex flex-wrap items-center gap-1">
              {onMove && (
                <>
                  <button
                    type="button"
                    onClick={() => onMove("up")}
                    disabled={!canMoveUp}
                    className="chip min-h-8 min-w-8 cursor-pointer justify-center px-1.5 text-xs hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-35"
                    aria-label={`Move ${title} earlier`}
                    title="Move earlier"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => onMove("down")}
                    disabled={!canMoveDown}
                    className="chip min-h-8 min-w-8 cursor-pointer justify-center px-1.5 text-xs hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-35"
                    aria-label={`Move ${title} later`}
                    title="Move later"
                  >
                    ↓
                  </button>
                </>
              )}
              {onEdit && (
                <button
                  type="button"
                  onClick={onEdit}
                  className="chip min-h-8 cursor-pointer text-[11px] hover:bg-subtle"
                >
                  Edit
                </button>
              )}
              {onDelete && !confirmRemove && (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="chip min-h-8 min-w-8 cursor-pointer justify-center border-signal/70 text-xs text-title hover:bg-signal/15"
                  aria-label={`Remove ${title}`}
                  title="Remove widget"
                >
                  ×
                </button>
              )}
              {onDelete && confirmRemove && (
                <span className="inline-flex items-center gap-1 border border-signal bg-signal/10 px-1.5 py-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => void handleConfirmDelete()}
                    disabled={removing}
                    className="min-h-7 cursor-pointer bg-signal px-2 font-semibold text-white disabled:opacity-50"
                  >
                    {removing ? "…" : "Remove"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    disabled={removing}
                    className="min-h-7 cursor-pointer px-1.5 text-title hover:underline"
                  >
                    Cancel
                  </button>
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="relative mt-4 flex-1">
        {!result ? (
          <div
            className={`flex items-center justify-center text-xs text-ink/65 ${
              vizType === "kpi" ? "h-28" : "h-64 sm:h-72"
            }`}
          >
            {loading ? "Running query…" : "Waiting for data…"}
          </div>
        ) : !result.ok ? (
          <div
            role="status"
            className="border border-amber bg-amber/10 p-3.5 text-xs leading-relaxed text-ink/85"
          >
            <p className="font-semibold text-title">Source unavailable or query error</p>
            <p className="mt-1 break-words">{result.error}</p>
          </div>
        ) : isTableMode ? (
          <DataTable columns={result.columns} rows={result.rows} truncated={result.truncated} />
        ) : vizType === "kpi" && result.kpi ? (
          <KpiCard kpi={result.kpi} />
        ) : vizType === "funnel" && result.funnel ? (
          <FunnelChart steps={result.funnel} />
        ) : (
          <CalmChart
            vizType={vizType === "kpi" || vizType === "funnel" ? "bar" : vizType}
            columns={result.columns}
            rows={result.rows}
            xColumn={result.xColumn}
            yColumns={result.yColumns}
          />
        )}

        {loading && result && (
          <div
            aria-live="polite"
            className="absolute inset-0 flex items-center justify-center bg-surface/70 backdrop-blur-[1px]"
          >
            <span className="chip bg-panel px-3 py-1.5 text-xs font-semibold text-title">
              Refreshing…
            </span>
          </div>
        )}
      </div>

      {result && (
        <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2 text-[11px] text-ink/65">
          <span>{result.sourceLabel}</span>
          <span>
            {result.ok ? (result.cached ? "Cached (5m)" : `${result.durationMs}ms`) : `${result.durationMs}ms`}
          </span>
        </footer>
      )}
    </article>
  );
}
