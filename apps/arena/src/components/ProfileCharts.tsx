"use client";

import { useState } from "react";

type ChartDef = { id: string; label: string };

/**
 * Lazy-loads live Codeforces-API charts (`extreme`, `speed`) from `/api/graph/<kind>`
 * only when the user expands a section, avoiding unnecessary CF API calls on page load.
 */
export function ProfileCharts({ charts, handle }: { charts: readonly ChartDef[]; handle: string }) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const markOpen = (id: string, isOpen: boolean) => {
    if (!isOpen) return;
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };

  return (
    <div className="space-y-2">
      {charts.map((c) => (
        <details
          key={c.id}
          className="border-2 border-line bg-surface"
          onToggle={(e) => markOpen(c.id, e.currentTarget.open)}
        >
          <summary className="cursor-pointer px-3 py-1.5 font-pixel text-[9px] leading-relaxed hover:bg-beige">
            {c.label.toUpperCase()}
          </summary>
          {opened.has(c.id) && (
            <div className="border-t-2 border-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/graph/${c.id}?handle=${encodeURIComponent(handle)}`}
                alt={`${handle}: ${c.id}`}
                loading="lazy"
                width={1000}
                height={520}
                className="h-auto w-full"
              />
            </div>
          )}
        </details>
      ))}
    </div>
  );
}
