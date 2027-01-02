"use client";

import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";
import { dateTimeFmt, dateTimeSecFmt, hm } from "@/components/format";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { Badge, Button, Card, FilterBar, Inset } from "@/components/ui";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { UserText } from "@/components/UserText";
import {
  assignmentState,
  assignmentUrl,
  isLink,
  sessionTotal,
  submissionUrl,
  type AssignmentState,
  type BlockState,
} from "@/lib/coach-stats";
import type { TopicStatus } from "@/lib/coach-topics";
import type { AudienceReach } from "@/lib/notify-rules";
import {
  deleteFeedbackAction,
  markLinkAction,
  moveTopicResultAction,
  openHintAction,
  reorderAssignmentsAction,
  startAssignmentAction,
  topicStatusResultAction,
} from "../actions";
import { CheckNow } from "../forms";
import { type Running, type Session, SessionControl } from "../[handle]/sessions";
import { AddProblemDialog } from "./AddSelfProblemDialog";
import {
  BlockFormDialog,
  BlockReportDialog,
  DeleteBlockDialog,
  type BlockSummaryItem,
} from "./BlockDialogs";
import {
  EditProblemDialog,
  FeedbackDialog,
  HintsDialog,
  RemoveProblemDialog,
  UnsolvedTriesDialog,
  type EditableProblemItem,
  type ProblemHintItem,
  type UnsolvedTryItem,
} from "./ProblemDialogs";
import { DeleteTopicDialog, TopicFormDialog, type TopicDialogItem } from "./TopicDialogs";

export type PlanBlockItem = BlockSummaryItem & {
  state: BlockState;
  daysLeft: number | null;
  dateRange: string;
  hasReport: boolean;
};

export type PlanTopicItem = {
  id: string;
  title: string;
  link: string | null;
  note: string | null;
  blockId: string | null;
  status: TopicStatus;
  statusAt: string | null;
  statusBy: string | null;
  done: number;
  total: number;
};

export type PlanAssignmentItem = {
  id: string;
  problemKey: string;
  name: string;
  rating: number | null;
  note: string | null;
  dueAt: string | null;
  assignedAt: string;
  blockId: string | null;
  topicId: string | null;
  startedAt: string | null;
  groupCode: string | null;
  source: string;
  solvedAt: string | null;
  submissionId: number | null;
};

export type PlanHintItem = ProblemHintItem & {
  assignmentId: string;
};

export type PlanFeedbackItem = {
  id: string;
  assignmentId: string | null;
  body: string;
  createdAt: string;
};

export type PlanSessionItem = {
  id: string;
  assignmentId: string | null;
  topicId: string | null;
  startedAt: string;
  endedAt: string | null;
  autoStopped: boolean;
};

type BlockFilter = "all" | "active" | "upcoming" | "past";
type ProbSort = "manual" | "added_desc" | "rating_asc" | "rating_desc" | "status";

const STATE_META: Record<AssignmentState, { label: string; tone: "success" | "neutral" | "danger" }> = {
  done: { label: "✓ Done", tone: "success" },
  open: { label: "To do", tone: "neutral" },
  overdue: { label: "Overdue", tone: "danger" },
};

const BLOCK_STATE_META: Record<BlockState, { label: string; tone: "success" | "info" | "neutral" }> = {
  active: { label: "Active", tone: "success" },
  upcoming: { label: "Upcoming", tone: "info" },
  past: { label: "Past", tone: "neutral" },
};

const TOPIC_STATUS_META: Record<TopicStatus, { label: string; tone: "neutral" | "warning" | "success" }> = {
  todo: { label: "To learn", tone: "neutral" },
  learning: { label: "Learning", tone: "warning" },
  done: { label: "✓ Got it", tone: "success" },
};

const STATE_RANK: Record<AssignmentState, number> = { overdue: 0, open: 1, done: 2 };

function sortProblems(list: PlanAssignmentItem[], sortBy: ProbSort, now: Date): PlanAssignmentItem[] {
  if (sortBy === "manual") return list;
  return [...list].sort((a, b) => {
    if (sortBy === "added_desc") return Date.parse(b.assignedAt) - Date.parse(a.assignedAt);
    if (sortBy === "rating_asc") return (a.rating ?? 9999) - (b.rating ?? 9999);
    if (sortBy === "rating_desc") return (b.rating ?? 0) - (a.rating ?? 0);
    return (
      STATE_RANK[assignmentState({ dueAt: a.dueAt ? new Date(a.dueAt) : null, solvedAt: a.solvedAt ? new Date(a.solvedAt) : null }, now)] -
      STATE_RANK[assignmentState({ dueAt: b.dueAt ? new Date(b.dueAt) : null, solvedAt: b.solvedAt ? new Date(b.solvedAt) : null }, now)]
    );
  });
}

function toEditable(a: PlanAssignmentItem): EditableProblemItem {
  return {
    id: a.id,
    problemKey: a.problemKey,
    name: a.name,
    link: assignmentUrl(a),
    note: a.note,
    dueAt: a.dueAt,
    blockId: a.blockId,
    topicId: a.topicId,
    isLink: isLink(a.problemKey),
    startedAt: a.startedAt,
    solvedAt: a.solvedAt,
  };
}

