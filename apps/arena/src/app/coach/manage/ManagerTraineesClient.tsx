"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Handle } from "@/components/Handle";
import { Pagination } from "@/components/Pagination";
import { ButtonLink } from "@/components/ui";
import { sortTrainees, type TRAINEE_SORTS, traineeFlags, type TraineeRow } from "@/lib/coach-stats";
import { paginate } from "@/lib/pagination";
import { rankInk } from "@/lib/scoring";

export type ManagerTraineeItem = TraineeRow & {
  id: string;
  traineeRating: number | null;
  coachRating: number | null;
};

type SortKey = (typeof TRAINEE_SORTS)[number];
type Filter = "all" | "flagged" | "overdue" | "inactive" | "fails" | "noblock";

const COLUMNS: { sort: SortKey; label: string; numeric?: boolean; up?: boolean }[] = [
  { sort: "trainee", label: "TRAINEE", up: true },
  { sort: "coach", label: "COACH", up: true },
  { sort: "last", label: "LAST SOLVE", numeric: true },
  { sort: "solves", label: "SOLVES 14D", numeric: true, up: true },
  { sort: "overdue", label: "OVERDUE", numeric: true },
  { sort: "fails", label: "RULE FAILS 30D", numeric: true },
  { sort: "block", label: "BLOCK", numeric: true, up: true },
];

const pill = (active: boolean) =>
  `border-2 border-line px-2.5 py-1 font-pixel text-[8px] leading-relaxed cursor-pointer transition-colors ${
    active ? "bg-navy text-paper" : "bg-surface text-ink hover:bg-sky/50"
  }`;

function hasAnyFlag(r: ManagerTraineeItem) {
  const f = traineeFlags(r);
  return f.last || f.solves || f.overdue || f.fails;
}

/**
 * Searchable, filterable, sortable table of every active coaching pair for
 * admins and training managers.
 */
