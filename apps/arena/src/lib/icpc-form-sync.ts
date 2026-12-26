import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db, forms, icpcContests, icpcTeamMembers, icpcTeams, users } from "@/db";
import { extractStudentIdFromEmail, slugifyFormTitle } from "./form-schema";
import { buildIcpcDraftsWithFormedTeams } from "./form-teams-projection";
import { listFormTeams } from "./forms";
import {
  encryptPasscode,
  hashPasscode,
  invalidateIcpcCache,
  loadFormResponsesForImport,
} from "./icpc";
import {
  buildIcpcRegistrationFormTemplate,
  filterDuplicateMemberDrafts,
  isDraftAllowedForParticipantMode,
  normalizeParticipantMode,
  resolveContestRegistrationMapping,
  type IcpcParticipantMode,
} from "./icpc-registration";
import {
  assignLabSeats,
  extractTeamsFromFormResponses,
  generateHumanPasscode,
  generateSequentialUsername,
  parseLabCapacities,
  slugifyTeamUsername,
  type ImportedTeamDraft,
} from "./icpc-rules";
import { invalidateIncrementalScoreboard } from "./icpc-scoreboard-delta";
import { getActiveBlueprintSeats, labBlueprintsKvKey, normalizeSeatKey, parseLabBlueprints } from "./icpc-seat-map";
import { getKv } from "./kv";

const MAX_IMPORT_TEAMS = 500;
const SYNC_BATCH_SIZE = 200;
const HASH_CONCURRENCY = 8;

/**
 * Shared identity matcher for a signed-in user across `icpc_team_members` (`userId`,
 * indexed `studentId`, or normalized `email`).
 */
export function buildIcpcMemberIdentityMatchers(user: {
  id: string;
  email: string;
  studentId?: string | null;
}) {
  const emailLower = user.email.trim().toLowerCase();
  const effectiveSid = user.studentId?.trim() || extractStudentIdFromEmail(emailLower);
  const matchers = [eq(icpcTeamMembers.userId, user.id)];
  if (effectiveSid) matchers.push(eq(icpcTeamMembers.studentId, effectiveSid));
  if (emailLower) matchers.push(sql`lower(${icpcTeamMembers.email}) = ${emailLower}`);
  return { emailLower, effectiveSid, matchers };
}

/**
 * Insert imported ICPC team drafts with bounded-concurrency scrypt hashing,
 * automatic lab-blueprint seating, verified Arena account linking, and
 * advisory-locked re-verification to prevent TOCTOU races.
 */
