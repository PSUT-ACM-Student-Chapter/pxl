"use client";

import { useActionState, useState } from "react";
import { FormResult } from "@/components/Flash";
import { Markdown } from "@/components/Markdown";
import { NotificationComposerPreview } from "@/components/NotificationComposerPreview";
import { SubmitButton } from "@/components/SubmitButton";
import { useKeptForm } from "@/app/training/forms";
import type { HiitDay } from "@/lib/hiit";
import { HIIT_STATUSES } from "@/lib/hiit-rules";
import type { AudienceReach } from "@/lib/notify-rules";
import { hintsText } from "@/lib/track-input";
import { addHiitDays, createEdition, updateHiitDay, type HiitState } from "../actions";

const STATUS_OPTION_LABEL = {
  draft: "Draft (hidden from students)",
  active: "Active (live on /hiit & Home)",
  finished: "Finished (archived)",
} as const;

export function CreateEditionForm({
  defaultStart,
  defaultEnd,
  memberReach,
  discordInviteUrl,
}: {
  defaultStart: string;
  defaultEnd: string;
  memberReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [state, action, pending] = useActionState<HiitState, FormData>(createEdition, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  const [notifyOn, setNotifyOn] = useState(false);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="hiit-name">Campaign name</label>
          <input id="hiit-name" name="name" required minLength={3} maxLength={80} placeholder="HIIT · Fall 2026" className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-status">Visibility</label>
          <select id="hiit-status" name="status" defaultValue="draft" className="field mt-1">
            {HIIT_STATUSES.map((s) => (
              <option key={s} value={s}>{STATUS_OPTION_LABEL[s]}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="hiit-start">Start date (Amman)</label>
          <input id="hiit-start" name="startsOn" type="date" required defaultValue={defaultStart} className="field mt-1" />
        </div>
        <div>
          <label className="label block" htmlFor="hiit-end">End date (Amman)</label>
          <input id="hiit-end" name="endsOn" type="date" required defaultValue={defaultEnd} className="field mt-1" />
        </div>
      </div>

      <div>
        <label className="label block" htmlFor="hiit-sub">Tagline</label>
        <input id="hiit-sub" name="subtitle" defaultValue="A question a day keeps the moon away" maxLength={120} className="field mt-1" />
      </div>

      <div>
        <label className="label block" htmlFor="hiit-desc">Description <span className="font-normal normal-case text-ink/70">(optional)</span></label>
        <textarea id="hiit-desc" name="description" rows={2} maxLength={1500} placeholder="14 days of curated problems to build your daily habit…" className="field mt-1" />
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="notifyMembers" checked={notifyOn} onChange={(e) => setNotifyOn(e.target.checked)} /> Notify members when created as Active
      </label>

      {notifyOn && (
        <NotificationComposerPreview
          category="events"
          reach={memberReach}
          defaultTitle="New HIIT Campaign is live!"
          defaultBody="A new daily problem campaign just launched on PXL Arena. Solve Day 1 before Amman midnight!"
          previewUrl="/hiit"
          discordInviteUrl={discordInviteUrl}
        />
      )}

      <SubmitButton pending={pending}>+ CREATE CAMPAIGN</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

export function AddDaysForm({ editionId }: { editionId: string }) {
  const [state, action, pending] = useActionState<HiitState, FormData>(addHiitDays, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2.5">
      <input type="hidden" name="editionId" value={editionId} />
      <label className="label block" htmlFor={`days-${editionId}`}>
        Paste daily question links <span className="font-normal normal-case text-ink/70">(one per line: CF, Gym, Private Group, or any URL)</span>
      </label>
      <textarea
        id={`days-${editionId}`}
        name="links"
        rows={4}
        required
        placeholder={
          "https://codeforces.com/problemset/problem/1754/A\nDay 2 Warmup | https://codeforces.com/group/abc/contest/500001/problem/B"
        }
        className="field font-mono text-sm"
      />
      <p className="text-xs text-ink/70">
        Days auto-number and auto-date from the start date. You can drag to reorder them anytime after adding.
      </p>
      <SubmitButton pending={pending}>+ ADD QUESTIONS</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Spacious HIIT day editor with comfortable rows and Write / Split / Preview Markdown editorial editor. */
export function EditDayForm({ day, onClose }: { day: HiitDay; onClose?: () => void }) {
  const [state, action, pending] = useActionState<HiitState, FormData>(updateHiitDay, undefined);
  const [editorial, setEditorial] = useState(day.editorial ?? "");
  const [previewMode, setPreviewMode] = useState<"write" | "split" | "preview">("split");
  const { ref, onSubmit } = useKeptForm(action, state, true);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="dayId" value={day.id} />

      <div className="grid gap-4 sm:grid-cols-[1fr_13rem]">
        <div className="min-w-0">
          <label className="label block" htmlFor={`dt-${day.id}`}>Question title</label>
          <input id={`dt-${day.id}`} name="title" required defaultValue={day.title} className="field mt-1 w-full" />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`dd-${day.id}`}>Release date (Amman)</label>
          <input id={`dd-${day.id}`} name="day" type="date" required defaultValue={day.day} className="field mt-1 w-full" />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label className="label block" htmlFor={`dtp-${day.id}`}>
            Topic <span className="font-normal normal-case text-ink/70">(optional)</span>
          </label>
          <input id={`dtp-${day.id}`} name="topic" defaultValue={day.topic ?? ""} placeholder="greedy, binary search, dp…" className="field mt-1 w-full" />
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`dr-${day.id}`}>
            Rating <span className="font-normal normal-case text-ink/70">(shared coach estimate for Gym/Group)</span>
          </label>
          <input id={`dr-${day.id}`} name="rating" type="number" min={500} max={4000} step={100} defaultValue={day.rating ?? ""} placeholder="1200" className="field mt-1 w-full" />
        </div>
      </div>

      <div>
        <label className="label block" htmlFor={`dn-${day.id}`}>
          Teaser note <span className="font-normal normal-case text-ink/70">(optional, shown to students on the problem card)</span>
        </label>
        <input id={`dn-${day.id}`} name="note" defaultValue={day.note ?? ""} placeholder="A classic warm-up to kick off the week" className="field mt-1 w-full" />
      </div>

      <div>
        <label className="label block" htmlFor={`dh-${day.id}`}>
          Progressive hints <span className="font-normal normal-case text-ink/70">(separate each hint with --- or a blank line)</span>
        </label>
        <textarea
          id={`dh-${day.id}`}
          name="hints"
          rows={4}
          defaultValue={hintsText(day.hints)}
          placeholder={"Hint 1: try sorting first.\n---\nHint 2: use two pointers."}
          className="field mt-1 font-mono text-sm"
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="label block" htmlFor={`de-${day.id}`}>
            Next-day editorial <span className="font-normal normal-case text-ink/70">(Markdown · unlocks automatically the next morning)</span>
          </label>
          <div className="inline-flex border-2 border-line bg-surface">
            {(["write", "split", "preview"] as const).map((mode, idx) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPreviewMode(mode)}
                className={`cursor-pointer px-2.5 py-0.5 font-pixel text-[8px] uppercase ${idx > 0 ? "border-l-2 border-line" : ""} ${
                  previewMode === mode ? "bg-acm text-white" : "hover:bg-beige"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className={previewMode === "split" ? "grid gap-3 lg:grid-cols-2" : ""}>
          <textarea
            id={`de-${day.id}`}
            name="editorial"
            rows={7}
            value={editorial}
            onChange={(e) => setEditorial(e.target.value)}
            placeholder={"## Idea\nExplain the key observation and complexity…\n\n```cpp\n// Clean solution\n```"}
            className={`field font-mono text-sm ${previewMode === "preview" ? "hidden" : ""}`}
          />
          {previewMode !== "write" && (
            <div className="min-h-[10rem] border-2 border-line bg-beige/20 p-3">
              <p className="mb-2 font-pixel text-[8px] text-ink/60">LIVE PREVIEW</p>
              {editorial.trim() ? <Markdown text={editorial} /> : <p className="font-term text-lg text-ink/50">&gt; write Markdown on the left to preview the editorial…</p>}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t-2 border-line/15 pt-4">
        <SubmitButton pending={pending}>✓ SAVE QUESTION</SubmitButton>
        {onClose && (
          <button type="button" onClick={onClose} className="btn btn-ghost">
            ← BACK TO LIST
          </button>
        )}
      </div>
      <FormResult state={state} />
    </form>
  );
}
