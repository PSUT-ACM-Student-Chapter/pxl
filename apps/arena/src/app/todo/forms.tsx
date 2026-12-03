"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { LIMITS, type Priority, PRIORITY_LABEL, type Sort } from "@/lib/todo-rules";
import { useKeptForm } from "../training/forms";
import { quickAddAction, saveBlockAction, saveSortAction, saveTaskAction, type TodoState } from "./actions";

/** A new block (then opens it), or with `block` edits one. `examAt` is a datetime-local value in Amman time. */
export function BlockForm({ block }: { block?: { id: string; name: string; priority: Priority; examAt: string } }) {
  const [state, action, pending] = useActionState<TodoState, FormData>(saveBlockAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, Boolean(block));
  const router = useRouter();
  useEffect(() => {
    if (!block && state?.id) router.push(`/todo?block=${state.id}`);
  }, [block, state, router]);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      {block && <input type="hidden" name="block" value={block.id} />}
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Block</span>
          <input name="name" dir="auto" required maxLength={LIMITS.blockName} defaultValue={block?.name} placeholder="Mid 1" className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Priority</span>
          <select name="priority" defaultValue={block?.priority ?? "medium"} className="field mt-1">
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Exam (optional, Amman time)</span>
          <input name="examAt" type="datetime-local" defaultValue={block?.examAt} className="field mt-1" />
        </label>
      </div>
      <p className="text-xs text-ink/75">The block&apos;s tasks are due at its exam. The day before, at 09:00, you get a reminder if any are still open.</p>
      <SubmitButton pending={pending}>{block ? "SAVE" : "ADD BLOCK"}</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** One line, Enter: a new task at the end of the block (or the loose tasks). */
export function QuickAdd({ block }: { block: string | null }) {
  const [state, action, pending] = useActionState<TodoState, FormData>(quickAddAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2" data-tour="todo-add">
      <input type="hidden" name="block" value={block ?? ""} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Add a task</span>
          <input name="title" dir="auto" required maxLength={LIMITS.title} placeholder="flutter 1" autoComplete="off" className="field mt-1" />
        </label>
        <SubmitButton pending={pending} pendingText="ADDING…">
          ADD
        </SubmitButton>
      </div>
      {state?.error && <FormResult state={state} />}
    </form>
  );
}

/** A task's details: name, block, estimate, links and notes. */
export function TaskForm({
  task,
  blocks,
}: {
  task: { id: string; title: string; blockId: string | null; notes: string | null; links: string[]; estimate: string };
  blocks: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<TodoState, FormData>(saveTaskAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="task" value={task.id} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1">
          <span className="label">Task</span>
          <input name="title" dir="auto" required maxLength={LIMITS.title} defaultValue={task.title} className="field mt-1" />
        </label>
        <label className="block">
          <span className="label">Block</span>
          <select name="block" defaultValue={task.blockId ?? ""} className="field mt-1">
            <option value="">Loose (no block)</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block w-32">
          <span className="label">Estimate</span>
          <input name="estimate" defaultValue={task.estimate} placeholder="1h 30m" className="field mt-1" />
        </label>
      </div>
      <label className="block">
        <span className="label">Links (one per line: Name | https://… or just the link)</span>
        <textarea
          name="links"
          dir="auto"
          rows={3}
          defaultValue={task.links.join("\n")}
          placeholder={"Lecture 3 recording | https://…\nhttps://…"}
          className="field mt-1 font-mono text-sm"
        />
      </label>
      <label className="block">
        <span className="label">Notes (Markdown)</span>
        <textarea name="notes" dir="auto" rows={5} maxLength={LIMITS.notes} defaultValue={task.notes ?? ""} placeholder="What to focus on, slides to skip, questions to ask" className="field mt-1" />
      </label>
      <SubmitButton pending={pending}>SAVE</SubmitButton>
      <FormResult state={state} />
    </form>
  );
}

/** How blocks are ordered: which key first, and each key's direction. Saved for the member. */
export function SortForm({ sort }: { sort: Sort }) {
  const [state, action, pending] = useActionState<TodoState, FormData>(saveSortAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state, true);
  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-2 text-sm" data-tour="todo-sort">
      <label className="block">
        <span className="label">Sort blocks by</span>
        <select name="first" defaultValue={sort.first} className="field mt-1">
          <option value="date">Exam date, then priority</option>
          <option value="priority">Priority, then exam date</option>
        </select>
      </label>
      <label className="block">
        <span className="label">Exam date</span>
        <select name="date" defaultValue={sort.dirs.date} className="field mt-1">
          <option value="asc">Soonest first</option>
          <option value="desc">Latest first</option>
        </select>
      </label>
      <label className="block">
        <span className="label">Priority</span>
        <select name="priority" defaultValue={sort.dirs.priority} className="field mt-1">
          <option value="desc">High first</option>
          <option value="asc">Low first</option>
        </select>
      </label>
      <p className="text-xs text-ink/75">Blocks without an exam date always come last.</p>
      <SubmitButton pending={pending} className="chip">
        SORT
      </SubmitButton>
      {state?.error && <FormResult state={state} />}
    </form>
  );
}
