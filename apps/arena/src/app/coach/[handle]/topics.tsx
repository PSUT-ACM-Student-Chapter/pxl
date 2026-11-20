import { dateTimeFmt, hm } from "@/components/format";
import { UserText } from "@/components/UserText";
import { sessionTotal } from "@/lib/coach-stats";
import type { topics, TopicStatus } from "@/lib/coach-topics";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../../training/forms";
import { deleteTopicAction, moveTopicAction, topicStatusAction } from "../actions";
import { TopicForm } from "../forms";
import { type Running, type Session, SessionControl } from "./sessions";

// The learning plan on TOPICS (SPEC-coaching-v2.md, phase 6b).

type Topic = Awaited<ReturnType<typeof topics>>[number];

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATUS: Record<TopicStatus, { label: string; word: string; className: string }> = {
  todo: { label: "TO LEARN", word: "To learn", className: "bg-surface" },
  learning: { label: "LEARNING", word: "Learning", className: "bg-amber" },
  done: { label: "✓ GOT IT", word: "Got it", className: "bg-phosphor" },
};

/**
 * A pair's plan in order. `status` lets the trainee and their current coach
 * set each item's status; `edit` gives the coach the forms to add, edit,
 * reorder and delete items. Each item gets the `running` session's clock, and
 * START SESSION / STOP for the trainee (`self`), and `sessions` (the coach's
 * and managers' view) its total time and session list.
 */
export function TopicPlan({ pairId, list, status, edit, self = false, running = null, sessions = [], now }: { pairId: string; list: Topic[]; status: boolean; edit: boolean; self?: boolean; running?: Running; sessions?: Session[]; now?: Date }) {
  return (
    <div className="space-y-4">
      {list.length === 0 && <p className="font-term text-xl text-ink/70">&gt; no topics yet{edit ? ": add the first one." : "."}</p>}
      {list.length > 0 && (
        <ol className="divide-y-2 divide-ink/10">
          {list.map((t, i) => (
            <li key={t.id} className="space-y-1 py-2 text-sm">
              <div className="flex flex-wrap items-start gap-2">
                <span className={`${badge} ${STATUS[t.status].className}`}>{STATUS[t.status].label}</span>
                <div className="min-w-0 flex-1">
                  {t.link ? (
                    <a href={t.link} target="_blank" rel="noreferrer" className="hover:underline">
                      <UserText as="span" text={t.title} /> ↗
                    </a>
                  ) : (
                    <UserText as="span" text={t.title} />
                  )}
                  {t.total > 0 && <p className="text-ink/80">{t.done}/{t.total} problems done</p>}
                  {t.note && <UserText className="whitespace-pre-wrap text-ink/80" text={t.note} />}
                  {now && <SessionLog list={sessions.filter((s) => s.topicId === t.id)} now={now} />}
                  {t.statusAt && (
                    <p className="text-xs text-ink/70">
                      {STATUS[t.status].word} since {dateTimeFmt.format(t.statusAt)}, set by {t.statusBy ?? "a deleted member"}
                    </p>
                  )}
                </div>
                {now && <SessionControl what="topic" id={t.id} running={running} self={self} serverNow={now.getTime()} />}
                {status && (
                  <form action={topicStatusAction} className="flex flex-wrap gap-1">
                    <input type="hidden" name="topic" value={t.id} />
                    {(Object.keys(STATUS) as TopicStatus[]).map((s) => (
                      <button key={s} name="status" value={s} className="chip" aria-pressed={t.status === s}>
                        {STATUS[s].label}
                      </button>
                    ))}
                  </form>
                )}
              </div>
              {edit && (
                <details>
                  <summary className="cursor-pointer">Edit</summary>
                  <div className="mt-2 space-y-2">
                    <TopicForm pair={pairId} topic={t} />
                    <div className="flex flex-wrap gap-2">
                      {i > 0 && <MoveButton topic={t.id} by="-1" label="▲ UP" />}
                      {i < list.length - 1 && <MoveButton topic={t.id} by="1" label="▼ DOWN" />}
                      <form action={deleteTopicAction}>
                        <input type="hidden" name="topic" value={t.id} />
                        <ConfirmSubmit message={`Delete the topic ${quoteText(t.title)}?${t.total ? " Its problems stay in the set, tied to no topic." : ""}`}>DELETE</ConfirmSubmit>
                      </form>
                    </div>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
      {edit && <TopicForm pair={pairId} />}
    </div>
  );
}

function MoveButton({ topic, by, label }: { topic: string; by: "-1" | "1"; label: string }) {
  return (
    <form action={moveTopicAction}>
      <input type="hidden" name="topic" value={topic} />
      <input type="hidden" name="by" value={by} />
      <button className="chip">{label}</button>
    </form>
  );
}

/** For the coach and managers: total time and sessions on one problem or topic item, opening to the list. */
export function SessionLog({ list, now }: { list: Session[]; now: Date }) {
  if (!list.length) return null;
  return (
    <details className="text-ink/80">
      <summary className="cursor-pointer">
        ⏱ {hm(sessionTotal(list, now))} in {list.length} session{list.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-1 space-y-0.5 text-xs">
        {list.map((s) => (
          <li key={s.id}>
            {dateTimeFmt.format(s.startedAt)} · {s.endedAt ? hm(s.endedAt.getTime() - s.startedAt.getTime()) : "running"}
            {s.autoStopped && " · auto-stopped (no answer to “still there?”)"}
          </li>
        ))}
      </ul>
    </details>
  );
}
