"use client";

import { useActionState } from "react";
import { joinLecture, type JoinState } from "./actions";

export function JoinForm({ initialError, label = "Code on screen" }: { initialError?: string; label?: string }) {
  const [state, action, pending] = useActionState<JoinState, FormData>(joinLecture, { error: initialError });
  return (
    <form action={action} className="space-y-3">
      <label htmlFor="code" className="label block">{label}</label>
      <div className="flex gap-3">
        <input
          id="code"
          name="code"
          required
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={8}
          placeholder="e.g. K7Q2MX"
          className="field font-pixel text-sm uppercase tracking-widest"
        />
        <button className="btn shrink-0" disabled={pending}>{pending ? "…" : "GO ▶"}</button>
      </div>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <p className="font-term text-lg text-ink/70">
        The code on the projector changes every 30 seconds — scan the QR or type the current one.
      </p>
    </form>
  );
}
