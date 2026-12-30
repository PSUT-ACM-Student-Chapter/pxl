"use client";

import Link from "next/link";
import { useActionState, useOptimistic, useState, useTransition } from "react";
import { quickAddAction, taskStatusAction, type TodoState } from "@/app/todo/actions";
import { useKeptForm } from "@/app/training/forms";
import { isStaleDeploymentError, tryReloadForStaleDeployment } from "@pxl/ui/stale-action";
import { LIMITS, minutesText, type TaskStatus } from "@/lib/todo-rules";

export type TodoCardItem = {
  id: string;
  title: string;
  status: TaskStatus;
  blockId: string | null;
  blockName: string | null;
  estimateMin: number | null;
};

/** Interactive sticky-note checklist + inline quick-add for the home To-do List card. */
export function TodoCardChecklist({
  items,
  readOnly,
}: {
  items: TodoCardItem[];
  readOnly: boolean;
}) {
  const [optimisticDone, addOptimisticDone] = useOptimistic<string[], string>([], (prev, id) =>
    prev.includes(id) ? prev : [...prev, id],
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function markDone(taskId: string) {
    if (readOnly || pending) return;
    setError(null);
    startTransition(async () => {
      addOptimisticDone(taskId);
      try {
        const fd = new FormData();
        fd.set("task", taskId);
        fd.set("status", "done");
        await taskStatusAction(fd);
      } catch (err) {
        if (isStaleDeploymentError(err)) {
          if (tryReloadForStaleDeployment()) return;
          setError("A new version is live — reload the page to continue.");
          return;
        }
        setError("Couldn't update task — please try again.");
      }
    });
  }

  return (
    <div className="space-y-1.5">
      <ul className="divide-y divide-line/15 border-y-2 border-line/20">
        {items.map((item) => {
          const ticked = optimisticDone.includes(item.id);
          return (
            <li key={item.id} className="flex items-start gap-2.5 py-2">
              {readOnly ? (
                <span
                  aria-hidden
                  className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center border-2 border-line/50 bg-surface/70 text-xs"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => markDone(item.id)}
                  disabled={ticked || pending}
                  aria-label={`Mark "${item.title}" done`}
                  title="Mark done"
                  className={`mt-0.5 grid h-6 w-6 shrink-0 cursor-pointer place-items-center border-2 border-control font-sans text-xs font-bold transition-colors disabled:opacity-60 ${
                    ticked ? "bg-phosphor text-console" : "bg-surface hover:bg-phosphor/50"
                  }`}
                >
                  {ticked ? "✓" : ""}
                </button>
              )}

              <div className="min-w-0 flex-1">
                <Link
                  href={`/todo?block=${item.blockId ?? "loose"}`}
                  dir="auto"
                  className={`block truncate font-medium leading-snug hover:underline ${
                    ticked ? "text-ink/50 line-through" : ""
                  }`}
                >
                  {item.title}
                </Link>
                {(item.status === "doing" || item.blockName || item.estimateMin != null) && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink/70">
                    {item.status === "doing" && (
                      <span className="border border-line bg-amber px-1 font-pixel text-[7px] leading-relaxed text-console">
                        DOING
                      </span>
                    )}
                    {item.blockName && (
                      <span
                        dir="auto"
                        className="max-w-28 truncate border border-line/35 bg-surface/70 px-1.5 py-0.5"
                      >
                        {item.blockName}
                      </span>
                    )}
                    {item.estimateMin != null && <span>⏱ {minutesText(item.estimateMin)}</span>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {error && <p className="text-xs text-signal">{error}</p>}
    </div>
  );
}

/** One-line sticky-note quick add (adds a loose task on Enter, preserving input on errors). */
export function TodoCardQuickAdd() {
  const [state, action, pending] = useActionState<TodoState, FormData>(quickAddAction, undefined);
  const { ref, onSubmit } = useKeptForm(action, state);

  return (
    <form ref={ref} onSubmit={onSubmit} className="space-y-1">
      <input type="hidden" name="block" value="" />
      <div className="flex items-center gap-1.5">
        <input
          name="title"
          dir="auto"
          required
          maxLength={LIMITS.title}
          placeholder="+ Quick to-do…"
          autoComplete="off"
          aria-label="Add a quick to-do"
          className="w-full flex-1 border-2 border-control bg-surface px-2 py-1 text-xs placeholder:text-ink/50 focus:outline-2 focus:outline-amber"
        />
        <button
          type="submit"
          disabled={pending}
          aria-label="Add task"
          title="Add task"
          className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center border-2 border-control bg-phosphor font-sans text-sm font-bold leading-none text-console hover:brightness-95 disabled:opacity-50"
        >
          {pending ? "…" : "+"}
        </button>
      </div>
      {state?.error && <p className="text-xs text-signal">{state.error}</p>}
    </form>
  );
}
