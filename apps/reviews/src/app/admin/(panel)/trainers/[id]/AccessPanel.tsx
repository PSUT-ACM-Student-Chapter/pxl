"use client";

import { useActionState } from "react";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { Window } from "@/components/Window";
import { createInvite, revokeAccess, type InviteState } from "../../../actions";

export function AccessPanel({
  trainerId,
  email,
  hasPassword,
  invitePending,
}: {
  trainerId: string;
  email: string | null;
  hasPassword: boolean;
  invitePending: boolean;
}) {
  const [state, action, pending] = useActionState<InviteState, FormData>(createInvite, {});
  const status = hasPassword ? "ACTIVE" : invitePending ? "INVITE SENT" : "NO ACCESS";

  return (
    <Window title="ACCESS.KEY" bodyClassName="space-y-3 p-5">
      <p className="font-term text-xl">
        &gt; portal login: <span className={hasPassword ? "text-acm-dark" : ""}>{status}</span>
      </p>
      <form action={action} className="space-y-3">
        <input type="hidden" name="id" value={trainerId} />
        <label htmlFor="email" className="label block">Trainer email</label>
        <input id="email" name="email" type="email" required defaultValue={email ?? ""} className="field" />
        <button className="btn" disabled={pending}>
          {pending ? "…" : hasPassword ? "↻ NEW PASSWORD LINK" : "✉ CREATE INVITE LINK"}
        </button>
      </form>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      {state.link && (
        <div className="space-y-1 border-2 border-ink bg-white p-3">
          <p className="label">Send this to the trainer (valid 7 days, works once):</p>
          <input readOnly value={state.link} className="field font-term text-base" onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      {(hasPassword || invitePending) && (
        <form action={revokeAccess}>
          <input type="hidden" name="id" value={trainerId} />
          <ConfirmSubmit
            label="✕ REVOKE ACCESS"
            title="REVOKE.EXE"
            message="They'll be logged out everywhere and their invite link stops working. Their lectures and reviews stay."
            confirmLabel="REVOKE"
          />
        </form>
      )}
    </Window>
  );
}
