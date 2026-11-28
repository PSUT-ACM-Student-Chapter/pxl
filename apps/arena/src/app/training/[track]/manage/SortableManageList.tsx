"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { Empty } from "@/components/Empty";
import { Window } from "@/components/Window";
import { reorderItems } from "../../actions";
import type { FilterOption, SortKey, SortOption } from "../../SearchSections";

export type DraggableItem = {
  id: string;
  draggable: boolean;
  text: string;
  tags?: string[];
  sortDate?: number;
  sortUpdated?: number;
  sortTitle?: string;
  node: React.ReactNode;
};

function applySort(items: DraggableItem[], sortBy: SortKey): DraggableItem[] {
  if (sortBy === "default") return items;
  return [...items].sort((a, b) => {
    if (sortBy === "date_desc") return (b.sortDate ?? 0) - (a.sortDate ?? 0);
    if (sortBy === "date_asc") return (a.sortDate ?? 0) - (b.sortDate ?? 0);
    if (sortBy === "updated_desc") return (b.sortUpdated ?? 0) - (a.sortUpdated ?? 0);
    return (a.sortTitle ?? a.text).localeCompare(b.sortTitle ?? b.text);
  });
}

/**
 * Trainer list with HTML5 drag-and-drop reordering, instant search, filter chips,
 * and sort dropdown (Manual order, Date, Last modified, Title A-Z).
 */
export function SortableManageList({
  track,
  semester,
  kind,
  title,
  empty,
  label,
  placeholder,
  filters = [],
  sortOptions = [],
  items,
}: {
  track: string;
  semester: string;
  kind: "lecture" | "resource";
  title: string;
  empty: string;
  label: string;
  placeholder: string;
  filters?: FilterOption[];
  sortOptions?: SortOption[];
  items: DraggableItem[];
}) {
  const [list, setList] = useState<DraggableItem[]>(items);
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortKey>("default");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const searchId = useId();
  const sortId = useId();

  // Keep local optimistic list in sync when server revalidates after add/edit/delete.
  useEffect(() => {
    const t = setTimeout(() => setList(items), 0);
    return () => clearTimeout(t);
  }, [items]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const filtering = words.length > 0 || activeFilter !== "all";
  const canDrag = !filtering && sortBy === "default";

  const matches = (i: DraggableItem) => {
    if (activeFilter !== "all" && !(i.tags ?? []).includes(activeFilter)) return false;
    return words.every((w) => (/^#\d+$/.test(w) ? ` ${i.text} `.includes(` ${w} `) : i.text.includes(w)));
  };

  const shown = applySort(list.filter(matches), sortBy);

  const commitOrder = (next: DraggableItem[]) => {
    setList(next);
    const draggableIds = next.filter((x) => x.draggable).map((x) => x.id);
    setStatusMsg("Saving order…");
    startTransition(async () => {
      const res = await reorderItems(track, semester, kind, draggableIds);
      setStatusMsg(res.ok ? "✓ Order saved" : res.error ?? "Could not save order");
    });
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId || !canDrag) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const fromIdx = list.findIndex((x) => x.id === dragId);
    const toIdx = list.findIndex((x) => x.id === targetId);
    setDragId(null);
    setOverId(null);
    if (fromIdx < 0 || toIdx < 0 || !list[fromIdx].draggable || !list[toIdx].draggable) return;

    const next = [...list];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    commitOrder(next);
  };

  return (
    <div className="space-y-4">
      {list.length > 0 && (
        <div className="space-y-3 border-2 border-line bg-surface p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor={searchId} className="sr-only">
              {label}
            </label>
            <input
              id={searchId}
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
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {filters.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter items">
                <button
                  type="button"
                  onClick={() => setActiveFilter("all")}
                  className={`cursor-pointer border-2 border-line px-2.5 py-0.5 text-xs font-semibold ${
                    activeFilter === "all" ? "bg-navy text-paper" : "bg-surface hover:bg-beige"
                  }`}
                >
                  All ({list.length})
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
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2 text-xs text-ink/70">
              {canDrag ? (
                <span>⋮⋮ Drag rows (or use ↑/↓) to reorder</span>
              ) : (
                <span>Clear search &amp; set Sort to Manual to drag-reorder</span>
              )}
              {(pending || statusMsg) && (
                <span className="border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                  {pending ? "SAVING…" : statusMsg}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <Window title={`${title} (${shown.length})`}>
        {list.length === 0 ? (
          <Empty>{empty}</Empty>
        ) : shown.length === 0 ? (
          <p className="py-4 text-center font-term text-xl text-ink/70">&gt; nothing matches your search or filter.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {shown.map((item) => {
              const rowDraggable = canDrag && item.draggable;
              const isDragging = dragId === item.id;
              const isOver = overId === item.id && dragId !== item.id;
              return (
                <li
                  key={item.id}
                  draggable={rowDraggable}
                  onDragStart={() => rowDraggable && setDragId(item.id)}
                  onDragOver={(e) => {
                    if (!rowDraggable) return;
                    e.preventDefault();
                    if (overId !== item.id) setOverId(item.id);
                  }}
                  onDragLeave={() => {
                    if (overId === item.id) setOverId(null);
                  }}
                  onDrop={(e) => {
                    if (!rowDraggable) return;
                    e.preventDefault();
                    handleDrop(item.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                  className={`flex items-start gap-2 transition-colors ${
                    isDragging ? "opacity-45" : ""
                  } ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`}
                >
                  {rowDraggable && (
                    <span
                      title="Drag to reorder"
                      aria-hidden
                      className="mt-4 ml-1 cursor-grab select-none px-1 font-mono text-base text-ink/45 hover:text-ink active:cursor-grabbing"
                    >
                      ⋮⋮
                    </span>
                  )}
                  <div className="min-w-0 flex-1">{item.node}</div>
                </li>
              );
            })}
          </ul>
        )}
      </Window>
    </div>
  );
}
