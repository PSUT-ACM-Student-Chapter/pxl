"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { SubmitButton } from "@/components/SubmitButton";
import { inviteAdmin } from "../../actions";

export function InviteAdminForm() {
  const [state, submit, pending] = useKeptForm(inviteAdmin, {});
  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="name" className="label block">Name</label>
      <input id="name" name="name" className="field" placeholder="(not needed for a password reset)" />
      <label htmlFor="email" className="label block">Email</label>
      <input id="email" name="email" type="email" required className="field" />
      <SubmitButton pending={pending} pendingText="CREATING…">✉ CREATE INVITE LINK</SubmitButton>
      <p className="font-term text-lg text-ink/70">&gt; also works as a password reset for an existing admin.</p>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      {state.link && (
        <div className="space-y-1 border-2 border-ink bg-white p-3">
          <p className="label">Send this to them (valid 7 days, works once):</p>
          <input readOnly value={state.link} className="field font-term text-base" onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
    </form>
  );
}