export function ManagerTraineesClient({
  rows,
  initialSort,
}: {
  rows: ManagerTraineeItem[];
  initialSort: string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [coachFilter, setCoachFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<string>(initialSort);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const coaches = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.coach) set.add(r.coach);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const counts = useMemo(() => {
    let flagged = 0;
    let overdue = 0;
    let inactive = 0;
    let fails = 0;
    let noblock = 0;
    for (const r of rows) {
      const f = traineeFlags(r);
      if (f.last || f.solves || f.overdue || f.fails) flagged++;
      if (f.overdue) overdue++;
      if (f.last) inactive++;
      if (f.fails) fails++;
      if (!r.block) noblock++;
    }
    return { all: rows.length, flagged, overdue, inactive, fails, noblock };
  }, [rows]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      const f = traineeFlags(r);
      if (filter === "flagged" && !hasAnyFlag(r)) return false;
      if (filter === "overdue" && !f.overdue) return false;
      if (filter === "inactive" && !f.last) return false;
      if (filter === "fails" && !f.fails) return false;
      if (filter === "noblock" && r.block) return false;
      if (coachFilter !== "all" && r.coach !== coachFilter) return false;
      if (q && !`${r.trainee ?? ""} ${r.coach ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return sortTrainees(filtered, sort);
  }, [rows, filter, coachFilter, query, sort]);

  if (rows.length === 0) {
    return <p className="font-term text-xl text-ink/70">&gt; nobody is paired yet.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter trainees">
          <button type="button" onClick={() => { setFilter("all"); setPage(1); }} className={pill(filter === "all")}>
            ALL ({counts.all})
          </button>
          <button type="button" onClick={() => { setFilter("flagged"); setPage(1); }} className={pill(filter === "flagged")}>
            🚩 FLAGGED ({counts.flagged})
          </button>
          <button type="button" onClick={() => { setFilter("overdue"); setPage(1); }} className={pill(filter === "overdue")}>
            OVERDUE ({counts.overdue})
          </button>
          <button type="button" onClick={() => { setFilter("inactive"); setPage(1); }} className={pill(filter === "inactive")}>
            INACTIVE ({counts.inactive})
          </button>
          <button type="button" onClick={() => { setFilter("fails"); setPage(1); }} className={pill(filter === "fails")}>
            RULE FAILS ({counts.fails})
          </button>
          <button type="button" onClick={() => { setFilter("noblock"); setPage(1); }} className={pill(filter === "noblock")}>
            NO BLOCK ({counts.noblock})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            placeholder="Search trainee or coach…"
            aria-label="Search trainee or coach handle"
            className="field min-w-44 flex-1 py-1 text-sm sm:w-52 sm:flex-none"
          />
          <select
            value={coachFilter}
            onChange={(e) => { setCoachFilter(e.target.value); setPage(1); }}
            aria-label="Filter by coach"
            className="field w-auto py-1 text-sm"
          >
            <option value="all">All coaches ({coaches.length})</option>
            {coaches.map((c) => (
              <option key={c} value={c}>
                Coach: {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; no pairs match those filters.</p>
      ) : (() => {
        const paged = paginate(shown, page, pageSize);
        return (
          <>
            <div className="overflow-x-auto border-2 border-line bg-surface">
              <table className="w-full min-w-[48rem] border-collapse text-sm">
                <thead>
                  <tr className="border-b-2 border-line bg-panel text-left font-pixel text-[8px] text-ink/75">
                    {COLUMNS.map((c) => (
                      <th
                        key={c.sort}
                        aria-sort={sort === c.sort ? (c.up ? "ascending" : "descending") : undefined}
                        className={`whitespace-nowrap px-2.5 py-2.5 align-middle ${c.numeric ? "text-right" : ""}`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSort(sort === c.sort ? "" : c.sort);
                            setPage(1);
                          }}
                          title={sort === c.sort ? "Click to reset to default red-flags sort" : `Sort by ${c.label.toLowerCase()}`}
                          className={`cursor-pointer whitespace-nowrap hover:underline ${sort === c.sort ? "text-ink" : ""}`}
                        >
                          {c.label}
                          {sort === c.sort ? (c.up ? " ▲" : " ▼") : ""}
                        </button>
                      </th>
                    ))}
                    <th className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">OPEN</th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-ink/10">
                  {paged.items.map((r) => {
                    const flags = traineeFlags(r);
                    const cell = (flag: boolean, text: string) => (
                      <td className={`whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums ${flag ? "bg-signal/10 text-signal font-bold" : ""}`}>
                        {text}
                        {flag && <span className="sr-only"> (red flag)</span>}
                      </td>
                    );
                    return (
                      <tr key={r.id} className="hover:bg-sky/20">
                        <td className="whitespace-nowrap px-2.5 py-2.5 align-middle">
                          {r.trainee ? (
                            <Link
                              href={`/coach/${encodeURIComponent(r.trainee)}`}
                              className="font-semibold hover:underline"
                              style={{ color: rankInk(r.traineeRating ?? 0) }}
                            >
                              {r.trainee}
                            </Link>
                          ) : (
                            "no handle"
                          )}
                          {r.traineeRating != null && <span className="ml-1.5 text-xs tabular-nums text-ink/60">{r.traineeRating}</span>}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 align-middle">
                          {r.coach ? <Handle handle={r.coach} rating={r.coachRating} /> : "deleted member"}
                        </td>
                        {cell(flags.last, r.daysSince === null ? "never" : `${r.daysSince}d ago`)}
                        {cell(flags.solves, String(r.solves14))}
                        {cell(flags.overdue, String(r.overdue))}
                        {cell(flags.fails, String(r.fails))}
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle font-term text-lg tabular-nums">
                          {r.block ? (
                            <span title={r.block.count && r.block.count > 1 ? `${r.block.count} active blocks` : undefined}>
                              {r.block.done}/{r.block.total}
                              {r.block.count && r.block.count > 1 && (
                                <span className="ml-1 font-mono text-[10px] text-ink/65">({r.block.count})</span>
                              )}
                            </span>
                          ) : (
                            <span className="text-ink/50">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">
                          {r.trainee && (
                            <ButtonLink href={`/coach/${encodeURIComponent(r.trainee)}?tab=plan`} variant="secondary" size="sm">
                              Plan ▶
                            </ButtonLink>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={paged.page}
              total={paged.total}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(sz) => {
                setPageSize(sz);
                setPage(1);
              }}
              pageSizeOptions={[20, 50, 100]}
              itemLabel="trainees"
            />
          </>
        );
      })()}
    </div>
  );
}
