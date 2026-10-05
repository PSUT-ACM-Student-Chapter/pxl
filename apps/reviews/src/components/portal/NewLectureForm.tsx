"use client";

import { useActionState } from "react";
import { createLecture, type LectureFormState } from "@/app/lecture-actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { Portal } from "@/lib/access";
import { DEFAULT_REVIEW_WINDOW_HOURS, LEVEL_LABELS, LEVELS, REVIEW_WINDOWS_HOURS } from "@/lib/criteria";

export function NewLectureForm({ portal, trainerId, today }: { portal: Portal; trainerId: string; today: string }) {
  const [state, action] = useActionState<LectureFormState, FormData>(createLecture, {});
  const shift = (days: number) => new Date(Date.parse(today) + days * 864e5).toISOString().slice(0, 10);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="portal" value={portal} />
      <input type="hidden" name="trainerId" value={trainerId} />
      <label className="label block" htmlFor="title">Title / topic</label>
      <input id="title" name="title" required minLength={2} maxLength={120} className="field" placeholder="e.g. Binary search on answer" />
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <label className="label block" htmlFor="level">Level</label>
          <select id="level" name="level" className="field">
            {LEVELS.map((l) => (
              <option key={l} value={l}>{LEVEL_LABELS[l]}</option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <label className="label block" htmlFor="heldOn">Date</label>
          <input id="heldOn" name="heldOn" type="date" defaultValue={today} min={shift(-365)} max={shift(365)} required className="field" />
        </div>
      </div>
      <label className="label block" htmlFor="windowHours">Accept reviews for</label>
      <select id="windowHours" name="windowHours" defaultValue={DEFAULT_REVIEW_WINDOW_HOURS} className="field">
        {REVIEW_WINDOWS_HOURS.map((h) => (
          <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""} from now</option>
        ))}
      </select>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <SubmitButton pendingText="CREATING…">+ CREATE & GET CODE</SubmitButton>
    </form>
  );
}
