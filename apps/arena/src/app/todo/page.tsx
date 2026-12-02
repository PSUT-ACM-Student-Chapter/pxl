import type { Metadata } from "next";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { weekdayTimeFmt } from "@/components/format";
import { Markdown } from "@/components/Markdown";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { checkFeature } from "@/lib/policy";
import { getSort, type TodoBlock, type TodoTask, todoList } from "@/lib/todo";
import { examBadge, examCountdown, linkLabel, linkParts, minutesText, type Priority, PRIORITY_LABEL, sortBlocks, type TaskStatus, timeLeft } from "@/lib/todo-rules";
import { toAmmanInput } from "@/lib/track-input";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../training/forms";
import { moveTaskAction, taskStatusAction, tidyAction } from "./actions";
import { BlockForm, QuickAdd, SortForm, TaskForm } from "./forms";

export const metadata: Metadata = { title: "To-do list · PXL Arena" };

// A member's private study list: blocks (e.g. "Mid 1") in the member's chosen
// order on the left, the open block's tasks on the right. ?block= is a block
// id, or "loose", "new" or "archived".

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const PRIORITY_STYLE: Record<Priority, { icon: string; color: string }> = {
  high: { icon: "!", color: "bg-signal text-white" },
  medium: { icon: "=", color: "bg-amber" },
  low: { icon: "-", color: "bg-sky" },
};
const STATUS: Record<TaskStatus, { label: string; className: string }> = {
  todo: { label: "TODO", className: "bg-surface" },
  doing: { label: "DOING", className: "bg-amber" },
  done: { label: "✓ DONE", className: "bg-phosphor" },
};

