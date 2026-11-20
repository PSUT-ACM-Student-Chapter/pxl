import { Window } from "@/components/Window";

// Shown at once while the page renders on the server (it waits on many queries).
export default function Loading() {
  return (
    <Window title="COACHING.EXE">
      <p className="animate-pulse font-term text-xl text-ink/70" role="status">&gt; loading the coaching page…</p>
    </Window>
  );
}
