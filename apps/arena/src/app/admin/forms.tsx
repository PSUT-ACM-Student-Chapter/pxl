"use client";

import { useActionState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { addToAllowlist, setSeasonStart, syncNow, type AdminState } from "./actions";

function Result({ state }: { state: AdminState }) {
  if (state?.error) return <Flash>{state.error}</Flash>;
  if (state?.ok) return <Flash kind="ok">{state.ok}</Flash>;
  return null;
}

export function AllowForm() {
  const [state, action] = useActionState<AdminState, FormData>(addToAllowlist, undefined);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <input name="email" type="email" required placeholder="graduate@gmail.com" className="field" />
        <select name="kind" className="field" defaultValue="alumni">
          <option value="alumni">alumni</option>
          <option value="trainer">trainer</option>
        </select>
      </div>
      <input name="note" placeholder="note (e.g. 'ICPC 2025 team')" className="field" />
      <SubmitButton>+ ALLOW</SubmitButton>
      <Result state={state} />
    </form>
  );
}

export function SeasonForm({ current }: { current: string }) {
  const [state, action] = useActionState<AdminState, FormData>(setSeasonStart, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <div>
        <label className="label block" htmlFor="date">Season starts</label>
        <input id="date" name="date" type="date" defaultValue={current} className="field mt-1" />
      </div>
      <SubmitButton>SAVE</SubmitButton>
      <div className="w-full"><Result state={state} /></div>
    </form>
  );
}

export function SyncForm() {
  const [state, action] = useActionState<AdminState, FormData>(syncNow, undefined);
  return (
    <form action={action} className="space-y-3">
      <SubmitButton pendingText="SYNCING (UP TO A MINUTE)…">↻ SYNC WITH CODEFORCES NOW</SubmitButton>
      <Result state={state} />
    </form>
  );
}
