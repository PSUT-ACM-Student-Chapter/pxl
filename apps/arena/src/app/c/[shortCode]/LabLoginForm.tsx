"use client";

import { useActionState, useState, useTransition } from "react";
import { teamPasscodeLoginAction, teammateArenaLoginAction, type LabLoginState } from "./actions";

export function LabLoginForm({
  shortCode,
  signedInName,
}: {
  shortCode: string;
  signedInName: string | null;
}) {
  const boundPasscode = teamPasscodeLoginAction.bind(null, shortCode);
  const [state, formAction, pending] = useActionState<LabLoginState, FormData>(boundPasscode, {});
  const [arenaError, setArenaError] = useState<string | null>(null);
  const [arenaPending, startArena] = useTransition();
  const [showPasscode, setShowPasscode] = useState(false);

  return (
    <div className="space-y-6">
      <form action={formAction} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="icpc-username" className="block font-term text-lg uppercase tracking-wide text-ink/80">
            Team Username
          </label>
          <input
            id="icpc-username"
            name="username"
            type="text"
            autoComplete="username"
            autoFocus
            required
            placeholder="e.g. bit-wizards or team01"
            className="w-full border-2 border-line bg-surface px-4 py-3 font-mono text-lg text-ink outline-none focus:border-acm"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="icpc-passcode" className="block font-term text-lg uppercase tracking-wide text-ink/80">
              Desk Passcode
            </label>
            <button
              type="button"
              onClick={() => setShowPasscode((v) => !v)}
              className="font-mono text-xs uppercase text-ink/65 underline hover:text-ink"
            >
              {showPasscode ? "Hide" : "Show"}
            </button>
          </div>
          <input
            id="icpc-passcode"
            name="passcode"
            type={showPasscode ? "text" : "password"}
            autoComplete="current-password"
            required
            placeholder="XXXX-XXXX"
            className="w-full border-2 border-line bg-surface px-4 py-3 font-mono text-lg tracking-widest uppercase text-ink outline-none focus:border-acm"
          />
        </div>

        {state.error && (
          <p className="border-2 border-signal bg-signal/10 px-3 py-2 font-term text-base text-signal">
            {state.error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="btn btn-primary w-full py-3 text-base"
        >
          {pending ? "SIGNING IN..." : "ENTER CONTEST →"}
        </button>
      </form>

      <div className="flex items-center gap-3 text-ink/50">
        <div className="h-px flex-1 bg-line/40" />
        <span className="font-term text-sm uppercase">or use a teammate&apos;s Arena account</span>
        <div className="h-px flex-1 bg-line/40" />
      </div>

      <div className="space-y-2">
        {arenaError && (
          <p className="border-2 border-signal bg-signal/10 px-3 py-2 font-term text-base text-signal">
            {arenaError}
          </p>
        )}
        <button
          type="button"
          disabled={arenaPending}
          onClick={() => {
            setArenaError(null);
            startArena(async () => {
              try {
                const res = await teammateArenaLoginAction(shortCode);
                if (res?.error) setArenaError(res.error);
              } catch (err) {
                if (err && typeof err === "object" && "digest" in err && String((err as { digest?: unknown }).digest).startsWith("NEXT_REDIRECT")) {
                  throw err;
                }
                setArenaError("Could not reach Arena right now. Please try again.");
              }
            });
          }}
          className="btn btn-ghost w-full py-2.5"
        >
          {arenaPending
            ? "CHECKING TEAM..."
            : signedInName
              ? `CONTINUE AS ${signedInName.toUpperCase()}`
              : "SIGN IN WITH ARENA ACCOUNT"}
        </button>
      </div>
    </div>
  );
}