export async function insertIcpcTeamDrafts(
  contestId: string,
  drafts: ImportedTeamDraft[],
  opts: {
    usernameMode: "slug" | "prefix";
    prefix?: string;
    labSpecText?: string;
    blockDuplicateMembers?: boolean;
  },
): Promise<{
  createdCount: number;
  linkedUserCount: number;
  skippedDuplicateMembers: number;
  firstTeamId?: string;
}> {
  if (drafts.length === 0) return { createdCount: 0, linkedUserCount: 0, skippedDuplicateMembers: 0 };
  if (drafts.length > MAX_IMPORT_TEAMS) {
    throw new Error(`Cannot import more than ${MAX_IMPORT_TEAMS} teams at once.`);
  }

  const trimmedSpec = opts.labSpecText?.trim() ?? "";
  let savedBlueprints: ReturnType<typeof parseLabBlueprints> = [];
  if (!trimmedSpec) {
    try {
      const rawBp = await getKv(labBlueprintsKvKey(contestId));
      savedBlueprints = parseLabBlueprints(rawBp);
    } catch {
      savedBlueprints = [];
    }
  }

  const directUserIds = Array.from(
    new Set(
      drafts
        .flatMap((d) => d.members.map((m) => m.userId))
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const allEmails = Array.from(
    new Set(
      drafts
        .flatMap((d) => d.members.map((m) => m.email?.toLowerCase()))
        .filter((e): e is string => Boolean(e)),
    ),
  );
  const allStudentIds = Array.from(
    new Set(
      drafts
        .flatMap((d) => d.members.map((m) => m.studentId))
        .filter((sid): sid is string => Boolean(sid && /^\d{7,10}$/.test(sid))),
    ),
  );

  const activeUserFilter = and(eq(users.banned, false), isNull(users.testExpiresAt));
  const [validDirectUsers, matchedByEmail, matchedBySid] = await Promise.all([
    directUserIds.length > 0
      ? db
          .select({ id: users.id })
          .from(users)
          .where(and(activeUserFilter, inArray(users.id, directUserIds)))
      : Promise.resolve([]),
    allEmails.length > 0
      ? db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(and(activeUserFilter, inArray(sql`lower(${users.email})`, allEmails)))
          .orderBy(asc(users.createdAt))
      : Promise.resolve([]),
    allStudentIds.length > 0
      ? db
          .select({ id: users.id, email: users.email, studentId: users.studentId })
          .from(users)
          .where(and(activeUserFilter, inArray(users.studentId, allStudentIds)))
          .orderBy(asc(users.createdAt))
      : Promise.resolve([]),
  ]);

  const validDirectUserIds = new Set(validDirectUsers.map((u) => u.id));
  const userIdByEmail = new Map<string, string>();
  for (const u of matchedByEmail) {
    const key = u.email.toLowerCase();
    if (!userIdByEmail.has(key)) userIdByEmail.set(key, u.id);
  }
  const wantedSidSet = new Set(allStudentIds);
  const userBySid = new Map<string, { id: string; email: string }>();
  for (const u of matchedBySid) {
    const sid = u.studentId ?? extractStudentIdFromEmail(u.email);
    if (sid && wantedSidSet.has(sid) && !userBySid.has(sid)) {
      userBySid.set(sid, u);
    }
  }

  // Hash passcodes outside the DB transaction so scrypt CPU work never holds a Postgres connection/lock.
  const hashedPasscodes: Array<{
    draft: ImportedTeamDraft;
    passcodeHash: string;
    passcodeEncrypted: string;
  }> = [];
  for (let i = 0; i < drafts.length; i += HASH_CONCURRENCY) {
    const slice = drafts.slice(i, i + HASH_CONCURRENCY);
    const batch = await Promise.all(
      slice.map(async (draft) => {
        const passcode = generateHumanPasscode();
        const passcodeHash = await hashPasscode(passcode);
        return {
          draft,
          passcodeHash,
          passcodeEncrypted: encryptPasscode(passcode),
        };
      }),
    );
    hashedPasscodes.push(...batch);
  }

  let linkedUserCount = 0;
  let insertedCount = 0;
  let skippedDuplicateMembers = 0;

  const firstTeamId = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73431, hashtext(${contestId}))`);

    const [freshTeams, freshMembers] = await Promise.all([
      tx
        .select({
          loginUsername: icpcTeams.loginUsername,
          sourceResponseId: icpcTeams.sourceResponseId,
          lab: icpcTeams.lab,
          seat: icpcTeams.seat,
        })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contestId)),
      tx
        .select({
          userId: icpcTeamMembers.userId,
          studentId: icpcTeamMembers.studentId,
          email: icpcTeamMembers.email,
        })
        .from(icpcTeamMembers)
        .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
        .where(eq(icpcTeams.contestId, contestId)),
    ]);

    const seenResponses = new Set(
      freshTeams.map((t) => t.sourceResponseId).filter((id): id is string => Boolean(id)),
    );
    let candidates = hashedPasscodes.filter(
      (item) => !item.draft.sourceResponseId || !seenResponses.has(item.draft.sourceResponseId),
    );
    if (candidates.length === 0) return undefined;

    // Authoritative duplicate solo+team / multi-team check inside the advisory lock.
    if (opts.blockDuplicateMembers) {
      const { safeDrafts, skippedDuplicateMembers: skipped } = filterDuplicateMemberDrafts(
        candidates.map((c) => c.draft),
        freshMembers,
      );
      skippedDuplicateMembers = skipped;
      const allowedSet = new Set(safeDrafts);
      candidates = candidates.filter((c) => allowedSet.has(c.draft));
      if (candidates.length === 0) return undefined;
    }

    const taken = new Set(freshTeams.map((t) => t.loginUsername));
    const occupied = new Set(
      freshTeams.filter((t) => t.lab && t.seat).map((t) => `${t.lab}::${t.seat}`),
    );
    const occupiedNormalized = new Set(
      freshTeams
        .filter((t) => t.lab && t.seat)
        .map((t) => `${normalizeSeatKey(t.lab!)}::${normalizeSeatKey(t.seat!)}`),
    );

    // Reserve explicit incoming seats (that are not already occupied) so auto-seating doesn't collide with them.
    const reservedExplicitKeys = new Set<string>();
    for (const { draft: d } of candidates) {
      if (d.lab && d.seat) {
        const key = `${normalizeSeatKey(d.lab)}::${normalizeSeatKey(d.seat)}`;
        if (!occupiedNormalized.has(key)) reservedExplicitKeys.add(key);
      }
    }

    let autoSeats: Array<{ lab: string; seat: string } | null | undefined> = [];
    if (trimmedSpec) {
      const labs = parseLabCapacities(trimmedSpec);
      autoSeats = labs.length > 0 ? assignLabSeats(candidates.length, labs, "PC-", occupied) : [];
    } else if (savedBlueprints.length > 0) {
      const seenBlueprintKeys = new Set<string>();
      const freeSlots: Array<{ lab: string; seat: string }> = [];
      for (const lab of savedBlueprints) {
        const isFloorplan = Boolean(lab.floorPlanDataUrl);
        const seats = getActiveBlueprintSeats(lab)
          .filter((s) => s.kind === "seat" && !s.blocked)
          .sort((a, b) =>
            isFloorplan
              ? Math.floor((a.yPct ?? 0) / 5) - Math.floor((b.yPct ?? 0) / 5) || (a.xPct ?? 0) - (b.xPct ?? 0)
              : a.row - b.row || a.col - b.col,
          );
        const labKey = normalizeSeatKey(lab.name);
        for (const s of seats) {
          const key = `${labKey}::${normalizeSeatKey(s.label)}`;
          if (!occupiedNormalized.has(key) && !reservedExplicitKeys.has(key) && !seenBlueprintKeys.has(key)) {
            seenBlueprintKeys.add(key);
            freeSlots.push({ lab: lab.name, seat: s.label });
          }
        }
      }
      autoSeats = freeSlots.slice(0, candidates.length);
    }

    const claimedUserIds = new Set(
      freshMembers.map((r) => r.userId).filter((id): id is string => Boolean(id)),
    );
    const reservedSubmitterIds = new Set<string>();
    for (const { draft: d } of candidates) {
      for (const m of d.members) {
        if (m.userId && validDirectUserIds.has(m.userId) && !claimedUserIds.has(m.userId)) {
          reservedSubmitterIds.add(m.userId);
        }
      }
    }

    let seq = freshTeams.length + 1;
    let autoSeatCursor = 0;
    const rowsToInsert: Array<typeof icpcTeams.$inferInsert> = candidates.map((item) => {
      const d = item.draft;
      const loginUsername =
        opts.usernameMode === "slug"
          ? slugifyTeamUsername(d.name, taken)
          : generateSequentialUsername(opts.prefix || "team", seq++, taken);
      let lab: string | null = null;
      let seat: string | null = null;
      if (d.lab && d.seat) {
        const normKey = `${normalizeSeatKey(d.lab)}::${normalizeSeatKey(d.seat)}`;
        if (!occupiedNormalized.has(normKey)) {
          occupiedNormalized.add(normKey);
          lab = d.lab;
          seat = d.seat;
        }
      } else {
        while (autoSeatCursor < autoSeats.length) {
          const nextSeat = autoSeats[autoSeatCursor++];
          if (!nextSeat) continue;
          const normKey = `${normalizeSeatKey(nextSeat.lab)}::${normalizeSeatKey(nextSeat.seat)}`;
          if (!occupiedNormalized.has(normKey)) {
            occupiedNormalized.add(normKey);
            lab = nextSeat.lab;
            seat = nextSeat.seat;
            break;
          }
        }
      }
      return {
        contestId,
        name: d.name,
        affiliation: d.affiliation,
        category: d.category,
        lab,
        seat,
        loginUsername,
        passcodeHash: item.passcodeHash,
        passcodeEncrypted: item.passcodeEncrypted,
        sourceResponseId: d.sourceResponseId ?? null,
      };
    });

    const inserted = await tx
      .insert(icpcTeams)
      .values(rowsToInsert)
      .returning({ id: icpcTeams.id });
    insertedCount = inserted.length;

    const memberRows = inserted.flatMap((team, idx) =>
      candidates[idx].draft.members.map((m) => {
        const emailLower = m.email?.toLowerCase() ?? null;
        const sidMatch = m.studentId ? userBySid.get(m.studentId) : undefined;
        const verifiedDirect = m.userId && validDirectUserIds.has(m.userId) ? m.userId : null;
        const candidateUserId =
          verifiedDirect ?? (emailLower ? userIdByEmail.get(emailLower) : undefined) ?? sidMatch?.id ?? null;

        let resolvedUserId: string | null = null;
        if (candidateUserId && !claimedUserIds.has(candidateUserId)) {
          if (verifiedDirect === candidateUserId || !reservedSubmitterIds.has(candidateUserId)) {
            resolvedUserId = candidateUserId;
            claimedUserIds.add(candidateUserId);
            linkedUserCount++;
          }
        }

        const resolvedEmail = emailLower ?? sidMatch?.email.toLowerCase() ?? null;
        const resolvedSid = m.studentId ?? extractStudentIdFromEmail(resolvedEmail);
        return {
          teamId: team.id,
          userId: resolvedUserId,
          displayName: m.displayName,
          email: resolvedEmail,
          studentId: resolvedSid,
        };
      }),
    );

    if (memberRows.length > 0) {
      await tx.insert(icpcTeamMembers).values(memberRows);
    }
    return inserted[0]?.id;
  });

  if (insertedCount > 0) {
    const { enrollIcpcTeamUsersInContestMode } = await import("./ide-contest");
    await enrollIcpcTeamUsersInContestMode(contestId).catch(() => {});
  }

  return { createdCount: insertedCount, linkedUserCount, skippedDuplicateMembers, firstTeamId };
}

/**
 * 1-click create a pre-mapped Arena Form for an ICPC contest and attach it to `icpc_contests.source_form_id`
 * atomically inside a single advisory-locked transaction (prevents duplicate forms on double-click).
 */
export async function createLinkedIcpcRegistrationForm(params: {
  contestId: string;
  contestSlug: string;
  contestTitle: string;
  startsAt: Date;
  participantMode: IcpcParticipantMode;
  actorUserId: string;
}): Promise<{ formId: string; formSlug: string; formTitle: string }> {
  const tpl = buildIcpcRegistrationFormTemplate({
    contestTitle: params.contestTitle,
    contestSlug: params.contestSlug,
    startsAtIso: params.startsAt.toISOString(),
    participantMode: params.participantMode,
  });

  const baseSlug =
    slugifyFormTitle(`${params.contestSlug}-register`) || `icpc-${params.contestSlug.slice(0, 20)}`;

  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73431, hashtext(${params.contestId}))`);

    const [existingContest] = await tx
      .select({ sourceFormId: icpcContests.sourceFormId })
      .from(icpcContests)
      .where(eq(icpcContests.id, params.contestId))
      .limit(1);
    if (existingContest?.sourceFormId) {
      const [activeForm] = await tx
        .select({ id: forms.id })
        .from(forms)
        .where(and(eq(forms.id, existingContest.sourceFormId), isNull(forms.deletedAt)))
        .limit(1);
      if (activeForm) {
        throw new Error("A registration form is already linked to this contest. Unlink it first to create a new one.");
      }
    }

    let slug = baseSlug;
    for (let attempt = 0; attempt < 5; attempt++) {
      const [exists] = await tx
        .select({ id: forms.id })
        .from(forms)
        .where(eq(forms.slug, slug))
        .limit(1);
      if (!exists) break;
      slug = `${baseSlug.slice(0, 48)}-${randomBytes(2).toString("hex")}`;
    }

    const [inserted] = await tx
      .insert(forms)
      .values({
        slug,
        title: tpl.title,
        description: tpl.description,
        category: "contest",
        status: "open",
        access: "signed_in",
        listed: true,
        allowMultiple: false,
        closesAt: params.startsAt,
        confirmationMessage: tpl.confirmationMessage,
        schema: tpl.schema,
        createdBy: params.actorUserId,
        updatedBy: params.actorUserId,
      })
      .returning({ id: forms.id, slug: forms.slug, title: forms.title });

    await tx
      .update(icpcContests)
      .set({
        sourceFormId: inserted.id,
        registrationMode: "self_register",
        updatedAt: new Date(),
      })
      .where(eq(icpcContests.id, params.contestId));

    return inserted;
  });

  invalidateIcpcCache();
  return { formId: created.id, formSlug: created.slug, formTitle: created.title };
}

