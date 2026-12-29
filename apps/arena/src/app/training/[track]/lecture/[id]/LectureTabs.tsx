"use client";

import { useState } from "react";
import { Window } from "@/components/Window";
import { FocusModeShell } from "@/components/ui";
import type { ProblemStatus, TrackProblem } from "@/lib/tracks";
import { ProblemSet } from "../../../ProblemSet";

type LectureTab = "notes" | "problems" | "resources";

/** Clean tabbed switcher on a lecture page with integrated Focus Mode & Blind Solve for problem sets. */
export function LectureTabs({
  lectureTitle,
  trackName,
  trackSlug,
  itemId,
  problems,
  statuses,
  hasCfHandle,
  solvedCount,
  resourceCount,
  defaultFocused = false,
  notes,
  resources,
}: {
  lectureTitle: string;
  trackName: string;
  trackSlug: string;
  itemId: string;
  problems: TrackProblem[];
  statuses: Record<string, ProblemStatus>;
  hasCfHandle: boolean;
  solvedCount: number;
  resourceCount: number;
  defaultFocused?: boolean;
  notes: React.ReactNode;
  resources: React.ReactNode;
}) {
  const [tab, setTab] = useState<LectureTab>("notes");
  const problemCount = problems.length;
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

  return (
    <FocusModeShell
      title={lectureTitle}
      subtitle={trackName}
      mode="practice"
      defaultFocused={defaultFocused}
      allowBlindSolve={problemCount > 0 && tab === "problems"}
      showTimer
    >
      {({ blindSolve }) =>
        visibleTabs.length === 1 ? (
          <>{notes}</>
        ) : (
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
                      active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-shadow)]" : "bg-surface hover:bg-subtle hover:text-title"
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.badge && (
                      <span
                        className={`border border-current px-1.5 py-0.5 font-pixel text-[8px] leading-none ${
                          t.id === "problems" && cleared ? "bg-phosphor text-console" : ""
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
                <Window title={`TRAINING_ARENA · ${problemCount} PROBLEM${problemCount === 1 ? "" : "S"}`}>
                  <ProblemSet
                    track={trackSlug}
                    itemId={itemId}
                    problems={problems}
                    statuses={statuses}
                    hasCfHandle={hasCfHandle}
                    blindSolve={blindSolve}
                  />
                </Window>
              </div>
            )}
            {resourceCount > 0 && (
              <div role="tabpanel" hidden={tab !== "resources"}>
                {resources}
              </div>
            )}
          </div>
        )
      }
    </FocusModeShell>
  );
}
