"use client";

import { type ReactNode, useEffect, useState, useTransition } from "react";
import { dateTimeFmt, hm } from "@/components/format";
import { UserText } from "@/components/UserText";
import { sessionTotal } from "@/lib/coach-stats";
import type { topics, TopicStatus } from "@/lib/coach-topics";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../../training/forms";
import { deleteTopicAction, moveTopicAction, reorderTopicsAction, topicStatusAction } from "../actions";
import { type BlockChoice, TopicForm } from "../forms";
import { TOPIC_STATUS as STATUS } from "./blocks";
import { type Running, type Session, SessionControl } from "./sessions";

// The learning plan on PLAN (and read-only in past history).

type Topic = Awaited<ReturnType<typeof topics>>[number];

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";

/**
 * A pair's plan in order. `status` lets the trainee and their current coach
 * set each item's status; `edit` gives the coach drag-and-drop / ↑↓ reordering
 * and focused edit panels (unified with LectureProblemsEditor). Each item gets
 * the `running` session's clock, and START SESSION / STOP for the trainee (`self`),
 * and `sessions` (the coach's and managers' view) its total time and session list.
 */
export function TopicPlan({
  pairId,
  list,
  status,
  edit,
  self = false,
  running = null,
  sessions = [],
  now,
  traineeReach,
  discordInviteUrl,
}: {
  pairId: string;
  list: Topic[];
  status: boolean;
  edit: boolean;
  self?: boolean;
  running?: Running;
  sessions?: Session[];
  now?: Date;
  traineeReach?: { total: number; inApp: number; discord: number; emailBackup: number } | null;
  discordInviteUrl?: string | null;
}) {
  const [items, setItems] = useState<Topic[]>(list);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      setItems(list);
      setOrderMsg(null);
    }, 0);
    return () => clearTimeout(t);
  }, [list]);

  const commitReorder = (next: Topic[]) => {
    setItems(next);
    setOrderMsg("Saving…");
    startTransition(async () => {
      const res = await reorderTopicsAction(pairId, next.map((x) => x.id));
      setOrderMsg(res.ok ? "✓ Order saved" : res.error ?? "Failed to save order");
    });
  };

  const moveBy = (id: string, delta: -1 | 1) => {
    const idx = items.findIndex((x) => x.id === id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= items.length) return;
    const next = [...items];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    commitReorder(next);
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId || !edit) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const from = items.findIndex((x) => x.id === dragId);
    const to = items.findIndex((x) => x.id === targetId);
    setDragId(null);
    setOverId(null);
    if (from < 0 || to < 0) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commitReorder(next);
  };

  return (
    <div className="space-y-4">
      {items.length === 0 && <p className="font-term text-xl text-ink/70">&gt; no topics yet{edit ? ": add the first one." : "."}</p>}
      {items.length > 0 && (
        <>
          {edit && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-beige/20 px-3 py-2 text-xs text-ink/70">
              <span>⋮⋮ Drag rows (or use ↑/↓) to reorder</span>
              {(pending || orderMsg) && (
                <span className="border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
                  {pending ? "SAVING…" : orderMsg}
                </span>
              )}
            </div>
          )}
          <ol className={edit ? "space-y-2.5" : "divide-y-2 divide-ink/10"}>
            {items.map((t, i) => {
              const isEditing = editingId === t.id;
              const isDragging = dragId === t.id;
              const isOver = overId === t.id && dragId !== t.id;
              return (
                <li
                  key={t.id}
                  draggable={edit && !isEditing}
                  onDragStart={() => edit && !isEditing && setDragId(t.id)}
                  onDragOver={(e) => {
                    if (!edit) return;
                    e.preventDefault();
                    if (overId !== t.id) setOverId(t.id);
                  }}
                  onDragLeave={() => {
                    if (overId === t.id) setOverId(null);
                  }}
                  onDrop={(e) => {
                    if (!edit) return;
                    e.preventDefault();
                    handleDrop(t.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                  className={
                    edit
                      ? `border-2 border-line bg-surface p-3 text-sm transition-colors ${isDragging ? "opacity-45" : ""} ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`
                      : "space-y-1 py-2 text-sm"
                  }
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    {edit && (
                      <>
                        <span
                          title="Drag to reorder"
                          aria-hidden
                          className="cursor-grab select-none px-0.5 font-mono text-base text-ink/45 hover:text-ink active:cursor-grabbing"
                        >
                          ⋮⋮
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={i === 0 || pending}
                            onClick={() => moveBy(t.id, -1)}
                            title="Move up"
                            aria-label="Move up"
                            className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={i === items.length - 1 || pending}
                            onClick={() => moveBy(t.id, 1)}
                            title="Move down"
                            aria-label="Move down"
                            className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            ↓
                          </button>
                        </div>
                      </>
                    )}
                    <span className={`${badge} ${STATUS[t.status].className}`}>{STATUS[t.status].label}</span>
                    <div className="min-w-0 flex-1">
                      {t.link ? (
                        <a href={t.link} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                          <UserText as="span" text={t.title} /> ↗
                        </a>
                      ) : (
                        <UserText as="span" className="font-semibold" text={t.title} />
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
                    {edit && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingId(isEditing ? null : t.id)}
                          className={`chip cursor-pointer ${isEditing ? "bg-navy text-paper" : ""}`}
                        >
                          {isEditing ? "✕ CLOSE" : "✎ EDIT"}
                        </button>
                        <form action={deleteTopicAction}>
                          <input type="hidden" name="topic" value={t.id} />
                          <ConfirmSubmit message={`Delete the topic ${quoteText(t.title)}?${t.total ? " Its problems stay in the set, tied to no topic." : ""}`}>DELETE</ConfirmSubmit>
                        </form>
                      </>
                    )}
                  </div>
                  {edit && isEditing && (
                    <div className="mt-4 border-t-2 border-line/15 pt-4">
                      <TopicForm pair={pairId} topic={t} traineeReach={traineeReach} discordInviteUrl={discordInviteUrl} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {edit && <TopicForm pair={pairId} traineeReach={traineeReach} discordInviteUrl={discordInviteUrl} />}
    </div>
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

/**
 * One learning-plan topic card inside the unified PLAN view. Renders status,
 * linked title, note, study sessions, compact status toggles, coach edit panel
 * (with per-block up/down reordering), and nested problems (`children`).
 */
export function TopicCard({
  pairId,
  topic: t,
  index,
  totalInBlock,
  status,
  edit,
  self = false,
  running = null,
  sessions = [],
  now,
  allBlocks,
  traineeReach,
  discordInviteUrl,
  children,
}: {
  pairId: string;
  topic: Topic;
  index: number;
  totalInBlock: number;
  status: boolean;
  edit: boolean;
  self?: boolean;
  running?: Running;
  sessions?: Session[];
  now?: Date;
  allBlocks?: BlockChoice;
  traineeReach?: { total: number; inApp: number; discord: number; emailBackup: number } | null;
  discordInviteUrl?: string | null;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-2 border-2 border-line bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-start gap-2">
        <span className={`${badge} ${STATUS[t.status].className}`}>{STATUS[t.status].label}</span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            {t.link ? (
              <a href={t.link} target="_blank" rel="noreferrer" className="font-semibold hover:underline">
                <UserText as="span" text={t.title} /> ↗
              </a>
            ) : (
              <UserText as="span" className="font-semibold" text={t.title} />
            )}
            {t.total > 0 && (
              <span className="font-term text-base text-ink/70">
                {t.done}/{t.total} done
              </span>
            )}
          </div>
          {t.note && <UserText className="whitespace-pre-wrap text-ink/80" text={t.note} />}
          {now && <SessionLog list={sessions.filter((s) => s.topicId === t.id)} now={now} />}
          {t.statusAt && (
            <p className="text-xs text-ink/70">
              {STATUS[t.status].word} since {dateTimeFmt.format(t.statusAt)}, set by {t.statusBy ?? "a deleted member"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {now && <SessionControl what="topic" id={t.id} running={running} self={self} serverNow={now.getTime()} />}
          {status && (
            <form action={topicStatusAction} className="flex flex-wrap gap-1">
              <input type="hidden" name="topic" value={t.id} />
              {(Object.keys(STATUS) as TopicStatus[])
                .filter((s) => s !== t.status)
                .map((s) => (
                  <button key={s} name="status" value={s} className="chip text-xs">
                    {STATUS[s].label}
                  </button>
                ))}
            </form>
          )}
        </div>
      </div>
      {children}
      {edit && (
        <details>
          <summary className="cursor-pointer text-xs text-ink/70 hover:text-ink">Edit topic</summary>
          <div className="mt-2 space-y-2 border-2 border-line bg-panel p-2.5">
            <TopicForm pair={pairId} topic={t} choice={allBlocks} traineeReach={traineeReach} discordInviteUrl={discordInviteUrl} />
            <div className="flex flex-wrap gap-2">
              {index > 0 && <MoveButton topic={t.id} by="-1" label="▲ UP" />}
              {index < totalInBlock - 1 && <MoveButton topic={t.id} by="1" label="▼ DOWN" />}
              <form action={deleteTopicAction}>
                <input type="hidden" name="topic" value={t.id} />
                <ConfirmSubmit message={`Delete the topic ${quoteText(t.title)}?${t.total ? " Its problems stay in the set, tied to no topic." : ""}`}>DELETE</ConfirmSubmit>
              </form>
            </div>
          </div>
        </details>
      )}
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

