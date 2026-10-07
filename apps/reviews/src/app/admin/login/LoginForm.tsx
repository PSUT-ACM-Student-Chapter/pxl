"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { login, setupFirstAdmin } from "../actions";
import { Window } from "@/components/Window";

export function LoginForm() {
  const [state, submit, pending] = useKeptForm(login, {});
  return (
    <Window title="ADMIN_LOGIN.EXE" className="w-full max-w-sm">
      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="email" className="label block">Email</label>
        <input id="email" name="email" type="email" required autoComplete="username" className="field" />
        <label htmlFor="password" className="label block">Password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" className="field" />
        {state.error && <p role="alert" className="font-term text-xl text-signal">! {state.error}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "…" : "LOGIN ▶"}</button>
        <p className="font-term text-lg text-ink/70">No account? Ask another committee admin for an invite link.</p>
      </form>
    </Window>
  );
}

/** Shown only while no admin account exists. */
export function SetupForm() {
  const [state, submit, pending] = useKeptForm(setupFirstAdmin, {});
  return (
    <Window title="FIRST_SETUP.EXE" className="w-full max-w-sm">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm">
          No admin accounts yet. Use the committee <strong>setup password</strong> (ADMIN_PASSWORD) once to create your
          own account. After that, admins log in with their own email and password.
        </p>
        <label htmlFor="setupPassword" className="label block">Setup password</label>
        <input id="setupPassword" name="setupPassword" type="password" required className="field" />
        <label htmlFor="name" className="label block">Your name</label>
        <input id="name" name="name" required minLength={2} className="field" />
        <label htmlFor="email" className="label block">Your email</label>
        <input id="email" name="email" type="email" required autoComplete="username" className="field" />
        <label htmlFor="password" className="label block">Choose a password</label>
        <input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" className="field" />
        {state.error && <p role="alert" className="font-term text-xl text-signal">! {state.error}</p>}
        <button className="btn w-full" disabled={pending}>{pending ? "…" : "CREATE MY ADMIN ACCOUNT ▶"}</button>
      </form>
    </Window>
  );
}
