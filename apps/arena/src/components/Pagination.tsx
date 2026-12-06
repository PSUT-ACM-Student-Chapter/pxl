"use client";

import { pageTokens } from "@/lib/pagination";

/**
 * Client-side pagination bar for tables, feeds, and lists.
 * Responsive: shows compact "Page X / Y" on narrow phones and full page numbers on sm+.
 */
export function Pagination({
  page,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions,
  itemLabel = "items",
  className = "",
}: {
  page: number;
  total: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
}) {
  const size = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Number.isFinite(page) ? Math.min(Math.max(1, Math.floor(page)), totalPages) : 1;
  const minOption = pageSizeOptions?.length ? Math.min(...pageSizeOptions) : size;

  if (total === 0 || (totalPages <= 1 && (!onPageSizeChange || total <= minOption))) {
    return null;
  }

  const start = (safePage - 1) * size + 1;
  const end = Math.min(total, safePage * size);
  const tokens = pageTokens(safePage, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className={`mt-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-3 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink/75">
        <span className="font-term text-base">
          Showing <strong className="text-title">{start}–{end}</strong> of{" "}
          <strong className="text-title">{total}</strong> {itemLabel}
        </span>
        {onPageSizeChange && pageSizeOptions && pageSizeOptions.length > 1 && (
          <label className="inline-flex items-center gap-1.5">
            <span className="sr-only">Items per page</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              aria-label="Items per page"
              className="field !w-auto !py-1 !text-xs"
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Previous page"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title transition-colors hover:bg-sky/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ◀ PREV
          </button>

          <span className="px-2 font-term text-base text-ink/80 sm:hidden">
            {safePage} / {totalPages}
          </span>

          <div className="hidden items-center gap-1 sm:flex">
            {tokens.map((tok, i) =>
              tok === "ellipsis" ? (
                <span key={`e-${i}`} className="px-1.5 font-term text-base text-ink/50" aria-hidden>
                  …
                </span>
              ) : (
                <button
                  key={tok}
                  type="button"
                  onClick={() => onPageChange(tok)}
                  aria-current={tok === safePage ? "page" : undefined}
                  className={`inline-flex min-h-8 min-w-8 items-center justify-center border-2 border-line px-2 py-1 font-pixel text-[8px] transition-colors ${
                    tok === safePage
                      ? "bg-acm text-white"
                      : "bg-surface text-title hover:bg-sky/50"
                  }`}
                >
                  {tok}
                </button>
              ),
            )}
          </div>

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Next page"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title transition-colors hover:bg-sky/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            NEXT ▶
          </button>
        </div>
      )}
    </nav>
  );
}
