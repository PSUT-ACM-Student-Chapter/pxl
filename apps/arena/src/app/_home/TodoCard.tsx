import Link from "next/link";
import { Meter } from "@/components/Meter";
import { UserText } from "@/components/UserText";
import { serverNow } from "@/lib/clock";
import { getSort, todoList } from "@/lib/todo";
import { examBadge, examCountdown, minutesText, openInOrder, sortBlocks, timeLeft } from "@/lib/todo-rules";
import { TodoCardChecklist, type TodoCardItem, TodoCardQuickAdd } from "./TodoCardClient";

const MAX_TASKS = 5;

/** Sticky-note style preview & quick checklist of a member's private To-do list for the home page. */
export async function TodoCardBody({ userId, readOnly = false }: { userId: string; readOnly?: boolean }) {
  const [{ blocks, tasks }, sort, nowMs] = await Promise.all([todoList({ id: userId }), getSort({ id: userId }), serverNow()]);
  const now = new Date(nowMs);

  const activeBlocks = sortBlocks(
    blocks.filter((b) => !b.archivedAt),
    sort,
    now,
  );
  const activeBlockIds = new Set(activeBlocks.map((b) => b.id));
  const blockById = new Map(activeBlocks.map((b) => [b.id, b]));
  const activeTasks = tasks.filter((t) => !t.archivedAt && (t.blockId === null || activeBlockIds.has(t.blockId)));
  const open = openInOrder(blocks, tasks, sort, now);

  const nextExam =
    activeBlocks
      .filter((b): b is typeof b & { examAt: Date } => b.examAt !== null && b.examAt > now)
      .reduce<(typeof activeBlocks)[number] | null>(
        (soonest, b) => (!soonest || b.examAt.getTime() < soonest.examAt!.getTime() ? b : soonest),
        null,
      );
  const nextExamBadge = nextExam ? examBadge(nextExam.examAt, now) : null;
  const nextExamLeft = nextExam ? timeLeft(activeTasks.filter((t) => t.blockId === nextExam.id)) : null;

  const summary = timeLeft(activeTasks);
  const preview: TodoCardItem[] = open.slice(0, MAX_TASKS).map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    blockId: t.blockId,
    blockName: t.blockId ? (blockById.get(t.blockId)?.name ?? null) : null,
    estimateMin: t.estimateMin,
  }));
  const more = open.length - preview.length;

  return (
    <div className="space-y-3 text-sm">
      {/* Pinned next exam note (when an upcoming exam exists) */}
      {nextExam && nextExam.examAt && nextExamLeft && (
        <Link
          href={`/todo?block=${nextExam.id}`}
          className={`block border-2 border-line px-2.5 py-2 shadow-[2px_2px_0_0_var(--color-shadow)] transition-transform hover:-translate-y-0.5 ${
            nextExamBadge === "today" || nextExamBadge === "tomorrow" ? "bg-signal/15" : "bg-surface"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-pixel text-[7px] text-ink/80">
              <span aria-hidden>📌</span>
              {nextExamBadge === "today" ? (
                <>
                  <span className="border border-line bg-signal px-1 text-white">TODAY</span>
                  <span>EXAM</span>
                </>
              ) : nextExamBadge === "tomorrow" ? (
                <>
                  <span className="border border-line bg-signal px-1 text-white">TOMORROW</span>
                  <span>EXAM</span>
                </>
              ) : (
                <span>EXAM {examCountdown(nextExam.examAt, now).toUpperCase()}</span>
              )}
            </span>
            <span className="text-xs font-semibold text-ink/75">
              {nextExamLeft.done}/{nextExamLeft.done + nextExamLeft.open}
            </span>
          </div>
          <UserText as="span" text={nextExam.name} className="mt-0.5 block truncate font-semibold" />
          {nextExamLeft.open > 0 && nextExamLeft.minutes > 0 && (
            <span className="block text-xs text-ink/70">⏱ {minutesText(nextExamLeft.minutes)} left</span>
          )}
        </Link>
      )}

      {/* Overall progress meter when there are tasks */}
      {activeTasks.length > 0 && (
        <Meter label="Progress" value={summary.done} max={activeTasks.length}>
          {summary.done}/{activeTasks.length} done
          {summary.open > 0 && summary.minutes > 0 ? ` · ⏱ ${minutesText(summary.minutes)} left` : ""}
        </Meter>
      )}

      {/* Interactive checklist */}
      {preview.length > 0 ? (
        <TodoCardChecklist items={preview} readOnly={readOnly} />
      ) : activeTasks.length > 0 ? (
        <p className="border-y-2 border-line/20 py-2.5 text-ink/80">✓ All caught up! Nothing left to study.</p>
      ) : (
        <p className="text-ink/80">Jot down a quick task below, or organize by exam on the full list.</p>
      )}

      {/* Inline quick-add right on the sticky note */}
      {!readOnly && <TodoCardQuickAdd />}

      {/* Footer row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <Link href="/todo" className="chip">
          OPEN FULL LIST ▶
        </Link>
        {more > 0 && (
          <Link href="/todo" className="text-xs text-ink/75 hover:underline">
            +{more} more open
          </Link>
        )}
      </div>
    </div>
  );
}
