import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Handle } from "@/components/Handle";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { dayMonthFmt } from "@/components/format";
import { requireUser } from "@/lib/auth";
import { coachingTree, coachList, isManager, MAX_MANAGER_CAPACITY } from "@/lib/coaching";
import { treeRoots } from "@/lib/coach-stats";
import { ConfirmSubmit } from "../../training/forms";
import { approveCoachAction, endPairAction, removeCoachAction, setCapacityAction } from "../actions";
import { PairForm } from "../forms";

export const metadata: Metadata = { title: "Coaching panel · PXL Arena" };

type Pair = Awaited<ReturnType<typeof coachingTree>>[number];

/** One coach's trainees, each with their own trainees nested below (the tree has no loops; `seen` guards anyway). */
function Branch({ coachId, pairs, trainees, seen }: { coachId: string; pairs: Map<string, Pair>; trainees: Map<string, string[]>; seen: Set<string> }) {
  const below = (trainees.get(coachId) ?? []).filter((id) => !seen.has(id));
  if (!below.length) return null;
  return (
    <ul className="ml-4 border-l-2 border-ink/10 pl-3">
      {below.map((id) => {
        const p = pairs.get(id)!;
        return (
          <li key={p.id} className="py-1">
            <span className="flex flex-wrap items-center gap-2">
              {p.traineeHandle ? <Handle handle={p.traineeHandle} rating={p.traineeRating} /> : "deleted member"}
              <span className="text-ink/70">since {dayMonthFmt.format(p.startedAt)}</span>
              <form action={endPairAction}>
                <input type="hidden" name="pair" value={p.id} />
                <ConfirmSubmit message={`End ${p.coachHandle ?? "this coach"} coaching ${p.traineeHandle ?? "this member"}?`}>END</ConfirmSubmit>
              </form>
            </span>
            <Branch coachId={id} pairs={pairs} trainees={trainees} seen={new Set([...seen, id])} />
          </li>
        );
      })}
    </ul>
  );
}

/** The coaching panel: approve or decline volunteers, change caps, remove coaches, pair members, see the tree. Heads of training and admins only. */
export default async function ManageCoachingPage() {
  const me = await requireUser();
  if (!(await isManager(me))) notFound();
  const [list, tree] = await Promise.all([coachList(), coachingTree()]);
  const known = tree.flatMap((p) => (p.coachId && p.traineeId ? [{ coachId: p.coachId, traineeId: p.traineeId }] : []));
  const { roots, trainees } = treeRoots(known);
  const pairByTrainee = new Map(tree.flatMap((p) => (p.traineeId ? [[p.traineeId, p] as const] : [])));
  const rootPair = (id: string) => tree.find((p) => p.coachId === id)!;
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
          &gt; {active.length} coach{active.length === 1 ? "" : "es"} · {waiting.length} waiting · {tree.length} pair{tree.length === 1 ? "" : "s"}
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
                  {c.bio && <UserText className="text-ink/80" text={c.bio} />}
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

      <Window title="PAIR_DIRECTLY.EXE">
        <div className="space-y-3">
          <p className="text-sm">Pair an approved coach with a member who has no coach. Their cap doesn&apos;t apply; nobody can coach someone above them.</p>
          <PairForm />
        </div>
      </Window>

      <Window title={`THE_TREE (${tree.length})`}>
        {tree.length === 0 ? (
          <p className="font-term text-xl text-ink/70">&gt; nobody is paired yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {roots.map((id) => {
              const p = rootPair(id);
              return (
                <li key={id}>
                  {p.coachHandle ? <Handle handle={p.coachHandle} rating={p.coachRating} /> : "deleted member"}
                  <Branch coachId={id} pairs={pairByTrainee} trainees={trainees} seen={new Set([id])} />
                </li>
              );
            })}
            {tree
              .filter((p) => !p.coachId || !p.traineeId)
              .map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  {p.coachHandle ?? "deleted member"} → {p.traineeHandle ?? "deleted member"}
                  <form action={endPairAction}>
                    <input type="hidden" name="pair" value={p.id} />
                    <ConfirmSubmit message="End this pair?">END</ConfirmSubmit>
                  </form>
                </li>
              ))}
          </ul>
        )}
      </Window>
    </div>
  );
}
