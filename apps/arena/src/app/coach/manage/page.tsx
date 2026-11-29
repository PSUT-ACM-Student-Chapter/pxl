import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Handle } from "@/components/Handle";
import { MANAGE_TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { dayMonthFmt } from "@/components/format";
import { requireUser } from "@/lib/auth";
import { coachingTree, coachList, isManager, MAX_MANAGER_CAPACITY, traineeTable } from "@/lib/coaching";
import { sortTrainees, TRAINEE_SORTS, traineeFlags, treeRoots } from "@/lib/coach-stats";
import { rankInk } from "@/lib/scoring";
import { serverNow } from "@/lib/clock";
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

/** The TRAINEES tab's columns: `?sort=` key, heading, and whether that sort goes up (sortTrainees puts the worst first). */
const COLUMNS: { sort: (typeof TRAINEE_SORTS)[number]; label: string; numeric?: boolean; up?: boolean }[] = [
  { sort: "trainee", label: "TRAINEE", up: true },
  { sort: "coach", label: "COACH", up: true },
  { sort: "last", label: "LAST SOLVE", numeric: true },
  { sort: "solves", label: "SOLVES 14D", numeric: true, up: true },
  { sort: "overdue", label: "OVERDUE", numeric: true },
  { sort: "fails", label: "RULE FAILS 30D", numeric: true },
  { sort: "block", label: "BLOCK", numeric: true, up: true },
];

/**
 * The coaching panel. TREE: approve or decline volunteers, change caps, remove
 * coaches, pair members, see the tree. TRAINEES: every active pair's numbers
 * with red flags, sortable by `?sort=`. Heads of training and admins only.
 */
export default async function ManageCoachingPage({ searchParams }: PageProps<"/coach/manage">) {
  const me = await requireUser();
  if (!(await isManager(me))) notFound();
  const { tab: asked, sort } = await searchParams;
  const tab = asked === "trainees" ? "trainees" : "tree";
  const now = new Date(await serverNow());
  const [list, tree, table] = await Promise.all([coachList(), coachingTree(), tab === "trainees" ? traineeTable(now) : []]);
  const rows = sortTrainees(table, String(sort ?? ""));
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

      <Tabs
        label="Coaching panel"
        tabs={[
          { href: "/coach/manage", ...MANAGE_TABS.tree, current: tab === "tree" },
          { href: "/coach/manage?tab=trainees", ...MANAGE_TABS.trainees, current: tab === "trainees", count: tree.filter((p) => p.traineeId).length },
        ]}
      />

      {tab === "trainees" && (
        <Window title={`TRAINEES (${rows.length})`} tour="coach-manage-trainees">
          {rows.length === 0 ? (
            <p className="font-term text-xl text-ink/70">&gt; nobody is paired yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="text-left font-pixel text-[8px] text-ink/70">
                    {COLUMNS.map((c) => (
                      <th key={c.sort} aria-sort={sort === c.sort ? (c.up ? "ascending" : "descending") : undefined} className={`py-1 pr-2 ${c.numeric ? "text-right" : ""}`}>
                        <Link href={`/coach/manage?tab=trainees&sort=${c.sort}`} className={`hover:underline ${sort === c.sort ? "text-ink" : ""}`}>
                          {c.label}{sort === c.sort ? (c.up ? " ▲" : " ▼") : ""}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-ink/10">
                  {rows.map((r) => {
                    const flags = traineeFlags(r);
                    const cell = (flag: boolean, text: string) => (
                      <td className={`py-1.5 pr-2 text-right font-term text-lg ${flag ? "bg-signal/10 text-signal" : ""}`}>
                        {text}
                        {flag && <span className="sr-only"> (red flag)</span>}
                      </td>
                    );
                    return (
                      <tr key={r.id}>
                        <td className="py-1.5 pr-2">
                          {r.trainee ? (
                            <Link href={`/coach/${encodeURIComponent(r.trainee)}`} className="font-semibold hover:underline" style={{ color: rankInk(r.traineeRating ?? 0) }}>
                              {r.trainee}
                            </Link>
                          ) : (
                            "no handle"
                          )}
                        </td>
                        <td className="py-1.5 pr-2">{r.coach ? <Handle handle={r.coach} rating={r.coachRating} /> : "deleted member"}</td>
                        {cell(flags.last, r.daysSince === null ? "never" : `${r.daysSince}d ago`)}
                        {cell(flags.solves, String(r.solves14))}
                        {cell(flags.overdue, String(r.overdue))}
                        {cell(flags.fails, String(r.fails))}
                        {cell(false, r.block ? `${r.block.done}/${r.block.total}` : "—")}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Window>
      )}

      {tab === "tree" && (
        <>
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

          <Window title={`THE_TREE (${tree.length})`} tour="coach-manage-tree">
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
        </>
      )}
    </div>
  );
}
