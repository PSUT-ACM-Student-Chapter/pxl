"use client";

import { useState } from "react";

// LECTURES / RESOURCES / BOARD on a track's page: clean tab switcher.
// Switching is instant (no reload); URL keeps ?tab=resources or ?tab=board.

type Tab = "lectures" | "resources" | "board";

export function TrackTabs({
  initial,
  counts,
  lectures,
  resources,
  board,
}: {
  initial: Tab;
  counts: { lectures: number; resources: number; board: number };
  lectures: React.ReactNode;
  resources: React.ReactNode;
  board?: React.ReactNode;
}) {
  const [tab, setTab] = useState<Tab>(initial);
  const pick = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "lectures") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(window.history.state, "", url);
  };

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "lectures", label: `📚 LECTURES (${counts.lectures})`, show: true },
    { id: "resources", label: `🔗 RESOURCES (${counts.resources})`, show: true },
    { id: "board", label: `🏆 LEADERBOARD (${counts.board})`, show: Boolean(board) },
  ];

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Track sections" className="flex flex-wrap gap-2">
        {tabs
          .filter((t) => t.show)
          .map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={active}
                aria-controls={`panel-${t.id}`}
                onClick={() => pick(t.id)}
                className={`min-h-11 cursor-pointer border-2 border-line px-4 py-2 font-pixel text-[9px] leading-relaxed transition-colors ${
                  active ? "bg-acm text-white shadow-[3px_3px_0_0_var(--color-shadow)]" : "bg-surface hover:bg-beige"
                }`}
              >
                {t.label}
              </button>
            );
          })}
      </div>
      <div role="tabpanel" id="panel-lectures" aria-labelledby="tab-lectures" hidden={tab !== "lectures"}>
        {lectures}
      </div>
      <div role="tabpanel" id="panel-resources" aria-labelledby="tab-resources" hidden={tab !== "resources"}>
        {resources}
      </div>
      {board && (
        <div role="tabpanel" id="panel-board" aria-labelledby="tab-board" hidden={tab !== "board"}>
          {board}
        </div>
      )}
    </div>
  );
}