export default async function TodoPage({ searchParams }: PageProps<"/todo">) {
  const gate = await checkFeature("todo");
  if (!gate.visible) return <FeatureUnavailable title="To-do list" decision={gate} />;
  const me = await requireUser();
  const sp = await searchParams;
  const [{ blocks, tasks }, sort, nowMs] = await Promise.all([todoList(me), getSort(me), serverNow()]);
  const now = new Date(nowMs);

  const active = sortBlocks(
    blocks.filter((b) => !b.archivedAt),
    sort,
    now,
  );
  const archivedBlocks = blocks.filter((b) => b.archivedAt);
  const shown = tasks.filter((t) => !t.archivedAt);
  const tasksOf = (blockId: string | null) => shown.filter((t) => t.blockId === blockId);
  const archivedTasks = tasks.filter((t) => t.archivedAt && !archivedBlocks.some((b) => b.id === t.blockId));

  const asked = typeof sp.block === "string" ? sp.block : "";
  const current = ["loose", "new", "archived"].includes(asked) || active.some((b) => b.id === asked) ? asked : (active[0]?.id ?? (shown.length ? "loose" : "new"));
  const block = active.find((b) => b.id === current);
  const choices = active.map((b) => ({ id: b.id, name: b.name }));

  const menu: MenuGroup[] = [
    {
      title: "BLOCKS",
      items: active.map((b) => {
        const left = timeLeft(tasksOf(b.id));
        const when = examBadge(b.examAt, now);
        return {
          id: b.id,
          label: `${when === "today" ? "TODAY · " : when === "tomorrow" ? "TOMORROW · " : ""}${b.name}`,
          hint: `${PRIORITY_LABEL[b.priority]} priority${b.examAt ? ` · exam ${weekdayTimeFmt.format(b.examAt)}` : ""} · ${left.done}/${left.done + left.open} done`,
          ...PRIORITY_STYLE[b.priority],
        };
      }),
    },
    {
      title: "MORE",
      items: [
        { id: "loose", label: `LOOSE TASKS (${tasksOf(null).length})`, hint: "quick to-dos with no block", icon: "✎", color: "bg-beige" },
        { id: "new", label: "NEW BLOCK", hint: "e.g. Mid 1, with a priority and an exam date", icon: "+", color: "bg-phosphor" },
        { id: "archived", label: "ARCHIVED", hint: "old blocks and tasks, to restore or delete", icon: "▤", color: "bg-panel" },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="To-do list" decision={gate} />
      <div className="flex items-end gap-4">
        <Pxl mood="happy" size={56} />
        <div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">TO-DO LIST</h1>
          <p className="font-term text-xl text-acm-dark">&gt; what to study, block by block. only you can see it.</p>
        </div>
      </div>
      <WithSideMenu
        menu={
          <>
            <div data-tour="todo-blocks">
              <SideMenu label="To-do list" groups={menu} current={current} href={(id) => `/todo?block=${id}`} />
            </div>
            <details className="border-2 border-line/25 bg-panel/70 p-2">
              <summary className="cursor-pointer px-1 text-sm font-semibold">⇅ Sort blocks</summary>
              <div className="mt-2">
                <SortForm sort={sort} />
              </div>
            </details>
          </>
        }
      >
        {block && <BlockView block={block} tasks={tasksOf(block.id)} now={now} choices={choices} />}
        {current === "loose" && (
          <Window title="LOOSE TASKS" tour="todo-block">
            <div className="space-y-4">
              <p className="text-sm text-ink/80">Quick to-dos that don&apos;t belong to an exam. Move one into a block from its details.</p>
              <QuickAdd block={null} />
              <TaskList tasks={tasksOf(null)} choices={choices} />
            </div>
          </Window>
        )}
        {current === "new" && (
          <Window title="NEW BLOCK" tour="todo-block">
            {!blocks.length && !tasks.length && (
              <p className="mb-4 text-sm text-ink/80">
                Make a block for each exam (Mid 1, Mid 2…), then add what to study to it: lecture recordings, slides, sheets.
              </p>
            )}
            <BlockForm />
          </Window>
        )}
        {current === "archived" && <Archived blocks={archivedBlocks} tasks={tasks} loose={archivedTasks} />}
      </WithSideMenu>
    </div>
  );
}

function BlockView({ block, tasks, now, choices }: { block: TodoBlock; tasks: TodoTask[]; now: Date; choices: { id: string; name: string }[] }) {
  const left = timeLeft(tasks);
  const when = examBadge(block.examAt, now);
  return (
    <Window title={block.name.toUpperCase()} tour="todo-block">
      <div className="space-y-4">
        <div className="space-y-1 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <span className={`${badge} ${PRIORITY_STYLE[block.priority].color}`}>{PRIORITY_LABEL[block.priority].toUpperCase()} PRIORITY</span>
            {when === "today" && <span className={`${badge} bg-signal text-white`}>TODAY</span>}
            {when === "tomorrow" && <span className={`${badge} bg-signal text-white`}>TOMORROW</span>}
            {block.examAt ? <span>Exam {weekdayTimeFmt.format(block.examAt)}</span> : <span className="text-ink/75">No exam date</span>}
          </p>
          {block.examAt && when !== "over" && (
            <p className="font-semibold">
              Exam {examCountdown(block.examAt, now)}
              {left.open > 0 && ` · ${left.minutes ? `${minutesText(left.minutes)} of study left` : "no study time estimated"}`}
            </p>
          )}
          {!block.examAt && left.minutes > 0 && <p className="font-semibold">{minutesText(left.minutes)} of study left</p>}
          {left.unestimated > 0 && left.minutes > 0 && (
            <p className="text-ink/80">
              Not counted: {left.unestimated} open {left.unestimated === 1 ? "task has" : "tasks have"} no estimate.
            </p>
          )}
        </div>
        {tasks.length > 0 && (
          <Meter label="Progress" value={left.done} max={tasks.length}>
            {left.done}/{tasks.length} done
          </Meter>
        )}
        {when === "over" && (
          <div className="space-y-2">
            <Flash kind="info">Exam&apos;s over: archive it? Its tasks go with it, and you can restore it any time.</Flash>
            <TidyButton block={block.id} archived="1" label="ARCHIVE BLOCK" />
          </div>
        )}
        <QuickAdd block={block.id} />
        <TaskList tasks={tasks} choices={choices} />
        <details className="border-t-2 border-line/15 pt-3">
          <summary className="chip">✎ EDIT BLOCK</summary>
          <div className="mt-3 space-y-3">
            <BlockForm block={{ id: block.id, name: block.name, priority: block.priority, examAt: block.examAt ? toAmmanInput(block.examAt) : "" }} />
            <div className="flex flex-wrap gap-2">
              <TidyButton block={block.id} archived="1" label="ARCHIVE BLOCK" />
              <form action={tidyAction}>
                <input type="hidden" name="block" value={block.id} />
                <input type="hidden" name="delete" value="1" />
                <ConfirmSubmit message={`Delete ${quoteText(block.name)} and its ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}? This can't be undone (archive keeps them).`}>
                  DELETE BLOCK
                </ConfirmSubmit>
              </form>
            </div>
          </div>
        </details>
      </div>
    </Window>
  );
}

function TaskList({ tasks, choices }: { tasks: TodoTask[]; choices: { id: string; name: string }[] }) {
  if (!tasks.length) return <p className="text-sm text-ink/75">Nothing here yet: type what to study above and press Enter.</p>;
  return (
    <ol className="space-y-2" data-tour="todo-tasks">
      {tasks.map((t, i) => (
        <li key={t.id} className="border-2 border-line bg-surface p-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex shrink-0 gap-1">
              <MoveButton task={t.id} by="-1" disabled={i === 0} />
              <MoveButton task={t.id} by="1" disabled={i === tasks.length - 1} />
            </div>
            <span className={`${badge} ${STATUS[t.status].className}`}>{STATUS[t.status].label}</span>
            <UserText as="span" text={t.title} className={`min-w-0 flex-1 font-semibold ${t.status === "done" ? "text-ink/60 line-through" : ""}`} />
            {t.estimateMin != null && <span className="text-xs text-ink/80">⏱ {minutesText(t.estimateMin)}</span>}
            <form action={taskStatusAction} className="flex gap-1">
              <input type="hidden" name="task" value={t.id} />
              {(Object.keys(STATUS) as TaskStatus[])
                .filter((s) => s !== t.status)
                .map((s) => (
                  <button key={s} name="status" value={s} className="chip">
                    {STATUS[s].label}
                  </button>
                ))}
            </form>
          </div>
          {t.links.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 pl-16">
              {t.links.map((l, j) => (
                <li key={j}>
                  <a href={linkParts(l).url} target="_blank" rel="noopener noreferrer nofollow" className="text-acm-dark underline">
                    {linkLabel(l)} ↗
                  </a>
                </li>
              ))}
            </ul>
          )}
          <details className="mt-1.5 pl-16">
            <summary className="cursor-pointer text-xs text-ink/80">{t.notes ? "Notes and details" : "Details"}</summary>
            <div className="mt-2 space-y-3">
              {t.notes && <Markdown text={t.notes} className="border-l-[3px] border-line/30 pl-3" />}
              <TaskForm task={{ id: t.id, title: t.title, blockId: t.blockId, notes: t.notes, links: t.links, estimate: t.estimateMin ? minutesText(t.estimateMin) : "" }} blocks={choices} />
              <div className="flex flex-wrap gap-2">
                {t.status === "done" && <TidyButton task={t.id} archived="1" label="ARCHIVE" />}
                <DeleteTask task={t} />
              </div>
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}

function Archived({ blocks, tasks, loose }: { blocks: TodoBlock[]; tasks: TodoTask[]; loose: TodoTask[] }) {
  return (
    <Window title="ARCHIVED">
      <div className="space-y-5 text-sm">
        {!blocks.length && !loose.length && <p className="text-ink/75">Nothing archived. Archive a block once its exam is over, or a task once it&apos;s done.</p>}
        {blocks.length > 0 && (
          <section className="space-y-2">
            <h2 className="label">Blocks</h2>
            <ul className="space-y-2">
              {blocks.map((b) => {
                const own = tasks.filter((t) => t.blockId === b.id);
                return (
                  <li key={b.id} className="flex flex-wrap items-center gap-2 border-2 border-line bg-surface p-2.5">
                    <UserText as="span" text={b.name} className="min-w-0 flex-1 font-semibold" />
                    <span className="text-xs text-ink/75">
                      {b.examAt ? `exam ${weekdayTimeFmt.format(b.examAt)} · ` : ""}
                      {timeLeft(own).done}/{own.length} done
                    </span>
                    <TidyButton block={b.id} archived="0" label="RESTORE" />
                    <form action={tidyAction}>
                      <input type="hidden" name="block" value={b.id} />
                      <input type="hidden" name="delete" value="1" />
                      <ConfirmSubmit message={`Delete ${quoteText(b.name)} and its ${own.length} ${own.length === 1 ? "task" : "tasks"}? This can't be undone.`}>DELETE</ConfirmSubmit>
                    </form>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {loose.length > 0 && (
          <section className="space-y-2">
            <h2 className="label">Tasks</h2>
            <ul className="space-y-2">
              {loose.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2 border-2 border-line bg-surface p-2.5">
                  <UserText as="span" text={t.title} className="min-w-0 flex-1 font-semibold" />
                  <TidyButton task={t.id} archived="0" label="RESTORE" />
                  <DeleteTask task={t} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Window>
  );
}

function MoveButton({ task, by, disabled }: { task: string; by: "-1" | "1"; disabled: boolean }) {
  return (
    <form action={moveTaskAction}>
      <input type="hidden" name="task" value={task} />
      <input type="hidden" name="by" value={by} />
      <button
        disabled={disabled}
        title={by === "-1" ? "Move up" : "Move down"}
        aria-label={by === "-1" ? "Move up" : "Move down"}
        className="grid h-7 w-7 cursor-pointer place-items-center border border-line bg-panel text-xs hover:bg-beige disabled:cursor-not-allowed disabled:opacity-35"
      >
        {by === "-1" ? "↑" : "↓"}
      </button>
    </form>
  );
}

function TidyButton({ task, block, archived, label }: { task?: string; block?: string; archived: "0" | "1"; label: string }) {
  return (
    <form action={tidyAction}>
      {task && <input type="hidden" name="task" value={task} />}
      {block && <input type="hidden" name="block" value={block} />}
      <input type="hidden" name="archived" value={archived} />
      <button className="chip">{label}</button>
    </form>
  );
}

function DeleteTask({ task }: { task: TodoTask }) {
  return (
    <form action={tidyAction}>
      <input type="hidden" name="task" value={task.id} />
      <input type="hidden" name="delete" value="1" />
      <ConfirmSubmit message={`Delete the task ${quoteText(task.title)}?`}>DELETE</ConfirmSubmit>
    </form>
  );
}
