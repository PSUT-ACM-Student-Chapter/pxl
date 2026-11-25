"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { MAX_LINKS, type TrackKind } from "@/lib/track-input";
import { addStudents, saveItem, type TrainingState } from "./actions";

// The trainer panel's forms (/training/<track>/manage).

/**
 * A form that keeps what was typed when the action returns an error (React
 * clears forms after an `action` submit) and clears it after a success,
 * unless `keep` (edit forms keep the saved values).
 */
export function useKeptForm(action: (form: FormData) => void, state: { ok?: string } | undefined, keep = false) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && !keep) ref.current?.reset();
  }, [state, keep]);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };
  return { ref, onSubmit };
}

const KIND_LABEL: Record<TrackKind, string> = { lecture: "Lecture", resource: "Resource", announcement: "Announcement" };

type Initial = { id: string; kind: TrackKind; title: string; body: string; links: string; when: string; pinned: boolean };

/** Add an item, or edit one (with `initial`). */
export function ItemForm({ track, semester, initial, discord }: { track: string; semester: string; initial?: Initial; discord: boolean }) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(saveItem, undefined);
  const [kind, setKind] = useState<TrackKind>(initial?.kind ?? "lecture");
  const { ref, onSubmit } = useKeptForm(action, state, Boolean(initial));
  const p = initial?.id ?? "new";
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <div>
          <label className="label block" htmlFor={`kind-${p}`}>Type</label>
          <select id={`kind-${p}`} name="kind" value={kind} onChange={(e) => setKind(e.target.value as TrackKind)} className="field mt-1">
            {(Object.keys(KIND_LABEL) as TrackKind[]).map((k) => (
              <option key={k} value={k}>{KIND_LABEL[k]}</option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className="label block" htmlFor={`title-${p}`}>Title</label>
          <input id={`title-${p}`} name="title" required minLength={3} maxLength={120} defaultValue={initial?.title} placeholder={kind === "lecture" ? "Lecture 3: Prefix sums and two pointers" : kind === "resource" ? "CP-31 sheet, 800–1000" : "No lecture this Thursday"} className="field mt-1" />
        </div>
      </div>
      {kind === "lecture" && (
        <div>
          <label className="label block" htmlFor={`when-${p}`}>Date and time (Amman)</label>
          <input id={`when-${p}`} name="when" type="datetime-local" defaultValue={initial?.when} className="field mt-1 w-auto" />
        </div>
      )}
      <div>
        <label className="label block" htmlFor={`body-${p}`}>Notes <span className="font-normal normal-case text-ink/70">(optional)</span></label>
        <textarea id={`body-${p}`} name="body" rows={3} maxLength={2000} defaultValue={initial?.body} placeholder="What it covers, what to prepare, homework…" className="field mt-1" />
      </div>
      <div>
        <label className="label block" htmlFor={`links-${p}`}>Links <span className="font-normal normal-case text-ink/70">(one per line, up to {MAX_LINKS})</span></label>
        <textarea id={`links-${p}`} name="links" rows={3} defaultValue={initial?.links} placeholder={"Slides | https://docs.google.com/…\nRecording | https://youtube.com/…\nProblems | https://codeforces.com/group/…"} className="field mt-1 font-mono text-sm" />
        <p className="mt-1 text-xs text-ink/70">&quot;Label | link&quot;, or just the link. Google Drive, YouTube, Codeforces groups and mashups all work.</p>
      </div>
      <div className="flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="pinned" defaultChecked={initial?.pinned} /> Pin to the top
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="notifyStudents" defaultChecked={!initial} /> Notify enrolled students
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending}>{initial ? "✓ SAVE" : `+ ADD ${KIND_LABEL[kind].toUpperCase()}`}</SubmitButton>
        {!initial && kind === "lecture" && <span className="text-xs text-ink/70">{discord ? "New lectures are also posted in this track's Discord channel." : "This track has no Discord channel yet (an admin can set one)."}</span>}
      </div>
      <FormResult state={state} />
    </form>
  );
}

export function StudentsForm({ track, semester }: { track: string; semester: string }) {
  const [state, action, pending] = useActionState<TrainingState, FormData>(addStudents, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2">
      <input type="hidden" name="track" value={track} />
      <input type="hidden" name="semester" value={semester} />
      <label className="label block" htmlFor="students">Add students by Codeforces handle</label>
      <div className="flex flex-wrap gap-2">
        <input id="students" name="handles" required placeholder="handle1, handle2 handle3" className="field min-w-0 flex-1" />
        <SubmitButton pending={pending}>+ ADD</SubmitButton>
      </div>
      <p className="text-xs text-ink/70">They need an Arena account with a verified handle. Separate with spaces or commas.</p>
      <FormResult state={state} />
    </form>
  );
}

/** A delete/remove button that asks first. */
export function ConfirmSubmit({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <button className="chip chip-danger" onClick={(e) => !confirm(message) && e.preventDefault()}>
      {children}
    </button>
  );
}
