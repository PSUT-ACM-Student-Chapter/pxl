"use client";

import { useFormStatus } from "react-dom";

/** A submit button that locks while its form is saving, so double-clicks can't create duplicates. */
export function SubmitButton({
  children,
  pendingText = "SAVING…",
  className = "btn",
}: {
  children: React.ReactNode;
  pendingText?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? pendingText : children}
    </button>
  );
}
