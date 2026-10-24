export function Flash({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: React.ReactNode }) {
  const color = kind === "error" ? "bg-signal text-white" : kind === "ok" ? "bg-phosphor text-ink" : "bg-sky text-ink";
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`border-[3px] border-line px-3 py-2 font-term text-xl ${color}`}>
      {children}
    </p>
  );
}
