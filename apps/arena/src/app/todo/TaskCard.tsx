"use client";

import { useState, useTransition } from "react";
import { UndoForm } from "@/components/UndoToast";
import { UserText } from "@/components/UserText";
import { linkLabel, linkParts, minutesText, type TaskStatus } from "@/lib/todo-rules";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../training/forms";
import { moveTaskAction, taskStatusAction, tidyAction } from "./actions";
import { TaskForm } from "./forms";

export type TaskCardData = {
  id: string;
  title: string;
  status: TaskStatus;
  blockId: string | null;
  notes: string | null;
  links: string[];
  estimateMin: number | null;
};

/**
 * A single TODO item card on /todo:
 * - Left: tactile checkbox to complete/uncomplete in one click
 * - Middle: title, DOING/estimate/link pills, and a clean notes preview
 * - Right: Start/Pause (DOING toggle), compact ↑/↓ reorder, and ✎ Edit drawer toggle
 */
export function TaskCard({
  task,
  choices,
  canMoveUp,
  canMoveDown,
  readOnly = false,
  renderedNotes,
}: {
  task: TaskCardData;
  choices: { id: string; name: string }[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  readOnly?: boolean;
  renderedNotes?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [pending, startTransition] = useTransition();

  const isDone = task.status === "done";
  const isDoing = task.status === "doing";

  const accent = isDone
    ? "border-l-4 border-l-phosphor bg-surface/65"
    : isDoing
      ? "border-l-4 border-l-amber bg-amber/10"
      : "border-l-4 border-l-line/40 bg-surface";

  function setStatus(status: TaskStatus) {
    if (readOnly || pending) return;
    startTransition(async () => {
      const fd = new FormData();
      fd.set("task", task.id);
      fd.set("status", status);
      await taskStatusAction(fd);
    });
  }

  function move(by: "-1" | "1") {
    if (readOnly || pending) return;
    startTransition(async () => {
      const fd = new FormData();
      fd.set("task", task.id);
      fd.set("by", by);
      await moveTaskAction(fd);
    });
  }

  return (
    <li className={`border-2 border-line transition-colors ${accent} ${pending ? "opacity-75" : ""}`}>
      <div className="flex items-start gap-3 p-3">
        {/* 1-click completion checkbox */}
        <div className="pt-0.5">
          {readOnly ? (
            <span
              aria-hidden
              className={`grid h-6 w-6 shrink-0 place-items-center border-2 border-line/50 font-sans text-xs font-bold ${
                isDone ? "bg-phosphor text-console" : "bg-surface/70"
              }`}
            >
              {isDone ? "✓" : ""}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setStatus(isDone ? "todo" : "done")}
              disabled={pending}
              title={isDone ? "Mark as to-do" : "Mark as done"}
              aria-label={isDone ? `Mark "${task.title}" as to-do` : `Mark "${task.title}" as done`}
              className={`grid h-6 w-6 shrink-0 cursor-pointer place-items-center border-2 border-control font-sans text-xs font-bold transition-colors disabled:opacity-50 ${
                isDone ? "bg-phosphor text-console" : "bg-surface hover:bg-phosphor/35"
              }`}
            >
              {isDone ? "✓" : ""}
            </button>
          )}
        </div>

        {/* Main task body */}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {isDoing && (
              <span className="inline-block border border-line bg-amber px-1.5 py-0.5 font-pixel text-[7px] leading-none text-console">
                DOING
              </span>
            )}
            <UserText
              as="span"
              text={task.title}
              className={`min-w-0 text-sm font-semibold leading-snug ${isDone ? "text-ink/55 line-through" : ""}`}
            />
          </div>

          {/* Useful metadata row: estimate, links, notes toggle */}
          {(task.estimateMin != null || task.links.length > 0 || task.notes) && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {task.estimateMin != null && (
                <span className="inline-flex items-center gap-1 border border-line/35 bg-panel px-1.5 py-0.5 text-ink/80">
                  ⏱ {minutesText(task.estimateMin)}
                </span>
              )}
              {task.links.map((l, j) => (
                <a
                  key={j}
                  href={linkParts(l).url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  dir="auto"
                  className="inline-flex max-w-full items-center gap-1 truncate border border-line/35 bg-panel px-1.5 py-0.5 text-acm-dark hover:underline"
                >
                  🔗 <span className="truncate">{linkLabel(l)}</span> ↗
                </a>
              ))}
              {task.notes && (
                <button
                  type="button"
                  onClick={() => setShowNotes((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 border border-line/35 bg-panel px-1.5 py-0.5 text-ink/80 hover:bg-beige/40"
                >
                  📝 {showNotes ? "Hide notes" : "Notes"}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right action cluster (hidden in read-only mode) */}
        {!readOnly && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {!isDone && (
              <button
                type="button"
                onClick={() => setStatus(isDoing ? "todo" : "doing")}
                disabled={pending}
                title={isDoing ? "Pause (move back to To-do)" : "Mark as currently working on"}
                className={`cursor-pointer border-2 border-control px-2 py-1 font-pixel text-[7px] leading-none transition-colors disabled:opacity-50 ${
                  isDoing ? "bg-amber text-console hover:brightness-95" : "bg-panel text-ink hover:bg-amber/30"
                }`}
              >
                {isDoing ? "⏸ PAUSE" : "▶ START"}
              </button>
            )}

            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              aria-expanded={editing}
              title={editing ? "Close editor" : "Edit task, links & notes"}
              className={`cursor-pointer border-2 border-control px-2 py-1 font-pixel text-[7px] leading-none transition-colors ${
                editing ? "bg-navy text-paper" : "bg-panel text-ink hover:bg-beige/50"
              }`}
            >
              {editing ? "✕ CLOSE" : "✎ EDIT"}
            </button>

            <div className="flex gap-0.5">
              <button
                type="button"
                onClick={() => move("-1")}
                disabled={!canMoveUp || pending}
                title="Move up"
                aria-label="Move up"
                className="grid h-7 w-7 cursor-pointer place-items-center border border-line/60 bg-panel text-xs text-ink/75 hover:bg-beige/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-25"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => move("1")}
                disabled={!canMoveDown || pending}
                title="Move down"
                aria-label="Move down"
                className="grid h-7 w-7 cursor-pointer place-items-center border border-line/60 bg-panel text-xs text-ink/75 hover:bg-beige/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-25"
              >
                ↓
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Rendered Markdown notes (collapsible without opening the edit form) */}
      {showNotes && renderedNotes && (
        <div className="border-t-2 border-line/15 bg-panel/50 px-4 py-3 text-sm">{renderedNotes}</div>
      )}

      {/* Clean Edit Drawer */}
      {!readOnly && editing && (
        <div className="space-y-3 border-t-2 border-line/20 bg-panel/60 p-3.5">
          <TaskForm
            task={{
              id: task.id,
              title: task.title,
              blockId: task.blockId,
              notes: task.notes,
              links: task.links,
              estimate: task.estimateMin ? minutesText(task.estimateMin) : "",
            }}
            blocks={choices}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-2.5">
            <div className="flex flex-wrap gap-2">
              {isDone && (
                <UndoForm
                  action={tidyAction}
                  undoAction={tidyAction}
                  undoFields={{ task: task.id, archived: "0" }}
                  undoMessage={`Archived "${task.title}".`}
                >
                  <input type="hidden" name="task" value={task.id} />
                  <input type="hidden" name="archived" value="1" />
                  <button className="chip">▤ ARCHIVE</button>
                </UndoForm>
              )}
            </div>
            <form action={tidyAction}>
              <input type="hidden" name="task" value={task.id} />
              <input type="hidden" name="delete" value="1" />
              <ConfirmSubmit message={`Delete the task ${quoteText(task.title)}?`}>DELETE TASK</ConfirmSubmit>
            </form>
          </div>
        </div>
      )}
    </li>
  );
}
