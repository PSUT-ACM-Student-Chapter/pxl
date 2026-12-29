"use client";

import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import { dateTimeFmt, dateTimeSecFmt } from "@/components/format";
import { UserText } from "@/components/UserText";
import type { feedbackFor } from "@/lib/coach-notebook";
import { assignmentState, assignmentUrl, isLink, submissionUrl, type AssignmentState } from "@/lib/coach-stats";
import type { topics } from "@/lib/coach-topics";
import type { blocks, problemSet, traineeHints } from "@/lib/coaching";
import { toAmmanInput } from "@/lib/track-input";
import { Badge, Button, FocusModeShell } from "@/components/ui";
import { ConfirmSubmit } from "../../training/forms";
import { deleteFeedbackAction, markLinkAction, reorderAssignmentsAction, unassignAction } from "../actions";
import { EditAssignmentForm, FeedbackForm, HintForm } from "../forms";
import { MoveTo } from "./blocks";
import { type Running, type Session, SessionControl } from "./sessions";
import { SessionLog } from "./topics";

type Assignment = Awaited<ReturnType<typeof problemSet>>[number];
type Hint = Awaited<ReturnType<typeof traineeHints>>[number];
type Feedback = NonNullable<Awaited<ReturnType<typeof feedbackFor>>>[number];
type Block = Awaited<ReturnType<typeof blocks>>[number];
type Topic = Awaited<ReturnType<typeof topics>>[number];

type ProbSort = "manual" | "added_desc" | "added_asc" | "rating_asc" | "rating_desc" | "status";

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const STATE_BADGE: Record<AssignmentState, { label: string; className: string }> = {
  done: { label: "✓ DONE", className: "bg-phosphor text-console" },
  open: { label: "TO DO", className: "bg-surface" },
  overdue: { label: "OVERDUE", className: "bg-signal text-white" },
};

const STATE_RANK: Record<AssignmentState, number> = { overdue: 0, open: 1, done: 2 };

function sortAssignments(list: Assignment[], sortBy: ProbSort, now: Date): Assignment[] {
  if (sortBy === "manual") return list;
  return [...list].sort((a, b) => {
    if (sortBy === "added_desc") return new Date(b.assignedAt).getTime() - new Date(a.assignedAt).getTime();
    if (sortBy === "added_asc") return new Date(a.assignedAt).getTime() - new Date(b.assignedAt).getTime();
    if (sortBy === "rating_asc") return (a.rating ?? 9999) - (b.rating ?? 9999);
    if (sortBy === "rating_desc") return (b.rating ?? 0) - (a.rating ?? 0);
    return STATE_RANK[assignmentState(a, now)] - STATE_RANK[assignmentState(b, now)];
  });
}

/**
 * Wraps coaching problem lists with Study Focus Mode (`FocusModeShell`) and
 * unified Blind Solve rating hiding (`data-hide-ratings="1"`).
 */
export function HideRatingsScope({
  focusTitle,
  focusSubtitle,
  allowBlindSolve = true,
  showTimer = true,
  statusSlot,
  children,
}: {
  focusTitle: string;
  focusSubtitle?: string;
  allowBlindSolve?: boolean;
  showTimer?: boolean;
  statusSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <FocusModeShell
      title={focusTitle}
      subtitle={focusSubtitle}
      mode="study"
      triggerLabel="Study Focus"
      allowBlindSolve={allowBlindSolve}
      showTimer={showTimer}
      statusSlot={statusSlot}
    >
      {({ blindSolve }) => (
        <div className="group/ratings space-y-4" data-hide-ratings={blindSolve ? "1" : undefined}>
          {children}
        </div>
      )}
    </FocusModeShell>
  );
}

/**
 * Spacious, drag-and-drop coaching problem set manager (unified with LectureProblemsEditor):
 * - Drag rows (⋮⋮) or click ↑/↓ to reorder
 * - Sort by Manual Order, Date Added, Rating, or Status
 * - Single focused edit panel ("✎ EDIT & HINTS") instead of cramped nested accordions
 */
