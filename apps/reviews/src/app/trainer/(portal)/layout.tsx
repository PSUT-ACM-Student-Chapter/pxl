import Link from "next/link";
import { Window } from "@/components/Window";
import { requireTrainer } from "@/lib/auth";
import { currentTrainerPolicy } from "@/lib/policy";
import { trainerLogout } from "../actions";

export default async function TrainerLayout({ children }: LayoutProps<"/trainer">) {
  const me = await requireTrainer();
  const policy = await currentTrainerPolicy();
  const gate = policy.feature("trainer.portal");

  if (!gate.visible) {
    return (
      <div className="mx-auto max-w-xl py-8">
        <Window title="PORTAL_PAUSED.TXT">
          <div className="space-y-4">
            <p className="font-pixel text-xs text-navy">TRAINER PORTAL UNAVAILABLE</p>
            <p className="font-term text-xl">&gt; {gate.message || "The trainer portal is temporarily paused by the committee."}</p>
            <form action={trainerLogout}>
              <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
            </form>
          </div>
        </Window>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <nav className="flex items-center gap-3">
        <Link href="/trainer" className="font-pixel text-xs text-navy hover:underline">▣ MY LECTURES</Link>
        <span className="ml-auto font-term text-lg">&gt; {me.name}</span>
        <form action={trainerLogout}>
          <button className="btn btn-ghost !px-3 !py-2 !text-[10px]">LOGOUT</button>
        </form>
      </nav>
      {gate.access === "read_only" && (
        <div role="status" className="border-2 border-ink bg-amber px-4 py-2">
          <p className="font-pixel text-[9px]">READ-ONLY MODE · TRAINER PORTAL</p>
          <p className="font-term text-lg">&gt; {gate.message || "Viewing is open while edits are temporarily paused."}</p>
        </div>
      )}
      {children}
    </div>
  );
}
