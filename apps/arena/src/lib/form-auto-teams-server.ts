import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { db, formResponses, forms, formTeams, teams, users } from "@/db";
import { findMembersByHandleAliases } from "./cf-handles";
import {
  extractArenaTeamDraftsFromForm,
  filterActiveForArenaTeamSync,
  resolveRosterMembers,
  type ArenaUserLookupRecord,
} from "./form-auto-teams";
import { guardFeatureWrite } from "./policy";
import { createArenaTeamFromFormLock } from "./teams";
import { isUuid } from "./team-rules";

export type FormArenaTeamsSyncResult =
  | {
      ok: true;
      formSlug: string;
      formTitle: string;
      created: number;
      skippedExisting: number;
      skippedSolo: number;
      externalMembersCount: number;
      formTeamsLinked: number;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Create Arena Teams (`/teams`) for a form's multi-member responses (2+ members)
 * and any unlinked Connect-formed teams (`form_teams`).
 *
 * Idempotent: responses that already produced a team (`teams.source_response_id`)
 * and Connect teams that already have `form_teams.arena_team_id` are skipped.
 * Non-Arena teammates are stored in `team_external_members` and auto-linked if
 * they later sign in to Arena.
 */
export async function syncFormArenaTeams(
  formId: string,
  opts?: { actorId?: string | null },
): Promise<FormArenaTeamsSyncResult> {
  if (!isUuid(formId)) return { ok: false, error: "Form not found." };

  const teamsGate = await guardFeatureWrite("teams");
  if (!teamsGate.ok) {
    return { ok: false, error: teamsGate.error };
  }

  return db.transaction(async (tx) => {
    // Serialize concurrent cron / manual close / manual sync runs on the same form.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${formId}))`);

    const [form] = await tx
      .select({
        id: forms.id,
        slug: forms.slug,
        title: forms.title,
        status: forms.status,
        closesAt: forms.closesAt,
        schema: forms.schema,
        createdBy: forms.createdBy,
      })
      .from(forms)
      .where(and(eq(forms.id, formId), isNull(forms.deletedAt)));

    if (!form) return { ok: false as const, error: "Form not found." };

    const [responseRows, formedTeamRows, existingSyncedRows] = await Promise.all([
      tx
        .select({
          id: formResponses.id,
          userId: formResponses.userId,
          respondentName: formResponses.respondentName,
          respondentEmail: formResponses.respondentEmail,
          answers: formResponses.answers,
          attendanceStatus: formResponses.attendanceStatus,
          userName: users.name,
          userEmail: users.email,
          userHandle: users.cfHandle,
          userStudentId: users.studentId,
        })
        .from(formResponses)
        .leftJoin(users, eq(users.id, formResponses.userId))
        .where(eq(formResponses.formId, form.id))
        .orderBy(asc(formResponses.submittedAt)),
      tx
        .select({
          id: formTeams.id,
          name: formTeams.name,
          note: formTeams.note,
          arenaTeamId: formTeams.arenaTeamId,
          membersSnapshot: formTeams.membersSnapshot,
        })
        .from(formTeams)
        .where(eq(formTeams.formId, form.id))
        .orderBy(asc(formTeams.createdAt)),
      tx
        .select({ sourceResponseId: teams.sourceResponseId })
        .from(teams)
        .where(and(eq(teams.sourceFormId, form.id), isNotNull(teams.sourceResponseId))),
    ]);

    const { activeResponses: activeResponseRows, activeFormedTeams: activeFormedTeamRows } =
      filterActiveForArenaTeamSync(responseRows, formedTeamRows);

    const alreadySyncedResponseIds = new Set(
      existingSyncedRows
        .map((r) => r.sourceResponseId)
        .filter((id): id is string => Boolean(id)),
    );

    const extracted = extractArenaTeamDraftsFromForm({
      schema: form.schema,
      formTitle: form.title,
      responses: activeResponseRows.map((r) => ({
        id: r.id,
        userId: r.userId,
        accountName: r.userName ?? r.respondentName,
        accountEmail: r.userEmail ?? r.respondentEmail,
        accountHandle: r.userHandle,
        accountStudentId: r.userStudentId,
        answers: r.answers,
      })),
      formedTeams: activeFormedTeamRows,
      alreadySyncedResponseIds,
    });

    // Batch-lookup Arena users matching any extracted userId, email, student ID, or CF handle.
    let knownUsers: ArenaUserLookupRecord[] = [];
    if (extracted.drafts.length > 0) {
      const candidateUserIds = new Set<string>();
      const candidateEmails = new Set<string>();
      const candidateSids = new Set<string>();
      const candidateHandles = new Set<string>();

      for (const draft of extracted.drafts) {
        for (const m of draft.members) {
          if (m.userId && isUuid(m.userId)) candidateUserIds.add(m.userId);
          if (m.email) candidateEmails.add(m.email.toLowerCase());
          if (m.studentId) candidateSids.add(m.studentId);
          if (m.cfHandle) candidateHandles.add(m.cfHandle.toLowerCase());
        }
      }

      const matchConds = [];
      if (candidateUserIds.size > 0) matchConds.push(inArray(users.id, [...candidateUserIds]));
      if (candidateEmails.size > 0) matchConds.push(inArray(users.email, [...candidateEmails]));
      if (candidateSids.size > 0) matchConds.push(inArray(users.studentId, [...candidateSids]));
      if (candidateHandles.size > 0) matchConds.push(inArray(users.cfHandleLower, [...candidateHandles]));

      if (matchConds.length > 0) {
        knownUsers = await tx
          .select({
            id: users.id,
            email: users.email,
            studentId: users.studentId,
            cfHandle: users.cfHandle,
          })
          .from(users)
          .where(and(eq(users.banned, false), or(...matchConds)!));
      }

      if (candidateHandles.size > 0) {
        const matchedHandles = new Set(
          knownUsers.map((u) => u.cfHandle?.trim().toLowerCase()).filter((h): h is string => Boolean(h)),
        );
        const missedHandles = [...candidateHandles].filter((h) => !matchedHandles.has(h));
        if (missedHandles.length > 0) {
          const aliased = await findMembersByHandleAliases(missedHandles, { db: tx });
          const byId = new Map<string, ArenaUserLookupRecord>(knownUsers.map((u) => [u.id, u]));
          for (const [aliasLower, u] of aliased) {
            if (u.banned) continue;
            const existing = byId.get(u.id);
            if (existing) {
              existing.cfHandleAliases = [...(existing.cfHandleAliases ?? []), aliasLower];
            } else {
              const entry: ArenaUserLookupRecord = {
                id: u.id,
                email: u.email,
                studentId: u.studentId,
                cfHandle: u.cfHandle,
                cfHandleAliases: [aliasLower],
              };
              byId.set(u.id, entry);
              knownUsers.push(entry);
            }
          }
        }
      }
    }

    let created = 0;
    let skippedExisting = extracted.skippedExisting;
    let externalMembersCount = 0;
    let formTeamsLinked = 0;

    for (const draft of extracted.drafts) {
      const roster = resolveRosterMembers(draft.members, knownUsers);
      if (roster.arenaUserIds.length + roster.externalMembers.length === 0) continue;

      const createdTeam = await createArenaTeamFromFormLock(tx, {
        name: draft.name,
        contestLabel: draft.contestLabel,
        bio: draft.bio,
        memberUserIds: roster.arenaUserIds,
        externalMembers: roster.externalMembers,
        maxSize: draft.maxSize,
        sourceFormId: form.id,
        sourceResponseId: draft.sourceResponseId,
        createdBy: opts?.actorId ?? form.createdBy ?? null,
      });

      if (!createdTeam) {
        skippedExisting++;
        continue;
      }

      created++;
      externalMembersCount += roster.externalMembers.length;

      if (draft.sourceFormTeamId) {
        await tx
          .update(formTeams)
          .set({ arenaTeamId: createdTeam.id })
          .where(eq(formTeams.id, draft.sourceFormTeamId));
        formTeamsLinked++;
      }
    }

    const now = new Date();
    const isEffectivelyClosed =
      form.status === "closed" || (form.closesAt !== null && form.closesAt <= now);
    if (isEffectivelyClosed) {
      await tx
        .update(forms)
        .set({ teamsSyncedAt: now })
        .where(eq(forms.id, form.id));
    }

    return {
      ok: true as const,
      formSlug: form.slug,
      formTitle: form.title,
      created,
      skippedExisting,
      skippedSolo: extracted.skippedSolo,
      externalMembersCount,
      formTeamsLinked,
    };
  });
}

/**
 * Scheduled cron runner: finds forms with `autoCreateTeamsOnClose = true` that
 * have closed (manually or by `closesAt` passing) and haven't synced yet, and
 * creates their Arena Teams automatically.
 */
export async function syncClosedFormsArenaTeams(
  now = new Date(),
): Promise<{ formsProcessed: number; teamsCreated: number }> {
  const dueForms = await db
    .select({ id: forms.id })
    .from(forms)
    .where(
      and(
        isNull(forms.deletedAt),
        eq(forms.autoCreateTeamsOnClose, true),
        isNull(forms.teamsSyncedAt),
        or(
          eq(forms.status, "closed"),
          and(eq(forms.status, "open"), isNotNull(forms.closesAt), lte(forms.closesAt, now)),
        )!,
      ),
    );

  let formsProcessed = 0;
  let teamsCreated = 0;

  for (const f of dueForms) {
    try {
      const res = await syncFormArenaTeams(f.id);
      if (res.ok) {
        formsProcessed++;
        teamsCreated += res.created;
      }
    } catch (e) {
      console.error(`[forms] auto-create Arena teams failed for form ${f.id}`, e);
    }
  }

  return { formsProcessed, teamsCreated };
}

/** Count active Arena Teams linked to a form (either via `teams.source_form_id` or `form_teams.arena_team_id`). */
export async function countSyncedArenaTeamsForForm(formId: string): Promise<number> {
  if (!isUuid(formId)) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${teams.id})::int` })
    .from(teams)
    .leftJoin(formTeams, eq(formTeams.arenaTeamId, teams.id))
    .where(
      and(
        isNull(teams.archivedAt),
        or(eq(teams.sourceFormId, formId), eq(formTeams.formId, formId))!,
      ),
    );
  return row?.n ?? 0;
}
