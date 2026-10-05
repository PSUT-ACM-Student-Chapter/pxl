"use client";

import { useActionState } from "react";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import { deleteTrainer, updateTrainer, type FormState } from "../../../actions";

export function SettingsPanel({
  trainer,
  lectureCount,
  driveLink,
}: {
  trainer: { id: string; name: string; active: boolean; driveSharedEmail: string | null };
  lectureCount: number;
  driveLink: string | null;
}) {
  const [state, action] = useActionState<FormState, FormData>(updateTrainer, {});

  return (
    <Window title="SETTINGS.INI" bodyClassName="space-y-4 p-5">
      <form action={action} className="space-y-3">
        <input type="hidden" name="id" value={trainer.id} />
        <label className="label block" htmlFor="trainerName">Name</label>
        <input id="trainerName" name="name" required minLength={2} maxLength={80} defaultValue={trainer.name} className="field" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={trainer.active} className="h-4 w-4" /> Active trainer (unchecking
          also blocks their login)
        </label>
        {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
        {state.ok && <p className="font-term text-lg text-acm-dark">&gt; {state.ok}</p>}
        <SubmitButton className="btn btn-ghost">SAVE</SubmitButton>
      </form>

      <p className="text-sm">
        Drive folder:{" "}
        {driveLink ? (
          <a href={driveLink} target="_blank" rel="noreferrer" className="text-acm-dark underline">open ↗</a>
        ) : (
          "created on the first sync"
        )}
        {trainer.driveSharedEmail && <> · shared with {trainer.driveSharedEmail}</>}
      </p>

      <div className="border-t-2 border-ink/20 pt-3">
        {lectureCount === 0 ? (
          <form action={deleteTrainer}>
            <input type="hidden" name="id" value={trainer.id} />
            <ConfirmSubmit
              label="✕ DELETE TRAINER"
              title="DELETE_TRAINER.EXE"
              message={<>Delete <strong>{trainer.name}</strong>? They have no lectures, so no reviews are lost.</>}
              confirmLabel="DELETE"
            />
          </form>
        ) : (
          <p className="font-term text-lg text-ink/70">
            &gt; has {lectureCount} lecture(s), so can&apos;t be deleted. Uncheck &quot;Active&quot; instead.
          </p>
        )}
      </div>
    </Window>
  );
}
