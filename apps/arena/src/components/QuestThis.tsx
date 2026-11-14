"use client";

import Link from "next/link";
import { useActionState } from "react";
import { type ActionResult, questThis } from "@/app/quest-actions";
import { SubmitButton } from "./SubmitButton";

/**
 * "Make it my gitgud": turns a suggested problem into the member's active gitgud.
 * `range` (a pick from a rating range) makes it a range gitgud: the rating stays hidden.
 */
export function QuestThis({ problemKey, compact = false, range }: { problemKey: string; compact?: boolean; range?: [number, number] }) {
  const [state, action] = useActionState<ActionResult | null, FormData>((_prev, form) => questThis(form), null);
  if (state?.ok) {
    return (
      <span className="font-term text-lg text-acm-dark">
        ✓ gitgud started <Link href="/gitgud" className="chip ml-1 align-middle">TRACK IT ▶</Link>
      </span>
    );
  }
  return (
    <form action={action} className="inline-flex flex-col items-start gap-1">
      <input type="hidden" name="problem" value={problemKey} />
      {range && (
        <>
          <input type="hidden" name="from" value={range[0]} />
          <input type="hidden" name="to" value={range[1]} />
        </>
      )}
      <SubmitButton pendingText="…" className={compact ? "border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[8px] hover:brightness-105" : "btn"}>
        {compact ? "GITGUD IT" : "▶ MAKE IT MY GITGUD"}
      </SubmitButton>
      {state && !state.ok && <span className="text-xs text-signal">{state.error}</span>}
    </form>
  );
}
