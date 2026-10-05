"use client";

import { useActionState } from "react";
import { acceptInvite, type FormState } from "@/app/trainer/actions";

export function InviteForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(acceptInvite, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <label htmlFor="password" className="label block">New password</label>
      <input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" className="field" />
      <label htmlFor="confirm" className="label block">Confirm password</label>
      <input id="confirm" name="confirm" type="password" required minLength={8} autoComplete="new-password" className="field" />
      {state.error && <p role="alert" className="font-term text-xl text-signal">! {state.error}</p>}
      <button className="btn w-full" disabled={pending}>{pending ? "…" : "SET PASSWORD ▶"}</button>
    </form>
  );
}
