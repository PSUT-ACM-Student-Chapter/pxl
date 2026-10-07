"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { createLecture } from "@/app/lecture-actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { Portal } from "@/lib/access";
import { LEVEL_LABELS, LEVELS, REVIEW_WINDOW_MINUTES } from "@/lib/criteria";

export function NewLectureForm({ portal, trainerId, today }: { portal: Portal; trainerId: string; today: string }) {
  const [state, submit, pending] = useKeptForm(createLecture, {});
  const shift = (days: number) => new Date(Date.parse(today) + days * 864e5).toISOString().slice(0, 10);

  return (
    <form onSubmit={submit} className="space-y-3">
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
      <label className="label block" htmlFor="newAttendance">Students in the room</label>
      <input id="newAttendance" name="attendance" type="number" min={1} max={2000} required inputMode="numeric" className="field" placeholder="count them before showing the code" />
      <p className="font-term text-lg text-ink/70">
        &gt; create it at the end of the lecture: reviews close automatically {REVIEW_WINDOW_MINUTES} minutes later, and
        stop once they reach the number of students.
      </p>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <SubmitButton pending={pending} pendingText="CREATING…">+ CREATE & GET CODE</SubmitButton>
    </form>
  );
}
