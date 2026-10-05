"use client";

import { useActionState, useEffect, useRef } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { createTrainer, type FormState } from "../actions";

export function NewTrainerForm() {
  const [state, action] = useActionState<FormState, FormData>(createTrainer, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);

  return (
    <form ref={form} action={action} className="space-y-3">
      <label className="label block" htmlFor="name">Name</label>
      <input id="name" name="name" required minLength={2} maxLength={80} autoComplete="off" className="field" />
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      {state.ok && <p className="font-term text-lg text-acm-dark">&gt; {state.ok}</p>}
      <SubmitButton pendingText="ADDING…">+ ADD TRAINER</SubmitButton>
    </form>
  );
}
