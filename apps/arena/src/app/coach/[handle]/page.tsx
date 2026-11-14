import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { dateTimeFmt } from "@/components/format";
import { Handle } from "@/components/Handle";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { problemUrl } from "@/lib/cf";
import { serverNow } from "@/lib/clock";
import { assignmentState, assignmentSummary, type AssignmentState } from "@/lib/coach-stats";
import { coachingAccess, memberForPage, problemSet } from "@/lib/coaching";
import { ConfirmSubmit } from "../../training/forms";
import { unassignAction } from "../actions";
import { AssignForm } from "../forms";

export const metadata: Metadata = { title: "Coaching · PXL Arena" };

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATE_BADGE: Record<AssignmentState, { label: string; className: string }> = {
  done: { label: "✓ DONE", className: "bg-phosphor" },
  open: { label: "TO DO", className: "bg-surface" },
  overdue: { label: "OVERDUE", className: "bg-signal text-white" },
};

/**
 * One member's coaching: their problem set from the current pair. The member,
 * their current coach and managers see it; a past coach sees only the pairs
 * they coached; anyone else gets a 404 (coachingAccess).
 */
export default async function TraineePage({ params }: PageProps<"/coach/[handle]">) {
  const me = await requireUser();
  const trainee = await memberForPage(decodeURIComponent((await params).handle));
  const access = trainee && (await coachingAccess(me, trainee.id));
  if (!trainee || !access) notFound();
  const pair = access.current;
  const [set, now] = await Promise.all([pair ? problemSet(pair.id, trainee.id) : [], serverNow().then((t) => new Date(t))]);
  const sum = assignmentSummary(set, now);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
              COACHING <Handle handle={trainee.handle} rating={trainee.rating} />
            </h1>
            <p className="font-term text-xl text-acm-dark">
              &gt; {access.role === "self" ? "your problem set from your coach." : access.role === "coach" ? "your trainee: pick their problems and watch them tick off." : access.role === "past" ? "you coached them before." : "their coaching, as the head of training sees it."}
            </p>
          </div>
        </div>
        <Link href="/coach" className="btn btn-ghost">◀ COACHING</Link>
      </div>

      {access.role === "past" ? (
        <Window title="PAST_COACH.EXE">
          <p className="font-term text-xl text-ink/70">&gt; you&apos;re not their coach any more, so their current problem set is theirs and their coach&apos;s.</p>
        </Window>
      ) : !pair ? (
        <Window title="PROBLEM_SET.EXE">
          <p className="font-term text-xl text-ink/70">&gt; no coach right now{access.role === "self" ? ": join the pool on the coaching page." : "."}</p>
        </Window>
      ) : (
        <Window title={`PROBLEM_SET (${sum.done}/${sum.total} DONE${sum.overdue ? ` · ${sum.overdue} OVERDUE` : ""})`}>
          <div className="space-y-4">
            {access.role === "coach" && <AssignForm pair={pair.id} />}
            {set.length === 0 ? (
              <p className="font-term text-xl text-ink/70">&gt; nothing assigned yet.</p>
            ) : (
              <ul className="divide-y-2 divide-ink/10">
                {set.map((a) => {
                  const state = STATE_BADGE[assignmentState(a, now)];
                  return (
                    <li key={a.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
                      <span className={`${badge} ${state.className}`}>{state.label}</span>
                      <div className="min-w-0 flex-1">
                        <a href={problemUrl(a.problemKey)} target="_blank" rel="noreferrer" className="hover:underline">
                          {a.problemKey.replace("-", "")} · {a.name}
                        </a>
                        <span className="text-ink/70">
                          {a.rating && ` · ${a.rating}`}
                          {a.dueAt && ` · due ${dateTimeFmt.format(a.dueAt)}`}
                        </span>
                        {a.note && <p className="text-ink/80">{a.note}</p>}
                      </div>
                      {access.role === "coach" && (
                        <form action={unassignAction}>
                          <input type="hidden" name="assignment" value={a.id} />
                          <ConfirmSubmit message={`Take ${a.problemKey.replace("-", "")} out of the set?`}>REMOVE</ConfirmSubmit>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Window>
      )}
    </div>
  );
}
