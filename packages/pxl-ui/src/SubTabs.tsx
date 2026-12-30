"use client";

import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";

export type SubTabItem<T extends string = string> = {
  id: T;
  label: string;
  icon?: ReactNode;
  count?: number;
  badge?: ReactNode;
  tone?: "default" | "warn" | "danger";
  disabled?: boolean;
  title?: string;
};

/** Build consistent Calm Retro classes for a `<SubTabs>` item (exported for unit tests). */
export function subTabItemClasses(selected: boolean, disabled = false): string {
  const base =
    "inline-flex min-h-9 items-center gap-1.5 rounded-[2px] border px-3 py-1.5 font-mono text-xs font-semibold whitespace-nowrap transition-colors duration-100 pointer-coarse:min-h-11 motion-reduce:transition-none focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber";
  if (disabled) {
    return `${base} cursor-not-allowed border-line-soft bg-subtle/60 text-ink/45 opacity-60`;
  }
  if (selected) {
    return `${base} cursor-pointer border-acm bg-sky/55 text-title`;
  }
  return `${base} cursor-pointer border-line-soft bg-surface text-ink/75 hover:border-line/50 hover:bg-subtle hover:text-ink`;
}

export type SubTabsProps<T extends string = string> = {
  label: string;
  tabs: readonly SubTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  /** Optional prefix so tab button ids are `${tabIdPrefix}-${tab.id}` for `aria-labelledby` pairing. */
  tabIdPrefix?: string;
  /** Optional prefix so `aria-controls` links to `${panelIdPrefix}-${tab.id}`. */
  panelIdPrefix?: string;
  /** Optional right-aligned helper or action controls on the same row. */
  trailing?: ReactNode;
  className?: string;
};

/**
 * Calm Retro secondary tab strip for organizing dense admin views without crowding.
 * Implements WAI-ARIA `tablist`/`tab`, roving `tabIndex`, and ArrowLeft/ArrowRight/Home/End navigation.
 */
export function SubTabs<T extends string = string>({
  label,
  tabs,
  activeId,
  onChange,
  tabIdPrefix,
  panelIdPrefix,
  trailing,
  className = "",
}: SubTabsProps<T>) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  if (tabs.length === 0) return null;

  const matchedIdx = tabs.findIndex((t) => t.id === activeId && !t.disabled);
  const firstEnabledIdx = tabs.findIndex((t) => !t.disabled);
  const activeIdx = matchedIdx >= 0 ? matchedIdx : Math.max(0, firstEnabledIdx);
  const effectiveActiveId = tabs[activeIdx]?.id ?? tabs[0]!.id;

  function findNextEnabled(startIdx: number, step: 1 | -1): number | null {
    for (let offset = 1; offset <= tabs.length; offset++) {
      const idx = (startIdx + offset * step + tabs.length) % tabs.length;
      if (!tabs[idx]?.disabled) return idx;
    }
    return null;
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = findNextEnabled(idx, 1);
    else if (e.key === "ArrowLeft") nextIdx = findNextEnabled(idx, -1);
    else if (e.key === "Home") nextIdx = tabs.findIndex((t) => !t.disabled);
    else if (e.key === "End") {
      for (let i = tabs.length - 1; i >= 0; i--) {
        if (!tabs[i]?.disabled) {
          nextIdx = i;
          break;
        }
      }
    }
    if (nextIdx === null || nextIdx < 0) return;
    e.preventDefault();
    const target = tabs[nextIdx];
    if (!target || target.disabled) return;
    onChange(target.id);
    tabRefs.current[nextIdx]?.focus();
  }

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 border-b border-line-soft pb-2.5 ${className}`.trim()}>
      <div className="max-w-full overflow-x-auto">
        <div role="tablist" aria-label={label} className="flex min-w-max items-center gap-1.5">
          {tabs.map((tab, idx) => {
            const selected = tab.id === effectiveActiveId;
            const countToneCls =
              tab.tone === "danger"
                ? "border-signal/60 bg-signal/15 text-ink"
                : tab.tone === "warn"
                  ? "border-amber/60 bg-amber/20 text-ink"
                  : selected
                    ? "border-acm/50 bg-surface/80 text-title"
                    : "border-line-soft bg-subtle text-ink/70";
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={tabIdPrefix ? `${tabIdPrefix}-${tab.id}` : `${baseId}-subtab-${tab.id}`}
                type="button"
                role="tab"
                title={tab.title}
                disabled={tab.disabled}
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-controls={panelIdPrefix && selected ? `${panelIdPrefix}-${tab.id}` : undefined}
                onClick={() => {
                  if (!tab.disabled) onChange(tab.id);
                }}
                onKeyDown={(e) => onKeyDown(e, idx)}
                className={subTabItemClasses(selected, Boolean(tab.disabled))}
              >
                {tab.icon && <span aria-hidden>{tab.icon}</span>}
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className={`rounded-[2px] border px-1.5 text-[11px] leading-tight ${countToneCls}`}>
                    {tab.count}
                  </span>
                )}
                {tab.badge}
              </button>
            );
          })}
        </div>
      </div>
      {trailing && <div className="flex shrink-0 flex-wrap items-center gap-2">{trailing}</div>}
    </div>
  );
}