export function CoachProblemsEditor({
  pairId,
  blockId,
  set,
  nowMs,
  move = [],
  plan = [],
  hints = [],
  feedback = [],
  running = null,
  sessions = [],
  none = "nothing assigned yet.",
  isSelfCoach = false,
}: {
  pairId: string;
  blockId: string | null;
  set: Assignment[];
  nowMs: number;
  move?: Block[];
  plan?: Topic[];
  hints?: Hint[];
  feedback?: Feedback[];
  running?: Running;
  sessions?: Session[];
  none?: string;
  isSelfCoach?: boolean;
}) {
  const sortId = useId();
  const [list, setList] = useState<Assignment[]>(set);
  const [sortBy, setSortBy] = useState<ProbSort>("manual");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      setList(set);
      setOrderMsg(null);
    }, 0);
    return () => clearTimeout(t);
  }, [set]);

  if (!list.length) {
    return <p className="font-term text-xl text-ink/70">&gt; {none}</p>;
  }

  const now = new Date(nowMs);
  const canDrag = sortBy === "manual";
  const shown = sortAssignments(list, sortBy, now);

  const commitReorder = (next: Assignment[]) => {
    setList(next);
    setOrderMsg("Saving…");
    startTransition(async () => {
      const res = await reorderAssignmentsAction(pairId, blockId, next.map((a) => a.id));
      setOrderMsg(res.ok ? "✓ Order saved" : res.error ?? "Failed to save order");
    });
  };

  const moveBy = (id: string, delta: -1 | 1) => {
    const idx = list.findIndex((a) => a.id === id);
    const swap = idx + delta;
    if (idx < 0 || swap < 0 || swap >= list.length) return;
    const next = [...list];
    [next[idx], next[swap]] = [next[swap], next[idx]];
    commitReorder(next);
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId || !canDrag) {
      setDragId(null);
      setOverId(null);
      return;
    }
    const from = list.findIndex((a) => a.id === dragId);
    const to = list.findIndex((a) => a.id === targetId);
    setDragId(null);
    setOverId(null);
    if (from < 0 || to < 0) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commitReorder(next);
  };

  return (
    <div className="space-y-3 pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-beige/20 px-3 py-2">
        <div className="flex items-center gap-2">
          <label htmlFor={sortId} className="font-pixel text-[8px] text-ink/70">SORT</label>
          <select
            id={sortId}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ProbSort)}
            className="field w-auto py-1 text-xs font-semibold"
          >
            <option value="manual">Manual Order</option>
            <option value="added_desc">Date Added (Newest)</option>
            <option value="added_asc">Date Added (Oldest)</option>
            <option value="rating_asc">Rating (Low → High)</option>
            <option value="rating_desc">Rating (High → Low)</option>
            <option value="status">Status (Overdue / To Do first)</option>
          </select>
        </div>
        <div className="flex items-center gap-2 text-xs text-ink/70">
          <span>{canDrag ? "⋮⋮ Drag rows (or use ↑/↓) to reorder" : "Switch to Manual Order to drag-reorder"}</span>
          {(pending || orderMsg) && (
            <span className="border border-line bg-phosphor/40 px-1.5 py-0.5 font-pixel text-[7px] text-ink">
              {pending ? "SAVING…" : orderMsg}
            </span>
          )}
        </div>
      </div>

      <ul className="space-y-2.5">
        {shown.map((a, idx) => {
          const isEditing = editingId === a.id;
          const isDragging = dragId === a.id;
          const isOver = overId === a.id && dragId !== a.id;
          const link = isLink(a.problemKey);
          const state = STATE_BADGE[assignmentState(a, now)];
          const mine = hints.filter((h) => h.assignmentId === a.id);
          const said = feedback.filter((f) => f.assignmentId === a.id);
          const sub = submissionUrl(a.problemKey, a.submissionId, a.groupCode);
          const itemSessions = sessions.filter((s) => s.assignmentId === a.id);

          return (
            <li
              key={a.id}
              draggable={canDrag && !isEditing}
              onDragStart={() => canDrag && !isEditing && setDragId(a.id)}
              onDragOver={(e) => {
                if (!canDrag) return;
                e.preventDefault();
                if (overId !== a.id) setOverId(a.id);
              }}
              onDragLeave={() => {
                if (overId === a.id) setOverId(null);
              }}
              onDrop={(e) => {
                if (!canDrag) return;
                e.preventDefault();
                handleDrop(a.id);
              }}
              onDragEnd={() => {
                setDragId(null);
                setOverId(null);
              }}
              className={`border-2 border-line bg-surface p-3 text-sm transition-colors ${
                isDragging ? "opacity-45" : ""
              } ${isOver ? "border-t-4 border-t-acm bg-sky/15" : ""}`}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                {canDrag && (
                  <span
                    title="Drag to reorder"
                    aria-hidden
                    className="cursor-grab select-none px-0.5 font-mono text-base text-ink/45 hover:text-ink active:cursor-grabbing"
                  >
                    ⋮⋮
                  </span>
                )}
                {canDrag && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0 || pending}
                      onClick={() => moveBy(a.id, -1)}
                      title="Move up"
                      aria-label="Move up"
                      className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === list.length - 1 || pending}
                      onClick={() => moveBy(a.id, 1)}
                      title="Move down"
                      aria-label="Move down"
                      className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-surface text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      ↓
                    </button>
                  </div>
                )}

                <span className={`${badge} ${state.className}`}>{state.label}</span>
                {!isSelfCoach && a.source === "self" && <Badge tone="info">Self</Badge>}

                <div className="min-w-0 flex-1">
                  <a href={assignmentUrl(a)} target="_blank" rel="noreferrer noopener" className="font-semibold hover:underline">
                    {!link && `${a.problemKey.replace("-", "")} · `}
                    <UserText as="span" text={a.name} /> ↗
                  </a>
                  {a.groupCode && (
                    <>
                      {" "}
                      (
                      <a href={`https://codeforces.com/group/${a.groupCode}`} target="_blank" rel="noreferrer" className="underline">
                        join group ↗
                      </a>
                      )
                    </>
                  )}
                  {a.dueAt && <span className="text-ink/70"> · due {dateTimeFmt.format(a.dueAt)}</span>}
                </div>

                {a.rating && <span className="font-term text-base group-data-[hide-ratings=1]/ratings:hidden">*{a.rating}</span>}
                {!isSelfCoach && mine.length > 0 && (
                  <span className="font-term text-base text-ink/70">
                    💡 {mine.length} hint{mine.length === 1 ? "" : "s"}
                  </span>
                )}

                {isSelfCoach && link && (
                  <form action={markLinkAction}>
                    <input type="hidden" name="assignment" value={a.id} />
                    <input type="hidden" name="done" value={a.solvedAt ? "0" : "1"} />
                    <Button type="submit" variant="secondary" size="sm">
                      {a.solvedAt ? "↺ Reopen" : "✓ Done"}
                    </Button>
                  </form>
                )}

                {!a.solvedAt && (
                  <SessionControl what="assignment" id={a.id} running={running} self={isSelfCoach} serverNow={nowMs} />
                )}

                <button
                  type="button"
                  onClick={() => setEditingId(isEditing ? null : a.id)}
                  className={`chip cursor-pointer ${isEditing ? "bg-navy text-paper" : ""}`}
                >
                  {isEditing ? "✕ CLOSE" : isSelfCoach ? "✎ EDIT" : "✎ EDIT & HINTS"}
                </button>
                <form action={unassignAction}>
                  <input type="hidden" name="assignment" value={a.id} />
                  <ConfirmSubmit message={`Take ${link ? a.name : a.problemKey.replace("-", "")} out of the set?`}>REMOVE</ConfirmSubmit>
                </form>
              </div>

              {(a.groupCode || a.note || itemSessions.length > 0 || (a.startedAt && mine.length > 0) || sub || said.length > 0) && (
                <div className="mt-2 space-y-1 pl-1">
                  {a.groupCode && (
                    <p className="text-xs text-ink/70">
                      Join the group first, or the problem won&apos;t open. Link your Codeforces API key in{" "}
                      <Link href="/me" className="underline">
                        Settings
                      </Link>{" "}
                      so it ticks off when you solve it.
                    </p>
                  )}
                  {a.note && <UserText className="text-ink/80" text={a.note} />}
                  <SessionLog list={itemSessions} now={now} />
                  {!isSelfCoach && a.startedAt && mine.length > 0 && (
                    <ul className="space-y-1 text-xs">
                      <li className="text-ink/70">Started {dateTimeFmt.format(a.startedAt)}.</li>
                      {mine.map((h) => (
                        <li key={h.id} className="flex flex-wrap items-start gap-2">
                          <span className="label">Hint {h.position}</span>
                          {h.body !== null && <UserText className="min-w-0 flex-1 whitespace-pre-wrap" text={h.body} />}
                          <span className="text-ink/70">
                            {!h.unlocked
                              ? `unlocks ${dateTimeSecFmt.format(h.unlocksAt!)}`
                              : h.openedAt
                                ? `opened ${dateTimeFmt.format(h.openedAt)}`
                                : "unlocked, not opened"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {sub && (
                    <a href={sub} target="_blank" rel="noreferrer" className="block text-ink/80 hover:underline">
                      Accepted submission ↗
                    </a>
                  )}
                  {!isSelfCoach && said.length > 0 && (
                    <ul className="divide-y-2 divide-ink/10">
                      {said.map((f) => (
                        <li key={f.id} className="flex flex-wrap items-start gap-2 py-2 text-sm">
                          <div className="min-w-0 flex-1">
                            <p className="text-ink/70">{dateTimeFmt.format(f.createdAt)}</p>
                            <UserText className="whitespace-pre-wrap" text={f.body} />
                          </div>
                          <form action={deleteFeedbackAction}>
                            <input type="hidden" name="feedback" value={f.id} />
                            <ConfirmSubmit message="Delete this feedback?">DELETE</ConfirmSubmit>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {isEditing && (
                <div className="mt-4 space-y-4 border-t-2 border-line/15 pt-4">
                  <EditAssignmentForm
                    assignment={{
                      id: a.id,
                      link: assignmentUrl(a),
                      name: a.name,
                      note: a.note,
                      due: a.dueAt ? toAmmanInput(a.dueAt) : "",
                    }}
                  />

                  {((!a.topicId && move.length > 0) || plan.length > 0) && (
                    <div className="flex flex-wrap items-center gap-3 border-t border-line/15 pt-3">
                      {!a.topicId && <MoveTo what="assignment" id={a.id} current={a.blockId} list={move} />}
                      <MoveTo what="assignment" id={a.id} current={a.topicId} list={plan.map((t) => ({ id: t.id, name: t.title }))} to="topic" />
                    </div>
                  )}

                  {!isSelfCoach && (
                    <div className="border-t border-line/15 pt-3">
                      <h3 className="label mb-2">{a.startedAt ? "Hints (started)" : `Hints (${mine.length})`}</h3>
                      <HintForm assignment={a.id} hints={mine} />
                    </div>
                  )}

                  {!isSelfCoach && a.solvedAt && (
                    <div className="border-t border-line/15 pt-3">
                      <h3 className="label mb-2">Give feedback</h3>
                      <FeedbackForm pair={pairId} assignment={a.id} />
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
