import "server-only";
import { and, asc, count, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { db, todoBlocks, todoTasks, users } from "@/db";
import { getKv, setKv } from "./kv";
import { notifyUser } from "./notify";
import { TIME_ZONE } from "./scoring";
import { formatSort, LIMITS, minutesText, parseSort, type Priority, reminderDue, type Sort, type TaskStatus, timeLeft } from "./todo-rules";

// Each member's private To-do list (/todo). Every read and write here takes
// the signed-in member and filters on their id, so nobody else's blocks or
// tasks can be read or touched, whatever ids a form sends.

type Me = { id: string };
type Result = { error: string } | { ok: string };

export type TodoBlock = typeof todoBlocks.$inferSelect;
export type TodoTask = typeof todoTasks.$inferSelect;

/** All of a member's blocks and tasks (archived too: the page splits them). At most 100 + 1000 rows. */
export async function todoList(me: Me) {
  const [blocks, tasks] = await Promise.all([
    db.select().from(todoBlocks).where(and(eq(todoBlocks.userId, me.id), isNull(todoBlocks.deletedAt))),
    db
      .select()
      .from(todoTasks)
      .where(and(eq(todoTasks.userId, me.id), isNull(todoTasks.deletedAt)))
      .orderBy(asc(todoTasks.position), asc(todoTasks.createdAt)),
  ]);
  return { blocks, tasks };
}

const ownBlock = (me: Me, id: string) => and(eq(todoBlocks.id, id), eq(todoBlocks.userId, me.id), isNull(todoBlocks.deletedAt));
const ownTask = (me: Me, id: string) => and(eq(todoTasks.id, id), eq(todoTasks.userId, me.id), isNull(todoTasks.deletedAt));
const inGroup = (me: Me, blockId: string | null) =>
  and(eq(todoTasks.userId, me.id), isNull(todoTasks.deletedAt), blockId ? eq(todoTasks.blockId, blockId) : isNull(todoTasks.blockId));
const nextPosition = (me: Me, blockId: string | null) =>
  sql<number>`coalesce((select max(${todoTasks.position}) from ${todoTasks} where ${inGroup(me, blockId)}), 0) + 1`;

/** The block, if it's this member's and not archived or trashed (where new tasks may go). */
async function openBlock(me: Me, id: string) {
  const [b] = await db.select({ id: todoBlocks.id }).from(todoBlocks).where(and(ownBlock(me, id), isNull(todoBlocks.archivedAt)));
  return b ?? null;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

type BlockInput = { name: string; priority: Priority; examAt: Date | null };

export async function createBlock(me: Me, input: BlockInput): Promise<Result & { id?: string }> {
  const [{ n }] = await db.select({ n: count() }).from(todoBlocks).where(and(eq(todoBlocks.userId, me.id), isNull(todoBlocks.deletedAt)));
  if (n >= LIMITS.blocks) return { error: `You have ${LIMITS.blocks} blocks already: delete some old ones first.` };
  const [b] = await db.insert(todoBlocks).values({ userId: me.id, ...input }).returning({ id: todoBlocks.id });
  return { ok: "Block added.", id: b.id };
}

export async function updateBlock(me: Me, id: string, input: BlockInput): Promise<Result> {
  const done = await db.update(todoBlocks).set(input).where(ownBlock(me, id)).returning({ id: todoBlocks.id });
  return done.length ? { ok: "Saved." } : { error: "That block isn't yours." };
}

/** Archive (or restore) a block; its tasks go with it. */
export async function setBlockArchived(me: Me, id: string, archived: boolean) {
  await db.update(todoBlocks).set({ archivedAt: archived ? new Date() : null }).where(ownBlock(me, id));
}

/** Move a block to Trash (kept for 30 days; its tasks are hidden until restored). */
export async function deleteBlock(me: Me, id: string): Promise<{ name: string } | null> {
  const [trashed] = await db
    .update(todoBlocks)
    .set({ deletedAt: new Date() })
    .where(ownBlock(me, id))
    .returning({ name: todoBlocks.name });
  return trashed ?? null;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/** Add a task at the end of a block (or the loose tasks, `blockId` null). */
export async function addTask(me: Me, blockId: string | null, title: string): Promise<Result> {
  if (blockId && !(await openBlock(me, blockId))) return { error: "That block isn't yours (or it's archived)." };
  const [{ n }] = await db.select({ n: count() }).from(todoTasks).where(and(eq(todoTasks.userId, me.id), isNull(todoTasks.deletedAt)));
  if (n >= LIMITS.tasks) return { error: `You have ${LIMITS.tasks} tasks already: delete some old ones first.` };
  await db.insert(todoTasks).values({ userId: me.id, blockId, title, position: nextPosition(me, blockId) });
  return { ok: `Added "${title}".` };
}

type TaskInput = { title: string; notes: string | null; links: string[]; estimateMin: number | null; blockId: string | null };

/** Edit a task. Moving it to another block puts it at the end there. */
export async function updateTask(me: Me, id: string, input: TaskInput): Promise<Result> {
  const [t] = await db.select({ blockId: todoTasks.blockId }).from(todoTasks).where(ownTask(me, id));
  if (!t) return { error: "That task isn't yours." };
  const moved = t.blockId !== input.blockId;
  if (moved && input.blockId && !(await openBlock(me, input.blockId))) return { error: "That block isn't yours (or it's archived)." };
  await db
    .update(todoTasks)
    .set({ ...input, ...(moved ? { position: nextPosition(me, input.blockId) } : {}) })
    .where(ownTask(me, id));
  return { ok: "Saved." };
}

export async function setTaskStatus(me: Me, id: string, status: TaskStatus): Promise<boolean> {
  const updated = await db
    .update(todoTasks)
    .set({ status })
    .where(and(ownTask(me, id), ne(todoTasks.status, status)))
    .returning({ id: todoTasks.id });
  return updated.length > 0;
}

/** Move a task one place up (-1) or down (1) among the shown (unarchived) tasks of its block; at either end it stays. */
export async function moveTask(me: Me, id: string, by: -1 | 1) {
  const [t] = await db.select({ blockId: todoTasks.blockId }).from(todoTasks).where(ownTask(me, id));
  if (!t) return;
  await db.transaction(async (tx) => {
    const list = await tx
      .select({ id: todoTasks.id })
      .from(todoTasks)
      .where(and(inGroup(me, t.blockId), isNull(todoTasks.archivedAt)))
      .orderBy(asc(todoTasks.position), asc(todoTasks.createdAt));
    const i = list.findIndex((x) => x.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (const [n, x] of list.entries()) await tx.update(todoTasks).set({ position: n + 1 }).where(eq(todoTasks.id, x.id));
  });
}

export async function setTaskArchived(me: Me, id: string, archived: boolean) {
  await db.update(todoTasks).set({ archivedAt: archived ? new Date() : null }).where(ownTask(me, id));
}

/** Move a task to Trash (kept for 30 days). */
export async function deleteTask(me: Me, id: string): Promise<{ title: string } | null> {
  const [trashed] = await db
    .update(todoTasks)
    .set({ deletedAt: new Date() })
    .where(ownTask(me, id))
    .returning({ title: todoTasks.title });
  return trashed ?? null;
}

// ---------------------------------------------------------------------------
// The member's sort choice, kept in kv (one small setting, no table).
// ---------------------------------------------------------------------------

export async function getSort(me: Me): Promise<Sort> {
  return parseSort(await getKv(`todo:sort:${me.id}`));
}

export async function setSort(me: Me, sort: Sort) {
  await setKv(`todo:sort:${me.id}`, formatSort(sort));
}

// ---------------------------------------------------------------------------
// The exam reminder: 09:00 Amman the day before, from /api/cron/reminders.
// ---------------------------------------------------------------------------

const examFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });

type Owner = typeof users.$inferSelect;

/**
 * Remind members of tomorrow's exams that still have open tasks. Once per block
 * and exam time (notify's dedupeKey). `allowed` is the `todo` feature check
 * (passed in by the cron route: policy.ts can't load outside Next).
 */
export async function todoReminders(now = new Date(), allowed: (owner: Owner) => Promise<boolean> = async () => true) {
  const soon = await db
    .select({ block: todoBlocks })
    .from(todoBlocks)
    .where(
      and(
        isNull(todoBlocks.archivedAt),
        isNull(todoBlocks.deletedAt),
        gt(todoBlocks.examAt, sql`${now.toISOString()}::timestamptz`),
        lt(todoBlocks.examAt, sql`${new Date(now.getTime() + 40 * 3600_000).toISOString()}::timestamptz`),
      ),
    );
  const due = soon.filter((r) => reminderDue(r.block.examAt!, now));
  if (!due.length) return 0;
  const tasks = await db
    .select({ blockId: todoTasks.blockId, status: todoTasks.status, estimateMin: todoTasks.estimateMin })
    .from(todoTasks)
    .where(
      and(
        inArray(todoTasks.blockId, due.map((r) => r.block.id)),
        isNull(todoTasks.archivedAt),
        isNull(todoTasks.deletedAt),
        ne(todoTasks.status, "done"),
      ),
    );
  let sent = 0;
  for (const { block } of due) {
    const left = timeLeft(tasks.filter((t) => t.blockId === block.id));
    if (!left.open) continue;
    const [owner] = await db.select().from(users).where(eq(users.id, block.userId));
    if (!owner || owner.banned || !(await allowed(owner))) continue;
    const study = left.minutes ? ` · ${minutesText(left.minutes)} of study${left.unestimated ? ` (${left.unestimated} not estimated)` : ""}` : "";
    await notifyUser(block.userId, {
      category: "todo",
      title: `${block.name} is tomorrow at ${examFmt.format(block.examAt!)}`,
      body: `${left.open} ${left.open === 1 ? "task" : "tasks"} left${study}.`,
      url: `/todo?block=${block.id}`,
      dedupeKey: `todo-exam:${block.id}:${block.examAt!.toISOString()}`,
    });
    sent++;
  }
  return sent;
}
