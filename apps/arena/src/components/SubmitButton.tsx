"use client";

import { useFormStatus } from "react-dom";

/** A submit button that locks while its form is saving, so double-clicks can't create duplicates. */
export function SubmitButton({
  children,
  pendingText = "SAVING…",
  className = "btn",
  pending: pendingProp,
}: {
  children: React.ReactNode;
  pendingText?: string;
  className?: string;
  /** Pass when the form submits via useKeptForm (form status isn't tracked then). */
  pending?: boolean;
}) {
  const status = useFormStatus();
  const pending = pendingProp ?? status.pending;
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? pendingText : children}
    </button>
  );
}
