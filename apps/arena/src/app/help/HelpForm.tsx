"use client";

import { useActionState, useState } from "react";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { sendFeedback, type HelpState } from "./actions";

const KINDS = {
  idea: { label: "💡 SUGGEST AN ADD-ON", title: "e.g. A dark mode for the IDE", body: "What should the Arena have, and how would you use it?" },
  bug: { label: "🐞 REPORT A BUG", title: "e.g. RUN button does nothing on Safari", body: "What did you do, what did you expect, and what happened instead? Your browser and device help too." },
} as const;

export function HelpForm({ initialKind, page, limits }: { initialKind: "idea" | "bug"; page: string; limits: { title: number; body: number } }) {
  const [kind, setKind] = useState<"idea" | "bug">(initialKind);
  const [state, action] = useActionState<HelpState, FormData>(sendFeedback, undefined);
  return (
    <form action={action} key={state?.ok} className="space-y-4">
      <fieldset>
        <legend className="label">What is it?</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => (
            <label key={k} className={`chip cursor-pointer ${kind === k ? "!bg-amber" : ""}`}>
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
              {KINDS[k].label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="help-title" className="label block">
          Title
        </label>
        <input id="help-title" name="title" required minLength={3} maxLength={limits.title} placeholder={KINDS[kind].title} className="field mt-1" />
      </div>
      <div>
        <label htmlFor="help-body" className="label block">
          Details
        </label>
        <textarea id="help-body" name="body" required minLength={10} maxLength={limits.body} rows={6} placeholder={KINDS[kind].body} className="field mt-1" />
      </div>
      <div>
        <label htmlFor="help-page" className="label block">
          Page (optional)
        </label>
        <input id="help-page" name="page" defaultValue={page} maxLength={200} placeholder="/gitgud" className="field mt-1 font-mono text-sm" />
        <p className="mt-1 text-xs text-ink/70">Where it happened, or where the add-on would go. Filled in with the page you came from.</p>
      </div>
      <SubmitButton pendingText="SENDING…">SEND ▶</SubmitButton>
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </form>
  );
}
