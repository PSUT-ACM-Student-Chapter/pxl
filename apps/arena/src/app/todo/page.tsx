import type { Metadata } from "next";
import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Flash } from "@/components/Flash";
import { weekdayTimeFmt } from "@/components/format";
import { Markdown } from "@/components/Markdown";
import { Meter } from "@/components/Meter";
import { Pxl } from "@/components/Pxl";
import { type MenuGroup, SideMenu, WithSideMenu } from "@/components/SideMenu";
import { UndoForm } from "@/components/UndoToast";
import { UserText } from "@/components/UserText";
import { Window } from "@/components/Window";
import { Badge, FocusModeShell } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { checkFeature } from "@/lib/policy";
import { getSort, type TodoBlock, type TodoTask, todoList } from "@/lib/todo";
import { examBadge, examCountdown, minutesText, type Priority, PRIORITY_LABEL, sortBlocks, timeLeft } from "@/lib/todo-rules";
import { toAmmanInput } from "@/lib/track-input";
import { quoteText } from "@/lib/user-text";
import { ConfirmSubmit } from "../training/forms";
import { tidyAction } from "./actions";
import { BlockForm, QuickAdd, SortForm } from "./forms";
import { TaskCard } from "./TaskCard";

export const metadata: Metadata = { title: "To-do list · PXL Arena" };

// A member's private study list: blocks (e.g. "Mid 1") in the member's chosen
// order on the left, the open block's tasks on the right. ?block= is a block
// id, or "loose", "new" or "archived".

