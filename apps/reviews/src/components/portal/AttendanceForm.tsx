"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { setAttendance } from "@/app/lecture-actions";
import { SubmitButton } from "@/components/SubmitButton";
import type { Portal } from "@/lib/access";

export function AttendanceForm({
  portal,
  lectureId,
  attendance,
  reviews,
}: {
  portal: Portal;
  lectureId: string;
  attendance: number | null;
  reviews: number;
}) {
  const [state, submit, pending] = useKeptForm(setAttendance, {});
  return (
    <form onSubmit={submit} className="space-y-2">
      <input type="hidden" name="portal" value={portal} />
      <input type="hidden" name="id" value={lectureId} />
      <div className="flex items-end gap-3">
        <div className="flex-1 space-y-2">
          <label htmlFor="attendance" className="label block">Students in the room</label>
          <input
            id="attendance"
            name="attendance"
            type="number"
            min={Math.max(1, reviews)}
            max={2000}
            required
            defaultValue={attendance ?? ""}
            className="field"
          />
        </div>
        <SubmitButton pending={pending} className="btn btn-ghost">SAVE</SubmitButton>
      </div>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <p className="font-term text-lg text-ink/70">
        &gt; required. reviews stop once they reach this number.
      </p>
    </form>
  );
}
