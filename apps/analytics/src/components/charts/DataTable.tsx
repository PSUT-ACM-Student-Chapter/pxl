"use client";

import { useMemo, useState } from "react";

function formatCell(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "number") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(val);
  }
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export function DataTable({
  columns,
  rows,
  truncated,
  maxHeightClass = "max-h-80",
}: {
  columns: string[];
  rows: unknown[][];
  truncated?: boolean;
  maxHeightClass?: string;
}) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const activeSortCol = sortCol !== null && sortCol < columns.length ? sortCol : null;

  const sortedRows = useMemo(() => {
    if (activeSortCol === null) return rows;
    return [...rows].sort((a, b) => {
      const av = a[activeSortCol];
      const bv = b[activeSortCol];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const na = Number(av);
      const nb = Number(bv);
      const cmp =
        Number.isFinite(na) && Number.isFinite(nb)
          ? na - nb
          : String(av).localeCompare(String(bv));
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, activeSortCol, sortDir]);

  const toggleSort = (idx: number) => {
    if (activeSortCol === idx) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(idx);
      setSortDir("desc");
    }
  };

  if (columns.length === 0 || rows.length === 0) {
    return <p className="py-6 text-center text-xs text-ink/70">No rows returned for this selection.</p>;
  }

  return (
    <div className="space-y-2">
      <div className={`${maxHeightClass} overflow-auto border border-line-soft`}>
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 bg-panel text-title">
            <tr className="border-b border-line">
              {columns.map((col, idx) => {
                const ariaSort =
                  activeSortCol === idx ? (sortDir === "asc" ? "ascending" : "descending") : "none";
                return (
                  <th key={`${col}-${idx}`} scope="col" aria-sort={ariaSort} className="whitespace-nowrap p-0 font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort(idx)}
                      className="inline-flex w-full cursor-pointer items-center gap-1 px-3 py-2 text-left hover:bg-subtle/60 hover:text-acm-dark"
                    >
                      <span>{col.replace(/_/g, " ")}</span>
                      <span aria-hidden="true" className="text-[10px] opacity-65">
                        {activeSortCol === idx ? (sortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft bg-surface">
            {sortedRows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-subtle/60">
                {columns.map((_, cIdx) => (
                  <td key={cIdx} className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-ink/90">
                    {formatCell(row[cIdx])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink/65">
        <span>{rows.length.toLocaleString()} rows</span>
        {truncated && <span>Showing capped result set (narrow date filter to inspect all rows).</span>}
      </div>
    </div>
  );
}
