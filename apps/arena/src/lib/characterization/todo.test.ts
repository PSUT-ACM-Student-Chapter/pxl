// The To-do list against a local PGlite (never production): one member can
// never read or change another's list, the ↑/↓ order, and the exam reminder.
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-concurrency=1 --test-force-exit src/lib/characterization/todo.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq, like } from "drizzle-orm";
import { db, notifications, todoBlocks, todoTasks, users } from "@/db";
import * as todo from "../todo";
import { reminderAt } from "../todo-rules";

const tag = `todo${Date.now()}`;

describe("to-do list", () => {
  let a: { id: string }, b: { id: string };
  before(async () => {
    const made = await db
      .insert(users)
      .values(["a", "b"].map((n) => ({ email: `${n}.${tag}@example.com`, name: n })))
      .returning({ id: users.id, name: users.name });
    [a, b] = ["a", "b"].map((n) => ({ id: made.find((u) => u.name === n)!.id }));
  });
  after(async () => {
    await db.delete(users).where(like(users.email, `%.${tag}@example.com`));
  });

  const titles = async (me: { id: string }, blockId: string | null) => {
    const { tasks } = await todo.todoList(me);
    return tasks.filter((t) => t.blockId === blockId && !t.archivedAt).map((t) => t.title);
  };

  test("another member can't read, edit, move, archive or delete my list", async () => {
    const r = await todo.createBlock(a, { name: "Mid 1", priority: "low", examAt: null });
    assert.ok("ok" in r && r.id);
    const block = r.id!;
    assert.ok("ok" in (await todo.addTask(a, block, "flutter 1")));
    const [task] = (await todo.todoList(a)).tasks;

    assert.deepEqual(await todo.todoList(b), { blocks: [], tasks: [] });
    assert.ok("error" in (await todo.addTask(b, block, "sneaky")), "can't add to someone else's block");
    assert.ok("error" in (await todo.updateBlock(b, block, { name: "x", priority: "high", examAt: null })));
    assert.ok("error" in (await todo.updateTask(b, task.id, { title: "x", notes: null, links: [], estimateMin: null, blockId: null })));
    const bBlock = await todo.createBlock(b, { name: "B's", priority: "low", examAt: null });
    assert.ok("error" in (await todo.updateTask(a, task.id, { title: "x", notes: null, links: [], estimateMin: null, blockId: bBlock.id! })), "can't move a task into someone else's block");
    await todo.setTaskStatus(b, task.id, "done");
    await todo.moveTask(b, task.id, 1);
    await todo.setTaskArchived(b, task.id, true);
    await todo.setBlockArchived(b, block, true);
    await todo.deleteTask(b, task.id);
    await todo.deleteBlock(b, block);

    const { blocks, tasks } = await todo.todoList(a);
    assert.equal(blocks.length, 1);
    assert.deepEqual(
      tasks.map((t) => [t.title, t.status, t.archivedAt]),
      [["flutter 1", "todo", null]],
      "nothing b did reached a's list",
    );
    assert.equal(blocks[0].name, "Mid 1");
    assert.equal(blocks[0].archivedAt, null);
  });

  test("↑/↓ swaps neighbours within a block and stops at the ends; a moved task goes last", async () => {
    const { id } = await todo.createBlock(a, { name: "Order", priority: "medium", examAt: null });
    for (const t of ["one", "two", "three"]) await todo.addTask(a, id!, t);
    const find = async (title: string) => (await todo.todoList(a)).tasks.find((t) => t.title === title)!.id;
    await todo.moveTask(a, await find("three"), -1);
    assert.deepEqual(await titles(a, id!), ["one", "three", "two"]);
    await todo.moveTask(a, await find("one"), -1);
    assert.deepEqual(await titles(a, id!), ["one", "three", "two"], "the first stays first");
    await todo.addTask(a, null, "loose");
    await todo.updateTask(a, await find("loose"), { title: "loose", notes: null, links: [], estimateMin: 30, blockId: id! });
    assert.deepEqual(await titles(a, id!), ["one", "three", "two", "loose"]);
  });

  test("deleting a block deletes its tasks", async () => {
    const { id } = await todo.createBlock(a, { name: "Gone", priority: "low", examAt: null });
    await todo.addTask(a, id!, "bye");
    await todo.deleteBlock(a, id!);
    assert.equal((await db.select().from(todoTasks).where(eq(todoTasks.blockId, id!))).length, 0);
  });

  test("the exam reminder goes out once, again after the exam moves, and not when everything is done", async () => {
    const exam = new Date(Date.now() + 3 * 86_400_000);
    const { id } = await todo.createBlock(a, { name: "Final", priority: "high", examAt: exam });
    await todo.addTask(a, id!, "past papers");
    const at = reminderAt(exam);
    const sent = async () =>
      (await db.select().from(notifications).where(and(eq(notifications.userId, a.id), eq(notifications.category, "todo")))).length;

    await todo.todoReminders(new Date(at.getTime() - 60_000));
    assert.equal(await sent(), 0, "not before 09:00 the day before");
    await todo.todoReminders(at);
    await todo.todoReminders(new Date(at.getTime() + 5 * 60_000));
    assert.equal(await sent(), 1, "once");

    const nextDay = new Date(exam.getTime() + 86_400_000);
    await todo.updateBlock(a, id!, { name: "Final", priority: "high", examAt: nextDay });
    await todo.todoReminders(reminderAt(nextDay));
    assert.equal(await sent(), 2, "a moved exam gets its own reminder");

    const off = new Date(nextDay.getTime() + 86_400_000);
    await todo.updateBlock(a, id!, { name: "Final", priority: "high", examAt: off });
    await todo.todoReminders(reminderAt(off), async () => false);
    assert.equal(await sent(), 2, "the todo feature is off for them: no reminder");

    const [t] = await db.select().from(todoTasks).where(eq(todoTasks.blockId, id!));
    await todo.setTaskStatus(a, t.id, "done");
    const another = new Date(off.getTime() + 86_400_000);
    await todo.updateBlock(a, id!, { name: "Final", priority: "high", examAt: another });
    await todo.todoReminders(reminderAt(another));
    assert.equal(await sent(), 2, "nothing left to study: no reminder");
    await db.delete(todoBlocks).where(eq(todoBlocks.id, id!));
  });
});
