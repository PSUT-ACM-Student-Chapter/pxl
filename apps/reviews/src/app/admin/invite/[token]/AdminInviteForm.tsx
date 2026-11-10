"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { acceptAdminInvite } from "../../actions";

export function AdminInviteForm({ token }: { token: string }) {
  const [state, submit, pending] = useKeptForm(acceptAdminInvite, {});
  return (
    <form onSubmit={submit} className="space-y-3">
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
