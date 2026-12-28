"use client";

import { formatSafeCsv } from "@/lib/datasets";

export function CsvExportButton({
  filename,
  columns,
  rows,
}: {
  filename: string;
  columns: string[];
  rows: unknown[][];
}) {
  const handleDownload = () => {
    const csv = formatSafeCsv(columns, rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const cleanName = filename.toLowerCase().replace(/[^a-z0-9-_]+/g, "-").replace(/^-|-$/g, "") || "analytics-export";
    a.download = `${cleanName}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={rows.length === 0}
      className="chip cursor-pointer text-[11px] transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
      title="Download rows as CSV"
    >
      CSV ↓
    </button>
  );
}
