"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { rankColor, rankInk } from "@/lib/scoring";

export type TickerSolve = {
  handle: string;
  problemKey: string;
  problemName: string;
  problemRating: number | null;
  points: number;
  solvedAt: number;
  url: string;
};

export type TickerUnlock = {
  handle: string;
  label: string;
  at: number;
};

type Filter = "all" | "hard" | "badges";

function ago(at: number, now: number) {
  const m = Math.round((now - at) / 60_000);
  if (m < 2) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

/**
 * Theme-aware homepage activity feed of recent PSUT solves and badge unlocks,
 * with quick filters (All / Hard 1600+ / Badges) and compact expand/collapse.
 */
export function Ticker({
  items,
  unlocks = [],
  now,
  initialVisible = 8,
}: {
  items: TickerSolve[];
  unlocks?: TickerUnlock[];
  now: number;
  initialVisible?: number;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState(false);

  const merged = useMemo(() => {
    const all = [
      ...items.map((s) => ({ kind: "solve" as const, at: s.solvedAt, s })),
      ...unlocks.map((u) => ({ kind: "unlock" as const, at: u.at, u })),
    ].sort((a, b) => b.at - a.at);

    return all.filter((m) => {
      if (filter === "hard") return m.kind === "solve" && (m.s.problemRating ?? 0) >= 1600;
      if (filter === "badges") return m.kind === "unlock";
      return true;
    });
  }, [items, unlocks, filter]);

  const hardCount = useMemo(() => items.filter((s) => (s.problemRating ?? 0) >= 1600).length, [items]);
  const shown = expanded ? merged : merged.slice(0, initialVisible);
  const activeSolvers = useMemo(() => new Set(items.map((i) => i.handle)).size, [items]);

  return (
    <div className="space-y-3">
      {/* Header strip + filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink/10 pb-2.5">
        <p className="font-term text-lg text-ink/80">
          &gt; <strong className="text-title">{activeSolvers}</strong> active solver{activeSolvers === 1 ? "" : "s"} in recent activity
        </p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter homepage activity feed">
          <button type="button" onClick={() => setFilter("all")} className={filter === "all" ? "btn !py-1 !text-[9px]" : "chip"}>
            ALL ({items.length + unlocks.length})
          </button>
          <button type="button" onClick={() => setFilter("hard")} className={filter === "hard" ? "btn !py-1 !text-[9px]" : "chip"}>
            🔥 1600+ ({hardCount})
          </button>
          {unlocks.length > 0 && (
            <button type="button" onClick={() => setFilter("badges")} className={filter === "badges" ? "btn !py-1 !text-[9px]" : "chip"}>
              🏆 BADGES ({unlocks.length})
            </button>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="font-term text-xl text-ink/70">&gt; nothing in this filter yet.</p>
      ) : (
        <ul className="divide-y divide-ink/10">
          {shown.map((m) =>
            m.kind === "unlock" ? (
              <li key={`u-${m.u.handle}-${m.u.label}-${m.at}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-2 text-sm">
                <span className="shrink-0 rounded-[3px] border border-amber/80 bg-amber/20 px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                  🏆 BADGE
                </span>
                <Link href={`/u/${encodeURIComponent(m.u.handle)}`} className="font-semibold text-title hover:underline">
                  {m.u.handle}
                </Link>
                <span className="text-ink/75">unlocked</span>
                <span className="min-w-0 flex-1 truncate font-semibold text-acm-dark">{m.u.label}</span>
                <span className="shrink-0 font-term text-base text-ink/65">{ago(m.at, now)}</span>
              </li>
            ) : (
              <li key={`s-${m.s.handle}-${m.s.problemKey}-${m.at}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-2 text-sm">
                <span
                  className="inline-flex w-13 shrink-0 items-center justify-center rounded-[3px] border border-line/40 px-1.5 py-0.5 font-term text-sm font-semibold"
                  style={{
                    color: m.s.problemRating ? rankInk(m.s.problemRating) : undefined,
                    borderColor: m.s.problemRating ? rankColor(m.s.problemRating) : undefined,
                  }}
                >
                  {m.s.problemRating ?? "?"}
                </span>
                <Link href={`/u/${encodeURIComponent(m.s.handle)}`} className="w-28 shrink-0 truncate font-semibold text-title hover:underline">
                  {m.s.handle}
                </Link>
                <a
                  href={m.s.url}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 truncate text-ink/90 hover:underline"
                >
                  <strong className="text-title">{m.s.problemKey.replace("-", "")}</strong> · {m.s.problemName}
                </a>
                {(m.s.problemRating ?? 0) >= 1800 && (
                  <span className="shrink-0 text-xs" title="Hard solve (1800+)">
                    🔥
                  </span>
                )}
                {m.s.points > 0 && (
                  <span className="shrink-0 rounded-[3px] border border-phosphor/60 bg-phosphor/10 px-1.5 py-0.5 font-pixel text-[8px] text-acm-dark">
                    +{m.s.points} GP
                  </span>
                )}
                <span className="w-16 shrink-0 text-right font-term text-base text-ink/65">{ago(m.at, now)}</span>
              </li>
            ),
          )}
        </ul>
      )}

      {merged.length > initialVisible && (
        <div className="flex justify-center pt-1">
          <button type="button" onClick={() => setExpanded((e) => !e)} className="chip">
            {expanded ? "SHOW LESS ▲" : `SHOW ALL ${merged.length} ▼`}
          </button>
        </div>
      )}
    </div>
  );
}
