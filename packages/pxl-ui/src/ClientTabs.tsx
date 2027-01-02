"use client";

import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { tabCountClasses, tabItemClasses } from "./Tabs";

export type ClientTabItem = {
  id: string;
  label: string;
  icon?: string;
  count?: number;
  content: ReactNode;
  tour?: string;
};

/**
 * Client-state Calm Retro tab strip matching `<LinkTabs>` 1:1.
 * Supports WAI-ARIA roving tabIndex and ArrowLeft/ArrowRight/Home/End keyboard navigation.
 * Mounts only the active panel so heavy charts/tables don't render until opened.
 */
export function ClientTabs({
  label,
  panels,
  defaultId,
  activeId,
  onChange,
  className = "",
}: {
  label: string;
  panels: readonly ClientTabItem[];
  defaultId?: string;
  activeId?: string;
  onChange?: (id: string) => void;
  className?: string;
}) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [uncontrolledActive, setUncontrolledActive] = useState(() => defaultId ?? panels[0]?.id ?? "");
  const active = activeId ?? uncontrolledActive;

  function selectTab(id: string) {
    if (activeId === undefined) setUncontrolledActive(id);
    onChange?.(id);
  }

  if (panels.length === 0) return null;
  if (panels.length === 1) return <div data-tour={panels[0]!.tour}>{panels[0]!.content}</div>;

  const currentIndex = Math.max(0, panels.findIndex((p) => p.id === active));
  const current = panels[currentIndex] ?? panels[0]!;

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % panels.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + panels.length) % panels.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = panels.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = panels[nextIdx];
    if (!target) return;
    selectTab(target.id);
    tabRefs.current[nextIdx]?.focus();
  }

  const hasPanelContent = current.content != null;

  return (
    <div className={`${hasPanelContent ? "space-y-4 " : ""}${className}`.trim()}>
      <div className="overflow-x-auto">
        <div
          className="flex min-w-max gap-1 border-b-2 border-line-soft"
          role="tablist"
          aria-label={label}
        >
          {panels.map((p, idx) => {
            const selected = p.id === current.id;
            const tabId = `${baseId}-tab-${p.id}`;
            const panelId = `${baseId}-panel-${p.id}`;
            return (
              <button
                key={p.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={tabId}
                type="button"
                role="tab"
                tabIndex={selected ? 0 : -1}
                aria-selected={selected}
                aria-controls={p.content != null ? panelId : undefined}
                data-tour={p.tour}
                onClick={() => selectTab(p.id)}
                onKeyDown={(e) => onTabKeyDown(e, idx)}
                className={tabItemClasses(selected)}
              >
                {p.icon && (
                  <span aria-hidden className="text-base leading-none">
                    {p.icon}
                  </span>
                )}
                <span>{p.label}</span>
                {p.count !== undefined && <span className={tabCountClasses(selected)}>{p.count}</span>}
              </button>
            );
          })}
        </div>
      </div>
      {hasPanelContent && (
        <div
          id={`${baseId}-panel-${current.id}`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${current.id}`}
        >
          {current.content}
        </div>
      )}
    </div>
  );
}
