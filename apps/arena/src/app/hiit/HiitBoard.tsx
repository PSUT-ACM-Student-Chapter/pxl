"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { FormResult } from "@/components/Flash";
import { Markdown } from "@/components/Markdown";
import { OpenInIdeLink } from "@/components/OpenInIdeLink";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@pxl/ui/window";
import { FocusModeShell } from "@/components/ui";
import type { HiitDayView } from "@/lib/hiit";
import { syncHiitSolves, toggleHiitCheck, type HiitState } from "./actions";

function sourceTag(d: HiitDayView) {
  if (d.groupCode) return { label: "GROUP", cls: "bg-grape text-white dark:text-console" };
  if (d.contestId && d.contestId >= 100000) return { label: "GYM", cls: "bg-amber text-console" };
  if (d.problemKey) return { label: "CF", cls: "bg-sky text-ink" };
  return { label: "LINK", cls: "bg-beige text-console" };
}

function tileStyle(d: HiitDayView, selected: boolean) {
  const ring = selected ? "ring-2 ring-acm ring-offset-1" : "";
  if (!d.unlocked) return `bg-beige/40 text-ink/45 cursor-not-allowed ${ring}`;
  if (d.mine.state === "on_time") return `bg-phosphor text-console hover:opacity-90 ${ring}`;
  if (d.mine.state === "upsolved") return `bg-sky/75 text-ink hover:opacity-90 ${ring}`;
  if (d.mine.state === "tried") return `bg-amber/70 text-console hover:opacity-90 ${ring}`;
  return `bg-surface hover:bg-subtle hover:text-title ${ring}`;
}

