"use client";

import { useState, type ReactNode } from "react";

/**
 * Lazily mounts the Hub fallback tabs only once a `strict_ide` contestant
 * explicitly expands the `<details>` disclosure — avoids background polling,
 * countdown ticks, and duplicate audio/title alerts while collapsed.
 */
export function CollapsibleHubFallback({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <details
      className="border border-line/30 bg-panel/40 px-4 py-3"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-mono text-xs font-bold uppercase text-ink/75 select-none">
        Open Hub Fallback (Problems, Scoreboard, Submissions &amp; Clarifications)
      </summary>
      {open && <div className="mt-4">{children}</div>}
    </details>
  );
}
