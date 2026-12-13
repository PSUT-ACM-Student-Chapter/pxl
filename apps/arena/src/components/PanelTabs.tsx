"use client";

import { type ReactNode, useState } from "react";

export type PanelTabItem = {
  id: string;
  label: string;
  content: ReactNode;
  tour?: string;
};

/**
 * Client-side pill switcher inside a <Window>, matching Arena's tablist style.
 * Only mounts the active panel so expensive/lazy views don't load until clicked.
 */
export function PanelTabs({ label, panels }: { label: string; panels: PanelTabItem[] }) {
  const [active, setActive] = useState(() => panels[0]?.id ?? "");

  if (panels.length === 0) return null;
  if (panels.length === 1) return <div data-tour={panels[0]!.tour}>{panels[0]!.content}</div>;

  const current = panels.find((p) => p.id === active) ?? panels[0]!;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={label}>
        {panels.map((p) => {
          const selected = p.id === current.id;
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-tour={p.tour}
              onClick={() => setActive(p.id)}
              className={selected ? "btn !py-1 !text-[9px]" : "chip"}
            >
              {p.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel">{current.content}</div>
    </div>
  );
}
