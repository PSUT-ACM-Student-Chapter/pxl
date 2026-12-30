"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { FormResult } from "@/components/Flash";
import { Markdown } from "@/components/Markdown";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { Pxl } from "@pxl/ui/pxl";
import { SubmitButton } from "@/components/SubmitButton";
import { lectureXp, problemXp, XP_CLEAR_BONUS } from "@/lib/track-input";
import type { ProblemStatus, TrackProblem } from "@/lib/tracks";
import { syncLectureSolves, toggleProblemCheck, type TrainingState } from "./actions";

function sourceTag(p: TrackProblem) {
  if (p.groupCode) return { label: "GROUP", cls: "bg-grape text-white" };
  if (p.contestId && p.contestId >= 100000) return { label: "GYM", cls: "bg-amber" };
  if (p.problemKey) return { label: "CF", cls: "bg-sky" };
  return { label: "LINK", cls: "bg-beige" };
}

function ProblemRow({
  problem,
  status,
  track,
  itemId,
  hideRatings,
}: {
  problem: TrackProblem;
  status: ProblemStatus;
  track: string;
  itemId: string;
  hideRatings: boolean;
}) {
  const [revealed, setRevealed] = useState(0);
  const src = sourceTag(problem);
  const totalHints = problem.hints.length;
  const solved = status.status === "solved";
  const tried = status.status === "tried";
  const xp = problemXp(problem.role);

  return (
    <li className={`border-2 border-line p-3 transition-colors ${solved ? "bg-phosphor/15" : tried ? "bg-amber/15" : "bg-surface"}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {status.source === "cf" || (problem.problemKey && !problem.groupCode) ? (
          <span
            title={
              solved
                ? "Verified via Codeforces sync"
                : tried
                  ? "Tried on Codeforces — click Check Solves after getting AC"
                  : "Auto-checked via Codeforces — click Check Solves after submitting"
            }
            className={`grid h-6 w-6 shrink-0 place-items-center border-2 border-line font-pixel text-[9px] ${
              solved ? "bg-phosphor text-console" : tried ? "bg-amber text-console" : "bg-surface text-ink/40"
            }`}
          >
            {solved ? "✓" : tried ? "!" : "○"}
          </span>
        ) : (
          <form action={toggleProblemCheck}>
            <input type="hidden" name="track" value={track} />
            <input type="hidden" name="itemId" value={itemId} />
            <input type="hidden" name="problemId" value={problem.id} />
            <button
              type="submit"
              title={solved ? "Marked solved manually (click to undo)" : "Mark as solved manually"}
              className={`grid h-6 w-6 shrink-0 cursor-pointer place-items-center border-2 border-line font-pixel text-[9px] ${
                solved ? "bg-phosphor text-console" : tried ? "bg-amber text-console" : "bg-surface hover:bg-subtle"
              }`}
            >
              {solved ? "✓" : tried ? "!" : ""}
            </button>
          </form>
        )}

        <span className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[7px] leading-relaxed ${src.cls}`}>
          {src.label}
        </span>

        <TrackedProblemLink
          href={problem.url}
          source="training"
          problemKey={problem.problemKey ? problem.problemKey.replace("-", "") : `track-${problem.id}`}
          rating={problem.rating}
          isPrivate={Boolean(problem.groupCode || (problem.contestId && problem.contestId >= 100000))}
          className={`min-w-0 flex-1 font-semibold hover:underline ${solved ? "text-ink/80" : ""}`}
        >
          {problem.title} ↗
        </TrackedProblemLink>

        <span className={`border border-line/60 px-1.5 py-0.5 font-pixel text-[7px] ${solved ? "bg-phosphor text-console" : "bg-panel text-ink/75"}`}>
          +{xp} XP
        </span>

        {!hideRatings && problem.rating && (
          <span
            title={problem.groupCode || (problem.contestId && problem.contestId >= 100000) ? "Coach-estimated rating" : "Codeforces rating"}
            className="border-2 border-line bg-surface px-1.5 py-0.5 font-term text-base leading-none"
          >
            {problem.groupCode || (problem.contestId && problem.contestId >= 100000) ? `~${problem.rating}` : `*${problem.rating}`}
          </span>
        )}

        {tried && (
          <span className="font-term text-base text-signal">
            {status.wrong} wrong {status.wrong === 1 ? "try" : "tries"}
          </span>
        )}

        <OpenInIdeLink
          problem={{
            source: "training",
            key: problem.problemKey ? problem.problemKey.replace("-", "") : `tr-${problem.id}`,
            label: problem.title,
            url: problem.url,
            track,
            isPrivate: Boolean(problem.groupCode || (problem.contestId && problem.contestId >= 100000)),
          }}
          sourcePage="training"
        />

        {totalHints > 0 && (
          <button
            type="button"
            onClick={() => setRevealed((r) => (r < totalHints ? r + 1 : 0))}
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

      {problem.note && <p className="mt-1.5 pl-8 text-xs text-ink/75">{problem.note}</p>}

      {revealed > 0 && (
        <div className="mt-2.5 ml-8 space-y-2">
          {problem.hints.slice(0, revealed).map((hint, idx) => (
            <div key={idx} className="border-2 border-line bg-amber/25 px-3 py-2">
              <p className="mb-1 font-pixel text-[8px] text-ink/75">HINT {idx + 1}</p>
              <Markdown text={hint} className="text-xs" />
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

/** Gamified lecture problem set: In-Class & Training sections, XP meter, full-clear bonus & progressive hints. */
export function ProblemSet({
  track,
  itemId,
  problems,
  statuses,
  hasCfHandle,
  blindSolve,
}: {
  track: string;
  itemId: string;
  problems: TrackProblem[];
  statuses: Record<string, ProblemStatus>;
  hasCfHandle: boolean;
  /** Controlled by FocusModeShell's Blind Solve toggle when present. */
  blindSolve?: boolean;
}) {
  const [localHideRatings, setLocalHideRatings] = useState(false);
  const hideRatings = blindSolve ?? localHideRatings;
  const [state, action, pending] = useActionState<TrainingState, FormData>(syncLectureSolves, undefined);

  const solvedCount = problems.filter((p) => statuses[p.id]?.status === "solved").length;
  const pct = problems.length ? Math.round((solvedCount / problems.length) * 100) : 0;
  const xp = lectureXp(problems.map((p) => ({ role: p.role, solved: statuses[p.id]?.status === "solved" })));

  const inClass = problems.filter((p) => p.role === "in_class");
  const training = problems.filter((p) => p.role !== "in_class");
  const groups = [
    { key: "in_class", label: "IN-CLASS", hint: "Follow along during the session", list: inClass },
    { key: "training", label: "TRAINING", hint: "Practice at your own pace to level up", list: training },
  ].filter((g) => g.list.length > 0);

  const onSync = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };

  return (
    <div className="space-y-4">
      {xp.cleared && (
        <div className="flex flex-wrap items-center gap-3 border-[3px] border-line bg-phosphor/35 px-4 py-3 shadow-[3px_3px_0_0_var(--color-shadow)]">
          <Pxl mood="happy" size={44} />
          <div>
            <p className="font-pixel text-xs text-title">★ LECTURE CLEARED! (+{XP_CLEAR_BONUS} XP BONUS)</p>
            <p className="font-term text-lg text-ink/85">
              &gt; awesome work — you earned all {xp.earned} XP for this session!
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-48 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2 font-term text-lg">
            <span>
              &gt; {solvedCount} of {problems.length} solved ({pct}%)
            </span>
            <span className="font-pixel text-[9px] text-acm-dark">
              ⚡ {xp.earned} / {xp.possible} XP
            </span>
          </div>
          <div className="h-3 w-full border-2 border-line bg-surface">
            <div className="h-full bg-phosphor transition-all" style={{ width: `${pct}%` }} />
          </div>
          {!xp.cleared && (
            <p className="text-xs text-ink/70">
              Clear all {problems.length} problem{problems.length === 1 ? "" : "s"} to unlock the +{XP_CLEAR_BONUS} XP full-clear bonus!
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {blindSolve === undefined && (
            <button type="button" onClick={() => setLocalHideRatings((v) => !v)} className="chip cursor-pointer">
              {hideRatings ? "👁 SHOW RATINGS" : "🙈 HIDE RATINGS"}
            </button>
          )}
          {hasCfHandle && (
            <form onSubmit={onSync}>
              <input type="hidden" name="track" value={track} />
              <input type="hidden" name="itemId" value={itemId} />
              <SubmitButton pending={pending} className="btn btn-ghost px-3 py-1 text-xs">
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
        </div>
      </div>

      {pending && (
        <div role="status" className="flex items-center gap-2.5 border-2 border-line bg-sky/30 px-3.5 py-2 font-term text-lg animate-pulse">
          <span className="inline-block animate-spin text-base">↻</span>
          <span>Checking your Codeforces submissions for new solves…</span>
        </div>
      )}

      {!pending && <FormResult state={state} />}

      {groups.map((g) => (
        <div key={g.key} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-pixel text-[9px] text-ink/80">
              {g.label} ({g.list.filter((p) => statuses[p.id]?.status === "solved").length}/{g.list.length})
            </h3>
            <span className="text-xs text-ink/65">{g.hint}</span>
          </div>
          <ul className="space-y-2">
            {g.list.map((p) => (
              <ProblemRow
                key={p.id}
                problem={p}
                status={statuses[p.id] ?? { status: "todo", source: null, wrong: 0, solvedAt: null }}
                track={track}
                itemId={itemId}
                hideRatings={hideRatings}
              />
            ))}
          </ul>
        </div>
      ))}

      <p className="text-xs text-ink/70">
        Public Codeforces &amp; Gym solves sync automatically. For private groups without a linked CF API key (in{" "}
        <Link href="/me" className="underline">
          Settings
        </Link>
        ), click the box on the left to check a problem off manually.
      </p>
    </div>
  );
}
