"use client";

import { useActionState } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { useKeptForm } from "../training/forms";
import { type CoachState, joinPoolAction, volunteerAction } from "./actions";

// Coaching's forms (/coach).

/** Volunteer to coach, or (with `saved`) change your cap and bio. */
export function VolunteerForm({ capacity, bio, max, saved }: { capacity: number; bio: string; max: number; saved: boolean }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(volunteerAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <label className="block">
        <span className="label">How many trainees at once</span>
        <select name="capacity" defaultValue={capacity} className="field mt-1 w-auto">
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">About you as a coach (optional)</span>
        <textarea name="bio" defaultValue={bio} maxLength={500} rows={3} className="field mt-1" placeholder="What you're good at, how you like to work, when you're around." />
      </label>
      <SubmitButton pending={pending}>{saved ? "SAVE" : "VOLUNTEER TO COACH"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** Join the pool, or (with `saved`) change your note. */
export function PoolForm({ note, saved }: { note: string; saved: boolean }) {
  const [state, action, pending] = useActionState<CoachState, FormData>(joinPoolAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <label className="block">
        <span className="label">A note for coaches (optional)</span>
        <textarea name="note" defaultValue={note} maxLength={300} rows={2} className="field mt-1" placeholder="What you want to get better at, and how much time you have." />
      </label>
      <SubmitButton pending={pending}>{saved ? "SAVE" : "FIND ME A COACH"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}
