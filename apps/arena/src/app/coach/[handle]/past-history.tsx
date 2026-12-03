"use client";

import { type ReactNode, useState } from "react";
import { Window } from "@/components/Window";

export type PastHistoryItem = {
  id: string;
  coachLabel: ReactNode;
  period: string;
  summary: string;
  hasContent: boolean;
  body: ReactNode;
};

const PAGE_SIZE = 2;

/**
 * Compact, collapsed-by-default Past Coaches panel on PROGRESS.
 * Shows the last 2 coaching periods first with a Load More button, and each
 * period expands on demand instead of taking up full windows when empty.
 */
export function PastCoachesHistory({
  items,
  defaultOpen = false,
}: {
  items: PastHistoryItem[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [visible, setVisible] = useState(PAGE_SIZE);

  if (items.length === 0) {
    return (
      <Window title="PAST_COACHES.LOG">
        <p className="font-term text-xl text-ink/70">&gt; no past coaches yet.</p>
      </Window>
    );
  }

  const shown = items.slice(0, visible);
  const remaining = items.length - shown.length;

  return (
    <Window
      title={`PAST_COACHES (${items.length})`}
      barRight={
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="chip text-xs"
        >
          {open ? "▲ COLLAPSE" : "▼ EXPAND"}
        </button>
      }
    >
      {!open ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-ink/75">
            {items.length} past coaching {items.length === 1 ? "period" : "periods"} archived. Most recent:{" "}
            <span className="font-semibold text-ink">{items[0].coachLabel}</span> ({items[0].period}).
          </p>
          <button type="button" onClick={() => setOpen(true)} className="chip">
            ▼ SHOW PAST COACHES ({Math.min(PAGE_SIZE, items.length)}/{items.length})
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {shown.map((item) => (
            <details key={item.id} className="border-2 border-line bg-surface">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm hover:bg-panel/60">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-semibold text-ink">{item.coachLabel}</span>
                  <span className="text-xs text-ink/70">{item.period}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-term text-base text-ink/75">{item.summary}</span>
                  <span className="chip text-xs">DETAILS ▾</span>
                </span>
              </summary>
              <div className="space-y-4 border-t-2 border-ink/15 p-3">
                {item.hasContent ? (
                  item.body
                ) : (
                  <p className="font-term text-xl text-ink/70">&gt; nothing was recorded during this period.</p>
                )}
              </div>
            </details>
          ))}

          {remaining > 0 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisible((n) => n + PAGE_SIZE)}
                className="chip"
              >
                LOAD MORE ({remaining} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </Window>
  );
}
