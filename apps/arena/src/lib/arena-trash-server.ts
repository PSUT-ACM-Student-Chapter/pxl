import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import {
  coachCharts,
  coachGoals,
  coachNotes,
  coachTopics,
  coachings,
  db,
  forms,
  hiitDays,
  hiitEditionMembers,
  hiitEditions,
  hiitSlotClaims,
  ideWorkspaces,
  reminderRules,
  todoBlocks,
  todoTasks,
  trackItems,
  trackTemplates,
  traineeNotes,
} from "@/db";
import { isTestUser, type User } from "./auth";
import {
  ARENA_TRASH_RETENTION_DAYS,
  arenaTrashCutoff,
  type ArenaTrashCategory,
  type ArenaTrashKind,
} from "./arena-trash";
import { canManageForms } from "./forms";
import { FORM_TRASH_RETENTION_DAYS } from "./form-trash";
import { hasGlobalHiitManage } from "./hiit";
import type { IdeCloudTrashItem } from "./ide-workspace";
import { currentSemester } from "./semesters";
import { manageableTracks } from "./tracks";

export type ArenaTrashEntry = {
  kind: ArenaTrashKind;
  category: Exclude<ArenaTrashCategory, "all" | "ide">;
  id: string;
  title: string;
  subtitle: string;
  deletedAt: Date;
  retentionDays: number;
};

/** Hard-delete all expired 30-day Arena Trash items across To-do, Training, HIIT, and Coach. */
export async function purgeExpiredArenaTrash(now = new Date()) {
  const cutoff = arenaTrashCutoff(now);
  await Promise.all([
    db.delete(todoTasks).where(and(isNotNull(todoTasks.deletedAt), lte(todoTasks.deletedAt, cutoff))),
    db.delete(todoBlocks).where(and(isNotNull(todoBlocks.deletedAt), lte(todoBlocks.deletedAt, cutoff))),
    db.delete(trackItems).where(and(isNotNull(trackItems.deletedAt), lte(trackItems.deletedAt, cutoff))),
    db.delete(trackTemplates).where(and(isNotNull(trackTemplates.deletedAt), lte(trackTemplates.deletedAt, cutoff))),
    db.delete(hiitDays).where(and(isNotNull(hiitDays.deletedAt), lte(hiitDays.deletedAt, cutoff))),
    db.delete(hiitEditions).where(and(isNotNull(hiitEditions.deletedAt), lte(hiitEditions.deletedAt, cutoff))),
    db.delete(coachGoals).where(and(isNotNull(coachGoals.deletedAt), lte(coachGoals.deletedAt, cutoff))),
    db.delete(coachTopics).where(and(isNotNull(coachTopics.deletedAt), lte(coachTopics.deletedAt, cutoff))),
    db.delete(coachNotes).where(and(isNotNull(coachNotes.deletedAt), lte(coachNotes.deletedAt, cutoff))),
    db.delete(traineeNotes).where(and(isNotNull(traineeNotes.deletedAt), lte(traineeNotes.deletedAt, cutoff))),
    db.delete(coachCharts).where(and(isNotNull(coachCharts.deletedAt), lte(coachCharts.deletedAt, cutoff))),
  ]);
}

async function userTrashPermissions(user: User) {
  const testMode = isTestUser(user);
  const testGroupId = testMode ? (user.testGroupId ?? user.id) : null;
  const [sem, hiitGlobal, hiitMemberships, formsAllowed, coachPairs] = await Promise.all([
    currentSemester().catch(() => null),
    testMode ? Promise.resolve(false) : hasGlobalHiitManage(user),
    testMode
      ? Promise.resolve([] as Array<{ editionId: string; role: string }>)
      : db
          .select({ editionId: hiitEditionMembers.editionId, role: hiitEditionMembers.role })
          .from(hiitEditionMembers)
          .where(eq(hiitEditionMembers.userId, user.id)),
    testMode ? Promise.resolve(false) : canManageForms(user),
    db
      .select({ id: coachings.id })
      .from(coachings)
      .where(and(eq(coachings.coachId, user.id), isNull(coachings.endedAt))),
  ]);
  const managedTrackSlugs: string[] = sem ? await manageableTracks(user, sem) : [];
  const hiitCoLeadEditionIds = hiitMemberships.filter((m) => m.role === "co_lead").map((m) => m.editionId);
  const hiitAnyEditionIds = hiitMemberships.map((m) => m.editionId);
  return {
    testMode,
    testGroupId,
    canManageForms: formsAllowed,
    hiitGlobal,
    hiitCoLeadEditionIds,
    hiitAnyEditionIds,
    managedTrackSlugs,
    coachPairIds: coachPairs.map((p: { id: string }) => p.id),
  };
}

