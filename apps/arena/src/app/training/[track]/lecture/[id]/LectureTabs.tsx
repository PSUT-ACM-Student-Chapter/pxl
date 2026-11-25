"use client";

import { useState } from "react";

type LectureTab = "notes" | "problems" | "resources";

/** Clean tabbed switcher on a lecture page so notes, training problems, and resources don't form one giant wall. */
export function LectureTabs({
  problemCount,
  solvedCount,
  resourceCount,
  notes,
  problems,
  resources,
}: {
  problemCount: number;
  solvedCount: number;
  resourceCount: number;
  notes: React.ReactNode;
  problems: React.ReactNode;
  resources: React.ReactNode;
}) {
  const [tab, setTab] = useState<LectureTab>("notes");
  const cleared = problemCount > 0 && solvedCount >= problemCount;

  const tabs: { id: LectureTab; label: string; badge?: string; show: boolean }[] = [
    { id: "notes", label: "📝 NOTES & SLIDES", show: true },
    {
      id: "problems",
      label: "⚡ TRAINING ARENA",
      badge: problemCount > 0 ? (cleared ? "★ CLEARED" : `${solvedCount}/${problemCount}`) : undefined,
      show: problemCount > 0,
    },
    {
      id: "resources",
      label: "🔗 RESOURCES",
      badge: resourceCount > 0 ? String(resourceCount) : undefined,
      show: resourceCount > 0,
    },
  ];

  const visibleTabs = tabs.filter((t) => t.show);
  if (visibleTabs.length === 1) return <>{notes}</>;

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Lecture sections" className="flex flex-wrap gap-2">
        {visibleTabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`flex min-h-11 cursor-pointer items-center gap-2 border-2 border-line px-4 py-2 text-sm font-semibold transition-colors ${
                active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-shadow)]" : "bg-surface hover:bg-beige"
              }`}
            >
              <span>{t.label}</span>
              {t.badge && (
                <span
                  className={`border border-current px-1.5 py-0.5 font-pixel text-[8px] leading-none ${
                    t.id === "problems" && cleared ? "bg-phosphor text-ink" : ""
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" hidden={tab !== "notes"}>
        {notes}
      </div>
      {problemCount > 0 && (
        <div role="tabpanel" hidden={tab !== "problems"}>
          {problems}
        </div>
      )}
      {resourceCount > 0 && (
        <div role="tabpanel" hidden={tab !== "resources"}>
          {resources}
        </div>
      )}
    </div>
  );
}
