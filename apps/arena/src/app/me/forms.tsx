"use client";

import { useActionState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { confirmCheck, connectApiKey, saveSettings, startCheck, type FormState } from "./actions";

export function StartCheckForm({ current }: { current?: string | null }) {
  const [state, action] = useActionState<FormState, FormData>(startCheck, undefined);
  return (
    <form action={action} className="space-y-3">
      <label className="label block" htmlFor="handle">Codeforces handle</label>
      <div className="flex gap-3">
        <input id="handle" name="handle" required defaultValue={current ?? ""} className="field" placeholder="tourist" autoComplete="off" />
        <SubmitButton pendingText="…" className="btn shrink-0">NEXT ▶</SubmitButton>
      </div>
      {state?.error && <Flash>{state.error}</Flash>}
    </form>
  );
}

export function ConfirmCheckForm() {
  const [state, action] = useActionState<FormState, FormData>(confirmCheck, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="ASKING CODEFORCES…">✓ I SUBMITTED IT, CHECK NOW</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

/** Intake years to pick from, newest first. */
const YEARS = Array.from({ length: new Date().getFullYear() - 2000 + 1 }, (_, i) => new Date().getFullYear() - i);

export function SettingsForm({ batch, hidden }: { batch: number | null; hidden: boolean }) {
  const [state, action] = useActionState<FormState, FormData>(saveSettings, undefined);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label block" htmlFor="batch">
          Batch (the year you joined PSUT)
        </label>
        <select id="batch" name="batch" required defaultValue={batch ?? ""} aria-describedby="batch-help" className="field mt-1 max-w-48">
          <option value="" disabled>
            Pick your batch
          </option>
          {YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <p id="batch-help" className="mt-1 text-xs text-ink/75">
          Required. It puts you on your batch&apos;s scoreboard, and saving takes you there.
        </p>
      </div>
      <label className="flex items-start gap-3">
        <input type="checkbox" name="hidden" defaultChecked={hidden} className="mt-1 h-5 w-5 accent-acm" />
        <span>
          <strong>Hide me from public scoreboards and profiles.</strong>
          <span className="block text-xs text-ink/70">You still see your own stats and can still duel.</span>
        </span>
      </label>
      <SubmitButton>SAVE</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}

export function ApiKeyForm() {
  const [state, action] = useActionState<FormState, FormData>(connectApiKey, undefined);
  return (
    <form action={action} className="space-y-3" autoComplete="off">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="key">Key</label>
          <input id="key" name="key" required className="field mt-1 font-mono text-sm" spellCheck={false} />
        </div>
        <div>
          <label className="label block" htmlFor="secret">Secret</label>
          <input id="secret" name="secret" type="password" required className="field mt-1 font-mono text-sm" spellCheck={false} />
        </div>
      </div>
      <SubmitButton pendingText="CHECKING WITH CODEFORCES…">🔑 CONNECT KEY</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}
