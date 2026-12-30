"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import {
  filterQuickJumpItems,
  type QuickJumpItem,
} from "@/lib/icpc-studio-prefs";

const GROUP_ORDER: readonly QuickJumpItem["group"][] = [
  "Quick Actions",
  "Sections",
  "Live Stations",
];

export function StudioQuickJump({
  open,
  onClose,
  items,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  items: readonly QuickJumpItem[];
  onSelect: (item: QuickJumpItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const hasQuery = query.trim().length > 0;
  const filtered = useMemo(() => filterQuickJumpItems(items, query), [items, query]);

  // When searching, preserve exact relevance ranking from filterQuickJumpItems() so
  // Enter always activates the highest-scoring match (never overridden by group order).
  // When empty, group items by Quick Actions / Sections / Live Stations for easy browsing.
  const { grouped, orderedItems } = useMemo(() => {
    if (hasQuery) {
      return { grouped: null, orderedItems: filtered };
    }
    const byGroup = new Map<QuickJumpItem["group"], QuickJumpItem[]>();
    for (const item of filtered) {
      const list = byGroup.get(item.group) ?? [];
      list.push(item);
      byGroup.set(item.group, list);
    }
    const flat: QuickJumpItem[] = [];
    const groups: Array<{
      group: QuickJumpItem["group"];
      entries: Array<{ item: QuickJumpItem; visualIndex: number }>;
    }> = [];
    for (const group of GROUP_ORDER) {
      const list = byGroup.get(group);
      if (!list || list.length === 0) continue;
      const entries = list.map((item) => {
        const visualIndex = flat.length;
        flat.push(item);
        return { item, visualIndex };
      });
      groups.push({ group, entries });
    }
    return { grouped: groups, orderedItems: flat };
  }, [filtered, hasQuery]);

  const safeActiveIndex =
    orderedItems.length === 0 ? -1 : Math.min(activeIndex, orderedItems.length - 1);
  const activeItem = safeActiveIndex >= 0 ? orderedItems[safeActiveIndex] : undefined;

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || !activeItem) return;
    document
      .getElementById(`${listboxId}-opt-${activeItem.id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeItem, listboxId]);

  function handleSelect(item: QuickJumpItem) {
    onClose();
    onSelect(item);
  }

  function renderOption(item: QuickJumpItem, visualIndex: number, showGroupTag: boolean) {
    const active = visualIndex === safeActiveIndex;
    return (
      <button
        key={item.id}
        id={`${listboxId}-opt-${item.id}`}
        type="button"
        role="option"
        tabIndex={-1}
        aria-selected={active}
        onMouseEnter={() => setActiveIndex(visualIndex)}
        onClick={() => handleSelect(item)}
        className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-[2px] border px-2.5 py-2 text-left transition-colors pointer-coarse:min-h-11 ${
          active
            ? "border-acm bg-acm/15 text-title"
            : "border-transparent bg-transparent text-ink hover:bg-surface"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden className="shrink-0 text-sm">
            {item.icon}
          </span>
          <div className="min-w-0">
            <p className="truncate font-mono text-xs font-semibold text-title">
              {item.label}
            </p>
            <p className="truncate text-[11px] text-ink/65">{item.hint}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {showGroupTag && (
            <span className="rounded-[2px] border border-line-soft bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink/65">
              {item.group}
            </span>
          )}
          <span className="font-mono text-[10px] text-ink/55">
            {item.target.kind === "link" && item.target.external ? "↗" : "↵"}
          </span>
        </div>
      </button>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Quick Jump"
      icon="⌘"
      size="md"
    >
      <div className="space-y-3">
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={orderedItems.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeItem ? `${listboxId}-opt-${activeItem.id}` : undefined}
            aria-label="Jump to any studio tab, station, or action"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (orderedItems.length > 0) {
                  setActiveIndex((prev) => {
                    const cur = Math.min(prev, orderedItems.length - 1);
                    return (cur + 1) % orderedItems.length;
                  });
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (orderedItems.length > 0) {
                  setActiveIndex((prev) => {
                    const cur = Math.min(prev, orderedItems.length - 1);
                    return (cur - 1 + orderedItems.length) % orderedItems.length;
                  });
                }
              } else if (e.key === "Enter") {
                if (activeItem) {
                  e.preventDefault();
                  handleSelect(activeItem);
                }
              }
            }}
            placeholder="Type a section, station, or action (e.g. freeze, workers, polygon, walk-in)…"
            className="w-full rounded-[2px] border-2 border-control bg-panel py-2 pr-9 pl-3 font-mono text-sm text-ink placeholder:text-ink/50 focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-amber"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-[2px] px-1.5 py-0.5 font-mono text-xs text-ink/65 hover:bg-surface hover:text-title focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              ✕
            </button>
          )}
        </div>

        <div
          id={listboxId}
          role="listbox"
          aria-label="Quick Jump results"
          className="max-h-80 overflow-y-auto rounded-[2px] border border-line-soft bg-panel/50 p-1.5"
        >
          {orderedItems.length === 0 ? (
            <p className="px-3 py-6 text-center font-mono text-xs text-ink/65">
              No matching sections or actions for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : grouped ? (
            <div className="space-y-2.5">
              {grouped.map(({ group, entries }) => {
                const headingId = `${listboxId}-grp-${group.toLowerCase().replace(/\s+/g, "-")}`;
                return (
                  <div key={group} role="group" aria-labelledby={headingId} className="space-y-1">
                    <p
                      id={headingId}
                      className="px-2 pt-1 font-mono text-[10px] font-bold uppercase tracking-wider text-ink/60"
                    >
                      {group}
                    </p>
                    {entries.map(({ item, visualIndex }) => renderOption(item, visualIndex, false))}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1">
              {orderedItems.map((item, visualIndex) => renderOption(item, visualIndex, true))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink/60">
          <span>↑/↓ navigate · ↵ select · Esc close</span>
          <span>Shortcut: ⌘K / Ctrl+K</span>
        </div>
      </div>
    </Dialog>
  );
}
