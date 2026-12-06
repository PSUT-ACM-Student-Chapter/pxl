import Link from "next/link";
import { pageTokens } from "@/lib/pagination";

/**
 * Server-Component-compatible pagination bar using Next.js `<Link>`.
 * Visual twin of `<Pagination />` so client and server lists feel identical.
 */
export function PaginationLinks({
  page,
  total,
  pageSize,
  hrefFor,
  itemLabel = "items",
  rangeLabel,
  className = "",
}: {
  page: number;
  total: number;
  pageSize: number;
  hrefFor: (page: number) => string;
  itemLabel?: string;
  rangeLabel?: string;
  className?: string;
}) {
  const size = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const totalPages = Math.max(1, Math.ceil(total / size));
  if (total === 0 || totalPages <= 1) return null;

  const safePage = Number.isFinite(page) ? Math.min(Math.max(1, Math.floor(page)), totalPages) : 1;
  const start = (safePage - 1) * size + 1;
  const end = Math.min(total, safePage * size);
  const tokens = pageTokens(safePage, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className={`mt-4 flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-3 ${className}`}
    >
      <span className="font-term text-base text-ink/75">
        {rangeLabel ?? (
          <>
            Showing <strong className="text-title">{start}–{end}</strong> of{" "}
            <strong className="text-title">{total}</strong> {itemLabel}
          </>
        )}
      </span>

      <div className="flex items-center gap-1">
        {safePage > 1 ? (
          <Link
            href={hrefFor(safePage - 1)}
            aria-label="Previous page"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title transition-colors hover:bg-sky/50"
          >
            ◀ PREV
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title opacity-40"
          >
            ◀ PREV
          </span>
        )}

        <span className="px-2 font-term text-base text-ink/80 sm:hidden">
          {safePage} / {totalPages}
        </span>

        <div className="hidden items-center gap-1 sm:flex">
          {tokens.map((tok, i) =>
            tok === "ellipsis" ? (
              <span key={`e-${i}`} className="px-1.5 font-term text-base text-ink/50" aria-hidden>
                …
              </span>
            ) : tok === safePage ? (
              <span
                key={tok}
                aria-current="page"
                className="inline-flex min-h-8 min-w-8 items-center justify-center border-2 border-line bg-acm px-2 py-1 font-pixel text-[8px] text-white"
              >
                {tok}
              </span>
            ) : (
              <Link
                key={tok}
                href={hrefFor(tok)}
                className="inline-flex min-h-8 min-w-8 items-center justify-center border-2 border-line bg-surface px-2 py-1 font-pixel text-[8px] text-title transition-colors hover:bg-sky/50"
              >
                {tok}
              </Link>
            ),
          )}
        </div>

        {safePage < totalPages ? (
          <Link
            href={hrefFor(safePage + 1)}
            aria-label="Next page"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title transition-colors hover:bg-sky/50"
          >
            NEXT ▶
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="inline-flex min-h-8 items-center justify-center border-2 border-line bg-surface px-2.5 py-1 font-pixel text-[8px] text-title opacity-40"
          >
            NEXT ▶
          </span>
        )}
      </div>
    </nav>
  );
}
