"use client";

import { useActionState } from "react";
import { login, type LoginState } from "../actions";
import { Window } from "@/components/Window";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  return (
    <Window title="ADMIN_LOGIN.EXE" className="w-full max-w-sm">
      <form action={action} className="space-y-3">
        <label htmlFor="password" className="label block">Committee password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" className="field" />
        {state.error && <p role="alert" className="font-term text-xl text-signal">! {state.error}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "…" : "LOGIN ▶"}</button>
      </form>
    </Window>
  );
}