/** Interactive HIIT day calendar + selected day card with Focus Mode, Blind Solve, progressive hints, and editorial. */
export function HiitBoard({
  editionId,
  editionName,
  windowTitle,
  days,
  today,
  signedIn,
  hasCfHandle,
  defaultFocused = false,
}: {
  editionId: string;
  editionName: string;
  windowTitle: string;
  days: HiitDayView[];
  today: string;
  signedIn: boolean;
  hasCfHandle: boolean;
  defaultFocused?: boolean;
}) {
  const latestUnlocked = [...days].reverse().find((d) => d.unlocked) ?? days[0] ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(latestUnlocked?.id ?? null);
  const [revealedByDay, setRevealedByDay] = useState<Record<string, number>>({});
  const [state, action, pending] = useActionState<HiitState, FormData>(syncHiitSolves, undefined);

  const selected = days.find((d) => d.id === selectedId) ?? latestUnlocked;
  const hasUnlocked = Boolean(selected?.unlocked);

  const onSync = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  if (!days.length) {
    return (
      <Window title={windowTitle} tour="hiit-today">
        <p className="font-term text-xl text-ink/70">&gt; no daily questions scheduled for this edition yet. check back soon!</p>
      </Window>
    );
  }

  const revealed = selected ? revealedByDay[selected.id] ?? 0 : 0;
  const totalHints = selected?.hints.length ?? 0;
  const src = selected ? sourceTag(selected) : null;

  return (
    <FocusModeShell
      title={selected && hasUnlocked ? `${editionName} · Day #${selected.dayNumber}` : editionName}
      subtitle={selected && hasUnlocked ? selected.title : undefined}
      mode="practice"
      defaultFocused={defaultFocused && hasUnlocked}
      allowBlindSolve={hasUnlocked}
      showTimer={hasUnlocked}
    >
      {({ blindSolve }) => (
        <Window title={windowTitle} tour="hiit-today">
        <div className="space-y-5">
          {/* Locked pre-launch fallback when edition has scheduled days but none unlocked yet */}
          {!hasUnlocked && (
            <p className="border-2 border-line-soft bg-panel px-3.5 py-3 font-term text-xl text-ink/80">
              &gt; this edition hasn&apos;t unlocked Day #1 yet{selected ? ` (unlocks ${selected.day})` : ""}. Check back when the first question drops!
            </p>
          )}

          {/* Selected / Today's Question Card */}
          {selected && selected.unlocked && (
            <div className="space-y-4 border-[3px] border-line bg-surface p-4 shadow-[4px_4px_0_0_var(--color-shadow)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block border-2 border-line bg-navy px-2 py-0.5 font-pixel text-[9px] text-paper">
                      DAY #{selected.dayNumber}
                    </span>
                    {selected.day === today && (
                      <span className="inline-block border-2 border-line bg-signal px-1.5 py-0.5 font-pixel text-[8px] text-white">
                        TODAY
                      </span>
                    )}
                    {src && (
                      <span className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] ${src.cls}`}>
                        {src.label}
                      </span>
                    )}
                    {!blindSolve && selected.topic && (
                      <span className="border border-line/60 bg-panel px-1.5 py-0.5 font-term text-base leading-none text-ink">
                        #{selected.topic}
                      </span>
                    )}
                    {!blindSolve && selected.rating && (
                      <span
                        title={selected.groupCode || (selected.contestId && selected.contestId >= 100000) ? "Coach-estimated rating" : "Codeforces rating"}
                        className="border-2 border-line bg-panel px-1.5 py-0.5 font-term text-base leading-none text-title"
                      >
                        {selected.groupCode || (selected.contestId && selected.contestId >= 100000) ? `~${selected.rating}` : `*${selected.rating}`}
                      </span>
                    )}
                    {selected.mine.state === "on_time" && (
                      <span className="inline-block border-2 border-line bg-phosphor px-1.5 py-0.5 font-pixel text-[8px] text-console">
                        ✓ SOLVED ON TIME
                      </span>
                    )}
                    {selected.mine.state === "upsolved" && (
                      <span className="inline-block border-2 border-line bg-sky px-1.5 py-0.5 font-pixel text-[8px] text-ink">
                        ✓ UPSOLVED
                      </span>
                    )}
                  </div>

                  <h2 className="font-pixel text-base leading-relaxed text-title sm:text-lg">{selected.title}</h2>
                  <p className="font-term text-lg text-ink/75">
                    &gt; {selected.day} · {selected.solvers} solver{selected.solvers === 1 ? "" : "s"}
                    {selected.onTimeSolvers > 0 ? ` (${selected.onTimeSolvers} on time)` : ""}
                  </p>
                </div>
              </div>

              {selected.note && <p className="text-sm leading-relaxed text-ink/90">{selected.note}</p>}

              <div className="flex flex-wrap items-center gap-2.5">
                <a href={selected.url} target="_blank" rel="noreferrer noopener" className="btn">
                  OPEN PROBLEM ↗
                </a>
                {selected.problemKey && !selected.groupCode && (
                  <OpenInIdeLink
                    problem={{
                      key: selected.problemKey,
                      source: "hiit",
                      label: selected.title,
                      url: selected.url,
                      isPrivate: Boolean(selected.contestId && selected.contestId >= 100000),
                    }}
                    sourcePage="hiit"
                    signedIn={signedIn}
                    variant="ghost"
                    label="PXL IDE ▶"
                  />
                )}
                {signedIn && hasCfHandle && (
                  <form onSubmit={onSync}>
                    <input type="hidden" name="editionId" value={editionId} />
                    <SubmitButton pending={pending} className="btn btn-ghost">
                      {pending ? (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-block animate-spin">↻</span> CHECKING CODEFORCES…
                        </span>
                      ) : (
                        "↻ CHECK SOLVES ON CF"
                      )}
                    </SubmitButton>
                  </form>
                )}
                {signedIn && (!selected.problemKey || Boolean(selected.groupCode) || Boolean(selected.allowManualCheck)) && selected.mine.source !== "cf" && (
                  <form action={toggleHiitCheck}>
                    <input type="hidden" name="dayId" value={selected.id} />
                    <button type="submit" className="chip cursor-pointer">
                      {selected.mine.source === "manual" ? "✓ MARKED SOLVED (UNDO)" : "☐ MARK SOLVED"}
                    </button>
                  </form>
                )}
                {!signedIn && (
                  <Link href="/login" className="btn btn-danger">
                    SIGN IN TO TRACK YOUR STREAK ▶
                  </Link>
                )}
                {totalHints > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedByDay((prev) => ({
                        ...prev,
                        [selected.id]: revealed < totalHints ? revealed + 1 : 0,
                      }))
                    }
                    className="chip cursor-pointer"
                  >
                    {revealed === 0
                      ? `💡 HINT (0/${totalHints})`
                      : revealed < totalHints
                        ? `💡 NEXT HINT (${revealed}/${totalHints})`
                        : "HIDE HINTS"}
                  </button>
                )}
              </div>

              {pending && (
                <div role="status" className="flex items-center gap-2.5 border-2 border-line bg-sky/30 px-3.5 py-2 font-term text-lg animate-pulse">
                  <span className="inline-block animate-spin text-base">↻</span>
                  <span>Checking your Codeforces submissions for new solves…</span>
                </div>
              )}

              {!pending && <FormResult state={state} />}

              {revealed > 0 && (
                <div className="space-y-2">
                  {selected.hints.slice(0, revealed).map((hint, idx) => (
                    <div key={idx} className="border-2 border-line bg-amber/25 px-3 py-2">
                      <p className="mb-1 font-pixel text-[8px] text-ink/75">HINT {idx + 1}</p>
                      <Markdown text={hint} className="text-xs" />
                    </div>
                  ))}
                </div>
              )}

              {selected.editorial && (
                <details className="border-2 border-line bg-beige/30">
                  <summary className="cursor-pointer px-3 py-2 font-pixel text-[9px]">📖 EDITORIAL / SOLUTION</summary>
                  <div className="border-t-2 border-line bg-surface p-3">
                    <Markdown text={selected.editorial} />
                  </div>
                </details>
              )}
            </div>
          )}

          {/* Campaign Day Grid (hidden in Focus Mode once a day is unlocked) */}
          <div data-focus-hide={hasUnlocked ? "true" : undefined} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-pixel text-[9px] text-ink/75">CAMPAIGN CALENDAR ({days.length} DAYS)</h3>
              <div className="flex flex-wrap items-center gap-3 font-term text-base text-ink/75">
                <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-phosphor" />On time</span>
                <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-sky/75" />Upsolved</span>
                <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-amber/70" />Tried</span>
                <span><span className="mr-1 inline-block h-2.5 w-2.5 border border-line bg-beige/40" />Locked</span>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7 md:grid-cols-10">
              {days.map((d) => {
                const isSelected = selected?.id === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    disabled={!d.unlocked}
                    onClick={() => d.unlocked && setSelectedId(d.id)}
                    title={d.unlocked ? `Day ${d.dayNumber}: ${d.title}` : `Unlocks ${d.day}`}
                    className={`flex flex-col items-center justify-center border-2 border-line px-1.5 py-2 text-center transition-colors ${tileStyle(d, isSelected)}`}
                  >
                    <span className="font-pixel text-[9px]">D{d.dayNumber}</span>
                    <span className="mt-0.5 font-term text-sm leading-none">
                      {!d.unlocked
                        ? "🔒"
                        : d.mine.state === "on_time" || d.mine.state === "upsolved"
                          ? "✓"
                          : d.day === today
                            ? "★"
                            : `${d.solvers}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        </Window>
      )}
    </FocusModeShell>
  );
}