export type LinkedFormSyncResult = {
  createdCount: number;
  linkedUserCount: number;
  skippedDuplicateMembers: number;
  skippedLockedTeamNames: string[];
};

const globalForFormSync = globalThis as typeof globalThis & {
  __pxlIcpcFormSyncInflight?: Map<string, Promise<LinkedFormSyncResult>>;
  __pxlIcpcFormSyncPendingRerun?: Set<string>;
};
const syncInflightByContest = (globalForFormSync.__pxlIcpcFormSyncInflight ??= new Map());
const pendingRerunContests = (globalForFormSync.__pxlIcpcFormSyncPendingRerun ??= new Set());

/**
 * Zero-mapping roster sync from a contest's linked `sourceFormId` into `icpc_teams`.
 * Coalesces concurrent triggers per contest with a trailing rerun so mid-flight submissions
 * are never dropped, and blocks duplicate solo+team registrations inside the advisory lock.
 */
export async function syncLinkedFormToIcpcContest(contestId: string): Promise<LinkedFormSyncResult> {
  const existingTask = syncInflightByContest.get(contestId);
  if (existingTask) {
    pendingRerunContests.add(contestId);
    return existingTask;
  }

  const task = (async (): Promise<LinkedFormSyncResult> => {
    const totals: LinkedFormSyncResult = {
      createdCount: 0,
      linkedUserCount: 0,
      skippedDuplicateMembers: 0,
      skippedLockedTeamNames: [],
    };
    const seenSkippedLocked = new Set<string>();
    do {
      pendingRerunContests.delete(contestId);
      const pass = await runSyncLinkedForm(contestId);
      totals.createdCount += pass.createdCount;
      totals.linkedUserCount += pass.linkedUserCount;
      totals.skippedDuplicateMembers += pass.skippedDuplicateMembers;
      for (const name of pass.skippedLockedTeamNames) {
        if (!seenSkippedLocked.has(name)) {
          seenSkippedLocked.add(name);
          totals.skippedLockedTeamNames.push(name);
        }
      }
    } while (pendingRerunContests.has(contestId));
    return totals;
  })().finally(() => {
    if (syncInflightByContest.get(contestId) === task) {
      syncInflightByContest.delete(contestId);
    }
  });
  syncInflightByContest.set(contestId, task);
  return task;
}

