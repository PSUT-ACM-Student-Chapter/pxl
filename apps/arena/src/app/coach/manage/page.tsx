import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Handle } from "@/components/Handle";
import { Window } from "@/components/Window";
import { dayMonthFmt } from "@/components/format";
import { requireUser } from "@/lib/auth";
import { coachList, isManager, MAX_MANAGER_CAPACITY } from "@/lib/coaching";
import { ConfirmSubmit } from "../../training/forms";
import { approveCoachAction, removeCoachAction, setCapacityAction } from "../actions";

export const metadata: Metadata = { title: "Coaching panel · PXL Arena" };

/** The coaching panel: approve or decline volunteers, change caps, remove coaches. Heads of training and admins only. */
export default async function ManageCoachingPage() {
  const me = await requireUser();
  if (!(await isManager(me))) notFound();
  const list = await coachList();
  const waiting = list.filter((c) => !c.approvedAt);
  const active = list.filter((c) => c.approvedAt);

  return (
    <div className="space-y-6">
      <div>
        <p className="font-term text-lg text-ink/70">
          <Link href="/coach" className="hover:underline">COACHING</Link> /
        </p>
        <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">COACHING PANEL</h1>
        <p className="font-term text-xl text-acm-dark">
          &gt; {active.length} coach{active.length === 1 ? "" : "es"} · {waiting.length} waiting
        </p>
      </div>

      <Window title={`WAITING_FOR_APPROVAL (${waiting.length})`}>
        {waiting.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nobody waiting.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {waiting.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p>
                    {c.handle && <Handle handle={c.handle} rating={c.rating} />}{" "}
                    <span className="text-ink/70">
                      {c.name} · {c.rating ?? "unrated"} · wants {c.capacity} · since {dayMonthFmt.format(c.createdAt)}
                    </span>
                  </p>
                  {c.bio && <p className="text-ink/80">{c.bio}</p>}
                </div>
                <form action={approveCoachAction}>
                  <input type="hidden" name="user" value={c.id} />
                  <button className="btn">✓ APPROVE</button>
                </form>
                <form action={removeCoachAction}>
                  <input type="hidden" name="user" value={c.id} />
                  <ConfirmSubmit message={`Turn ${c.handle} down as a coach?`}>DECLINE</ConfirmSubmit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>

      <Window title={`COACHES (${active.length})`}>
        {active.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; no approved coaches yet.</p>
        ) : (
          <ul className="divide-y-2 divide-ink/10">
            {active.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  {c.handle && <Handle handle={c.handle} rating={c.rating} />} <span className="text-ink/70">{c.name} · {c.rating ?? "unrated"}</span>
                </span>
                <form action={setCapacityAction} className="flex items-center gap-1">
                  <input type="hidden" name="user" value={c.id} />
                  <select name="capacity" defaultValue={c.capacity} aria-label={`${c.handle}'s cap`} className="field w-auto py-1">
                    {Array.from({ length: MAX_MANAGER_CAPACITY }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                  <button className="chip">SET CAP</button>
                </form>
                <form action={removeCoachAction}>
                  <input type="hidden" name="user" value={c.id} />
                  <ConfirmSubmit message={`Remove ${c.handle} as a coach?`}>REMOVE</ConfirmSubmit>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