/** List all trashed Arena items + IDE cloud Trash items visible to `user`. */
export async function listUserArenaTrash(user: User): Promise<{
  items: ArenaTrashEntry[];
  ideTrash: IdeCloudTrashItem[];
}> {
  const perms = await userTrashPermissions(user);

  const [
    trashedTodoBlocks,
    trashedTodoTasks,
    trashedForms,
    trashedTrackItems,
    trashedTrackTemplates,
    trashedHiitEditions,
    trashedHiitDays,
    trashedCoachGoals,
    trashedCoachTopics,
    trashedCoachNotes,
    trashedTraineeNotes,
    trashedCoachCharts,
    ideRow,
  ] = await Promise.all([
    db
      .select({ id: todoBlocks.id, name: todoBlocks.name, priority: todoBlocks.priority, deletedAt: todoBlocks.deletedAt })
      .from(todoBlocks)
      .where(and(eq(todoBlocks.userId, user.id), isNotNull(todoBlocks.deletedAt)))
      .orderBy(desc(todoBlocks.deletedAt))
      .limit(50),
    db
      .select({ id: todoTasks.id, title: todoTasks.title, status: todoTasks.status, deletedAt: todoTasks.deletedAt })
      .from(todoTasks)
      .where(and(eq(todoTasks.userId, user.id), isNotNull(todoTasks.deletedAt)))
      .orderBy(desc(todoTasks.deletedAt))
      .limit(100),
    perms.canManageForms
      ? db
          .select({ id: forms.id, title: forms.title, slug: forms.slug, deletedAt: forms.deletedAt })
          .from(forms)
          .where(isNotNull(forms.deletedAt))
          .orderBy(desc(forms.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    user.isAdmin || perms.managedTrackSlugs.length > 0
      ? db
          .select({
            id: trackItems.id,
            title: trackItems.title,
            kind: trackItems.kind,
            trackSlug: trackItems.trackSlug,
            deletedAt: trackItems.deletedAt,
          })
          .from(trackItems)
          .where(
            and(
              isNotNull(trackItems.deletedAt),
              perms.testGroupId ? eq(trackItems.testGroupId, perms.testGroupId) : isNull(trackItems.testGroupId),
              user.isAdmin ? undefined : inArray(trackItems.trackSlug, perms.managedTrackSlugs),
            ),
          )
          .orderBy(desc(trackItems.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    perms.testMode
      ? Promise.resolve([])
      : db
          .select({ id: trackTemplates.id, name: trackTemplates.name, kind: trackTemplates.kind, deletedAt: trackTemplates.deletedAt })
          .from(trackTemplates)
          .where(
            user.isAdmin
              ? isNotNull(trackTemplates.deletedAt)
              : and(isNotNull(trackTemplates.deletedAt), eq(trackTemplates.createdBy, user.id)),
          )
          .orderBy(desc(trackTemplates.deletedAt))
          .limit(50),
    perms.hiitGlobal || perms.hiitCoLeadEditionIds.length > 0
      ? db
          .select({ id: hiitEditions.id, name: hiitEditions.name, slug: hiitEditions.slug, deletedAt: hiitEditions.deletedAt })
          .from(hiitEditions)
          .where(
            perms.hiitGlobal
              ? isNotNull(hiitEditions.deletedAt)
              : and(inArray(hiitEditions.id, perms.hiitCoLeadEditionIds), isNotNull(hiitEditions.deletedAt)),
          )
          .orderBy(desc(hiitEditions.deletedAt))
          .limit(30)
      : Promise.resolve([]),
    perms.hiitGlobal || perms.hiitAnyEditionIds.length > 0
      ? db
          .select({ id: hiitDays.id, title: hiitDays.title, dayNumber: hiitDays.dayNumber, deletedAt: hiitDays.deletedAt })
          .from(hiitDays)
          .where(
            perms.hiitGlobal
              ? isNotNull(hiitDays.deletedAt)
              : and(inArray(hiitDays.editionId, perms.hiitAnyEditionIds), isNotNull(hiitDays.deletedAt)),
          )
          .orderBy(desc(hiitDays.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    perms.coachPairIds.length > 0
      ? db
          .select({ id: coachGoals.id, title: coachGoals.title, kind: coachGoals.kind, deletedAt: coachGoals.deletedAt })
          .from(coachGoals)
          .where(and(inArray(coachGoals.coachingId, perms.coachPairIds), isNotNull(coachGoals.deletedAt)))
          .orderBy(desc(coachGoals.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    perms.coachPairIds.length > 0
      ? db
          .select({ id: coachTopics.id, title: coachTopics.title, status: coachTopics.status, deletedAt: coachTopics.deletedAt })
          .from(coachTopics)
          .where(and(inArray(coachTopics.coachingId, perms.coachPairIds), isNotNull(coachTopics.deletedAt)))
          .orderBy(desc(coachTopics.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    perms.coachPairIds.length > 0
      ? db
          .select({ id: coachNotes.id, body: coachNotes.body, deletedAt: coachNotes.deletedAt })
          .from(coachNotes)
          .where(and(inArray(coachNotes.coachingId, perms.coachPairIds), isNotNull(coachNotes.deletedAt)))
          .orderBy(desc(coachNotes.deletedAt))
          .limit(50)
      : Promise.resolve([]),
    db
      .select({ id: traineeNotes.id, kind: traineeNotes.kind, problemKey: traineeNotes.problemKey, body: traineeNotes.body, deletedAt: traineeNotes.deletedAt })
      .from(traineeNotes)
      .where(and(eq(traineeNotes.userId, user.id), isNotNull(traineeNotes.deletedAt)))
      .orderBy(desc(traineeNotes.deletedAt))
      .limit(50),
    perms.coachPairIds.length > 0
      ? db
          .select({ id: coachCharts.id, count: coachCharts.count, by: coachCharts.by, frame: coachCharts.frame, deletedAt: coachCharts.deletedAt })
          .from(coachCharts)
          .where(and(inArray(coachCharts.coachingId, perms.coachPairIds), isNotNull(coachCharts.deletedAt)))
          .orderBy(desc(coachCharts.deletedAt))
          .limit(30)
      : Promise.resolve([]),
    db.select({ trash: ideWorkspaces.trash }).from(ideWorkspaces).where(eq(ideWorkspaces.userId, user.id)).then((r) => r[0] ?? null),
  ]);

  const items: ArenaTrashEntry[] = [];
  const push = (entry: Omit<ArenaTrashEntry, "retentionDays"> & { retentionDays?: number }) => {
    items.push({ ...entry, retentionDays: entry.retentionDays ?? ARENA_TRASH_RETENTION_DAYS });
  };

  for (const b of trashedTodoBlocks) {
    if (b.deletedAt) push({ kind: "todo_block", category: "todo", id: b.id, title: b.name, subtitle: `To-do block · ${b.priority} priority`, deletedAt: b.deletedAt });
  }
  for (const t of trashedTodoTasks) {
    if (t.deletedAt) push({ kind: "todo_task", category: "todo", id: t.id, title: t.title, subtitle: `To-do task · ${t.status}`, deletedAt: t.deletedAt });
  }
  for (const f of trashedForms) {
    if (f.deletedAt) push({ kind: "form", category: "forms", id: f.id, title: f.title, subtitle: `Form · /forms/${f.slug}`, deletedAt: f.deletedAt, retentionDays: FORM_TRASH_RETENTION_DAYS });
  }
  for (const item of trashedTrackItems) {
    if (item.deletedAt) push({ kind: "track_item", category: "training", id: item.id, title: item.title, subtitle: `${item.trackSlug} · ${item.kind}`, deletedAt: item.deletedAt });
  }
  for (const tpl of trashedTrackTemplates) {
    if (tpl.deletedAt) push({ kind: "track_template", category: "training", id: tpl.id, title: tpl.name, subtitle: `Training template · ${tpl.kind}`, deletedAt: tpl.deletedAt });
  }
  for (const ed of trashedHiitEditions) {
    if (ed.deletedAt) push({ kind: "hiit_edition", category: "hiit", id: ed.id, title: ed.name, subtitle: `HIIT edition · ${ed.slug}`, deletedAt: ed.deletedAt });
  }
  for (const day of trashedHiitDays) {
    if (day.deletedAt) push({ kind: "hiit_day", category: "hiit", id: day.id, title: day.title, subtitle: `HIIT Day ${day.dayNumber}`, deletedAt: day.deletedAt });
  }
  for (const g of trashedCoachGoals) {
    if (g.deletedAt) push({ kind: "coach_goal", category: "coach", id: g.id, title: g.title, subtitle: `Coach goal · ${g.kind}`, deletedAt: g.deletedAt });
  }
  for (const t of trashedCoachTopics) {
    if (t.deletedAt) push({ kind: "coach_topic", category: "coach", id: t.id, title: t.title, subtitle: `Coach topic · ${t.status}`, deletedAt: t.deletedAt });
  }
  for (const n of trashedCoachNotes) {
    if (n.deletedAt) push({ kind: "coach_note", category: "coach", id: n.id, title: n.body.slice(0, 64), subtitle: "Private coach note", deletedAt: n.deletedAt });
  }
  for (const n of trashedTraineeNotes) {
    if (n.deletedAt) push({ kind: "trainee_note", category: "coach", id: n.id, title: n.problemKey ? `${n.problemKey}: ${n.body.slice(0, 48)}` : n.body.slice(0, 64), subtitle: `Notebook · ${n.kind}`, deletedAt: n.deletedAt });
  }
  for (const c of trashedCoachCharts) {
    if (c.deletedAt) push({ kind: "coach_chart", category: "coach", id: c.id, title: `${c.count} by ${c.by}`, subtitle: `Coach chart · ${c.frame}`, deletedAt: c.deletedAt });
  }

  items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
  return { items, ideTrash: ideRow?.trash ?? [] };
}

/** Restore a single Arena trashed item after re-checking ownership/permissions. */
export async function restoreArenaTrashItem(user: User, kind: ArenaTrashKind, id: string): Promise<{ ok: boolean; message: string }> {
  const perms = await userTrashPermissions(user);

  if (kind === "todo_block") {
    const [r] = await db.update(todoBlocks).set({ deletedAt: null }).where(and(eq(todoBlocks.id, id), eq(todoBlocks.userId, user.id), isNotNull(todoBlocks.deletedAt))).returning({ name: todoBlocks.name });
    return r ? { ok: true, message: `Restored block "${r.name}".` } : { ok: false, message: "Block not found in Trash." };
  }
  if (kind === "todo_task") {
    const [task] = await db
      .select({ id: todoTasks.id, blockId: todoTasks.blockId })
      .from(todoTasks)
      .where(and(eq(todoTasks.id, id), eq(todoTasks.userId, user.id), isNotNull(todoTasks.deletedAt)));
    if (!task) return { ok: false, message: "Task not found in Trash." };
    if (task.blockId) {
      const [parent] = await db
        .select({ deletedAt: todoBlocks.deletedAt })
        .from(todoBlocks)
        .where(and(eq(todoBlocks.id, task.blockId), eq(todoBlocks.userId, user.id)));
      if (!parent || parent.deletedAt !== null) {
        return { ok: false, message: "Restore the parent To-do block before restoring this task." };
      }
    }
    const [r] = await db.update(todoTasks).set({ deletedAt: null }).where(and(eq(todoTasks.id, id), eq(todoTasks.userId, user.id), isNotNull(todoTasks.deletedAt))).returning({ title: todoTasks.title });
    return r ? { ok: true, message: `Restored task "${r.title}".` } : { ok: false, message: "Task not found in Trash." };
  }
  if (kind === "form") {
    if (!perms.canManageForms) return { ok: false, message: "Unauthorized." };
    const [r] = await db.update(forms).set({ deletedAt: null, deletedBy: null, updatedBy: user.id, updatedAt: new Date() }).where(and(eq(forms.id, id), isNotNull(forms.deletedAt))).returning({ title: forms.title });
    return r ? { ok: true, message: `Restored form "${r.title}".` } : { ok: false, message: "Form not found in Trash." };
  }
  if (kind === "track_item") {
    if (!user.isAdmin && perms.managedTrackSlugs.length === 0) return { ok: false, message: "Unauthorized." };
    const [r] = await db
      .update(trackItems)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(trackItems.id, id),
          isNotNull(trackItems.deletedAt),
          perms.testGroupId ? eq(trackItems.testGroupId, perms.testGroupId) : isNull(trackItems.testGroupId),
          user.isAdmin ? undefined : inArray(trackItems.trackSlug, perms.managedTrackSlugs),
        ),
      )
      .returning({ title: trackItems.title });
    return r ? { ok: true, message: `Restored "${r.title}".` } : { ok: false, message: "Item not found in Trash." };
  }
  if (kind === "track_template") {
    if (perms.testMode) return { ok: false, message: "Unauthorized in test mode." };
    const [r] = await db
      .update(trackTemplates)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(
        user.isAdmin
          ? and(eq(trackTemplates.id, id), isNotNull(trackTemplates.deletedAt))
          : and(eq(trackTemplates.id, id), eq(trackTemplates.createdBy, user.id), isNotNull(trackTemplates.deletedAt)),
      )
      .returning({ name: trackTemplates.name });
    return r ? { ok: true, message: `Restored template "${r.name}".` } : { ok: false, message: "Template not found in Trash." };
  }
  if (kind === "hiit_edition") {
    const allowed = perms.hiitGlobal || perms.hiitCoLeadEditionIds.includes(id);
    if (!allowed) return { ok: false, message: "Unauthorized." };
    const [r] = await db.update(hiitEditions).set({ deletedAt: null }).where(and(eq(hiitEditions.id, id), isNotNull(hiitEditions.deletedAt))).returning({ name: hiitEditions.name });
    return r ? { ok: true, message: `Restored HIIT edition "${r.name}".` } : { ok: false, message: "Edition not found in Trash." };
  }
  if (kind === "hiit_day") {
    if (!perms.hiitGlobal && perms.hiitAnyEditionIds.length === 0) return { ok: false, message: "Unauthorized." };
    const [day] = await db
      .select({ id: hiitDays.id, editionId: hiitDays.editionId, dayNumber: hiitDays.dayNumber })
      .from(hiitDays)
      .where(and(eq(hiitDays.id, id), isNotNull(hiitDays.deletedAt)));
    if (!day) return { ok: false, message: "HIIT day not found in Trash." };
    if (!perms.hiitGlobal && !perms.hiitAnyEditionIds.includes(day.editionId)) {
      return { ok: false, message: "Unauthorized." };
    }
    const [edition] = await db
      .select({ deletedAt: hiitEditions.deletedAt })
      .from(hiitEditions)
      .where(eq(hiitEditions.id, day.editionId));
    if (!edition || edition.deletedAt !== null) {
      return { ok: false, message: "Restore the parent HIIT edition before restoring this day." };
    }
    try {
      const restored = await db.transaction(async (tx) => {
        await tx.select({ id: hiitEditions.id }).from(hiitEditions).where(eq(hiitEditions.id, day.editionId)).for("update");
        const [conflict] = await tx
          .select({ id: hiitDays.id })
          .from(hiitDays)
          .where(and(eq(hiitDays.editionId, day.editionId), eq(hiitDays.dayNumber, day.dayNumber), isNull(hiitDays.deletedAt)));
        if (conflict) return { conflict: true as const };
        const [r] = await tx
          .update(hiitDays)
          .set({ deletedAt: null })
          .where(and(eq(hiitDays.id, id), isNotNull(hiitDays.deletedAt)))
          .returning({ title: hiitDays.title });
        if (r) {
          await tx
            .delete(hiitSlotClaims)
            .where(and(eq(hiitSlotClaims.editionId, day.editionId), eq(hiitSlotClaims.dayNumber, day.dayNumber)));
        }
        return { conflict: false as const, title: r?.title ?? null };
      });
      if (restored.conflict) {
        return { ok: false, message: `Cannot restore: Day ${day.dayNumber} already exists in this edition.` };
      }
      return restored.title ? { ok: true, message: `Restored HIIT day "${restored.title}".` } : { ok: false, message: "HIIT day not found in Trash." };
    } catch (err) {
      const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") {
        return { ok: false, message: `Cannot restore: Day ${day.dayNumber} already exists in this edition.` };
      }
      throw err;
    }
  }
  if (kind === "trainee_note") {
    const [r] = await db.update(traineeNotes).set({ deletedAt: null }).where(and(eq(traineeNotes.id, id), eq(traineeNotes.userId, user.id), isNotNull(traineeNotes.deletedAt))).returning({ id: traineeNotes.id });
    return r ? { ok: true, message: "Restored notebook note." } : { ok: false, message: "Note not found in Trash." };
  }
  if (perms.coachPairIds.length === 0) return { ok: false, message: "Unauthorized." };
  if (kind === "coach_goal") {
    const [r] = await db.update(coachGoals).set({ deletedAt: null }).where(and(eq(coachGoals.id, id), inArray(coachGoals.coachingId, perms.coachPairIds), isNotNull(coachGoals.deletedAt))).returning({ title: coachGoals.title });
    return r ? { ok: true, message: `Restored goal "${r.title}".` } : { ok: false, message: "Goal not found in Trash." };
  }
  if (kind === "coach_topic") {
    const [r] = await db.update(coachTopics).set({ deletedAt: null }).where(and(eq(coachTopics.id, id), inArray(coachTopics.coachingId, perms.coachPairIds), isNotNull(coachTopics.deletedAt))).returning({ title: coachTopics.title });
    return r ? { ok: true, message: `Restored topic "${r.title}".` } : { ok: false, message: "Topic not found in Trash." };
  }
  if (kind === "coach_note") {
    const [r] = await db.update(coachNotes).set({ deletedAt: null }).where(and(eq(coachNotes.id, id), inArray(coachNotes.coachingId, perms.coachPairIds), isNotNull(coachNotes.deletedAt))).returning({ id: coachNotes.id });
    return r ? { ok: true, message: "Restored coach note." } : { ok: false, message: "Note not found in Trash." };
  }
  if (kind === "coach_chart") {
    const [r] = await db.update(coachCharts).set({ deletedAt: null }).where(and(eq(coachCharts.id, id), inArray(coachCharts.coachingId, perms.coachPairIds), isNotNull(coachCharts.deletedAt))).returning({ id: coachCharts.id });
    return r ? { ok: true, message: "Restored coach chart." } : { ok: false, message: "Chart not found in Trash." };
  }
  return { ok: false, message: "Unknown item." };
}

/** Permanently delete a single Arena trashed item after re-checking ownership/permissions. */
export async function purgeArenaTrashItem(user: User, kind: ArenaTrashKind, id: string): Promise<boolean> {
  const perms = await userTrashPermissions(user);

  if (kind === "todo_block") {
    const [r] = await db.delete(todoBlocks).where(and(eq(todoBlocks.id, id), eq(todoBlocks.userId, user.id), isNotNull(todoBlocks.deletedAt))).returning({ id: todoBlocks.id });
    return Boolean(r);
  }
  if (kind === "todo_task") {
    const [r] = await db.delete(todoTasks).where(and(eq(todoTasks.id, id), eq(todoTasks.userId, user.id), isNotNull(todoTasks.deletedAt))).returning({ id: todoTasks.id });
    return Boolean(r);
  }
  if (kind === "form") {
    if (!perms.canManageForms) return false;
    const [r] = await db.delete(forms).where(and(eq(forms.id, id), isNotNull(forms.deletedAt))).returning({ id: forms.id });
    if (r) {
      await db
        .delete(reminderRules)
        .where(and(eq(reminderRules.kind, "form_deadline_nudge"), eq(reminderRules.scopeId, id)));
    }
    return Boolean(r);
  }
  if (kind === "track_item") {
    if (!user.isAdmin && perms.managedTrackSlugs.length === 0) return false;
    const [r] = await db
      .delete(trackItems)
      .where(
        and(
          eq(trackItems.id, id),
          isNotNull(trackItems.deletedAt),
          perms.testGroupId ? eq(trackItems.testGroupId, perms.testGroupId) : isNull(trackItems.testGroupId),
          user.isAdmin ? undefined : inArray(trackItems.trackSlug, perms.managedTrackSlugs),
        ),
      )
      .returning({ id: trackItems.id });
    return Boolean(r);
  }
  if (kind === "track_template") {
    if (perms.testMode) return false;
    const [r] = await db
      .delete(trackTemplates)
      .where(
        user.isAdmin
          ? and(eq(trackTemplates.id, id), isNotNull(trackTemplates.deletedAt))
          : and(eq(trackTemplates.id, id), eq(trackTemplates.createdBy, user.id), isNotNull(trackTemplates.deletedAt)),
      )
      .returning({ id: trackTemplates.id });
    return Boolean(r);
  }
  if (kind === "hiit_edition") {
    const allowed = perms.hiitGlobal || perms.hiitCoLeadEditionIds.includes(id);
    if (!allowed) return false;
    const [r] = await db.delete(hiitEditions).where(and(eq(hiitEditions.id, id), isNotNull(hiitEditions.deletedAt))).returning({ id: hiitEditions.id });
    return Boolean(r);
  }
  if (kind === "hiit_day") {
    if (!perms.hiitGlobal && perms.hiitAnyEditionIds.length === 0) return false;
    const [r] = await db
      .delete(hiitDays)
      .where(
        perms.hiitGlobal
          ? and(eq(hiitDays.id, id), isNotNull(hiitDays.deletedAt))
          : and(eq(hiitDays.id, id), inArray(hiitDays.editionId, perms.hiitAnyEditionIds), isNotNull(hiitDays.deletedAt)),
      )
      .returning({ id: hiitDays.id });
    return Boolean(r);
  }
  if (kind === "trainee_note") {
    const [r] = await db.delete(traineeNotes).where(and(eq(traineeNotes.id, id), eq(traineeNotes.userId, user.id), isNotNull(traineeNotes.deletedAt))).returning({ id: traineeNotes.id });
    return Boolean(r);
  }
  if (perms.coachPairIds.length === 0) return false;
  if (kind === "coach_goal") {
    const [r] = await db.delete(coachGoals).where(and(eq(coachGoals.id, id), inArray(coachGoals.coachingId, perms.coachPairIds), isNotNull(coachGoals.deletedAt))).returning({ id: coachGoals.id });
    return Boolean(r);
  }
  if (kind === "coach_topic") {
    const [r] = await db.delete(coachTopics).where(and(eq(coachTopics.id, id), inArray(coachTopics.coachingId, perms.coachPairIds), isNotNull(coachTopics.deletedAt))).returning({ id: coachTopics.id });
    return Boolean(r);
  }
  if (kind === "coach_note") {
    const [r] = await db.delete(coachNotes).where(and(eq(coachNotes.id, id), inArray(coachNotes.coachingId, perms.coachPairIds), isNotNull(coachNotes.deletedAt))).returning({ id: coachNotes.id });
    return Boolean(r);
  }
  if (kind === "coach_chart") {
    const [r] = await db.delete(coachCharts).where(and(eq(coachCharts.id, id), inArray(coachCharts.coachingId, perms.coachPairIds), isNotNull(coachCharts.deletedAt))).returning({ id: coachCharts.id });
    return Boolean(r);
  }
  return false;
}
