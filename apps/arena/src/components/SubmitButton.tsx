"use client";

import { useEffect, useRef } from "react";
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
  // Drives the loading bar (nav/LoadingBar): on while the action runs, off when it returns, even when the page stays.
  const was = useRef(false);
  useEffect(() => {
    if (was.current !== pending) window.dispatchEvent(new Event(pending ? "pxl:start" : "pxl:done"));
    was.current = pending;
  }, [pending]);
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? pendingText : children}
    </button>
  );
}
