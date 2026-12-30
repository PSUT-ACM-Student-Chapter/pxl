"use client";

import { startTransition, useEffect, useRef } from "react";

/**
 * Shared form submission helper for `useActionState` forms.
 * Keeps typed input on validation errors (React's native `form action={...}` resets inputs
 * on every submit) and resets the form once `state?.ok` succeeds unless `keep` is true.
 */
export function useKeptForm(action: (form: FormData) => void, state: { ok?: string } | undefined, keep = false) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && !keep) ref.current?.reset();
  }, [state, keep]);
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(() => action(form));
  };
  return { ref, onSubmit };
}