const badge = "inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-relaxed align-middle";
const PRIORITY_STYLE: Record<Priority, { icon: string; color: string }> = {
  high: { icon: "!", color: "bg-signal text-white" },
  medium: { icon: "=", color: "bg-amber text-console" },
  low: { icon: "-", color: "bg-sky text-ink" },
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
        { id: "loose", label: `LOOSE TASKS (${tasksOf(null).length})`, hint: "quick to-dos with no block", icon: "✎", color: "bg-beige text-console" },
        { id: "new", label: "NEW BLOCK", hint: "e.g. Mid 1, with a priority and an exam date", icon: "+", color: "bg-phosphor text-console" },
        { id: "archived", label: "ARCHIVED", hint: "old blocks and tasks, to restore or delete", icon: "▤", color: "bg-panel text-ink" },
      ],
    },
  ];

  const looseTasks = tasksOf(null);
  const looseLeft = timeLeft(looseTasks);

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="To-do list" decision={gate} />
      <div data-focus-hide="true" className="flex items-end gap-4">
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
            <Link
              href="/trash?cat=todo"
              className="block border-2 border-line/25 bg-panel/70 px-3 py-2 font-mono text-xs text-ink/80 hover:border-acm hover:text-acm"
            >
              🗑 To-do Trash →
            </Link>
          </>
        }
      >
        {block && <BlockView block={block} tasks={tasksOf(block.id)} now={now} choices={choices} readOnly={!gate.writable} />}
        {current === "loose" && (
          <FocusModeShell
            key="todo-loose"
            title="Loose Tasks"
            subtitle="Quick study checklist"
            mode="study"
            triggerLabel="Study Focus"
            showTimer
            statusSlot={
              looseTasks.length > 0 ? (
                <Badge tone={looseLeft.open === 0 ? "success" : "info"} className="font-mono">
                  {looseLeft.done}/{looseTasks.length} done
                </Badge>
              ) : undefined
            }
          >
            <Window title="LOOSE TASKS" tour="todo-block">
              <div className="space-y-4">
                <p className="text-sm text-ink/80">Quick to-dos that don&apos;t belong to an exam. Move one into a block from its editor.</p>
                {gate.writable && <QuickAdd block={null} />}
                <TaskList tasks={looseTasks} choices={choices} readOnly={!gate.writable} />
              </div>
            </Window>
          </FocusModeShell>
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

function BlockView({ block, tasks, now, choices, readOnly }: { block: TodoBlock; tasks: TodoTask[]; now: Date; choices: { id: string; name: string }[]; readOnly: boolean }) {
  const left = timeLeft(tasks);
  const when = examBadge(block.examAt, now);
  const studySubtitle = block.examAt
    ? when === "over"
      ? "Exam passed"
      : `Exam ${examCountdown(block.examAt, now)}`
    : `${PRIORITY_LABEL[block.priority]} priority`;

  return (
    <FocusModeShell
      key={`todo-${block.id}`}
      title={block.name}
      subtitle={studySubtitle}
      mode="study"
      triggerLabel="Study Focus"
      showTimer
      statusSlot={
        tasks.length > 0 ? (
          <Badge tone={left.open === 0 ? "success" : "info"} className="font-mono">
            {left.done}/{tasks.length} done{left.open > 0 && left.minutes ? ` · ${minutesText(left.minutes)} left` : ""}
          </Badge>
        ) : undefined
      }
    >
      <Window title={block.name.toUpperCase()} tour="todo-block">
        <div className="space-y-4">
          {/* Compact sticky-note summary strip */}
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className={`border-2 border-line p-2.5 text-sm ${when === "today" || when === "tomorrow" ? "bg-signal/15" : "bg-surface"}`}>
              <div className="flex items-center justify-between gap-1">
                <span className="font-pixel text-[7px] text-ink/65">EXAM</span>
                <span className={`${badge} ${PRIORITY_STYLE[block.priority].color}`}>{PRIORITY_LABEL[block.priority].toUpperCase()}</span>
              </div>
              {block.examAt ? (
                <>
                  <p className="mt-1 font-semibold">
                    {when === "over" ? "Exam passed" : `Exam ${examCountdown(block.examAt, now)}`}
                  </p>
                  <p className="text-xs text-ink/75">{weekdayTimeFmt.format(block.examAt)}</p>
                </>
              ) : (
                <p className="mt-1 text-ink/70">No exam date set</p>
              )}
            </div>

            <div className="border-2 border-line bg-surface p-2.5 text-sm">
              <span className="font-pixel text-[7px] text-ink/65">STUDY LEFT</span>
              <p className="mt-1 font-semibold">
                {left.open === 0 ? (tasks.length ? "All done! ✓" : "No tasks yet") : left.minutes ? `⏱ ${minutesText(left.minutes)}` : "No estimates"}
              </p>
              <p className="text-xs text-ink/75">
                {left.open > 0
                  ? `${left.open} open${left.unestimated > 0 && left.minutes > 0 ? ` · ${left.unestimated} unestimated` : ""}`
                  : tasks.length
                    ? `${tasks.length}/${tasks.length} finished`
                    : "Add tasks below"}
              </p>
            </div>

            <div className="border-2 border-line bg-surface p-2.5 text-sm">
              <span className="font-pixel text-[7px] text-ink/65">PROGRESS</span>
              {tasks.length > 0 ? (
                <div className="mt-1.5">
                  <Meter label="Progress" value={left.done} max={tasks.length}>
                    {left.done}/{tasks.length} done
                  </Meter>
                </div>
              ) : (
                <p className="mt-1 text-ink/70">0/0 tasks</p>
              )}
            </div>
          </div>

          {!readOnly && when === "over" && (
            <div data-focus-hide="true" className="space-y-2">
              <Flash kind="info">Exam&apos;s over: archive it? Its tasks go with it, and you can restore it any time.</Flash>
              <TidyButton block={block.id} archived="1" label="ARCHIVE BLOCK" />
            </div>
          )}
          {!readOnly && <QuickAdd block={block.id} />}
          <TaskList tasks={tasks} choices={choices} readOnly={readOnly} />
          {!readOnly && (
            <details data-focus-hide="true" className="border-t-2 border-line/15 pt-3">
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
          )}
        </div>
      </Window>
    </FocusModeShell>
  );
}

function TaskList({ tasks, choices, readOnly }: { tasks: TodoTask[]; choices: { id: string; name: string }[]; readOnly: boolean }) {
  if (!tasks.length) return <p className="text-sm text-ink/75">Nothing here yet: type what to study above and press Enter.</p>;
  return (
    <ol className="space-y-2" data-tour="todo-tasks">
      {tasks.map((t, i) => (
        <TaskCard
          key={t.id}
          task={{
            id: t.id,
            title: t.title,
            status: t.status,
            blockId: t.blockId,
            notes: t.notes,
            links: t.links,
            estimateMin: t.estimateMin,
          }}
          choices={choices}
          canMoveUp={i > 0}
          canMoveDown={i < tasks.length - 1}
          readOnly={readOnly}
          renderedNotes={t.notes ? <Markdown text={t.notes} className="border-l-[3px] border-line/30 pl-3" /> : undefined}
        />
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

function TidyButton({ task, block, archived, label }: { task?: string; block?: string; archived: "0" | "1"; label: string }) {
  const undoFields: Record<string, string> = { archived: archived === "1" ? "0" : "1" };
  if (task) undoFields.task = task;
  if (block) undoFields.block = block;

  return (
    <UndoForm
      action={tidyAction}
      undoAction={tidyAction}
      undoFields={undoFields}
      undoMessage={archived === "1" ? (block ? "Block archived." : "Task archived.") : (block ? "Block restored." : "Task restored.")}
    >
      {task && <input type="hidden" name="task" value={task} />}
      {block && <input type="hidden" name="block" value={block} />}
      <input type="hidden" name="archived" value={archived} />
      <button className="chip">{label}</button>
    </UndoForm>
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