async function computeEligibleFormDrafts(
  contestId: string,
  participantMode: IcpcParticipantMode,
  formId: string,
  formSchema: typeof forms.$inferSelect.schema,
): Promise<{
  eligibleDrafts: ImportedTeamDraft[];
  skippedDuplicateMembers: number;
  skippedLockedTeamNames: string[];
}> {
  const mapping = resolveContestRegistrationMapping(formSchema);
  if (!mapping.teamNameFieldId) {
    return { eligibleDrafts: [], skippedDuplicateMembers: 0, skippedLockedTeamNames: [] };
  }

  const [responses, formedTeams, existingTeams, existingMembers] = await Promise.all([
    loadFormResponsesForImport(formId),
    listFormTeams(formId),
    db
      .select({ sourceResponseId: icpcTeams.sourceResponseId, name: icpcTeams.name })
      .from(icpcTeams)
      .where(eq(icpcTeams.contestId, contestId)),
    db
      .select({
        userId: icpcTeamMembers.userId,
        studentId: icpcTeamMembers.studentId,
        email: icpcTeamMembers.email,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(eq(icpcTeams.contestId, contestId)),
  ]);

  const alreadyImported = new Set(
    existingTeams.map((t) => t.sourceResponseId).filter((x): x is string => Boolean(x)),
  );
  const existingTeamNames = new Set(existingTeams.map((t) => t.name.trim().toLowerCase()));

  const { remainingResponses, formedTeamDrafts, skippedLockedTeamNames } = buildIcpcDraftsWithFormedTeams({
    responses,
    formedTeams,
    mapping,
    alreadyImportedResponseIds: alreadyImported,
    existingTeamNames,
  });

  const formatFilteredDrafts = [
    ...formedTeamDrafts,
    ...extractTeamsFromFormResponses(remainingResponses, mapping, alreadyImported),
  ].filter((draft) => isDraftAllowedForParticipantMode(draft, participantMode));

  const { safeDrafts, skippedDuplicateMembers } = filterDuplicateMemberDrafts(
    formatFilteredDrafts,
    existingMembers,
  );
  return { eligibleDrafts: safeDrafts, skippedDuplicateMembers, skippedLockedTeamNames };
}

async function runSyncLinkedForm(contestId: string): Promise<LinkedFormSyncResult> {
  const [contest] = await db
    .select({
      id: icpcContests.id,
      slug: icpcContests.slug,
      sourceFormId: icpcContests.sourceFormId,
      participantMode: icpcContests.participantMode,
    })
    .from(icpcContests)
    .where(eq(icpcContests.id, contestId))
    .limit(1);
  if (!contest?.sourceFormId) {
    return { createdCount: 0, linkedUserCount: 0, skippedDuplicateMembers: 0, skippedLockedTeamNames: [] };
  }

  const [form] = await db
    .select({ id: forms.id, schema: forms.schema })
    .from(forms)
    .where(and(eq(forms.id, contest.sourceFormId), isNull(forms.deletedAt)))
    .limit(1);
  if (!form) {
    return { createdCount: 0, linkedUserCount: 0, skippedDuplicateMembers: 0, skippedLockedTeamNames: [] };
  }

  const participantMode = normalizeParticipantMode(contest.participantMode);
  const { eligibleDrafts, skippedDuplicateMembers, skippedLockedTeamNames } =
    await computeEligibleFormDrafts(contest.id, participantMode, form.id, form.schema);

  if (eligibleDrafts.length === 0) {
    return { createdCount: 0, linkedUserCount: 0, skippedDuplicateMembers, skippedLockedTeamNames };
  }

  // Chunk large form backfills into <= SYNC_BATCH_SIZE batches to stay well below MAX_IMPORT_TEAMS and keep transactions short.
  let createdCount = 0;
  let linkedUserCount = 0;
  let lockedSkipped = 0;
  for (let i = 0; i < eligibleDrafts.length; i += SYNC_BATCH_SIZE) {
    const batch = eligibleDrafts.slice(i, i + SYNC_BATCH_SIZE);
    const res = await insertIcpcTeamDrafts(contest.id, batch, {
      usernameMode: "slug",
      blockDuplicateMembers: true,
    });
    createdCount += res.createdCount;
    linkedUserCount += res.linkedUserCount;
    lockedSkipped += res.skippedDuplicateMembers;
  }

  if (createdCount > 0) {
    invalidateIcpcCache();
    invalidateIncrementalScoreboard(contest.id);
  }
  return {
    createdCount,
    linkedUserCount,
    skippedDuplicateMembers: skippedDuplicateMembers + lockedSkipped,
    skippedLockedTeamNames,
  };
}

/**
 * Best-effort auto-sync hook invoked from `after()` when a student submits an Arena Form
 * or locks a Team Finder team. Uses the partial index on `icpc_contests.source_form_id`
 * so non-ICPC forms pay ~0ms, and skips contests that have already passed `endsAt`.
 */
export async function syncFormSubmissionToLinkedIcpcContests(formId: string): Promise<void> {
  const linkedContests = await db
    .select({ id: icpcContests.id })
    .from(icpcContests)
    .where(
      and(
        eq(icpcContests.sourceFormId, formId),
        eq(icpcContests.registrationMode, "self_register"),
        inArray(icpcContests.status, ["draft", "scheduled", "running"]),
        gt(icpcContests.endsAt, new Date()),
      ),
    );
  for (const c of linkedContests) {
    await syncLinkedFormToIcpcContest(c.id).catch((err) => {
      console.error("[icpc] auto-sync linked form failed:", err);
    });
  }
}

export type LinkedFormSummary = {
  id: string;
  slug: string;
  title: string;
  status: string;
  closesAtIso: string | null;
  unimportedCount: number;
};

/**
 * Load linked registration form metadata (+ optional pending unsynced count when caller
 * has `forms.manage`) for Studio Settings.
 */
export async function getLinkedFormSyncSummary(
  contestId: string,
  sourceFormId: string | null,
  participantMode: IcpcParticipantMode = "team",
  opts: { includeUnimportedCount?: boolean } = {},
): Promise<LinkedFormSummary | null> {
  if (!sourceFormId) return null;
  const [form] = await db
    .select({
      id: forms.id,
      slug: forms.slug,
      title: forms.title,
      status: forms.status,
      closesAt: forms.closesAt,
      schema: forms.schema,
    })
    .from(forms)
    .where(and(eq(forms.id, sourceFormId), isNull(forms.deletedAt)))
    .limit(1);
  if (!form) return null;

  let unimportedCount = 0;
  if (opts.includeUnimportedCount) {
    const { eligibleDrafts } = await computeEligibleFormDrafts(
      contestId,
      participantMode,
      form.id,
      form.schema,
    );
    unimportedCount = eligibleDrafts.length;
  }

  return {
    id: form.id,
    slug: form.slug,
    title: form.title,
    status: form.status,
    closesAtIso: form.closesAt?.toISOString() ?? null,
    unimportedCount,
  };
}

/**
 * Batched lookup returning which of `contestIds` the signed-in user is already registered in.
 * Runs indexed `userId` / `studentId` match first and falls back to `lower(email)` only on
 * unlinked rows (`user_id IS NULL`) for remaining contests to keep Postgres scans minimal.
 */
export async function getUserRegisteredIcpcContestMap(
  user: { id: string; email: string; studentId?: string | null } | null | undefined,
  contestIds: readonly string[],
): Promise<Map<string, { teamId: string; teamName: string; category: "official" | "unofficial" | "guest" }>> {
  const result = new Map<
    string,
    { teamId: string; teamName: string; category: "official" | "unofficial" | "guest" }
  >();
  if (!user || contestIds.length === 0) return result;

  const uniqueContestIds = Array.from(new Set(contestIds)).slice(0, 100);
  const { emailLower, effectiveSid } = buildIcpcMemberIdentityMatchers(user);

  const indexedMatchers = [eq(icpcTeamMembers.userId, user.id)];
  if (effectiveSid) indexedMatchers.push(eq(icpcTeamMembers.studentId, effectiveSid));

  const indexedRows = await db
    .select({
      contestId: icpcTeams.contestId,
      teamId: icpcTeams.id,
      teamName: icpcTeams.name,
      category: icpcTeams.category,
    })
    .from(icpcTeamMembers)
    .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
    .where(and(inArray(icpcTeams.contestId, uniqueContestIds), or(...indexedMatchers)));

  for (const r of indexedRows) {
    if (!result.has(r.contestId)) {
      result.set(r.contestId, {
        teamId: r.teamId,
        teamName: r.teamName,
        category: r.category,
      });
    }
  }

  // Only check unlinked email-only rows for contests not already matched by userId/studentId.
  const unmatchedContestIds = uniqueContestIds.filter((id) => !result.has(id));
  if (emailLower && unmatchedContestIds.length > 0) {
    const emailRows = await db
      .select({
        contestId: icpcTeams.contestId,
        teamId: icpcTeams.id,
        teamName: icpcTeams.name,
        category: icpcTeams.category,
      })
      .from(icpcTeamMembers)
      .innerJoin(icpcTeams, eq(icpcTeamMembers.teamId, icpcTeams.id))
      .where(
        and(
          inArray(icpcTeams.contestId, unmatchedContestIds),
          isNull(icpcTeamMembers.userId),
          sql`lower(${icpcTeamMembers.email}) = ${emailLower}`,
        ),
      );
    for (const r of emailRows) {
      if (!result.has(r.contestId)) {
        result.set(r.contestId, {
          teamId: r.teamId,
          teamName: r.teamName,
          category: r.category,
        });
      }
    }
  }

  return result;
}