function InlineSessions({ list, now }: { list: Session[]; now: Date }) {
  if (!list.length) return null;
  return (
    <details className="text-xs text-ink/75">
      <summary className="cursor-pointer hover:text-title">
        ⏱ {hm(sessionTotal(list, now))} in {list.length} session{list.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-1 space-y-0.5 pl-3 text-[11px] text-ink/70">
        {list.map((s) => (
          <li key={s.id}>
            {dateTimeFmt.format(s.startedAt)} · {s.endedAt ? hm(s.endedAt.getTime() - s.startedAt.getTime()) : "running"}
            {s.autoStopped && " · auto-stopped"}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ProblemListSection({
  pairId,
  blockId,
  items,
  now,
  nowMs,
  hints,
  feedback,
  sessions,
  running,
  canEdit,
  isHumanCoach,
  isTraineeViewer,
  canAddSelf,
  onEdit,
  onHints,
  onFeedback,
  onRemove,
}: {
  pairId: string;
  blockId: string | null;
  items: PlanAssignmentItem[];
  now: Date;
  nowMs: number;
  hints: PlanHintItem[];
  feedback: PlanFeedbackItem[];
  sessions: Session[];
  running: Running;
  canEdit: boolean;
  isHumanCoach: boolean;
  isTraineeViewer: boolean;
  canAddSelf: boolean;
  onEdit: (item: PlanAssignmentItem) => void;
  onHints: (item: PlanAssignmentItem) => void;
  onFeedback: (item: PlanAssignmentItem) => void;
  onRemove: (item: PlanAssignmentItem) => void;
}) {
  const sortId = useId();
  const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null);
  const [sortBy, setSortBy] = useState<ProbSort>("manual");
  const [reorderMode, setReorderMode] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [orderMsg, setOrderMsg] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const list = useMemo(() => {
    if (!optimisticOrder) return items;
    const byId = new Map(items.map((a) => [a.id, a]));
    const ordered: PlanAssignmentItem[] = [];
    const seen = new Set<string>();
    for (const id of optimisticOrder) {
      const item = byId.get(id);
      if (item) {
        ordered.push(item);
        seen.add(id);
      }
    }
    for (const item of items) {
      if (!seen.has(item.id)) ordered.push(item);
    }
    return ordered;
  }, [items, optimisticOrder]);

  if (list.length === 0) return null;

  const canDrag = canEdit && reorderMode && sortBy === "manual" && list.length > 1;
  const shown = sortProblems(list, sortBy, now);

  const commitReorder = (next: PlanAssignmentItem[]) => {
    const ids = next.map((a) => a.id);
    setOptimisticOrder(ids);
    setOrderMsg("Saving…");
    startTransition(async () => {
      const res = await reorderAssignmentsAction(pairId, blockId, ids);
      setOptimisticOrder(null);
      setOrderMsg(res.ok ? "Saved ✓" : res.error ?? "Failed");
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
    <div className="space-y-2">
      {canEdit && list.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/70">
          <div className="flex items-center gap-2">
            <label htmlFor={sortId} className="font-mono text-[11px] uppercase text-ink/60">
              Sort
            </label>
            <select
              id={sortId}
              value={sortBy}
              onChange={(e) => {
                const v = e.target.value as ProbSort;
                setSortBy(v);
                if (v !== "manual") setReorderMode(false);
              }}
              className="field w-auto py-0.5 text-xs"
            >
              <option value="manual">Manual</option>
              <option value="status">Status (open first)</option>
              <option value="rating_asc">Rating (low → high)</option>
              <option value="rating_desc">Rating (high → low)</option>
              <option value="added_desc">Newest added</option>
            </select>
            {sortBy === "manual" && (
              <Button
                type="button"
                variant={reorderMode ? "primary" : "ghost"}
                size="sm"
                onClick={() => setReorderMode((v) => !v)}
              >
                {reorderMode ? "Done reordering" : "⋮⋮ Reorder"}
              </Button>
            )}
          </div>
          {(pending || orderMsg) && (
            <span className="font-mono text-[11px] font-semibold text-acm-dark">
              {pending ? "Saving…" : orderMsg}
            </span>
          )}
        </div>
      )}

      <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
        {shown.map((a, idx) => {
          const link = isLink(a.problemKey);
          const st = assignmentState(
            { dueAt: a.dueAt ? new Date(a.dueAt) : null, solvedAt: a.solvedAt ? new Date(a.solvedAt) : null },
            now,
          );
          const badgeMeta = STATE_META[st];
          const mine = hints.filter((h) => h.assignmentId === a.id);
          const said = feedback.filter((f) => f.assignmentId === a.id);
          const sub = submissionUrl(a.problemKey, a.submissionId, a.groupCode);
          const itemSessions = sessions.filter((s) => s.assignmentId === a.id);
          const isDragging = dragId === a.id;
          const isOver = overId === a.id && dragId !== a.id;

          const menuItems: ActionMenuItem[] = [];
          if (canEdit) {
            menuItems.push({
              kind: "button",
              id: "edit",
              label: "Edit problem…",
              icon: "✎",
              onSelect: () => onEdit(a),
            });
            if (isHumanCoach) {
              menuItems.push({
                kind: "button",
                id: "hints",
                label: mine.length > 0 ? `Timed hints (${mine.length})…` : "Add timed hints…",
                icon: "💡",
                onSelect: () => onHints(a),
              });
              if (a.solvedAt) {
                menuItems.push({
                  kind: "button",
                  id: "feedback",
                  label: "Send feedback…",
                  icon: "💬",
                  onSelect: () => onFeedback(a),
                });
              }
            }
            if (sortBy === "manual" && list.length > 1) {
              menuItems.push({ kind: "divider", id: "div-order" });
              if (idx > 0) {
                menuItems.push({
                  kind: "button",
                  id: "up",
                  label: "Move up",
                  icon: "↑",
                  onSelect: () => moveBy(a.id, -1),
                });
              }
              if (idx < list.length - 1) {
                menuItems.push({
                  kind: "button",
                  id: "down",
                  label: "Move down",
                  icon: "↓",
                  onSelect: () => moveBy(a.id, 1),
                });
              }
            }
            menuItems.push({ kind: "divider", id: "div-rm" });
            menuItems.push({
              kind: "button",
              id: "remove",
              label: "Remove",
              icon: "✕",
              danger: true,
              onSelect: () => onRemove(a),
            });
          } else if (canAddSelf && a.source === "self") {
            menuItems.push({
              kind: "button",
              id: "remove-self",
              label: "Remove self problem",
              icon: "✕",
              danger: true,
              onSelect: () => onRemove(a),
            });
          }

          return (
            <li
              key={a.id}
              draggable={canDrag}
              onDragStart={() => canDrag && setDragId(a.id)}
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
              className={`px-3 py-2.5 text-sm transition-colors ${isDragging ? "opacity-45" : ""} ${
                isOver ? "border-t-2 border-t-acm bg-sky/15" : ""
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                {canDrag && (
                  <div className="flex shrink-0 items-center gap-1">
                    <span
                      title="Drag to reorder"
                      aria-hidden
                      className="cursor-grab select-none px-0.5 font-mono text-sm text-ink/50 hover:text-ink active:cursor-grabbing"
                    >
                      ⋮⋮
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0 || pending}
                      onClick={() => moveBy(a.id, -1)}
                      aria-label="Move up"
                      className="grid h-7 w-7 cursor-pointer place-items-center rounded-[2px] border border-line-soft bg-panel text-xs pointer-coarse:min-h-10 pointer-coarse:min-w-10 hover:border-line focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-35"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === list.length - 1 || pending}
                      onClick={() => moveBy(a.id, 1)}
                      aria-label="Move down"
                      className="grid h-7 w-7 cursor-pointer place-items-center rounded-[2px] border border-line-soft bg-panel text-xs pointer-coarse:min-h-10 pointer-coarse:min-w-10 hover:border-line focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-35"
                    >
                      ↓
                    </button>
                  </div>
                )}

                <Badge tone={badgeMeta.tone}>{badgeMeta.label}</Badge>
                {a.source === "self" && !canEdit && <Badge tone="info">Self</Badge>}
                {a.source === "self" && isHumanCoach && <Badge tone="info">Self</Badge>}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <TrackedProblemLink
                      href={assignmentUrl(a)}
                      source="coach"
                      problemKey={link ? `coach-${a.id}` : a.problemKey.replace("-", "")}
                      rating={a.rating}
                      isPrivate={Boolean(link || a.groupCode)}
                      className={`font-semibold hover:underline ${st === "done" ? "text-ink/70" : "text-title"}`}
                    >
                      {!link && `${a.problemKey.replace("-", "")} · `}
                      <UserText as="span" text={a.name} />
                    </TrackedProblemLink>
                    {a.rating != null && (
                      <span className="font-mono text-xs text-ink/65 group-data-[hide-ratings=1]/ratings:hidden">
                        *{a.rating}
                      </span>
                    )}
                    {a.dueAt && (
                      <span className={`font-mono text-xs ${st === "overdue" ? "font-semibold text-signal" : "text-ink/65"}`}>
                        Due {dateTimeFmt.format(new Date(a.dueAt))}
                      </span>
                    )}
                    {a.groupCode && (
                      <a
                        href={`https://codeforces.com/group/${a.groupCode}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-acm-dark underline"
                      >
                        join group ↗
                      </a>
                    )}
                    {isHumanCoach && mine.length > 0 && (
                      <span className="font-mono text-xs text-ink/65">
                        💡 {mine.length}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <OpenInIdeLink
                    problem={{
                      source: "coach",
                      key: link ? `coach-${a.id}` : a.problemKey.replace("-", ""),
                      label: a.name,
                      url: assignmentUrl(a),
                      isPrivate: Boolean(link || a.groupCode),
                    }}
                    sourcePage="coach"
                  />

                  {isTraineeViewer && link && (
                    <form action={markLinkAction}>
                      <input type="hidden" name="assignment" value={a.id} />
                      <input type="hidden" name="done" value={a.solvedAt ? "0" : "1"} />
                      <Button type="submit" variant={a.solvedAt ? "ghost" : "secondary"} size="sm">
                        {a.solvedAt ? "Reopen" : "✓ Done"}
                      </Button>
                    </form>
                  )}

                  {!a.solvedAt && (
                    <SessionControl what="assignment" id={a.id} running={running} self={isTraineeViewer} serverNow={nowMs} />
                  )}

                  {menuItems.length > 0 && <ActionMenu label={`Actions for ${a.name}`} items={menuItems} />}
                </div>
              </div>

              {(a.note || a.groupCode || itemSessions.length > 0 || mine.length > 0 || sub || said.length > 0) && (
                <div className="mt-1.5 space-y-1.5 pl-1 text-xs">
                  {a.groupCode && (
                    <p className="text-ink/70">
                      Join the group first, and link your Codeforces API key in{" "}
                      <Link href="/me" className="underline">
                        Settings
                      </Link>{" "}
                      so solves tick off automatically.
                    </p>
                  )}
                  {a.note && <UserText className="text-ink/80" text={a.note} />}
                  <InlineSessions list={itemSessions} now={now} />

                  {/* Timed hints */}
                  {mine.length > 0 && (
                    <div className="rounded-[2px] border border-line-soft bg-panel/60 px-2.5 py-1.5">
                      {!a.startedAt ? (
                        isTraineeViewer && !isHumanCoach && !a.solvedAt ? (
                          <form action={startAssignmentAction} className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="assignment" value={a.id} />
                            <Button type="submit" variant="secondary" size="sm">
                              💡 Start hints ({mine.length})
                            </Button>
                            <span className="text-ink/70">Hints unlock gradually once you start.</span>
                          </form>
                        ) : (
                          <span className="text-ink/65">
                            💡 {mine.length} timed hint{mine.length === 1 ? "" : "s"} (not started yet)
                          </span>
                        )
                      ) : (
                        <ul className="space-y-1">
                          <li className="text-ink/65">Hints started {dateTimeFmt.format(new Date(a.startedAt))}.</li>
                          {mine.map((h) => (
                            <li key={h.id} className="flex flex-wrap items-start gap-2">
                              <span className="font-mono font-semibold text-title">Hint {h.position}:</span>
                              {h.body !== null && <UserText className="min-w-0 flex-1 whitespace-pre-wrap" text={h.body} />}
                              <span className="text-ink/65">
                                {!h.unlocked && h.unlocksAt
                                  ? `unlocks ${dateTimeSecFmt.format(new Date(h.unlocksAt))}`
                                  : h.openedAt
                                    ? `opened ${dateTimeFmt.format(new Date(h.openedAt))}`
                                    : isHumanCoach
                                      ? "unlocked, not opened"
                                      : null}
                              </span>
                              {isTraineeViewer && !isHumanCoach && h.unlocked && !h.openedAt && (
                                <form action={openHintAction}>
                                  <input type="hidden" name="hint" value={h.id} />
                                  <Button type="submit" variant="secondary" size="sm">
                                    Open hint
                                  </Button>
                                </form>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {sub && (
                    <a href={sub} target="_blank" rel="noreferrer" className="inline-block font-medium text-acm-dark hover:underline">
                      Accepted submission ↗
                    </a>
                  )}

                  {said.length > 0 && (
                    <ul className="space-y-1.5 border-l-2 border-acm pl-2.5">
                      {said.map((f) => (
                        <li key={f.id} className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="text-[11px] text-ink/60">
                              Coach feedback · {dateTimeFmt.format(new Date(f.createdAt))}
                            </span>
                            <UserText className="whitespace-pre-wrap text-ink/90" text={f.body} />
                          </div>
                          {isHumanCoach && (
                            <form action={deleteFeedbackAction}>
                              <input type="hidden" name="feedback" value={f.id} />
                              <Button type="submit" variant="ghost" size="sm">
                                Delete
                              </Button>
                            </form>
                          )}
                        </li>
                      ))}
                    </ul>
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

function TopicRowCard({
  pairId,
  topic,
  index,
  totalInBlock,
  problems,
  canEdit,
  canChangeStatus,
  isHumanCoach,
  isTraineeViewer,
  canAddSelf,
  now,
  nowMs,
  hints,
  feedback,
  sessions,
  running,
  onAddProblem,
  onEditTopic,
  onDeleteTopic,
  onEditProblem,
  onHints,
  onFeedback,
  onRemoveProblem,
}: {
  pairId: string;
  topic: PlanTopicItem;
  index: number;
  totalInBlock: number;
  problems: PlanAssignmentItem[];
  canEdit: boolean;
  canChangeStatus: boolean;
  isHumanCoach: boolean;
  isTraineeViewer: boolean;
  canAddSelf: boolean;
  now: Date;
  nowMs: number;
  hints: PlanHintItem[];
  feedback: PlanFeedbackItem[];
  sessions: Session[];
  running: Running;
  onAddProblem: (topic: PlanTopicItem) => void;
  onEditTopic: (topic: PlanTopicItem) => void;
  onDeleteTopic: (topic: PlanTopicItem) => void;
  onEditProblem: (item: PlanAssignmentItem) => void;
  onHints: (item: PlanAssignmentItem) => void;
  onFeedback: (item: PlanAssignmentItem) => void;
  onRemoveProblem: (item: PlanAssignmentItem) => void;
}) {
  const [topicPending, startTransition] = useTransition();
  const [topicError, setTopicError] = useState<string | null>(null);
  const statusMeta = TOPIC_STATUS_META[topic.status];
  const topicSessions = sessions.filter((s) => s.topicId === topic.id);

  const changeStatus = (nextStatus: TopicStatus) => {
    setTopicError(null);
    startTransition(async () => {
      const res = await topicStatusResultAction(topic.id, nextStatus);
      if (res && "error" in res) setTopicError(res.error ?? "Couldn't update topic status.");
    });
  };

  const moveTopic = (by: "-1" | "1") => {
    setTopicError(null);
    startTransition(async () => {
      const res = await moveTopicResultAction(topic.id, by);
      if (res && "error" in res) setTopicError(res.error ?? "Couldn't move topic.");
    });
  };

  const menuItems: ActionMenuItem[] = [];
  if (canEdit) {
    menuItems.push({
      kind: "button",
      id: "edit",
      label: "Edit topic…",
      icon: "✎",
      onSelect: () => onEditTopic(topic),
    });
    if (index > 0) {
      menuItems.push({
        kind: "button",
        id: "up",
        label: "Move up",
        icon: "↑",
        onSelect: () => moveTopic("-1"),
      });
    }
    if (index < totalInBlock - 1) {
      menuItems.push({
        kind: "button",
        id: "down",
        label: "Move down",
        icon: "↓",
        onSelect: () => moveTopic("1"),
      });
    }
    menuItems.push({ kind: "divider", id: "div" });
    menuItems.push({
      kind: "button",
      id: "delete",
      label: "Delete topic",
      icon: "✕",
      danger: true,
      onSelect: () => onDeleteTopic(topic),
    });
  }

  return (
    <Card padding="sm" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {canChangeStatus ? (
              <select
                aria-label={`Status for ${topic.title}`}
                value={topic.status}
                disabled={topicPending}
                onChange={(e) => changeStatus(e.target.value as TopicStatus)}
                className="field w-auto py-0.5 text-xs font-semibold disabled:opacity-60"
              >
                <option value="todo">To learn</option>
                <option value="learning">Learning</option>
                <option value="done">✓ Got it</option>
              </select>
            ) : (
              <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
            )}

            {topic.link ? (
              <a href={topic.link} target="_blank" rel="noreferrer" className="text-sm font-semibold text-title hover:underline">
                <UserText as="span" text={topic.title} /> ↗
              </a>
            ) : (
              <span className="text-sm font-semibold text-title">
                <UserText as="span" text={topic.title} />
              </span>
            )}

            {topic.total > 0 && (
              <span className="font-mono text-xs text-ink/65">
                {topic.done}/{topic.total} done
              </span>
            )}
          </div>

          {topicError && (
            <p role="alert" className="text-xs font-medium text-signal">
              {topicError}
            </p>
          )}
          {topic.note && <UserText className="whitespace-pre-wrap text-xs text-ink/80" text={topic.note} />}
          <InlineSessions list={topicSessions} now={now} />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <SessionControl what="topic" id={topic.id} running={running} self={isTraineeViewer} serverNow={nowMs} />
          {canEdit && (
            <Button type="button" variant="secondary" size="sm" onClick={() => onAddProblem(topic)}>
              + Problem
            </Button>
          )}
          {menuItems.length > 0 && <ActionMenu label={`Actions for ${topic.title}`} items={menuItems} />}
        </div>
      </div>

      {problems.length > 0 && (
        <ProblemListSection
          pairId={pairId}
          blockId={topic.blockId}
          items={problems}
          now={now}
          nowMs={nowMs}
          hints={hints}
          feedback={feedback}
          sessions={sessions}
          running={running}
          canEdit={canEdit}
          isHumanCoach={isHumanCoach}
          isTraineeViewer={isTraineeViewer}
          canAddSelf={canAddSelf}
          onEdit={onEditProblem}
          onHints={onHints}
          onFeedback={onFeedback}
          onRemove={onRemoveProblem}
        />
      )}
    </Card>
  );
}

/**
 * Unified, calm Training Plan workspace for coaches, self-coaches, and paired students.
 * Blocks render in-place as `@pxl/ui` CollapsibleCards (active/upcoming open, past collapsed)
 * with direct actions — eliminating nested `<details>` drawers and per-row button clutter.
 */
export function PlanWorkspaceClient({
  pairId,
  traineeHandle,
  today,
  nowMs,
  syncedLabel,
  canRefreshCf,
  canEdit,
  isHumanCoach,
  isTraineeViewer,
  canAddSelf,
  initialTopicId,
  blocks,
  topics,
  assignments,
  hints,
  feedback,
  sessions,
  running,
  tries,
  traineeReach,
  discordInviteUrl,
}: {
  pairId: string;
  traineeHandle: string;
  today: string;
  nowMs: number;
  syncedLabel: string;
  canRefreshCf: boolean;
  canEdit: boolean;
  isHumanCoach: boolean;
  isTraineeViewer: boolean;
  canAddSelf: boolean;
  initialTopicId: string | null;
  blocks: PlanBlockItem[];
  topics: PlanTopicItem[];
  assignments: PlanAssignmentItem[];
  hints: PlanHintItem[];
  feedback: PlanFeedbackItem[];
  sessions: PlanSessionItem[];
  running: Running;
  tries: UnsolvedTryItem[];
  traineeReach?: AudienceReach | null;
  discordInviteUrl?: string | null;
}) {
  const [blockFilter, setBlockFilter] = useState<BlockFilter>("all");
  const [topicFilter, setTopicFilter] = useState<string>(initialTopicId ?? "");
  const [hideSolved, setHideSolved] = useState(false);

  // Single controlled dialog state (no duplicate modals mounted per block/topic/row)
  const [addProblemCtx, setAddProblemCtx] = useState<{ blockId: string | null; topicId: string | null } | null>(null);
  const [blockModal, setBlockModal] = useState<{ mode: "create" } | { mode: "edit"; block: BlockSummaryItem } | null>(null);
  const [deleteBlockTarget, setDeleteBlockTarget] = useState<BlockSummaryItem | null>(null);
  const [reportBlockTarget, setReportBlockTarget] = useState<PlanBlockItem | null>(null);
  const [topicModal, setTopicModal] = useState<
    { mode: "create"; defaultBlockId: string | null } | { mode: "edit"; topic: TopicDialogItem } | null
  >(null);
  const [deleteTopicTarget, setDeleteTopicTarget] = useState<TopicDialogItem | null>(null);
  const [editProblemTarget, setEditProblemTarget] = useState<PlanAssignmentItem | null>(null);
  const [hintsTarget, setHintsTarget] = useState<PlanAssignmentItem | null>(null);
  const [feedbackTarget, setFeedbackTarget] = useState<PlanAssignmentItem | null>(null);
  const [removeProblemTarget, setRemoveProblemTarget] = useState<PlanAssignmentItem | null>(null);
  const [triesOpen, setTriesOpen] = useState(false);

  const now = useMemo(() => new Date(nowMs), [nowMs]);
  const parsedSessions: Session[] = useMemo(
    () =>
      sessions.map((s) => ({
        id: s.id,
        assignmentId: s.assignmentId,
        topicId: s.topicId,
        startedAt: new Date(s.startedAt),
        endedAt: s.endedAt ? new Date(s.endedAt) : null,
        autoStopped: s.autoStopped,
      })),
    [sessions],
  );

  const openBlockOptions = useMemo(
    () => blocks.filter((b) => b.state !== "past").map((b) => ({ id: b.id, name: b.name })),
    [blocks],
  );
  const allBlockOptions = useMemo(() => blocks.map((b) => ({ id: b.id, name: b.name })), [blocks]);
  const defaultBlockId = useMemo(() => blocks.find((b) => b.state === "active")?.id ?? openBlockOptions[0]?.id ?? null, [blocks, openBlockOptions]);
  const topicOptions = useMemo(() => topics.map((t) => ({ id: t.id, title: t.title, blockId: t.blockId })), [topics]);

  const counts = useMemo(() => {
    let active = 0;
    let upcoming = 0;
    let past = 0;
    for (const b of blocks) {
      if (b.state === "active") active++;
      else if (b.state === "upcoming") upcoming++;
      else past++;
    }
    const solved = assignments.filter((a) => Boolean(a.solvedAt)).length;
    return { active, upcoming, past, solved };
  }, [blocks, assignments]);

  const visibleAssignments = useMemo(
    () => (hideSolved ? assignments.filter((a) => !a.solvedAt) : assignments),
    [assignments, hideSolved],
  );

  const topicIds = useMemo(() => new Set(topics.map((t) => t.id)), [topics]);
  const blockIds = useMemo(() => new Set(blocks.map((b) => b.id)), [blocks]);

  const effectiveBlockFilter: BlockFilter =
    blockFilter === "active" && counts.active === 0
      ? "all"
      : blockFilter === "upcoming" && counts.upcoming === 0
        ? "all"
        : blockFilter === "past" && counts.past === 0
          ? "all"
          : blockFilter;

  const visibleBlocks = useMemo(() => {
    if (effectiveBlockFilter === "all") return blocks;
    return blocks.filter((b) => b.state === effectiveBlockFilter);
  }, [blocks, effectiveBlockFilter]);

  const generalAssignments = useMemo(
    () => visibleAssignments.filter((a) => !a.topicId || !topicIds.has(a.topicId)),
    [visibleAssignments, topicIds],
  );

  const looseTopics = useMemo(
    () => topics.filter((t) => !t.blockId || !blockIds.has(t.blockId)),
    [topics, blockIds],
  );
  const looseGeneral = useMemo(
    () => generalAssignments.filter((a) => !a.blockId || !blockIds.has(a.blockId)),
    [generalAssignments, blockIds],
  );

  const focusedTopic = topicFilter ? topics.find((t) => t.id === topicFilter) ?? null : null;
  const effectiveTopicFilter = focusedTopic ? focusedTopic.id : "";

  const pillCls = (active: boolean) =>
    `cursor-pointer rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
      active
        ? "border-acm bg-acm text-white"
        : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
    }`;

  return (
    <div className="space-y-4">
      {/* Top Action & Sync Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit ? (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setAddProblemCtx({ blockId: defaultBlockId, topicId: effectiveTopicFilter || null })}
              >
                + Add problem
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setBlockModal({ mode: "create" })}
              >
                + New block
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setTopicModal({ mode: "create", defaultBlockId })}
              >
                + New topic
              </Button>
              {tries.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setTriesOpen(true)}>
                  Unsolved tries ({tries.length})
                </Button>
              )}
            </>
          ) : canAddSelf ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAddProblemCtx({ blockId: null, topicId: null })}
            >
              + Add self problem
            </Button>
          ) : null}
        </div>

        {canRefreshCf && <CheckNow handle={traineeHandle} synced={syncedLabel} />}
      </div>

      {/* Calm Filter Bar (only shown when there is content to filter) */}
      {(blocks.length > 0 || topics.length > 0 || counts.solved > 0) && (
        <FilterBar className="justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {blocks.length > 0 && (
              <>
                <button
                  type="button"
                  aria-pressed={effectiveBlockFilter === "all"}
                  onClick={() => setBlockFilter("all")}
                  className={pillCls(effectiveBlockFilter === "all")}
                >
                  All blocks ({blocks.length})
                </button>
                {counts.active > 0 && (
                  <button
                    type="button"
                    aria-pressed={effectiveBlockFilter === "active"}
                    onClick={() => setBlockFilter("active")}
                    className={pillCls(effectiveBlockFilter === "active")}
                  >
                    Active ({counts.active})
                  </button>
                )}
                {counts.upcoming > 0 && (
                  <button
                    type="button"
                    aria-pressed={effectiveBlockFilter === "upcoming"}
                    onClick={() => setBlockFilter("upcoming")}
                    className={pillCls(effectiveBlockFilter === "upcoming")}
                  >
                    Upcoming ({counts.upcoming})
                  </button>
                )}
                {counts.past > 0 && (
                  <button
                    type="button"
                    aria-pressed={effectiveBlockFilter === "past"}
                    onClick={() => setBlockFilter("past")}
                    className={pillCls(effectiveBlockFilter === "past")}
                  >
                    Past ({counts.past})
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {topics.length > 0 && (
              <select
                aria-label="Filter by topic"
                value={effectiveTopicFilter}
                onChange={(e) => setTopicFilter(e.target.value)}
                className="field w-auto py-1 text-xs"
              >
                <option value="">All topics ({topics.length})</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id} dir="auto">
                    {t.title} ({t.done}/{t.total})
                  </option>
                ))}
              </select>
            )}

            {counts.solved > 0 && (
              <button
                type="button"
                aria-pressed={hideSolved}
                onClick={() => setHideSolved((v) => !v)}
                className={pillCls(hideSolved)}
              >
                {hideSolved ? `Showing unsolved (${assignments.length - counts.solved})` : `Hide solved (${counts.solved})`}
              </button>
            )}
          </div>
        </FilterBar>
      )}

      {/* Main Content */}
      {focusedTopic ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-ink/70">
            <span>Filtered to 1 topic</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setTopicFilter("")}>
              Clear filter
            </Button>
          </div>
          <TopicRowCard
            pairId={pairId}
            topic={focusedTopic}
            index={0}
            totalInBlock={1}
            problems={visibleAssignments.filter((a) => a.topicId === focusedTopic.id)}
            canEdit={canEdit}
            canChangeStatus={isTraineeViewer || canEdit}
            isHumanCoach={isHumanCoach}
            isTraineeViewer={isTraineeViewer}
            canAddSelf={canAddSelf}
            now={now}
            nowMs={nowMs}
            hints={hints}
            feedback={feedback}
            sessions={parsedSessions}
            running={running}
            onAddProblem={(t) => setAddProblemCtx({ blockId: t.blockId, topicId: t.id })}
            onEditTopic={(t) => setTopicModal({ mode: "edit", topic: t })}
            onDeleteTopic={setDeleteTopicTarget}
            onEditProblem={setEditProblemTarget}
            onHints={setHintsTarget}
            onFeedback={setFeedbackTarget}
            onRemoveProblem={setRemoveProblemTarget}
          />
        </div>
      ) : blocks.length === 0 && topics.length === 0 && assignments.length === 0 ? (
        <Inset tone="neutral" className="flex flex-wrap items-center justify-between gap-3 py-5">
          <div>
            <p className="text-sm font-semibold text-title">Nothing in this training plan yet</p>
            <p className="mt-0.5 text-xs text-ink/75">
              {canEdit
                ? "Create a Training Block to group work by dates, add a Topic, or paste Codeforces problems directly."
                : canAddSelf
                  ? "Your coach hasn't assigned anything yet — you can add your own Self practice problems anytime."
                  : "No blocks, topics, or problems yet."}
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setBlockModal({ mode: "create" })}>
                + New block
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setAddProblemCtx({ blockId: null, topicId: null })}
              >
                + Add problem
              </Button>
            </div>
          )}
        </Inset>
      ) : (
        <div className="space-y-4">
          {/* In-place Training Block Cards */}
          {visibleBlocks.map((b) => {
            const blockTopics = topics.filter((t) => t.blockId === b.id);
            const blockGeneral = generalAssignments.filter((a) => a.blockId === b.id);
            const allInBlock = assignments.filter((a) => a.blockId === b.id);
            const doneCount = allInBlock.filter((a) => Boolean(a.solvedAt)).length;
            const totalCount = allInBlock.length;
            const meta = BLOCK_STATE_META[b.state];

            const blockMenu: ActionMenuItem[] = [];
            if (canEdit) {
              blockMenu.push({
                kind: "button",
                id: "add-topic",
                label: "Add topic to block…",
                icon: "+",
                onSelect: () => setTopicModal({ mode: "create", defaultBlockId: b.id }),
              });
              if (b.hasReport) {
                blockMenu.push({
                  kind: "button",
                  id: "report",
                  label: "View block report",
                  icon: "📊",
                  onSelect: () => setReportBlockTarget(b),
                });
              }
              blockMenu.push({
                kind: "button",
                id: "edit",
                label: "Edit dates / name…",
                icon: "✎",
                onSelect: () => setBlockModal({ mode: "edit", block: b }),
              });
              blockMenu.push({ kind: "divider", id: "div" });
              blockMenu.push({
                kind: "button",
                id: "delete",
                label: "Delete block",
                icon: "✕",
                danger: true,
                onSelect: () => setDeleteBlockTarget(b),
              });
            }

            return (
              <CollapsibleCard
                key={b.id}
                id={`block-${b.id}`}
                tone={b.state === "active" ? "highlight" : "default"}
                defaultOpen={b.state !== "past"}
                title={<UserText as="span" text={b.name} />}
                subtitle={
                  <span>
                    {b.dateRange}
                    {totalCount > 0 && (
                      <>
                        {" · "}
                        <strong className="text-ink">
                          {doneCount}/{totalCount} solved
                        </strong>
                      </>
                    )}
                    {blockTopics.length > 0 && (
                      <>
                        {" · "}
                        {blockTopics.length} topic{blockTopics.length === 1 ? "" : "s"}
                      </>
                    )}
                  </span>
                }
                badge={
                  <Badge tone={meta.tone}>
                    {meta.label}
                    {b.state === "active" && b.daysLeft !== null ? ` · ${b.daysLeft}d left` : ""}
                  </Badge>
                }
                actions={
                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setAddProblemCtx({ blockId: b.id, topicId: null })}
                      >
                        + Problem
                      </Button>
                    )}
                    {!canEdit && b.hasReport && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setReportBlockTarget(b)}>
                        📊 Report
                      </Button>
                    )}
                    {blockMenu.length > 0 && <ActionMenu label={`Actions for ${b.name}`} items={blockMenu} />}
                  </div>
                }
                bodyClassName="space-y-3"
              >
                {blockTopics.length > 0 && (
                  <div className="space-y-2.5">
                    {blockTopics.map((t, i) => (
                      <TopicRowCard
                        key={t.id}
                        pairId={pairId}
                        topic={t}
                        index={i}
                        totalInBlock={blockTopics.length}
                        problems={visibleAssignments.filter((a) => a.topicId === t.id)}
                        canEdit={canEdit}
                        canChangeStatus={isTraineeViewer || canEdit}
                        isHumanCoach={isHumanCoach}
                        isTraineeViewer={isTraineeViewer}
                        canAddSelf={canAddSelf}
                        now={now}
                        nowMs={nowMs}
                        hints={hints}
                        feedback={feedback}
                        sessions={parsedSessions}
                        running={running}
                        onAddProblem={(tp) => setAddProblemCtx({ blockId: tp.blockId, topicId: tp.id })}
                        onEditTopic={(tp) => setTopicModal({ mode: "edit", topic: tp })}
                        onDeleteTopic={setDeleteTopicTarget}
                        onEditProblem={setEditProblemTarget}
                        onHints={setHintsTarget}
                        onFeedback={setFeedbackTarget}
                        onRemoveProblem={setRemoveProblemTarget}
                      />
                    ))}
                  </div>
                )}

                {blockGeneral.length > 0 && (
                  <div className="space-y-1.5">
                    {blockTopics.length > 0 && (
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/60">
                        Other problems in this block
                      </h3>
                    )}
                    <ProblemListSection
                      pairId={pairId}
                      blockId={b.id}
                      items={blockGeneral}
                      now={now}
                      nowMs={nowMs}
                      hints={hints}
                      feedback={feedback}
                      sessions={parsedSessions}
                      running={running}
                      canEdit={canEdit}
                      isHumanCoach={isHumanCoach}
                      isTraineeViewer={isTraineeViewer}
                      canAddSelf={canAddSelf}
                      onEdit={setEditProblemTarget}
                      onHints={setHintsTarget}
                      onFeedback={setFeedbackTarget}
                      onRemove={setRemoveProblemTarget}
                    />
                  </div>
                )}

                {blockTopics.length === 0 && blockGeneral.length === 0 && (
                  <Inset tone="neutral" className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
                    <span>
                      {hideSolved && totalCount > 0
                        ? `All ${totalCount} problem${totalCount === 1 ? "" : "s"} in this block are solved!`
                        : "No topics or problems in this block yet."}
                    </span>
                    {canEdit && (!hideSolved || totalCount === 0) && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setTopicModal({ mode: "create", defaultBlockId: b.id })}
                        >
                          + Add topic
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setAddProblemCtx({ blockId: b.id, topicId: null })}
                        >
                          + Add problem
                        </Button>
                      </div>
                    )}
                  </Inset>
                )}
              </CollapsibleCard>
            );
          })}

          {effectiveBlockFilter !== "all" && visibleBlocks.length === 0 && (
            <Inset tone="neutral" className="text-sm text-ink/75">
              No {effectiveBlockFilter} blocks.
            </Inset>
          )}

          {/* General / Backlog (items not in any block) */}
          {(effectiveBlockFilter === "all" || blocks.length === 0) && (looseTopics.length > 0 || looseGeneral.length > 0) && (
            blocks.length > 0 ? (
              <CollapsibleCard
                defaultOpen
                title="General / Backlog"
                subtitle="Topics and problems not tied to a specific training block"
                bodyClassName="space-y-3"
              >
                {looseTopics.length > 0 && (
                  <div className="space-y-2.5">
                    {looseTopics.map((t, i) => (
                      <TopicRowCard
                        key={t.id}
                        pairId={pairId}
                        topic={t}
                        index={i}
                        totalInBlock={looseTopics.length}
                        problems={visibleAssignments.filter((a) => a.topicId === t.id)}
                        canEdit={canEdit}
                        canChangeStatus={isTraineeViewer || canEdit}
                        isHumanCoach={isHumanCoach}
                        isTraineeViewer={isTraineeViewer}
                        canAddSelf={canAddSelf}
                        now={now}
                        nowMs={nowMs}
                        hints={hints}
                        feedback={feedback}
                        sessions={parsedSessions}
                        running={running}
                        onAddProblem={(tp) => setAddProblemCtx({ blockId: tp.blockId, topicId: tp.id })}
                        onEditTopic={(tp) => setTopicModal({ mode: "edit", topic: tp })}
                        onDeleteTopic={setDeleteTopicTarget}
                        onEditProblem={setEditProblemTarget}
                        onHints={setHintsTarget}
                        onFeedback={setFeedbackTarget}
                        onRemoveProblem={setRemoveProblemTarget}
                      />
                    ))}
                  </div>
                )}
                {looseGeneral.length > 0 && (
                  <ProblemListSection
                    pairId={pairId}
                    blockId={null}
                    items={looseGeneral}
                    now={now}
                    nowMs={nowMs}
                    hints={hints}
                    feedback={feedback}
                    sessions={parsedSessions}
                    running={running}
                    canEdit={canEdit}
                    isHumanCoach={isHumanCoach}
                    isTraineeViewer={isTraineeViewer}
                    canAddSelf={canAddSelf}
                    onEdit={setEditProblemTarget}
                    onHints={setHintsTarget}
                    onFeedback={setFeedbackTarget}
                    onRemove={setRemoveProblemTarget}
                  />
                )}
              </CollapsibleCard>
            ) : (
              <div className="space-y-3">
                {looseTopics.map((t, i) => (
                  <TopicRowCard
                    key={t.id}
                    pairId={pairId}
                    topic={t}
                    index={i}
                    totalInBlock={looseTopics.length}
                    problems={visibleAssignments.filter((a) => a.topicId === t.id)}
                    canEdit={canEdit}
                    canChangeStatus={isTraineeViewer || canEdit}
                    isHumanCoach={isHumanCoach}
                    isTraineeViewer={isTraineeViewer}
                    canAddSelf={canAddSelf}
                    now={now}
                    nowMs={nowMs}
                    hints={hints}
                    feedback={feedback}
                    sessions={parsedSessions}
                    running={running}
                    onAddProblem={(tp) => setAddProblemCtx({ blockId: tp.blockId, topicId: tp.id })}
                    onEditTopic={(tp) => setTopicModal({ mode: "edit", topic: tp })}
                    onDeleteTopic={setDeleteTopicTarget}
                    onEditProblem={setEditProblemTarget}
                    onHints={setHintsTarget}
                    onFeedback={setFeedbackTarget}
                    onRemoveProblem={setRemoveProblemTarget}
                  />
                ))}
                {looseGeneral.length > 0 && (
                  <ProblemListSection
                    pairId={pairId}
                    blockId={null}
                    items={looseGeneral}
                    now={now}
                    nowMs={nowMs}
                    hints={hints}
                    feedback={feedback}
                    sessions={parsedSessions}
                    running={running}
                    canEdit={canEdit}
                    isHumanCoach={isHumanCoach}
                    isTraineeViewer={isTraineeViewer}
                    canAddSelf={canAddSelf}
                    onEdit={setEditProblemTarget}
                    onHints={setHintsTarget}
                    onFeedback={setFeedbackTarget}
                    onRemove={setRemoveProblemTarget}
                  />
                )}
              </div>
            )
          )}
        </div>
      )}

      {/* Single mounted Dialog instances */}
      <AddProblemDialog
        pairId={pairId}
        blocks={allBlockOptions}
        topics={topicOptions}
        defaultBlockId={addProblemCtx ? addProblemCtx.blockId : defaultBlockId}
        defaultTopicId={addProblemCtx?.topicId ?? null}
        canOrganize={canEdit}
        isSelfAddon={canAddSelf}
        open={Boolean(addProblemCtx)}
        onClose={() => setAddProblemCtx(null)}
        hideTrigger
      />

      <BlockFormDialog
        open={Boolean(blockModal)}
        onClose={() => setBlockModal(null)}
        pairId={pairId}
        today={today}
        block={blockModal?.mode === "edit" ? blockModal.block : null}
        existingBlocks={blocks}
        showNotify={isHumanCoach}
        traineeReach={traineeReach}
        discordInviteUrl={discordInviteUrl}
      />

      <DeleteBlockDialog block={deleteBlockTarget} onClose={() => setDeleteBlockTarget(null)} />

      <BlockReportDialog
        pairId={pairId}
        block={reportBlockTarget}
        dateRange={reportBlockTarget?.dateRange}
        onClose={() => setReportBlockTarget(null)}
      />

      <TopicFormDialog
        open={Boolean(topicModal)}
        onClose={() => setTopicModal(null)}
        pairId={pairId}
        topic={topicModal?.mode === "edit" ? topicModal.topic : null}
        blocks={allBlockOptions}
        defaultBlockId={topicModal?.mode === "create" ? topicModal.defaultBlockId : null}
        showNotify={isHumanCoach}
        traineeReach={traineeReach}
        discordInviteUrl={discordInviteUrl}
      />

      <DeleteTopicDialog topic={deleteTopicTarget} onClose={() => setDeleteTopicTarget(null)} />

      <EditProblemDialog
        item={editProblemTarget ? toEditable(editProblemTarget) : null}
        blocks={allBlockOptions}
        topics={topicOptions}
        onClose={() => setEditProblemTarget(null)}
      />

      <HintsDialog
        item={hintsTarget ? toEditable(hintsTarget) : null}
        hints={hintsTarget ? hints.filter((h) => h.assignmentId === hintsTarget.id) : []}
        onClose={() => setHintsTarget(null)}
      />

      <FeedbackDialog
        pairId={pairId}
        item={feedbackTarget ? toEditable(feedbackTarget) : null}
        onClose={() => setFeedbackTarget(null)}
      />

      <RemoveProblemDialog
        item={removeProblemTarget ? toEditable(removeProblemTarget) : null}
        onClose={() => setRemoveProblemTarget(null)}
      />

      <UnsolvedTriesDialog
        open={triesOpen}
        onClose={() => setTriesOpen(false)}
        pairId={pairId}
        tries={tries}
        blocks={openBlockOptions.length > 0 ? openBlockOptions : allBlockOptions}
        defaultBlockId={defaultBlockId}
      />
    </div>
  );
}
