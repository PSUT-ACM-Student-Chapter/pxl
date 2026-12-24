"use client";

import { useSearchParams } from "next/navigation";
import { Button } from "@pxl/ui";
import { useKeptForm } from "@/lib/use-kept-form";
import { joinLecture } from "./actions";

// Why /j/<token> sent the student back to the home page (?e=).
const ERRORS: Record<string, string> = {
  expired: "That QR code has expired. Scan the one on screen now, or type the current code.",
  limited: "Too many wrong codes from this network. Wait a few minutes.",
};

/** The home page's form, with the ?e= error from the URL (needs a <Suspense> around it). */
export function JoinFormFromUrl() {
  const e = useSearchParams().get("e");
  return <JoinForm initialError={e && Object.hasOwn(ERRORS, e) ? ERRORS[e] : undefined} />;
}

export function JoinForm({ initialError, label = "Code on screen" }: { initialError?: string; label?: string }) {
  const [state, submit, pending] = useKeptForm(joinLecture, { error: initialError });
  return (
    <form onSubmit={submit} className="space-y-3">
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
        <Button type="submit" variant="primary" size="md" className="shrink-0" disabled={pending}>
          {pending ? "…" : "Go ▶"}
        </Button>
      </div>
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      <p className="font-term text-lg text-ink/70">
        The code on the projector changes every 30 seconds — scan the QR or type the current one.
      </p>
    </form>
  );
}
