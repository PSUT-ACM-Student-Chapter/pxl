"use client";

import { useActionState } from "react";
import { Window } from "@/components/Window";
import { trainerLogin, type FormState } from "../actions";

export function TrainerLoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(trainerLogin, {});
  return (
    <Window title="TRAINER_LOGIN.EXE" className="w-full max-w-sm">
      <form action={action} className="space-y-3">
        <label htmlFor="email" className="label block">Email</label>
        <input id="email" name="email" type="email" required autoComplete="username" className="field" />
        <label htmlFor="password" className="label block">Password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" className="field" />
        {state.error && <p role="alert" className="font-term text-xl text-signal">! {state.error}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "…" : "LOGIN ▶"}</button>
        <p className="font-term text-lg text-ink/70">No account? Ask the committee for an invite link.</p>
      </form>
    </Window>
  );
}
