export function Flash({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: React.ReactNode }) {
  const color = kind === "error" ? "bg-signal text-white" : kind === "ok" ? "bg-phosphor text-ink" : "bg-sky text-ink";
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`border-[3px] border-line px-3 py-2 font-term text-xl ${color}`}>
      {children}
    </p>
  );
}

/** What a form's action answered (an error, or what it did), announced to screen readers as it changes. */
export function FormResult({ state }: { state: { error?: string; ok?: string } | undefined }) {
  return (
    <div aria-live="polite">
      {state?.error && <Flash>{state.error}</Flash>}
      {state?.ok && <Flash kind="ok">{state.ok}</Flash>}
    </div>
  );
}
