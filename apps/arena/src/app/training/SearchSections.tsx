"use client";

import { useId, useState } from "react";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";

// Search + clickable filter chips + instant sort dropdown over a track's
// lectures or resources. Rows are rendered on the server; this filters and
// sorts them instantaneously in the browser.

export type SortKey = "default" | "date_desc" | "date_asc" | "updated_desc" | "title_asc";

export type SearchItem = {
  key: string;
  text: string;
  tags?: string[];
  /** Epoch ms for date sorting (lecture happensAt or createdAt). */
  sortDate?: number;
  /** Epoch ms for last-modified sorting. */
  sortUpdated?: number;
  /** Plain title for A-Z sorting. */
  sortTitle?: string;
  node: React.ReactNode;
};

type Section = { title: string; empty: string; items: SearchItem[]; layout?: "list" | "grid" };

export type FilterOption = { id: string; label: string; count?: number };
export type SortOption = { id: SortKey; label: string };

function sortItems(items: SearchItem[], sortBy: SortKey): SearchItem[] {
  if (sortBy === "default") return items;
  return [...items].sort((a, b) => {
    if (sortBy === "date_desc") return (b.sortDate ?? 0) - (a.sortDate ?? 0);
    if (sortBy === "date_asc") return (a.sortDate ?? 0) - (b.sortDate ?? 0);
    if (sortBy === "updated_desc") return (b.sortUpdated ?? 0) - (a.sortUpdated ?? 0);
    return (a.sortTitle ?? a.text).localeCompare(b.sortTitle ?? b.text);
  });
}

export function SearchSections({
  label,
  placeholder,
  filters = [],
  sortOptions = [],
  sections,
}: {
  label: string;
  placeholder: string;
  filters?: FilterOption[];
  sortOptions?: SortOption[];
  sections: Section[];
}) {
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortKey>("default");
  const id = useId();
  const sortId = useId();

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (i: SearchItem) => {
    if (activeFilter !== "all" && !(i.tags ?? []).includes(activeFilter)) return false;
    return words.every((w) => (/^#\d+$/.test(w) ? ` ${i.text} `.includes(` ${w} `) : i.text.includes(w)));
  };

  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const found = sections.reduce((n, s) => n + s.items.filter(matches).length, 0);
  const filtering = words.length > 0 || activeFilter !== "all";
  const visible = sections.filter((s) => s.items.length > 0 || !filtering);

  return (
    <div className="space-y-5">
      {total > 0 && (
        <div className="space-y-3 border-2 border-line bg-surface p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor={id} className="sr-only">
              {label}
            </label>
            <input
              id={id}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`🔍 ${placeholder}`}
              autoComplete="off"
              className="field min-w-48 flex-1"
            />
            {sortOptions.length > 0 && (
              <div className="flex items-center gap-1.5">
                <label htmlFor={sortId} className="font-pixel text-[8px] text-ink/70">
                  SORT
                </label>
                <select
                  id={sortId}
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="field w-auto py-1.5 text-xs font-semibold"
                >
                  {sortOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {(filtering || sortBy !== "default") && (
              <>
                {filtering && (
                  <span className="font-term text-lg text-ink/75" aria-live="polite">
                    {found} of {total}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setActiveFilter("all");
                    setSortBy("default");
                  }}
                  className="chip cursor-pointer"
                >
                  ✕ RESET
                </button>
              </>
            )}
          </div>

          {filters.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter items">
              <button
                type="button"
                onClick={() => setActiveFilter("all")}
                className={`cursor-pointer border-2 border-line px-2.5 py-0.5 text-xs font-semibold ${
                  activeFilter === "all" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                }`}
              >
                All ({total})
              </button>
              {filters.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFilter(activeFilter === f.id ? "all" : f.id)}
                  className={`cursor-pointer border-2 border-line px-2.5 py-0.5 text-xs font-semibold ${
                    activeFilter === f.id ? "bg-acm text-white" : "bg-surface hover:bg-beige"
                  }`}
                >
                  {f.label}
                  {f.count !== undefined ? ` (${f.count})` : ""}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {visible.map((s) => {
        const shown = sortItems(s.items.filter(matches), sortBy);
        if (filtering && !shown.length) return null;
        return (
          <Window key={s.title} title={`${s.title} (${shown.length})`}>
            {s.items.length === 0 ? (
              <Empty>{s.empty}</Empty>
            ) : s.layout === "grid" ? (
              <div className="grid gap-4 md:grid-cols-2">{shown.map((i) => <div key={i.key}>{i.node}</div>)}</div>
            ) : (
              <ul className="divide-y-2 divide-ink/10">{shown.map((i) => <li key={i.key}>{i.node}</li>)}</ul>
            )}
          </Window>
        );
      })}

      {filtering && found === 0 && (
        <div className="border-2 border-line bg-surface p-5 text-center">
          <p className="font-term text-xl text-ink/75">&gt; nothing matches your search or filter.</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setActiveFilter("all");
              setSortBy("default");
            }}
            className="btn btn-ghost mt-3"
          >
            RESET FILTERS
          </button>
        </div>
      )}
    </div>
  );
}
