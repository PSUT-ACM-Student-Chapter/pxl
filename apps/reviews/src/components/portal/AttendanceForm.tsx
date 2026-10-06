"use client";

import { useActionState } from "react";
import { setAttendance, type AttendanceState } from "@/app/lecture-actions";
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
  const [state, action] = useActionState<AttendanceState, FormData>(setAttendance, {});
  return (
    <form action={action} className="space-y-2">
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
            defaultValue={attendance ?? ""}
            className="field"
          />
        </div>
        <SubmitButton className="btn btn-ghost">SAVE</SubmitButton>
      </div>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <p className="font-term text-lg text-ink/70">
        &gt; reviews stop once they reach this number. leave empty for no limit.
      </p>
    </form>
  );
}
