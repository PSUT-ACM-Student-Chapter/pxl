"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { addTask, createBlock, deleteBlock, deleteTask, moveTask, setBlockArchived, setSort, setTaskArchived, setTaskStatus, updateBlock, updateTask } from "@/lib/todo";
import { LIMITS, oneLine, parseEstimate, parseLinks, PRIORITIES, TASK_STATUSES } from "@/lib/todo-rules";
import { ammanDateTime } from "@/lib/track-input";
import { setArenaUndoToast } from "@/lib/undo-toast";

// Server actions for /todo. Each checks the member and the `todo` feature;
// lib/todo.ts then limits every change to the member's own list.

export type TodoState = { error?: string; ok?: string; id?: string } | undefined;

const uuid = z.string().uuid();
const blockRef = z.union([uuid, z.literal("")]).transform((v) => v || null);
const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");

/** The signed-in member, if they may change their list; else the reason they can't. */
async function me(): Promise<{ id: string; testExpiresAt: Date | null } | { error: string }> {
  const user = await requireUser();
  const gate = await guardFeatureWrite("todo");
  return gate.ok ? user : { error: gate.error };
}

const refresh = () => {
  revalidatePath("/todo");
  revalidatePath("/");
};

const blockFields = (form: FormData) => {
  const name = oneLine(text(form.get("name")));
  if (!name) return { error: "Name the block (e.g. Mid 1)." };
  if (name.length > LIMITS.blockName) return { error: `Block names are at most ${LIMITS.blockName} characters.` };
  const priority = z.enum(PRIORITIES).safeParse(form.get("priority"));
  if (!priority.success) return { error: "Pick a priority." };
  const exam = text(form.get("examAt"));
  const examAt = exam ? ammanDateTime(exam) : null;
  if (exam && !examAt) return { error: "That exam date isn't valid." };
  return { name, priority: priority.data, examAt };
};

/** Add a block, or with `block` edit one. */
export async function saveBlockAction(_: TodoState, form: FormData): Promise<TodoState> {
  const who = await me();
  if ("error" in who) return who;
  const fields = blockFields(form);
  if ("error" in fields) return fields;
  const id = text(form.get("block"));
  if (id) {
    if (!uuid.safeParse(id).success) return { error: "That block isn't yours." };
    const r = await updateBlock(who, id, fields);
    refresh();
    return r;
  }
  const r = await createBlock(who, fields);
  if (!("error" in r)) {
    trackServer(who.id, "todo_task_changed", { action: "block_created", has_exam_date: Boolean(fields.examAt) }, { isTestAccount: Boolean(who.testExpiresAt) });
  }
  refresh();
  return r;
}

/** Quick add: one line becomes a task at the end of the block (or the loose tasks). */
export async function quickAddAction(_: TodoState, form: FormData): Promise<TodoState> {
  const who = await me();
  if ("error" in who) return who;
  const block = blockRef.safeParse(text(form.get("block")));
  if (!block.success) return { error: "That block isn't yours." };
  const title = oneLine(text(form.get("title")));
  if (!title) return { error: "Type what to study first." };
  if (title.length > LIMITS.title) return { error: `Tasks are at most ${LIMITS.title} characters.` };
  const r = await addTask(who, block.data, title);
  if (!("error" in r)) {
    trackServer(who.id, "todo_task_changed", { action: "task_created", has_block: Boolean(block.data) }, { isTestAccount: Boolean(who.testExpiresAt) });
  }
  refresh();
  return r;
}

/** Edit a task's title, notes, links, estimate and block. */
export async function saveTaskAction(_: TodoState, form: FormData): Promise<TodoState> {
  const who = await me();
  if ("error" in who) return who;
  const id = uuid.safeParse(form.get("task"));
  const block = blockRef.safeParse(text(form.get("block")));
  if (!id.success || !block.success) return { error: "That task isn't yours." };
  const title = oneLine(text(form.get("title")));
  if (!title) return { error: "A task needs a name." };
  if (title.length > LIMITS.title) return { error: `Tasks are at most ${LIMITS.title} characters.` };
  const notes = text(form.get("notes")).trim();
  if (notes.length > LIMITS.notes) return { error: `Notes are at most ${LIMITS.notes.toLocaleString("en")} characters.` };
  const links = parseLinks(text(form.get("links")));
  if ("error" in links) return links;
  const estimateMin = parseEstimate(text(form.get("estimate")));
  if (estimateMin === undefined) return { error: `Write the estimate like 45m, 2h or 1h 30m (at most ${LIMITS.estimateMin / 60} hours).` };
  const r = await updateTask(who, id.data, { title, notes: notes || null, links: links.links, estimateMin, blockId: block.data });
  refresh();
  return r;
}

/** Save the member's block order: which key comes first, and each key's direction. */
export async function saveSortAction(_: TodoState, form: FormData): Promise<TodoState> {
  const who = await me();
  if ("error" in who) return who;
  const dir = z.enum(["asc", "desc"]);
  const parsed = z
    .object({ first: z.enum(["date", "priority"]), date: dir, priority: dir })
    .safeParse({ first: form.get("first"), date: form.get("date"), priority: form.get("priority") });
  if (!parsed.success) return { error: "Pick how to sort." };
  await setSort(who, { first: parsed.data.first, dirs: { date: parsed.data.date, priority: parsed.data.priority } });
  refresh();
  return { ok: "Sorted." };
}

// The one-click buttons below return nothing: the page refreshes to show the result.

export async function taskStatusAction(form: FormData) {
  const who = await me();
  const p = z.object({ task: uuid, status: z.enum(TASK_STATUSES) }).safeParse({ task: form.get("task"), status: form.get("status") });
  if ("error" in who || !p.success) return;
  const changed = await setTaskStatus(who, p.data.task, p.data.status);
  if (changed && p.data.status === "done") {
    trackServer(who.id, "todo_task_changed", { action: "task_completed" }, { isTestAccount: Boolean(who.testExpiresAt) });
  }
  refresh();
}

export async function moveTaskAction(form: FormData) {
  const who = await me();
  const p = z.object({ task: uuid, by: z.enum(["-1", "1"]) }).safeParse({ task: form.get("task"), by: form.get("by") });
  if ("error" in who || !p.success) return;
  await moveTask(who, p.data.task, p.data.by === "1" ? 1 : -1);
  refresh();
}

/** Archive or restore (`archived` "1" or "0") a task or a block, or delete one (`delete` "1"). */
export async function tidyAction(form: FormData) {
  const who = await me();
  const p = z
    .object({ task: uuid.optional(), block: uuid.optional(), archived: z.enum(["0", "1"]).optional(), delete: z.literal("1").optional() })
    .safeParse(Object.fromEntries([...form.entries()].filter(([k]) => ["task", "block", "archived", "delete"].includes(k))));
  if ("error" in who || !p.success) return;
  const { task, block, archived } = p.data;
  if (p.data.delete) {
    if (task) {
      const removed = await deleteTask(who, task);
      if (removed) await setArenaUndoToast({ message: `Moved task "${removed.title}" to Trash (kept for 30 days).`, kind: "todo_task", id: task });
    } else if (block) {
      const removed = await deleteBlock(who, block);
      if (removed) await setArenaUndoToast({ message: `Moved block "${removed.name}" to Trash (kept for 30 days).`, kind: "todo_block", id: block });
    }
  } else if (archived) {
    if (task) await setTaskArchived(who, task, archived === "1");
    else if (block) await setBlockArchived(who, block, archived === "1");
  }
  refresh();
}
