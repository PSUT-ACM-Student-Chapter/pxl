"use client";

import { useKeptForm } from "@/lib/use-kept-form";
import { useEffect, useRef } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { createTrainer } from "../actions";

export function NewTrainerForm() {
  const [state, submit, pending] = useKeptForm(createTrainer, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) form.current?.reset();
  }, [state]);

  return (
    <form ref={form} onSubmit={submit} className="space-y-3">
      <label className="label block" htmlFor="name">Name</label>
      <input id="name" name="name" required minLength={2} maxLength={80} autoComplete="off" className="field" />
      {state.error && <p role="alert" className="font-term text-lg text-signal">! {state.error}</p>}
      {state.ok && <p className="font-term text-lg text-acm-dark">&gt; {state.ok}</p>}
      <SubmitButton pending={pending} pendingText="ADDING…">+ ADD TRAINER</SubmitButton>
    </form>
  );
}
