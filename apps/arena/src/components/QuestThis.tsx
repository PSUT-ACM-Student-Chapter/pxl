"use client";

import Link from "next/link";
import { useActionState } from "react";
import { type ActionResult, questThis } from "@/app/quest-actions";
import { SubmitButton } from "./SubmitButton";

/** "Make it my gitgud": turns a suggested problem into the member's active gitgud. */
export function QuestThis({ problemKey, compact = false }: { problemKey: string; compact?: boolean }) {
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
      <SubmitButton pendingText="…" className={compact ? "border-2 border-line bg-amber px-2 py-0.5 font-pixel text-[8px] hover:brightness-105" : "btn"}>
        {compact ? "GITGUD IT" : "▶ MAKE IT MY GITGUD"}
      </SubmitButton>
      {state && !state.ok && <span className="text-xs text-signal">{state.error}</span>}
    </form>
  );
}
