"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { SubmitButton } from "@/components/SubmitButton";
import { renameSemesterAction, startNextSemester } from "../actions";

/** Close the current semester and open the next one, choosing which trainers carry on. */
export function StartSemesterForm({ current, trainers, today }: { current: string; trainers: { id: string; name: string }[]; today: string }) {
  const [state, submit, pending] = useKeptForm(startNextSemester, {});
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm">
        Closes <strong>{current}</strong> (everything in it stays here, under the semester list) and starts a new one. New lectures
        go to the new semester.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="sem-name">New semester</label>
          <input id="sem-name" name="name" required minLength={3} maxLength={40} placeholder="Spring 2027" autoComplete="off" className="field" />
        </div>
        <div>
          <label className="label block" htmlFor="sem-start">Starts on</label>
          <input id="sem-start" name="startsOn" type="date" required defaultValue={today} className="field" />
        </div>
      </div>
      {trainers.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="label">Trainers who carry on (the rest are deactivated; their history stays)</legend>
          {trainers.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="keep" value={t.id} defaultChecked /> {t.name}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" name="confirm" required /> Close {current} and start the new semester
      </label>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      {state.ok && <p className="font-term text-lg text-acm-dark">&gt; {state.ok}</p>}
      <SubmitButton pending={pending} pendingText="STARTING…">▶ START NEW SEMESTER</SubmitButton>
    </form>
  );
}

export function RenameSemesterForm({ id, name }: { id: string; name: string }) {
  const [state, submit, pending] = useKeptForm(renameSemesterAction, {});
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <label className="label block" htmlFor={`rename-${id}`}>Rename</label>
        <input id={`rename-${id}`} name="name" defaultValue={name} required minLength={3} maxLength={40} className="field" />
      </div>
      <SubmitButton pending={pending} pendingText="SAVING…">SAVE</SubmitButton>
      {state.error && <p role="alert" className="w-full font-term text-lg text-signal">! {state.error}</p>}
      {state.ok && <p className="w-full font-term text-lg text-acm-dark">&gt; {state.ok}</p>}
    </form>
  );
}
