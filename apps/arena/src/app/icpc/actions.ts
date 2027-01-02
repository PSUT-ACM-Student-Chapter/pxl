"use server";

import { randomBytes, randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { invalidateBalloonQueueCache } from "@/lib/icpc-balloons";
import { closeIcpcBalloonStreams, publishIcpcBalloonEvent } from "@/lib/icpc-balloon-events";
import {
  buildDistinctBalloonAssignments,
  normalizeBalloonHex,
  VALID_BALLOON_HEX_RE,
} from "@/lib/icpc-balloon-palette";
import { clearJudgeSeatCache, judgeInviteKvKey } from "@/lib/icpc-judge-invite";
import {
  reindexContestPackagesToCas,
  switchContestJudgeBackend,
  switchJudgingModeLive,
} from "@/lib/icpc-native-judge";
import { resolveIcpcContestStatus, type IcpcJudgeBackend, type IcpcJudgingMode } from "@/lib/icpc-rules";
import { invalidateUnifiedContestsCache } from "@/lib/contests-unified";
import { normalizeDeliveryMode, normalizeProblemSource, normalizeVenue, parseAmmanDate } from "@/lib/contests-unified-rules";
import { runnerInviteKvKey } from "@/lib/icpc-runner-invite";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort } from "@/lib/judge-access";
import {
  db,
  forms,
  icpcContests,
  icpcProblems,
  icpcProblemSolutions,
  icpcStaff,
  icpcSubmissionArchives,
  icpcSubmissions,
  icpcTeamMembers,
  icpcTeams,
  kv,
  users,
} from "@/db";
import type { IcpcAnnouncement, IcpcBalloonRules } from "@/db/schema";
import {
  createLinkedIcpcRegistrationForm,
  insertIcpcTeamDrafts,
  syncLinkedFormToIcpcContest,
} from "@/lib/icpc-form-sync";
import {
  evaluateParticipantModeChange,
  isDraftAllowedForParticipantMode,
  normalizeParticipantMode,
  normalizeRegistrationMode,
  type IcpcParticipantMode,
  type IcpcRegistrationMode,
} from "@/lib/icpc-registration";
import { logAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { setProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { extractStudentIdFromEmail } from "@/lib/form-schema";
import { buildIcpcDraftsWithFormedTeams } from "@/lib/form-teams-projection";
import { listFormTeams } from "@/lib/forms";
import {
  deleteContestStorageDir,
  deleteProblemStorageDir,
  encryptPasscode,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  hasIcpcPermission,
  hashPasscode,
  invalidateIcpcCache,
  loadFormResponsesForImport,
  readProblemZip,
  saveProblemPackageFiles,
  UUID_RE,
} from "@/lib/icpc";
import {
  blindHourKvKey,
  computeEffectiveFreezeMinutes,
  evaluateBlindHourState,
  parseBlindHourPolicy,
  resolveNextFreezeSchedule,
  resolveScheduledFreezeStartMs,
} from "@/lib/icpc-blind-hour";
import {
  analyzeTimeLimitImpact,
  describeDomjudgeConfigError,
  DomjudgeApiError,
  domjudgeTeamExternalId,
  evaluateModelSolutions,
  formatDomjudgeTeamLocation,
  getDomjudgeClient,
  latestJudgementsBySubmission,
  resolveOrCreateJuryTeamId,
  type TimeLimitImpactReport,
} from "@/lib/icpc-client";
import {
  computeDomjudgeFreezeBeforeEndMs,
  DOMJUDGE_DURATION_HEADROOM_MS,
  invalidateContestDomjudgeCaches,
  invalidateContestScoreboardCache,
  logIcpcAudit,
} from "@/lib/icpc-control-plane";
import { guardFeatureWrite, policyForUser } from "@/lib/policy";
import { patchCdpZip } from "@/lib/icpc-package";
import { domjudgeProblemExternalId } from "@/lib/icpc-persist";
import { effectiveDomjudgeContestId } from "@/lib/icpc-studio-sections";
import { upsolvingPolicyKvKey, validateUpsolvingPolicy } from "@/lib/icpc-upsolving";
import { codeArchivePolicyKvKey, validateCodeArchivePolicy } from "@/lib/icpc-code-policy";
import { standingsPolicyKvKey, validateStandingsPolicy } from "@/lib/icpc-standings-policy";
import {
  ceremonyConfigKvKey,
  validateCeremonyConfig,
  type IcpcCeremonyConfig,
} from "@/lib/icpc-ceremony";
import { getKv, setKv } from "@/lib/kv";
import { contestDayModeScheduleKvKey, polygonSourceKvKey } from "@/lib/icpc-day-mode-schedule";
import { getGlobalTtlCache } from "@/lib/icpc-runtime-cache";
import { setContestLockdown } from "@/lib/contest-lockdown";
import {
  getActiveBlueprintSeats,
  isValidSeatMapTemplateId,
  labBlueprintsKvKey,
  normalizeSeatKey,
  parseLabBlueprints,
} from "@/lib/icpc-seat-map";
import { copyTemplateToContest } from "@/lib/icpc-seat-map-store";
import { saveIcpcExportPolicy } from "@/lib/icpc-export-access";
import { normalizeEmailList, type IcpcExportPolicy } from "@/lib/icpc-export-formats";
import {
  assignLabSeats,
  extractTeamsFromFormResponses,
  formatIcpcContestDbError,
  generateContestShortCode,
  generateHumanPasscode,
  generateSequentialUsername,
  parseLabCapacities,
  parseTeamsCsv,
  resolveUniqueContestShortCode,
  slugifyTeamUsername,
  type ImportedTeamDraft,
} from "@/lib/icpc-rules";
import {
  endContestSessionForTarget,
  enrollIcpcTeamUsersInContestMode,
  ensureIcpcContestModeSession,
  syncIcpcContestRestrictions,
} from "@/lib/ide-contest";
import { normalizeIdeRestrictions, type IdeContestRestrictions } from "@/lib/ide-contest-rules";

export type ActionResult<T = undefined> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; error: string };

const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_IMPORT_TEAMS = 500;
const ALLOWED_LANGUAGES = new Set(["cpp", "java", "python"] as const);
const ALLOWED_VERDICTS = new Set(["AC", "TLE", "WA", "MLE", "RTE"] as const);

function cleanSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

// ---------------------------------------------------------------------------
// Contest CRUD & Live Controls
// ---------------------------------------------------------------------------

export async function createIcpcContestAction(formData: FormData): Promise<ActionResult<{ slug: string }>> {
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "You need icpc.manage permission to create a contest." };
  }

  const title = String(formData.get("title") ?? "").trim();
  const rawSlug = String(formData.get("slug") ?? "").trim();
  const rawShortCode = String(formData.get("shortCode") ?? "").trim();
  const slug = cleanSlug(rawSlug || title);
  const description = String(formData.get("description") ?? "").trim() || null;
  let domjudgeContestId = String(formData.get("domjudgeContestId") ?? "").trim() || null;
  const autoCreateDomjudge = formData.get("autoCreateDomjudge") === "on";
  const startsAtIso = String(formData.get("startsAtIso") ?? "").trim();
  const startsAtRaw = startsAtIso || String(formData.get("startsAt") ?? "").trim();
  const durationHours = Math.max(0.5, Math.min(24, Number.parseFloat(String(formData.get("durationHours") ?? "5")) || 5));
  const idePolicy = formData.get("idePolicy") === "open_ide" ? "open_ide" : "strict_ide";
  const rawJudgingMode = String(formData.get("judgingMode") ?? "auto");
  const judgingMode: IcpcJudgingMode =
    rawJudgingMode === "auto_manual" || rawJudgingMode === "manual" ? rawJudgingMode : "auto";
  const rawJudgeBackend = String(formData.get("judgeBackend") ?? "native");
  const judgeBackend: IcpcJudgeBackend =
    rawJudgeBackend === "domjudge" || rawJudgeBackend === "shadow" ? rawJudgeBackend : "native";
  const blockPostAcSubmissions = formData.get("blockPostAcSubmissions") === "on";
  const showSubmissionDetails = formData.get("showSubmissionDetails") === "on";
  const participantMode: IcpcParticipantMode = normalizeParticipantMode(formData.get("participantMode"));
  const registrationMode: IcpcRegistrationMode = normalizeRegistrationMode(formData.get("registrationMode"));
  const autoCreateForm =
    registrationMode === "self_register" && formData.get("autoCreateForm") === "on";
  const arenaRated = participantMode === "solo" && formData.get("arenaRated") === "on";
  const rawContestClass = String(formData.get("contestClass") ?? "").trim();
  const contestClass =
    participantMode === "solo"
      ? rawContestClass === "socks" || rawContestClass === "whiskers" || rawContestClass === "luna" || rawContestClass === "bo"
        ? rawContestClass
        : "bo"
      : null;
  const parseOptionalInt = (raw: FormDataEntryValue | null) => {
    const s = String(raw ?? "").trim();
    if (!s) return null;
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) ? Math.max(0, Math.min(4000, n)) : null;
  };
  const ratedMinRating = arenaRated ? parseOptionalInt(formData.get("ratedMinRating")) : null;
  const ratedMaxRating = arenaRated ? parseOptionalInt(formData.get("ratedMaxRating")) : null;
  const allowUnrated = arenaRated ? formData.get("allowUnrated") === "on" : true;
  if (ratedMinRating != null && ratedMaxRating != null && ratedMinRating > ratedMaxRating) {
    return { ok: false, error: "Min Arena Rating cannot be greater than Max Arena Rating." };
  }
  const rawSeatMapTemplateId = String(formData.get("seatMapTemplateId") ?? "").trim();
  const seatMapTemplateId = isValidSeatMapTemplateId(rawSeatMapTemplateId) ? rawSeatMapTemplateId : null;
  const deliveryMode = normalizeDeliveryMode(formData.get("deliveryMode"), "onsite");
  const venue = normalizeVenue(formData.get("venue"), deliveryMode);
  const problemSource = normalizeProblemSource(formData.get("problemSource"), "polygon");

  if (!title || !slug) return { ok: false, error: "Title and valid slug are required." };
  const startParsed = parseAmmanDate(startsAtRaw);
  if (startParsed.provided && !startParsed.date) return { ok: false, error: "Invalid start time." };
  const startsAt = startParsed.date ?? new Date(Date.now() + 3600_000);
  const endsAt = new Date(startsAt.getTime() + durationHours * 3600_000);
  const durationMinutes = Math.round(durationHours * 60);
  const rawFreezeMin = formData.get("freezeMinutesBeforeEnd");
  const parsedFreezeMin =
    rawFreezeMin != null && String(rawFreezeMin).trim() !== ""
      ? Number.parseInt(String(rawFreezeMin), 10)
      : durationHours >= 2
        ? 60
        : 0;
  const freezeMinutesBeforeEnd = Number.isFinite(parsedFreezeMin)
    ? Math.max(0, Math.min(Math.max(0, durationMinutes - 1), parsedFreezeMin))
    : durationHours >= 2
      ? 60
      : 0;

  const [existingSlug] = await db
    .select({ title: icpcContests.title })
    .from(icpcContests)
    .where(eq(icpcContests.slug, slug))
    .limit(1);
  if (existingSlug) {
    return {
      ok: false,
      error: `A contest with URL slug "${slug}" already exists ("${existingSlug.title}"). Choose a different title or custom slug.`,
    };
  }

  let shortCode: string;
  if (rawShortCode) {
    shortCode = generateContestShortCode(rawShortCode);
    const [existingCode] = await db
      .select({ slug: icpcContests.slug, title: icpcContests.title })
      .from(icpcContests)
      .where(eq(icpcContests.shortCode, shortCode))
      .limit(1);
    if (existingCode) {
      return {
        ok: false,
        error: `Short lab code "${shortCode}" is already used by "${existingCode.title}" (${existingCode.slug}). Choose a different short code.`,
      };
    }
  } else {
    const existingCodes = await db.select({ shortCode: icpcContests.shortCode }).from(icpcContests);
    shortCode = resolveUniqueContestShortCode(
      slug,
      new Set(existingCodes.map((r) => r.shortCode.toUpperCase())),
    );
  }

  if (domjudgeContestId) {
    const [existingLink] = await db
      .select({ slug: icpcContests.slug, title: icpcContests.title })
      .from(icpcContests)
      .where(eq(icpcContests.domjudgeContestId, domjudgeContestId))
      .limit(1);
    if (existingLink) {
      return {
        ok: false,
        error: `DOMjudge contest "${domjudgeContestId}" is already linked to "${existingLink.title}" (${existingLink.slug}). Each Arena contest must use its own isolated DOMjudge contest.`,
      };
    }
  }

  let djNote = "";
  if (judgeBackend !== "native" && !domjudgeContestId && autoCreateDomjudge) {
    const dj = getDomjudgeClient();
    if (dj) {
      try {
        const freezeBeforeEndMs = computeDomjudgeFreezeBeforeEndMs(startsAt, endsAt, freezeMinutesBeforeEnd);
        domjudgeContestId = await dj.createContest({
          id: slug,
          name: title,
          formalName: title,
          startsAt,
          endsAt: new Date(endsAt.getTime() + DOMJUDGE_DURATION_HEADROOM_MS),
          freezeBeforeEndMs,
          penaltyTimeMin: 20,
        });
        djNote = ` Linked to new DOMjudge contest "${domjudgeContestId}".`;
      } catch (err) {
        console.error("[icpc] auto-create DOMjudge contest failed:", err);
        djNote = " (DOMjudge auto-create failed — you can link or create it from Admin Studio.)";
      }
    }
  }

  let createdId: string | undefined;
  try {
    const [created] = await db
      .insert(icpcContests)
      .values({
        slug,
        shortCode,
        title,
        description,
        domjudgeContestId,
        projectorKey: randomBytes(24).toString("base64url"),
        startsAt,
        endsAt,
        freezeMinutesBeforeEnd,
        idePolicy,
        judgingMode,
        judgeBackend,
        shadowDomjudgeEnabled: judgeBackend === "shadow",
        blockPostAcSubmissions,
        showSubmissionDetails,
        participantMode,
        registrationMode,
        arenaRated,
        contestClass,
        ratedMinRating,
        ratedMaxRating,
        allowUnrated,
        deliveryMode,
        venue,
        problemSource,
        createdBy: user.id,
      })
      .returning({ id: icpcContests.id });
    createdId = created?.id;
  } catch (err) {
    console.error("[icpc] create contest failed:", err);
    return {
      ok: false,
      error: formatIcpcContestDbError(err, "Could not create contest. Please try again."),
    };
  }

  let cloneNote = "";
  const rawCloneId = String(formData.get("cloneFromContestId") ?? "").trim();
  if (createdId && UUID_RE.test(rawCloneId) && rawCloneId !== createdId) {
    try {
      if (await hasIcpcPermission(user, "icpc.manage", rawCloneId)) {
        const [source] = await db
          .select({
            id: icpcContests.id,
            title: icpcContests.title,
            balloonRules: icpcContests.balloonRules,
            ideRestrictions: icpcContests.ideRestrictions,
          })
          .from(icpcContests)
          .where(eq(icpcContests.id, rawCloneId))
          .limit(1);

        if (source) {
          await db
            .update(icpcContests)
            .set({
              balloonRules: source.balloonRules,
              ideRestrictions: source.ideRestrictions,
            })
            .where(eq(icpcContests.id, createdId));

          const [srcBlueprints, srcCeremony, srcStaff] = await Promise.all([
            !seatMapTemplateId ? getKv(labBlueprintsKvKey(source.id)) : Promise.resolve(null),
            getKv(ceremonyConfigKvKey(source.id)),
            db
              .select({ userId: icpcStaff.userId, role: icpcStaff.role })
              .from(icpcStaff)
              .innerJoin(users, eq(icpcStaff.userId, users.id))
              .where(
                and(
                  eq(icpcStaff.contestId, source.id),
                  inArray(icpcStaff.role, ["admin", "judge", "balloon_runner"]),
                  eq(users.banned, false),
                  isNull(users.testExpiresAt),
                ),
              ),
          ]);

          const copyOps: Array<Promise<unknown>> = [];
          if (srcBlueprints && !seatMapTemplateId) {
            copyOps.push(setKv(labBlueprintsKvKey(createdId), srcBlueprints));
          }
          if (srcCeremony) {
            const { parseCeremonyConfig } = await import("@/lib/icpc-ceremony");
            const parsedCeremony = parseCeremonyConfig(srcCeremony);
            const sanitizedCeremony = {
              ...parsedCeremony,
              specialPrizes: parsedCeremony.specialPrizes.map((p) => ({
                ...p,
                teamId: null,
                winnerName: null,
              })),
            };
            copyOps.push(setKv(ceremonyConfigKvKey(createdId), JSON.stringify(sanitizedCeremony)));
          }
          if (srcStaff.length > 0) {
            copyOps.push(
              db
                .insert(icpcStaff)
                .values(
                  srcStaff.map((s) => ({
                    contestId: createdId,
                    userId: s.userId,
                    role: s.role,
                    assignedBy: user.id,
                  })),
                )
                .onConflictDoNothing(),
            );
          }
          await Promise.all(copyOps);
          if (srcStaff.length > 0) {
            await logIcpcAudit(db, {
              contestId: createdId,
              actorUserId: user.id,
              actorName: user.name || user.email,
              action: "staff_assign",
              targetType: "contest",
              targetId: createdId,
              summary: `Cloned ${srcStaff.length} staff assignment${srcStaff.length === 1 ? "" : "s"} from "${source.title}".`,
              details: { sourceContestId: source.id, count: srcStaff.length },
            }).catch(() => {});
          }
          cloneNote = ` Cloned setup${srcStaff.length > 0 ? ` & ${srcStaff.length} staff role(s)` : ""} from "${source.title}".`;
        }
      }
    } catch (err) {
      console.error("[icpc] clone contest setup failed:", err);
      cloneNote = " (Some cloned settings could not be copied.)";
    }
  }

  let mapNote = "";
  if (createdId && seatMapTemplateId) {
    try {
      const attached = await copyTemplateToContest(seatMapTemplateId, createdId);
      if (attached.ok) {
        mapNote = ` Attached seat map "${attached.meta.name}".`;
      } else {
        mapNote = " (Selected seat map template could not be attached — you can load one from the Seat Map page.)";
      }
    } catch (err) {
      console.error("[icpc] attach seat map template failed:", err);
      mapNote = " (Selected seat map template could not be attached — you can load one from the Seat Map page.)";
    }
  }

  let formNote = "";
  if (createdId && autoCreateForm) {
    try {
      const policy = await policyForUser(user);
      if (policy.can("forms.manage")) {
        const createdForm = await createLinkedIcpcRegistrationForm({
          contestId: createdId,
          contestSlug: slug,
          contestTitle: title,
          startsAt,
          participantMode,
          actorUserId: user.id,
        });
        formNote = ` Linked registration form "/forms/${createdForm.formSlug}".`;
      } else {
        formNote = " (Skipped auto-creating registration form — needs forms.manage permission.)";
      }
    } catch (err) {
      console.error("[icpc] auto-create registration form failed:", err);
      formNote = " (Registration form could not be auto-created — create or link one in Studio Settings.)";
    }
  }

  invalidateIcpcCache();
  invalidateUnifiedContestsCache();
  revalidatePath("/icpc");
  revalidatePath("/contests");
  revalidatePath("/forms");
  return { ok: true, message: `Contest created.${cloneNote}${djNote}${mapNote}${formNote}`, data: { slug } };
}

export async function createDomjudgeContestAction(
  slug: string,
): Promise<ActionResult<{ domjudgeContestId: string }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (contest.domjudgeContestId) {
    return { ok: false, error: `Already linked to DOMjudge contest "${contest.domjudgeContestId}". Clear it in Overview first to create a new one.` };
  }

  const dj = getDomjudgeClient();
  if (!dj) {
    return { ok: false, error: describeDomjudgeConfigError() };
  }

  try {
    const freezeBeforeEndMs = computeDomjudgeFreezeBeforeEndMs(
      contest.startsAt,
      contest.endsAt,
      contest.freezeMinutesBeforeEnd,
    );
    const createdId = await dj.createContest({
      id: contest.slug,
      name: contest.title,
      formalName: contest.title,
      startsAt: contest.startsAt,
      endsAt: new Date(contest.endsAt.getTime() + DOMJUDGE_DURATION_HEADROOM_MS),
      freezeBeforeEndMs,
      penaltyTimeMin: 20,
    });

    await db
      .update(icpcContests)
      .set({ domjudgeContestId: createdId, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));

    invalidateIcpcCache();
    invalidateContestScoreboardCache(contest.id);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}`);
    revalidatePath("/icpc");
    return {
      ok: true,
      message: `Created and linked DOMjudge contest "${createdId}".`,
      data: { domjudgeContestId: createdId },
    };
  } catch (err) {
    console.error("[icpc] createDomjudgeContestAction failed:", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not create contest in DOMjudge.",
    };
  }
}

export async function deleteIcpcContestAction(
  slug: string,
  confirmSlug: string,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (confirmSlug.trim() !== contest.slug) {
    return { ok: false, error: `Type "${contest.slug}" exactly to confirm deletion.` };
  }

  await db.delete(icpcContests).where(eq(icpcContests.id, contest.id));
  await db
    .delete(kv)
    .where(
      inArray(kv.key, [
        judgeInviteKvKey(contest.id),
        runnerInviteKvKey(contest.id),
        contestDayModeScheduleKvKey(contest.id),
        polygonSourceKvKey(contest.id),
      ]),
    )
    .catch((err) => console.error("[icpc] failed to delete contest KV keys on contest delete:", err));
  await deleteContestStorageDir(contest.id);

  clearJudgeSeatCache();
  clearJudgeAuthCache();
  after(() => syncJudgeAccessBestEffort());

  closeIcpcBalloonStreams(contest.id);
  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  invalidateIcpcCache();
  revalidatePath("/icpc");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/c/${contest.shortCode}`);
  return { ok: true, message: `Contest "${contest.title}" deleted from Arena.` };
}

const ContestSettingsPatchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  shortCode: z.string().trim().min(2).max(20).optional(),
  startsAtIso: z.string().datetime({ offset: true }).optional(),
  durationMinutes: z.number().finite().min(15).max(1440).optional(),
  extendMinutes: z.number().finite().min(-120).max(240).optional(),
  shiftStartMinutes: z.number().finite().min(-180).max(240).optional(),
  freezeMinutesBeforeEnd: z
    .number()
    .finite()
    .transform((n) => Math.max(0, Math.min(300, Math.round(n))))
    .optional(),
  scheduledFreezeAt: z.string().datetime({ offset: true }).nullable().optional(),
  preserveFreezeOnExtend: z.boolean().optional(),
  status: z.enum(["draft", "scheduled", "running", "ended", "archived"]).optional(),
  isFrozen: z.boolean().optional(),
  idePolicy: z.enum(["strict_ide", "open_ide"]).optional(),
  ideRestrictions: z
    .object({
      disableShare: z.boolean(),
      disableUpload: z.boolean(),
      disableDownload: z.boolean(),
      disableTemplates: z.boolean(),
      disableExternalPaste: z.boolean(),
      disablePresent: z.boolean(),
    })
    .optional(),
  judgingMode: z.enum(["auto", "auto_manual", "manual"]).optional(),
  blockPostAcSubmissions: z.boolean().optional(),
  showSubmissionDetails: z.boolean().optional(),
  domjudgeContestId: z.string().trim().max(80).nullable().optional(),
  balloonRules: z
    .object({
      regularCount: z.number().int().min(1).max(10),
      firstProblemSolveCount: z.number().int().min(1).max(10),
      firstProblemBadge: z.string().trim().max(60).optional(),
      firstEverSolveCount: z.number().int().min(1).max(10),
      firstEverBadge: z.string().trim().max(60).optional(),
    })
    .optional(),
  submissionCooldownSec: z
    .number()
    .finite()
    .transform((n) => Math.max(0, Math.min(300, Math.round(n))))
    .optional(),
  participantMode: z.enum(["team", "solo", "both"]).optional(),
  registrationMode: z.enum(["staff_managed", "self_register"]).optional(),
  promoteInBanner: z.boolean().optional(),
});

export async function updateIcpcContestSettingsAction(
  slug: string,
  patch: {
    title?: string;
    description?: string | null;
    shortCode?: string;
    startsAtIso?: string;
    durationMinutes?: number;
    extendMinutes?: number;
    shiftStartMinutes?: number;
    freezeMinutesBeforeEnd?: number;
    scheduledFreezeAt?: string | null;
    preserveFreezeOnExtend?: boolean;
    status?: "draft" | "scheduled" | "running" | "ended" | "archived";
    isFrozen?: boolean;
    idePolicy?: "strict_ide" | "open_ide";
    ideRestrictions?: IdeContestRestrictions;
    judgingMode?: IcpcJudgingMode;
    blockPostAcSubmissions?: boolean;
    showSubmissionDetails?: boolean;
    domjudgeContestId?: string | null;
    balloonRules?: IcpcBalloonRules;
    submissionCooldownSec?: number;
    participantMode?: IcpcParticipantMode;
    registrationMode?: IcpcRegistrationMode;
    promoteInBanner?: boolean;
  },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const parsed = ContestSettingsPatchSchema.safeParse(patch);
  if (!parsed.success) {
    return { ok: false, error: "Invalid contest settings payload." };
  }
  const clean = parsed.data;

  // Linking/changing the DOMjudge contest ID can target another live contest; require global icpc.manage.
  if (
    clean.domjudgeContestId !== undefined &&
    (clean.domjudgeContestId || null) !== contest.domjudgeContestId &&
    !(await hasIcpcPermission(user, "icpc.manage"))
  ) {
    return { ok: false, error: "Global icpc.manage permission is required to change the linked DOMjudge Contest ID." };
  }

  // Promoting a contest into the global site-wide top banner requires global icpc.manage.
  if (
    clean.promoteInBanner !== undefined &&
    clean.promoteInBanner !== contest.promoteInBanner &&
    !(await hasIcpcPermission(user, "icpc.manage"))
  ) {
    return { ok: false, error: "Global icpc.manage permission is required to promote a contest in the site-wide top banner." };
  }

  const now = new Date();
  const originalDurationMs = Math.max(15 * 60_000, contest.endsAt.getTime() - contest.startsAt.getTime());

  if (clean.shiftStartMinutes !== undefined) {
    if (contest.status !== "draft" && contest.status !== "scheduled") {
      return { ok: false, error: "Delay Start is only allowed for draft or scheduled contests." };
    }
    const shiftMin = Math.round(clean.shiftStartMinutes);
    if (shiftMin === 0) {
      return { ok: false, error: "Start shift must be non-zero." };
    }
    if (
      clean.startsAtIso !== undefined ||
      clean.durationMinutes !== undefined ||
      clean.extendMinutes !== undefined
    ) {
      return { ok: false, error: "Cannot combine shiftStartMinutes with other schedule fields." };
    }
  }

  let nextStartsAt = clean.startsAtIso
    ? new Date(clean.startsAtIso)
    : clean.shiftStartMinutes !== undefined
      ? new Date(
          (clean.shiftStartMinutes > 0
            ? Math.max(contest.startsAt.getTime(), now.getTime())
            : contest.startsAt.getTime()) +
            Math.round(clean.shiftStartMinutes) * 60_000,
        )
      : contest.startsAt;
  if (Number.isNaN(nextStartsAt.getTime())) {
    return { ok: false, error: "Invalid start time." };
  }
  let startsAtChanged = clean.startsAtIso !== undefined || clean.shiftStartMinutes !== undefined;

  let nextEndsAt: Date | undefined;
  if (clean.durationMinutes !== undefined) {
    nextEndsAt = new Date(nextStartsAt.getTime() + Math.round(clean.durationMinutes) * 60_000);
  } else if (clean.extendMinutes !== undefined) {
    const candidate = new Date(contest.endsAt.getTime() + Math.round(clean.extendMinutes) * 60_000);
    if (candidate.getTime() <= nextStartsAt.getTime() + 5 * 60_000) {
      return { ok: false, error: "End time must remain at least 5 minutes after start time." };
    }
    nextEndsAt = candidate;
  } else if (clean.startsAtIso || clean.shiftStartMinutes !== undefined) {
    // Preserve current duration when shifting start time without explicit durationMinutes
    nextEndsAt = new Date(nextStartsAt.getTime() + originalDurationMs);
  }

  let statusTimeNote = "";
  const effectiveEndsAt = nextEndsAt ?? contest.endsAt;
  let nextStatus = clean.status;

  if (nextStatus === "scheduled" && now.getTime() >= nextStartsAt.getTime()) {
    return {
      ok: false,
      error: "Cannot set status to Scheduled because the start time is already in the past. Set a future Start Time in Settings first.",
    };
  }

  if (nextStatus === "running") {
    // Starting early (before scheduled startsAt) or restarting after endsAt: shift window to NOW
    // so the countdown immediately switches to remaining contest time and DOMjudge unlocks immediately.
    if (now.getTime() < nextStartsAt.getTime() || now.getTime() >= effectiveEndsAt.getTime()) {
      nextStartsAt = now;
      nextEndsAt = new Date(now.getTime() + originalDurationMs);
      startsAtChanged = true;
      statusTimeNote = "Start time shifted to NOW (duration preserved).";
    }
  } else if (nextStatus === "ended") {
    // Ending early: clamp endsAt to NOW so countdowns stop immediately.
    if (now.getTime() < effectiveEndsAt.getTime() && now.getTime() > nextStartsAt.getTime()) {
      nextEndsAt = now;
      statusTimeNote = "End time set to NOW.";
    }
  } else if (nextStatus === undefined && startsAtChanged && contest.status === "running" && now.getTime() < nextStartsAt.getTime()) {
    // Moving start time into the future on a running contest reverts status to scheduled to avoid split-brain.
    nextStatus = "scheduled";
    statusTimeNote = "Status reverted to Scheduled because start time is in the future.";
  }

  const nextShortCode = clean.shortCode ? generateContestShortCode(clean.shortCode) : undefined;
  const nextIdeRestrictions = clean.ideRestrictions ? normalizeIdeRestrictions(clean.ideRestrictions) : undefined;
  const nextDjId =
    clean.domjudgeContestId !== undefined ? (clean.domjudgeContestId || null) : undefined;
  const djLinkChanged = nextDjId !== undefined && nextDjId !== contest.domjudgeContestId;

  if (nextShortCode && nextShortCode !== contest.shortCode) {
    const [existingCode] = await db
      .select({ slug: icpcContests.slug, title: icpcContests.title })
      .from(icpcContests)
      .where(and(eq(icpcContests.shortCode, nextShortCode), ne(icpcContests.id, contest.id)))
      .limit(1);
    if (existingCode) {
      return {
        ok: false,
        error: `Short lab code "${nextShortCode}" is already used by "${existingCode.title}" (${existingCode.slug}). Choose a different short code.`,
      };
    }
  }

  if (nextDjId) {
    const [existingLink] = await db
      .select({ slug: icpcContests.slug, title: icpcContests.title })
      .from(icpcContests)
      .where(and(eq(icpcContests.domjudgeContestId, nextDjId), ne(icpcContests.id, contest.id)))
      .limit(1);
    if (existingLink) {
      return {
        ok: false,
        error: `DOMjudge contest "${nextDjId}" is already linked to "${existingLink.title}" (${existingLink.slug}). Each Arena contest must use its own isolated DOMjudge contest.`,
      };
    }
  }

  const finalEndsAtForClamp = nextEndsAt ?? contest.endsAt;
  const normalizedScheduledFreezeAt =
    clean.scheduledFreezeAt !== undefined
      ? clean.scheduledFreezeAt === null
        ? null
        : new Date(clean.scheduledFreezeAt).toISOString()
      : undefined;

  if (normalizedScheduledFreezeAt !== undefined && normalizedScheduledFreezeAt !== null) {
    const parsedFreezeMs = Date.parse(normalizedScheduledFreezeAt);
    if (
      !Number.isFinite(parsedFreezeMs) ||
      parsedFreezeMs < nextStartsAt.getTime() ||
      parsedFreezeMs > finalEndsAtForClamp.getTime()
    ) {
      return {
        ok: false,
        error: "Scheduled freeze time must fall within the contest window (between start time and end time).",
      };
    }
  }

  const actorName = user.name || user.email;
  let freezeNote = "";

  try {
    await db.transaction(async (tx) => {
      const bhKey = blindHourKvKey(contest.id);
      const needsPolicyRead =
        clean.isFrozen !== undefined ||
        normalizedScheduledFreezeAt !== undefined ||
        clean.freezeMinutesBeforeEnd !== undefined ||
        Boolean(clean.preserveFreezeOnExtend) ||
        startsAtChanged ||
        nextEndsAt !== undefined;

      let prevPolicy = parseBlindHourPolicy(null);
      if (needsPolicyRead) {
        const [existingBh] = await tx
          .select({ value: kv.value })
          .from(kv)
          .where(eq(kv.key, bhKey))
          .limit(1);
        prevPolicy = parseBlindHourPolicy(existingBh?.value ?? null);
      }

      const prevEffective = evaluateBlindHourState({
        contestStatus: contest.status,
        isFrozenFlag: contest.isFrozen,
        endsAtMs: contest.endsAt.getTime(),
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        policy: prevPolicy,
        nowMs: now.getTime(),
      });

      const resolvedNextFreeze = resolveNextFreezeSchedule({
        prevStartsAtMs: contest.startsAt.getTime(),
        prevEndsAtMs: contest.endsAt.getTime(),
        prevFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        prevScheduledFreezeAt: prevPolicy.scheduledFreezeAt ?? null,
        prevIsEffectivelyFrozen: prevEffective.isEffectivelyFrozen,
        prevApprovedAfterFreeze: prevEffective.approvedAfterFreeze,
        nextStartsAtMs: nextStartsAt.getTime(),
        nextEndsAtMs: finalEndsAtForClamp.getTime(),
        explicitFreezeMinutesBeforeEnd: clean.freezeMinutesBeforeEnd,
        explicitScheduledFreezeAt: normalizedScheduledFreezeAt,
        preserveFreezeOnExtend: Boolean(clean.preserveFreezeOnExtend),
      });
      const { nextScheduledFreezeAt, pinnedFreezeOnExtend } = resolvedNextFreeze;
      const nextFreezeMinToStore =
        normalizedScheduledFreezeAt !== undefined ||
        clean.freezeMinutesBeforeEnd !== undefined ||
        pinnedFreezeOnExtend ||
        resolvedNextFreeze.nextFreezeMinutesBeforeEnd !== contest.freezeMinutesBeforeEnd
          ? resolvedNextFreeze.nextFreezeMinutesBeforeEnd
          : undefined;

      const effectiveFreezeMinAfter = nextFreezeMinToStore ?? contest.freezeMinutesBeforeEnd;
      const nextResolved = resolveScheduledFreezeStartMs(
        finalEndsAtForClamp.getTime(),
        effectiveFreezeMinAfter,
        nextScheduledFreezeAt,
      );
      const freezeConfigEdited =
        normalizedScheduledFreezeAt !== undefined ||
        clean.freezeMinutesBeforeEnd !== undefined;

      if (clean.participantMode !== undefined && clean.participantMode !== contest.participantMode) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(73431, hashtext(${contest.id}))`);
        const [freshRows, teamMemberCounts, nativeSubRow, archiveSubRow] = await Promise.all([
          tx
            .select({
              status: icpcContests.status,
              startsAt: icpcContests.startsAt,
              endsAt: icpcContests.endsAt,
              participantMode: icpcContests.participantMode,
            })
            .from(icpcContests)
            .where(eq(icpcContests.id, contest.id))
            .limit(1),
          tx
            .select({
              teamId: icpcTeams.id,
              loginUsername: icpcTeams.loginUsername,
              memberCount: sql<number>`count(${icpcTeamMembers.id})::int`,
            })
            .from(icpcTeams)
            .leftJoin(icpcTeamMembers, eq(icpcTeamMembers.teamId, icpcTeams.id))
            .where(eq(icpcTeams.contestId, contest.id))
            .groupBy(icpcTeams.id, icpcTeams.loginUsername),
          tx
            .select({ id: icpcSubmissions.id })
            .from(icpcSubmissions)
            .where(eq(icpcSubmissions.contestId, contest.id))
            .limit(1),
          tx
            .select({ id: icpcSubmissionArchives.id })
            .from(icpcSubmissionArchives)
            .where(eq(icpcSubmissionArchives.contestId, contest.id))
            .limit(1),
        ]);
        const fresh = freshRows[0] ?? contest;
        let soloTeamCount = 0;
        let multiMemberTeamCount = 0;
        for (const t of teamMemberCounts) {
          if (t.memberCount > 1) multiMemberTeamCount += 1;
          else if (t.loginUsername.startsWith("solo-") || t.memberCount === 1) soloTeamCount += 1;
        }
        const effectiveStatusForMode = resolveIcpcContestStatus(
          nextStatus ?? fresh.status,
          startsAtChanged ? nextStartsAt : fresh.startsAt,
          nextEndsAt ?? fresh.endsAt,
        );
        const modeCheck = evaluateParticipantModeChange({
          currentMode: normalizeParticipantMode(fresh.participantMode),
          nextMode: clean.participantMode,
          contestStatus: effectiveStatusForMode,
          totalTeams: teamMemberCounts.length,
          soloTeamCount,
          multiMemberTeamCount,
          submissionCount: nativeSubRow.length + archiveSubRow.length,
        });
        if (!modeCheck.ok) {
          throw new Error(modeCheck.reason);
        }
      }

      const nextParticipantMode = clean.participantMode ?? contest.participantMode;
      const effectiveStatusAfterPatch = resolveIcpcContestStatus(
        nextStatus ?? contest.status,
        startsAtChanged ? nextStartsAt : contest.startsAt,
        nextEndsAt ?? contest.endsAt,
        now.getTime(),
      );
      if (
        clean.promoteInBanner === true &&
        effectiveStatusAfterPatch !== "scheduled" &&
        effectiveStatusAfterPatch !== "running"
      ) {
        throw new Error(
          "Top banner promotion can only be enabled on a Scheduled or Live contest.",
        );
      }
      const nextPromoteInBanner =
        effectiveStatusAfterPatch === "draft" ||
        effectiveStatusAfterPatch === "ended" ||
        effectiveStatusAfterPatch === "archived"
          ? false
          : clean.promoteInBanner;

      await tx
        .update(icpcContests)
        .set({
          ...(clean.title !== undefined ? { title: clean.title } : {}),
          ...(clean.description !== undefined ? { description: clean.description || null } : {}),
          ...(nextShortCode !== undefined ? { shortCode: nextShortCode } : {}),
          ...(startsAtChanged ? { startsAt: nextStartsAt } : {}),
          ...(nextEndsAt !== undefined ? { endsAt: nextEndsAt } : {}),
          ...(nextFreezeMinToStore !== undefined ? { freezeMinutesBeforeEnd: nextFreezeMinToStore } : {}),
          ...(nextStatus !== undefined ? { status: nextStatus } : {}),
          ...(clean.isFrozen !== undefined ? { isFrozen: clean.isFrozen } : {}),
          ...(clean.idePolicy !== undefined ? { idePolicy: clean.idePolicy } : {}),
          ...(nextIdeRestrictions !== undefined ? { ideRestrictions: nextIdeRestrictions } : {}),
          ...(clean.blockPostAcSubmissions !== undefined ? { blockPostAcSubmissions: clean.blockPostAcSubmissions } : {}),
          ...(clean.showSubmissionDetails !== undefined ? { showSubmissionDetails: clean.showSubmissionDetails } : {}),
          ...(nextDjId !== undefined ? { domjudgeContestId: nextDjId } : {}),
          ...(clean.balloonRules !== undefined ? { balloonRules: clean.balloonRules } : {}),
          ...(clean.submissionCooldownSec !== undefined ? { submissionCooldownSec: clean.submissionCooldownSec } : {}),
          ...(clean.participantMode !== undefined
            ? {
                participantMode: clean.participantMode,
                ...(nextParticipantMode !== "solo" ? { arenaRated: false, contestClass: null } : {}),
                ...(nextParticipantMode === "solo" && !contest.contestClass ? { contestClass: "bo" as const } : {}),
              }
            : {}),
          ...(clean.registrationMode !== undefined ? { registrationMode: clean.registrationMode } : {}),
          ...(nextPromoteInBanner !== undefined ? { promoteInBanner: nextPromoteInBanner } : {}),
          updatedAt: now,
        })
        .where(eq(icpcContests.id, contest.id));

      // Keep Blind Hour KV policy atomically in sync with manual Freeze/Unfreeze & scheduled freeze edits.
      const scheduledFreezeChanged = nextScheduledFreezeAt !== (prevPolicy.scheduledFreezeAt ?? null);
      const shouldWritePolicy = clean.isFrozen !== undefined || scheduledFreezeChanged || freezeConfigEdited;
      if (shouldWritePolicy) {
        let nextPolicy = {
          ...prevPolicy,
          scheduledFreezeAt: nextScheduledFreezeAt,
        };
        if (clean.isFrozen !== undefined) {
          nextPolicy = clean.isFrozen
            ? {
                ...nextPolicy,
                unfreezeApprovedAt: null,
                unfreezeApprovedBy: null,
                manualFrozenAt: prevPolicy.manualFrozenAt ?? now.toISOString(),
              }
            : {
                ...nextPolicy,
                unfreezeApprovedAt: now.toISOString(),
                unfreezeApprovedBy: actorName,
                manualFrozenAt: null,
              };
        } else if (freezeConfigEdited && nextResolved.freezeStartsAtMs !== null) {
          // Re-arming freeze schedule clears any stale earlier unfreeze approval.
          nextPolicy = {
            ...nextPolicy,
            unfreezeApprovedAt: null,
            unfreezeApprovedBy: null,
          };
        }

        await tx
          .insert(kv)
          .values({ key: bhKey, value: JSON.stringify(nextPolicy), updatedAt: now })
          .onConflictDoUpdate({
            target: kv.key,
            set: { value: JSON.stringify(nextPolicy), updatedAt: now },
          });
      }

      if (clean.isFrozen !== undefined) {
        await logIcpcAudit(tx, {
          contestId: contest.id,
          actorUserId: user.id,
          actorName,
          action: clean.isFrozen ? "contest_freeze" : "contest_unfreeze",
          targetType: "contest",
          targetId: contest.id,
          summary: clean.isFrozen
            ? "Scoreboard frozen manually (Blind Hour lock armed)."
            : "Scoreboard unfrozen & final standings approved.",
          details: { isFrozen: clean.isFrozen },
        });
      }

      const nextFreezeDurMin = computeEffectiveFreezeMinutes(
        finalEndsAtForClamp.getTime(),
        nextResolved.freezeStartsAtMs,
      );
      if (startsAtChanged || nextEndsAt !== undefined || freezeConfigEdited) {
        const ammanTimeFmt = new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Amman",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        if (nextResolved.freezeStartsAtMs !== null) {
          const freezeHm = ammanTimeFmt.format(new Date(nextResolved.freezeStartsAtMs));
          freezeNote = pinnedFreezeOnExtend
            ? `Freeze pinned at ${freezeHm} (${nextFreezeDurMin}m before end).`
            : nextResolved.freezeMode === "at_time"
              ? `Auto-freeze set for ${freezeHm} (${nextFreezeDurMin}m before end).`
              : `Auto-freeze at ${freezeHm} (last ${nextFreezeDurMin}m).`;
        } else {
          freezeNote = "Auto-freeze is OFF.";
        }
      }

      if (nextStatus !== undefined && nextStatus !== contest.status) {
        await logIcpcAudit(tx, {
          contestId: contest.id,
          actorUserId: user.id,
          actorName,
          action: "contest_status",
          targetType: "contest",
          targetId: contest.id,
          summary: `Contest status changed: ${contest.status} -> ${nextStatus}.${statusTimeNote ? ` ${statusTimeNote}` : ""}`,
          details: { from: contest.status, to: nextStatus },
        });
      } else if (startsAtChanged || nextEndsAt !== undefined || freezeConfigEdited) {
        await logIcpcAudit(tx, {
          contestId: contest.id,
          actorUserId: user.id,
          actorName,
          action: "contest_clock",
          targetType: "contest",
          targetId: contest.id,
          summary:
            clean.shiftStartMinutes !== undefined
              ? `Contest start shifted by ${clean.shiftStartMinutes >= 0 ? "+" : ""}${Math.round(clean.shiftStartMinutes)} min (duration preserved). ${freezeNote}`
              : clean.extendMinutes !== undefined
                ? `Contest clock ${clean.extendMinutes >= 0 ? "extended" : "shortened"} by ${Math.abs(Math.round(clean.extendMinutes))} min. ${freezeNote}`
                : freezeConfigEdited && !startsAtChanged && nextEndsAt === undefined
                  ? `Scoreboard freeze updated. ${freezeNote}`
                  : `Contest schedule / freeze updated. ${freezeNote}`,
          details: {
            startsAt: nextStartsAt.toISOString(),
            endsAt: finalEndsAtForClamp.toISOString(),
            freezeMode: nextResolved.freezeMode,
            freezeMinutesBeforeEnd: effectiveFreezeMinAfter,
            ...(nextScheduledFreezeAt !== null ? { scheduledFreezeAt: nextScheduledFreezeAt } : {}),
            ...(pinnedFreezeOnExtend ? { preserveFreezeOnExtend: true } : {}),
            ...(clean.extendMinutes !== undefined ? { extendMinutes: clean.extendMinutes } : {}),
            ...(clean.shiftStartMinutes !== undefined ? { shiftStartMinutes: clean.shiftStartMinutes } : {}),
          },
        });
      }
    });
  } catch (err) {
    console.error("[icpc] update contest failed:", err);
    return {
      ok: false,
      error: formatIcpcContestDbError(err, "Could not update contest settings."),
    };
  }

  if (clean.judgingMode !== undefined && clean.judgingMode !== contest.judgingMode) {
    await switchJudgingModeLive({
      contestId: contest.id,
      nextMode: clean.judgingMode,
    });
  }

  // Automatically start, sync, or end the linked PXL IDE Contest Mode session with the contest.
  const effectiveStatus = nextStatus ?? contest.status;
  const finalEndsAt = nextEndsAt ?? contest.endsAt;
  const effectiveIdePolicy = clean.idePolicy ?? contest.idePolicy;
  const effectiveIdeRestrictions = nextIdeRestrictions ?? normalizeIdeRestrictions(contest.ideRestrictions);
  const effectiveTitle = clean.title ?? contest.title;
  const djSyncOkNotes: string[] = [statusTimeNote, freezeNote].filter(Boolean);

  try {
    if (effectiveStatus === "running") {
      const ensured = await ensureIcpcContestModeSession(
        {
          id: contest.id,
          title: effectiveTitle,
          startsAt: nextStartsAt,
          endsAt: finalEndsAt,
          idePolicy: effectiveIdePolicy,
          ideRestrictions: effectiveIdeRestrictions,
          ideContestSessionId: contest.ideContestSessionId,
          createdBy: contest.createdBy,
        },
        user.id,
      );
      if (ensured.created) {
        djSyncOkNotes.push(`IDE Contest Mode started (code ${ensured.joinCode}).`);
      }
    } else if (effectiveStatus === "ended" || effectiveStatus === "archived" || effectiveStatus === "scheduled") {
      await endContestSessionForTarget({ icpcContestId: contest.id });
    } else if (nextIdeRestrictions !== undefined) {
      await syncIcpcContestRestrictions(contest.id, nextIdeRestrictions);
    }
  } catch (err) {
    console.error("[icpc] IDE Contest Mode sync failed:", err);
  }
  if (effectiveStatus === "archived") {
    clearJudgeSeatCache();
    clearJudgeAuthCache();
    after(() => syncJudgeAccessBestEffort());
  } else if (effectiveStatus === "running" || effectiveStatus === "ended") {
    clearJudgeAuthCache();
    after(() => syncJudgeAccessBestEffort());
  }
  const djSyncErrors: string[] = [];
  const rawEffectiveDjId = nextDjId !== undefined ? nextDjId : contest.domjudgeContestId;
  const effectiveDjId = effectiveDomjudgeContestId({
    judgeBackend: contest.judgeBackend,
    domjudgeContestId: rawEffectiveDjId,
  });
  const dj = effectiveDjId ? getDomjudgeClient() : null;

  if (clean.isFrozen === false) {
    const { backfillNativeFrozenBalloons, isNativeBackedContest } = await import("@/lib/icpc-native-judge");
    if (isNativeBackedContest(contest.judgeBackend)) {
      await backfillNativeFrozenBalloons(contest.id).catch((err) => {
        console.error("[icpc] backfillNativeFrozenBalloons failed:", err);
      });
    }
  }

  if (dj && effectiveDjId) {
    if (startsAtChanged || (djLinkChanged && effectiveDjId)) {
      try {
        await dj.updateContestStartTime(effectiveDjId, nextStartsAt.toISOString(), { force: true });
        djSyncOkNotes.push("DOMjudge start time synced.");
      } catch (err) {
        console.error("[icpc] DOMjudge start_time sync failed:", err);
        const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
        djSyncErrors.push(`DOMjudge start_time sync failed${statusHint}`);
      }
    }
    if (clean.isFrozen === false) {
      try {
        await dj.thawContestScoreboard(effectiveDjId, new Date().toISOString(), { force: true });
        djSyncOkNotes.push("DOMjudge scoreboard unfrozen.");
      } catch (err) {
        console.error("[icpc] DOMjudge thaw sync failed:", err);
        const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
        djSyncErrors.push(`DOMjudge unfreeze failed${statusHint}`);
      }
    }
  }

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  invalidateContestDomjudgeCaches(rawEffectiveDjId);
  if (
    clean.isFrozen !== undefined ||
    clean.freezeMinutesBeforeEnd !== undefined ||
    clean.scheduledFreezeAt !== undefined ||
    clean.extendMinutes !== undefined ||
    clean.shiftStartMinutes !== undefined ||
    clean.status !== undefined
  ) {
    invalidateBalloonQueueCache(contest.id, { skipPublish: true });
    publishIcpcBalloonEvent({
      contestId: contest.id,
      type: "freeze",
      needsResync: true,
    });
  }
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/resolver`);
  revalidatePath(`/c/${contest.shortCode}`);
  if (nextShortCode && nextShortCode !== contest.shortCode) {
    revalidatePath(`/c/${nextShortCode}`);
  }
  revalidatePath("/icpc");
  const affectsScheduleOrListing =
    clean.promoteInBanner !== undefined ||
    nextStatus !== undefined ||
    startsAtChanged ||
    nextEndsAt !== undefined ||
    clean.participantMode !== undefined ||
    clean.registrationMode !== undefined ||
    clean.title !== undefined;
  if (affectsScheduleOrListing) {
    revalidatePath("/contests");
  }
  const affectsGlobalBanner =
    clean.promoteInBanner !== undefined ||
    (Boolean(contest.promoteInBanner) &&
      (nextStatus !== undefined ||
        startsAtChanged ||
        nextEndsAt !== undefined ||
        clean.participantMode !== undefined ||
        clean.registrationMode !== undefined ||
        clean.title !== undefined));
  if (affectsGlobalBanner) {
    revalidatePath("/", "layout");
  }

  const baseMsg =
    clean.shiftStartMinutes !== undefined
      ? `Contest start shifted by ${clean.shiftStartMinutes >= 0 ? "+" : ""}${Math.round(clean.shiftStartMinutes)} min (duration preserved).`
      : clean.extendMinutes !== undefined
        ? `Contest time ${clean.extendMinutes >= 0 ? "extended" : "shortened"} by ${Math.abs(Math.round(clean.extendMinutes))} min.`
        : clean.freezeMinutesBeforeEnd !== undefined || clean.scheduledFreezeAt !== undefined
          ? "Scoreboard freeze settings updated."
          : "Contest settings updated.";

  if (djSyncErrors.length > 0) {
    return {
      ok: false,
      error: `${baseMsg} Saved in Arena, but ${djSyncErrors.join("; ")}. Retry when DOMjudge is ready.`,
    };
  }
  return {
    ok: true,
    message: djSyncOkNotes.length > 0 ? `${baseMsg} ${djSyncOkNotes.join(" ")}` : baseMsg,
  };
}

export async function setJudgehostEnabledAction(
  slug: string,
  hostname: string,
  enabled: boolean,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  // Judgehosts are global infrastructure shared by all contests: require global icpc.manage.
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Global icpc.manage permission is required to control judgehosts." };
  }

  const cleanHost = hostname.trim();
  if (!cleanHost) return { ok: false, error: "Invalid judgehost hostname." };

  const dj = getDomjudgeClient();
  if (!dj) return { ok: false, error: "DOMjudge is not configured." };

  try {
    await dj.setJudgehostEnabled(cleanHost, enabled);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message: `Judgehost "${cleanHost}" ${enabled ? "enabled" : "disabled"}.`,
    };
  } catch (err) {
    console.error("[icpc] setJudgehostEnabledAction failed:", err);
    const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
    return {
      ok: false,
      error: `Failed to update judgehost "${cleanHost}" in DOMjudge${statusHint}.`,
    };
  }
}

export async function updateTeamAdjustmentAction(
  slug: string,
  teamId: string,
  patch: {
    penaltyAdjustmentMin?: number;
    isDisqualified?: boolean;
    category?: "official" | "unofficial" | "guest";
  },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(teamId)) return { ok: false, error: "Invalid team ID." };

  const safePenalty =
    patch.penaltyAdjustmentMin !== undefined
      ? Number.isFinite(patch.penaltyAdjustmentMin)
        ? Math.max(-600, Math.min(600, Math.round(patch.penaltyAdjustmentMin)))
        : null
      : undefined;
  if (safePenalty === null) {
    return { ok: false, error: "Penalty adjustment must be a number of minutes (-600 to +600)." };
  }
  const safeCategory =
    patch.category !== undefined
      ? patch.category === "unofficial" || patch.category === "guest"
        ? patch.category
        : "official"
      : undefined;

  const updated = await db.transaction(async (tx) => {
    const rows = await tx
      .update(icpcTeams)
      .set({
        ...(safePenalty !== undefined ? { penaltyAdjustmentMin: safePenalty } : {}),
        ...(patch.isDisqualified !== undefined ? { isDisqualified: Boolean(patch.isDisqualified) } : {}),
        ...(safeCategory !== undefined ? { category: safeCategory } : {}),
      })
      .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
      .returning({ id: icpcTeams.id, name: icpcTeams.name });
    if (rows.length > 0) {
      await logIcpcAudit(tx, {
        contestId: contest.id,
        actorUserId: user.id,
        actorName: user.name || user.email,
        action: "team_adjustment",
        targetType: "team",
        targetId: rows[0].id,
        summary: `Updated team "${rows[0].name}" (${[
          safePenalty !== undefined ? `penalty ${safePenalty >= 0 ? `+${safePenalty}` : safePenalty}m` : null,
          patch.isDisqualified !== undefined ? (patch.isDisqualified ? "DISQUALIFIED" : "REINSTATED") : null,
          safeCategory !== undefined ? `category=${safeCategory}` : null,
        ]
          .filter(Boolean)
          .join(", ")}).`,
        details: {
          teamName: rows[0].name,
          ...(safePenalty !== undefined ? { penaltyAdjustmentMin: safePenalty } : {}),
          ...(patch.isDisqualified !== undefined ? { isDisqualified: Boolean(patch.isDisqualified) } : {}),
          ...(safeCategory !== undefined ? { category: safeCategory } : {}),
        },
      });
    }
    return rows;
  });

  if (updated.length === 0) return { ok: false, error: "Team not found in this contest." };

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/resolver`);
  return { ok: true, message: `Updated adjustment for "${updated[0].name}".` };
}

export async function pinIcpcAnnouncementAction(
  slug: string,
  severity: "info" | "warning" | "urgent",
  text: string,
): Promise<ActionResult<{ announcements: IcpcAnnouncement[] }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const cleanText = String(text ?? "").trim().slice(0, 500);
  if (!cleanText) return { ok: false, error: "Announcement text cannot be empty." };
  const safeSeverity: "info" | "warning" | "urgent" =
    severity === "warning" || severity === "urgent" ? severity : "info";

  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ announcements: icpcContests.announcements })
      .from(icpcContests)
      .where(eq(icpcContests.id, contest.id))
      .for("update");
    const current = Array.isArray(row?.announcements) ? row.announcements : [];
    if (current.length >= 10) {
      return { ok: false as const, error: "Maximum 10 pinned announcements. Remove an old one first." };
    }
    const next: IcpcAnnouncement[] = [
      {
        id: crypto.randomUUID(),
        severity: safeSeverity,
        text: cleanText,
        createdAt: new Date().toISOString(),
      },
      ...current,
    ];
    await tx
      .update(icpcContests)
      .set({ announcements: next, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));
    return { ok: true as const, announcements: next };
  });

  if (!result.ok) return result;
  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  return { ok: true, message: "Announcement pinned.", data: { announcements: result.announcements } };
}

export async function removeIcpcAnnouncementAction(
  slug: string,
  announcementId: string,
): Promise<ActionResult<{ announcements: IcpcAnnouncement[] }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const targetId = String(announcementId ?? "").trim();
  if (!targetId) return { ok: false, error: "Invalid announcement ID." };

  const nextAnnouncements = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ announcements: icpcContests.announcements })
      .from(icpcContests)
      .where(eq(icpcContests.id, contest.id))
      .for("update");
    const current = Array.isArray(row?.announcements) ? row.announcements : [];
    const next = current.filter((a) => a.id !== targetId);
    await tx
      .update(icpcContests)
      .set({ announcements: next, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));
    return next;
  });

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  return { ok: true, message: "Announcement removed.", data: { announcements: nextAnnouncements } };
}

export async function setProjectorKeyAction(
  slug: string,
  mode: "rotate" | "revoke",
): Promise<ActionResult<{ projectorKey: string | null }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const nextKey = mode === "rotate" ? randomBytes(24).toString("base64url") : null;
  await db
    .update(icpcContests)
    .set({ projectorKey: nextKey, updatedAt: new Date() })
    .where(eq(icpcContests.id, contest.id));

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/scoreboard`);
  return {
    ok: true,
    message: nextKey ? "Private projector key generated." : "Private projector key revoked.",
    data: { projectorKey: nextKey },
  };
}

export async function updateIcpcExportPolicyAction(
  slug: string,
  input: {
    allowJudges: boolean;
    allowBalloonRunners: boolean;
    allowParticipantsAfterEnd: boolean;
    allowPublicAfterEnd: boolean;
    grantedUserEmails: string;
    defaultIncludeUnofficial: boolean;
    defaultIncludeGuests: boolean;
    defaultIncludeDisqualified: boolean;
  },
): Promise<ActionResult<{ policy: IcpcExportPolicy }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  if (!input || typeof input !== "object") {
    return { ok: false, error: "Invalid export policy payload." };
  }

  const policy: IcpcExportPolicy = {
    allowJudges: Boolean(input.allowJudges),
    allowBalloonRunners: Boolean(input.allowBalloonRunners),
    allowParticipantsAfterEnd: Boolean(input.allowParticipantsAfterEnd),
    allowPublicAfterEnd: Boolean(input.allowPublicAfterEnd),
    grantedUserEmails: normalizeEmailList(input.grantedUserEmails),
    defaultIncludeUnofficial: Boolean(input.defaultIncludeUnofficial),
    defaultIncludeGuests: Boolean(input.defaultIncludeGuests),
    defaultIncludeDisqualified: Boolean(input.defaultIncludeDisqualified),
  };

  await saveIcpcExportPolicy(contest.id, policy);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: "Export permissions and defaults saved.",
    data: { policy },
  };
}

// ---------------------------------------------------------------------------
// Problems & Easy Mid-Contest Tweaks (ZIP uploads use /api/icpc/[slug]/problems/upload)
// ---------------------------------------------------------------------------

export async function tweakIcpcProblemAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const problemId = String(formData.get("problemId") ?? "");
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const title = String(formData.get("title") ?? problem.title).trim().replace(/[\r\n]+/g, " ") || problem.title;
  const rawColor = String(formData.get("balloonColor") ?? problem.balloonColor).trim();
  const balloonColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : problem.balloonColor;
  const balloonLabel = String(formData.get("balloonLabel") ?? problem.balloonLabel).trim().slice(0, 40) || problem.balloonLabel;
  const timeLimitMs = Math.max(100, Number.parseInt(String(formData.get("timeLimitMs") ?? problem.timeLimitMs), 10) || problem.timeLimitMs);
  const memoryLimitMb = Math.max(16, Number.parseInt(String(formData.get("memoryLimitMb") ?? problem.memoryLimitMb), 10) || problem.memoryLimitMb);

  const pdfFile = formData.get("statementPdf");
  if (pdfFile instanceof File && pdfFile.size > MAX_PDF_BYTES) {
    return { ok: false, error: "PDF statement exceeds the 20 MB limit." };
  }
  const newPdfBytes = pdfFile instanceof File && pdfFile.size > 0 ? new Uint8Array(await pdfFile.arrayBuffer()) : undefined;

  const testName = String(formData.get("testName") ?? "").trim();
  const testBucket = formData.get("testBucket") === "secret" ? "secret" : "sample";
  const testInput = String(formData.get("testInput") ?? "");
  const testOutput = String(formData.get("testOutput") ?? "");

  try {
    let nextSamples = problem.samples;
    let nextStatementVersion = problem.statementVersion;
    let nextStatementPath = problem.statementPath;
    let nextDomjudgeProblemId = problem.domjudgeProblemId;

    const cachedZip = await readProblemZip(contest.id, problem.id);
    if (cachedZip) {
      const patched = patchCdpZip(cachedZip, {
        title,
        timeLimitMs,
        memoryLimitMb,
        balloonColor,
        shortName: problem.letter,
        statementPdf: newPdfBytes,
        ...(testName ? { upsertTest: { bucket: testBucket, name: testName, input: testInput, output: testOutput } } : {}),
      });
      nextSamples = patched.samples;

      // Upload to DOMjudge BEFORE mutating local disk/DB so a DOMjudge rejection leaves state consistent.
      const dj = getDomjudgeClient();
      const effectiveDjId = effectiveDomjudgeContestId(contest);
      if (dj && effectiveDjId) {
        const externalId = domjudgeProblemExternalId(
          effectiveDjId,
          problem.letter,
          problem.domjudgeProblemId,
        );
        const uploaded = await dj.uploadProblemZip(effectiveDjId, patched.cdpZip, {
          problemId: problem.domjudgeProblemId ?? undefined,
          filename: `${externalId}.zip`,
        });
        if (uploaded.problem_id) nextDomjudgeProblemId = uploaded.problem_id;
      }

      const saved = await saveProblemPackageFiles(contest.id, problem.id, {
        cdpZip: patched.cdpZip,
        statementPdf: newPdfBytes ?? null,
      });
      if (newPdfBytes && saved.statementPath) {
        nextStatementVersion += 1;
        nextStatementPath = saved.statementPath;
      }
    } else {
      if (newPdfBytes) {
        const saved = await saveProblemPackageFiles(contest.id, problem.id, { statementPdf: newPdfBytes });
        if (saved.statementPath) {
          nextStatementVersion += 1;
          nextStatementPath = saved.statementPath;
        }
      }
      if (testName && testBucket === "sample") {
        const filtered = problem.samples.filter((s) => s.name !== testName);
        nextSamples = [...filtered, { name: testName, input: testInput, output: testOutput }].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      }
    }

    await db
      .update(icpcProblems)
      .set({
        title,
        domjudgeProblemId: nextDomjudgeProblemId,
        balloonColor,
        balloonLabel,
        timeLimitMs,
        memoryLimitMb,
        samples: nextSamples,
        statementVersion: nextStatementVersion,
        statementPath: nextStatementPath,
        updatedAt: new Date(),
      })
      .where(eq(icpcProblems.id, problem.id));

    invalidateIcpcCache();
    invalidateContestScoreboardCache(contest.id);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}`);
    revalidatePath(`/icpc/${slug}/scoreboard`);
    revalidatePath(`/icpc/${slug}/balloons`);
    return { ok: true, message: `Updated Problem ${problem.letter}.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to apply problem tweaks." };
  }
}

export async function updateIcpcProblemBalloonAction(
  slug: string,
  problemId: string,
  rawColor: string,
  rawLabel?: string,
): Promise<ActionResult<{ balloonColor: string; balloonLabel: string }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const normalizedHex = rawColor.trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(normalizedHex)) {
    return { ok: false, error: "Color must be a 6-digit hex code like #EF4444." };
  }

  const [problem] = await db
    .select({
      id: icpcProblems.id,
      letter: icpcProblems.letter,
      balloonLabel: icpcProblems.balloonLabel,
    })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const cleanedLabel =
    typeof rawLabel === "string"
      ? rawLabel.trim().replace(/[\r\n]+/g, " ").slice(0, 40)
      : "";
  const balloonLabel = cleanedLabel || problem.balloonLabel;

  await db
    .update(icpcProblems)
    .set({
      balloonColor: normalizedHex,
      balloonLabel,
      updatedAt: new Date(),
    })
    .where(eq(icpcProblems.id, problem.id));

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  invalidateBalloonQueueCache(contest.id, { eventType: "updated" });
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/balloons`);
  revalidatePath(`/icpc/${slug}/print`);
  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/resolver`);
  return {
    ok: true,
    message: `Updated Problem ${problem.letter} color to ${balloonLabel} (${normalizedHex}).`,
    data: { balloonColor: normalizedHex, balloonLabel },
  };
}

export async function bulkUpdateIcpcProblemBalloonsAction(
  slug: string,
  items: ReadonlyArray<{ problemId: string; balloonColor: string; balloonLabel: string }>,
): Promise<ActionResult<{ updatedCount: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "No balloon updates provided." };
  }
  if (items.length > 64) {
    return { ok: false, error: "Too many problems in one batch (max 64)." };
  }

  const deduped = new Map<string, { problemId: string; balloonColor: string; balloonLabel: string }>();
  for (const item of items) {
    if (!item || typeof item.problemId !== "string" || !UUID_RE.test(item.problemId)) {
      return { ok: false, error: "Invalid problem ID in batch." };
    }
    const hex = typeof item.balloonColor === "string" ? normalizeBalloonHex(item.balloonColor) : "";
    if (!VALID_BALLOON_HEX_RE.test(hex)) {
      return {
        ok: false,
        error: `Invalid hex color "${hex.slice(0, 24)}" — use 6-digit hex like #EF4444.`,
      };
    }
    const label =
      typeof item.balloonLabel === "string"
        ? item.balloonLabel.trim().replace(/[\r\n]+/g, " ").slice(0, 40)
        : "";
    if (!label) {
      return { ok: false, error: "Every balloon must have a non-empty color name." };
    }
    deduped.set(item.problemId, { problemId: item.problemId, balloonColor: hex, balloonLabel: label });
  }
  // Sort deterministically by problemId so concurrent admin saves acquire row locks in the same order.
  const normalized = Array.from(deduped.values()).sort((a, b) =>
    a.problemId.localeCompare(b.problemId),
  );

  const now = new Date();
  let updatedCount = 0;
  await db.transaction(async (tx) => {
    for (const item of normalized) {
      const updated = await tx
        .update(icpcProblems)
        .set({
          balloonColor: item.balloonColor,
          balloonLabel: item.balloonLabel,
          updatedAt: now,
        })
        .where(and(eq(icpcProblems.id, item.problemId), eq(icpcProblems.contestId, contest.id)))
        .returning({ id: icpcProblems.id });
      if (updated.length > 0) updatedCount += 1;
    }
  });

  if (updatedCount === 0) {
    return { ok: false, error: "No matching problems found in this contest." };
  }

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  invalidateBalloonQueueCache(contest.id, { eventType: "updated" });
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/balloons`);
  revalidatePath(`/icpc/${slug}/print`);
  revalidatePath(`/icpc/${slug}/seat-map`);
  revalidatePath(`/icpc/${slug}/resolver`);
  return {
    ok: true,
    message: `Saved balloon colors & names for ${updatedCount} problem${updatedCount === 1 ? "" : "s"}.`,
    data: { updatedCount },
  };
}

function judgingModeLabel(mode: IcpcJudgingMode): string {
  if (mode === "manual") return "Manual Only";
  if (mode === "auto_manual") return "Auto + Manual Review";
  return "Autojudge";
}

function formatLiveSwitchStats(stats: {
  publishedImmediately: number;
  queuedForAuto: number;
  preservedManualLocked: number;
}): string {
  const parts: string[] = [];
  if (stats.publishedImmediately > 0) parts.push(`${stats.publishedImmediately} published immediately`);
  if (stats.queuedForAuto > 0) parts.push(`${stats.queuedForAuto} queued for auto-judge`);
  if (stats.preservedManualLocked > 0) parts.push(`${stats.preservedManualLocked} manual verdicts preserved`);
  return parts.length > 0 ? ` (${parts.join(", ")}).` : ".";
}

export async function setIcpcProblemJudgingModeAction(
  slug: string,
  problemId: string,
  judgingMode: IcpcJudgingMode,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canEditProblems, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.problems.edit", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canEditProblems && !canManage) {
    return { ok: false, error: "You need icpc.problems.edit or icpc.manage permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };
  if (judgingMode !== "auto" && judgingMode !== "auto_manual" && judgingMode !== "manual") {
    return { ok: false, error: "Invalid judging mode." };
  }

  const [problem] = await db
    .select({ id: icpcProblems.id, letter: icpcProblems.letter, judgingMode: icpcProblems.judgingMode })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const stats = await switchJudgingModeLive({
    contestId: contest.id,
    problemId: problem.id,
    nextMode: judgingMode,
  });

  const actorName = user.name?.trim() || user.email || "Admin";
  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName,
    action: "contest_status",
    targetType: "contest",
    targetId: contest.id,
    summary: `Problem ${problem.letter} judging mode set to ${judgingModeLabel(judgingMode)}.`,
    details: { problemId: problem.id, letter: problem.letter, judgingMode, ...stats },
  });

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/balloons`);
  return {
    ok: true,
    message: `Problem ${problem.letter} set to ${judgingModeLabel(judgingMode)}${formatLiveSwitchStats(stats)}`,
  };
}

export async function setIcpcProblemCanonicalOrderAction(
  slug: string,
  problemId: string,
  canonicalOnly: boolean,
): Promise<ActionResult<{ problemId: string; canonicalCaseOrder: boolean }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canEditProblems, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.problems.edit", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canEditProblems && !canManage) {
    return { ok: false, error: "You need icpc.problems.edit or icpc.manage permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const [problem] = await db
    .select({ id: icpcProblems.id, letter: icpcProblems.letter })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const enabled = Boolean(canonicalOnly);
  const { setProblemCanonicalCaseOrder } = await import("@/lib/icpc-worker-scheduler");
  await setProblemCanonicalCaseOrder(contest.id, problem.id, enabled);

  const actorName = user.name?.trim() || user.email || "Admin";
  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName,
    action: "contest_status",
    targetType: "contest",
    targetId: contest.id,
    summary: `Problem ${problem.letter} testcase order set to ${enabled ? "strict canonical" : "Smith's Rule fast fail"}.`,
    details: { problemId: problem.id, letter: problem.letter, canonicalCaseOrder: enabled },
  });

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: enabled
      ? `Problem ${problem.letter}: Canonical testcase order enabled (runs tests in numbered order).`
      : `Problem ${problem.letter}: Fast testcase order enabled (runs highest-failure tests first).`,
    data: { problemId: problem.id, canonicalCaseOrder: enabled },
  };
}

export async function setAllIcpcProblemsJudgingModeAction(
  slug: string,
  judgingMode: IcpcJudgingMode,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canEditProblems, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.problems.edit", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canEditProblems && !canManage) {
    return { ok: false, error: "You need icpc.problems.edit or icpc.manage permission." };
  }
  if (judgingMode !== "auto" && judgingMode !== "auto_manual" && judgingMode !== "manual") {
    return { ok: false, error: "Invalid judging mode." };
  }

  const stats = await switchJudgingModeLive({
    contestId: contest.id,
    nextMode: judgingMode,
    applyToAllProblems: true,
  });

  const actorName = user.name?.trim() || user.email || "Admin";
  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName,
    action: "contest_status",
    targetType: "contest",
    targetId: contest.id,
    summary: `All problems set to ${judgingModeLabel(judgingMode)} (contest default updated).`,
    details: { judgingMode, appliedToAllProblems: true, ...stats },
  });

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/balloons`);
  return {
    ok: true,
    message: `All problems set to ${judgingModeLabel(judgingMode)}${formatLiveSwitchStats(stats)}`,
  };
}

export async function setIcpcContestJudgeBackendAction(
  slug: string,
  judgeBackend: IcpcJudgeBackend,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "You need icpc.manage permission." };
  }
  if (judgeBackend !== "domjudge" && judgeBackend !== "native" && judgeBackend !== "shadow") {
    return { ok: false, error: "Invalid judge engine." };
  }

  await switchContestJudgeBackend({ contestId: contest.id, judgeBackend });
  const actorName = user.name?.trim() || user.email || "Admin";
  const label =
    judgeBackend === "native" ? "Native PXL Judge" : judgeBackend === "shadow" ? "Shadow Mode (Native + DOMjudge)" : "DOMjudge";
  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName,
    action: "contest_status",
    targetType: "contest",
    targetId: contest.id,
    summary: `Contest judge engine switched to ${label}.`,
    details: { judgeBackend },
  });

  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  return { ok: true, message: `Judge engine switched to ${label}.` };
}

export async function reindexIcpcContestCasAction(
  slug: string,
): Promise<
  ActionResult<{
    indexed: number;
    unchanged: number;
    skipped: number;
    totalIndexed: number;
    snapshotHash: string | null;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const [canEditProblems, canManage] = await Promise.all([
    hasIcpcPermission(user, "icpc.problems.edit", contest.id),
    hasIcpcPermission(user, "icpc.manage", contest.id),
  ]);
  if (!canEditProblems && !canManage) {
    return { ok: false, error: "You need icpc.problems.edit or icpc.manage permission." };
  }

  const res = await reindexContestPackagesToCas(contest.id, user.id);
  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  const msg =
    res.indexed > 0
      ? `Synced ${res.indexed} updated package${res.indexed === 1 ? "" : "s"} (${res.totalIndexed} total synced${res.skipped > 0 ? `, ${res.skipped} skipped` : ""}).`
      : res.unchanged > 0
        ? `All ${res.totalIndexed} problem package${res.totalIndexed === 1 ? "" : "s"} already up to date.`
        : "No local problem ZIP packages found to sync yet.";
  return { ok: true, data: res, message: msg };
}

export async function previewTimeLimitImpactAction(
  slug: string,
  problemId: string,
  proposedTimeLimitMs: number,
): Promise<
  ActionResult<{
    teamImpact: TimeLimitImpactReport | null;
    modelCheck: ReturnType<typeof evaluateModelSolutions>;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };
  if (!Number.isFinite(proposedTimeLimitMs) || proposedTimeLimitMs < 100) {
    return { ok: false, error: "Time limit must be at least 100 ms." };
  }

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found." };

  const solutions = await db
    .select()
    .from(icpcProblemSolutions)
    .where(eq(icpcProblemSolutions.problemId, problem.id));

  const modelCheck = evaluateModelSolutions(
    solutions.map((s) => ({
      id: s.id,
      name: s.name,
      expectedVerdict: s.expectedVerdict,
      actualVerdict: s.lastVerdict,
      maxRunTimeMs: s.lastMaxRuntimeMs,
    })),
    proposedTimeLimitMs,
  );

  let teamImpact: TimeLimitImpactReport | null = null;
  const { isNativeBackedContest } = await import("@/lib/icpc-native-judge");
  if (isNativeBackedContest(contest.judgeBackend)) {
    try {
      const nativeSubs = await db
        .select({
          id: icpcSubmissions.id,
          teamId: icpcSubmissions.teamId,
          effectiveVerdict: icpcSubmissions.effectiveVerdict,
          maxRunTimeMs: icpcSubmissions.maxRunTimeMs,
        })
        .from(icpcSubmissions)
        .where(
          and(
            eq(icpcSubmissions.contestId, contest.id),
            eq(icpcSubmissions.problemId, problem.id),
          ),
        )
        .limit(2000);
      const relevant = nativeSubs
        .filter((s) => s.effectiveVerdict !== "PENDING")
        .map((s) => ({
          submissionId: s.id,
          teamId: s.teamId ?? undefined,
          judgementTypeId: s.effectiveVerdict,
          maxRunTimeSec: s.maxRunTimeMs !== null ? s.maxRunTimeMs / 1000 : null,
          valid: true,
        }));
      if (relevant.length > 0) {
        teamImpact = analyzeTimeLimitImpact(relevant, proposedTimeLimitMs / 1000, {
          oldTimeLimitSec: problem.timeLimitMs / 1000,
        });
      }
    } catch {
      teamImpact = null;
    }
  } else {
    const dj = getDomjudgeClient();
    const effectiveDjId = effectiveDomjudgeContestId(contest);
    if (dj && effectiveDjId && problem.domjudgeProblemId) {
      try {
        const [subs, judgements] = await Promise.all([
          dj.listSubmissions(effectiveDjId),
          dj.listJudgements(effectiveDjId),
        ]);
        const probSubIds = new Set(subs.filter((s) => s.problem_id === problem.domjudgeProblemId).map((s) => s.id));
        const teamBySub = new Map(subs.map((s) => [s.id, s.team_id]));
        const latestBySub = latestJudgementsBySubmission(judgements);
        const relevant = Array.from(probSubIds)
          .map((subId) => {
            const j = latestBySub.get(subId);
            if (!j) return null;
            return {
              submissionId: subId,
              teamId: teamBySub.get(subId),
              judgementTypeId: j.verdict,
              maxRunTimeSec: j.maxRunTimeMs !== null ? j.maxRunTimeMs / 1000 : null,
              valid: true,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        teamImpact = analyzeTimeLimitImpact(relevant, proposedTimeLimitMs / 1000, {
          oldTimeLimitSec: problem.timeLimitMs / 1000,
        });
      } catch {
        teamImpact = null;
      }
    }
  }

  return { ok: true, data: { teamImpact, modelCheck } };
}

export async function saveModelSolutionAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const problemId = String(formData.get("problemId") ?? "");
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  // Verify problem belongs to this contest (prevents cross-contest IDOR).
  const [problem] = await db
    .select({ id: icpcProblems.id })
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found in this contest." };

  const name = String(formData.get("name") ?? "").trim();
  const rawLang = String(formData.get("language") ?? "cpp").trim();
  const rawVerdict = String(formData.get("expectedVerdict") ?? "AC").trim();
  const sourceCode = String(formData.get("sourceCode") ?? "");

  if (!ALLOWED_LANGUAGES.has(rawLang as "cpp" | "java" | "python")) {
    return { ok: false, error: "Invalid language." };
  }
  if (!ALLOWED_VERDICTS.has(rawVerdict as "AC" | "TLE" | "WA" | "MLE" | "RTE")) {
    return { ok: false, error: "Invalid expected verdict." };
  }
  if (!name || !sourceCode.trim()) {
    return { ok: false, error: "Solution name and source code are required." };
  }

  await db.insert(icpcProblemSolutions).values({
    problemId: problem.id,
    name,
    language: rawLang as "cpp" | "java" | "python",
    expectedVerdict: rawVerdict as "AC" | "TLE" | "WA" | "MLE" | "RTE",
    sourceCode,
    createdBy: user.id,
  });

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return { ok: true, message: `Added model solution ${name} (${rawVerdict}).` };
}

export async function deleteIcpcProblemAction(slug: string, problemId: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found in this contest." };

  const dj = getDomjudgeClient();
  const effectiveDjId = effectiveDomjudgeContestId(contest);
  if (dj && effectiveDjId && problem.domjudgeProblemId) {
    try {
      await dj.unlinkProblem(effectiveDjId, problem.domjudgeProblemId);
    } catch (err) {
      if (!(err instanceof DomjudgeApiError && err.status === 404)) {
        console.error("[icpc] unlinkProblem failed:", err);
        const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
        return {
          ok: false,
          error: `DOMjudge refused to unlink problem${statusHint}.`,
        };
      }
    }
  }

  await db
    .delete(icpcProblems)
    .where(and(eq(icpcProblems.id, problem.id), eq(icpcProblems.contestId, contest.id)));
  await deleteProblemStorageDir(contest.id, problem.id);

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/balloons`);
  revalidatePath(`/icpc/${slug}/judge`);
  return { ok: true, message: `Removed Problem ${problem.letter} (${problem.title}).` };
}

export async function resyncIcpcProblemAction(slug: string, problemId: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not configured or contest is not linked." };
  }

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found in this contest." };

  const cachedZip = await readProblemZip(contest.id, problem.id);
  if (!cachedZip) {
    return { ok: false, error: "No cached problem ZIP found on disk. Re-upload or re-pull from Polygon." };
  }

  try {
    const externalId = domjudgeProblemExternalId(
      contest.domjudgeContestId,
      problem.letter,
      problem.domjudgeProblemId,
    );
    const uploaded = await dj.uploadProblemZip(contest.domjudgeContestId, cachedZip, {
      problemId: problem.domjudgeProblemId ?? undefined,
      filename: `${externalId}.zip`,
    });
    const nextDjId = uploaded.problem_id || problem.domjudgeProblemId;
    await db
      .update(icpcProblems)
      .set({ domjudgeProblemId: nextDjId, updatedAt: new Date() })
      .where(eq(icpcProblems.id, problem.id));

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}`);
    return { ok: true, message: `Re-synced Problem ${problem.letter} to DOMjudge (ID: ${nextDjId ?? "linked"}).` };
  } catch (err) {
    console.error("[icpc] resyncIcpcProblemAction failed:", err);
    const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
    return { ok: false, error: `Failed to sync problem to DOMjudge${statusHint}.` };
  }
}

/**
 * Batch-sync all unsynced problems in a contest to DOMjudge from their cached CDP ZIPs in one click.
 */
export async function resyncAllUnsyncedProblemsAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not configured or contest is not linked yet." };
  }

  const problems = await db
    .select()
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contest.id))
    .orderBy(asc(icpcProblems.letter));

  const unsynced = problems.filter((p) => !p.domjudgeProblemId);
  if (unsynced.length === 0) {
    return { ok: true, message: "All problems are already synced to DOMjudge." };
  }

  let synced = 0;
  const failures: string[] = [];

  for (const problem of unsynced) {
    const cachedZip = await readProblemZip(contest.id, problem.id);
    if (!cachedZip) {
      failures.push(`${problem.letter} (no cached ZIP — re-upload or re-pull)`);
      continue;
    }
    try {
      const externalId = domjudgeProblemExternalId(
        contest.domjudgeContestId,
        problem.letter,
        problem.domjudgeProblemId,
      );
      const uploaded = await dj.uploadProblemZip(contest.domjudgeContestId, cachedZip, {
        problemId: problem.domjudgeProblemId ?? undefined,
        filename: `${externalId}.zip`,
      });
      const nextDjId = uploaded.problem_id || problem.domjudgeProblemId;
      if (!nextDjId) {
        failures.push(`${problem.letter} (no DOMjudge problem ID returned)`);
        continue;
      }
      await db
        .update(icpcProblems)
        .set({ domjudgeProblemId: nextDjId, updatedAt: new Date() })
        .where(eq(icpcProblems.id, problem.id));
      synced++;
    } catch (err) {
      console.error(`[icpc] resyncAllUnsyncedProblemsAction failed for ${problem.letter}:`, err);
      const statusHint = err instanceof DomjudgeApiError ? ` (HTTP ${err.status})` : "";
      failures.push(`${problem.letter}${statusHint}`);
    }
  }

  invalidateIcpcCache();
  invalidateContestDomjudgeCaches(contest.domjudgeContestId);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);

  if (failures.length > 0 && synced === 0) {
    return { ok: false, error: `Failed to sync problems: ${failures.join(", ")}.` };
  }
  if (failures.length > 0) {
    return {
      ok: true,
      message: `Synced ${synced}/${unsynced.length} problem(s) to DOMjudge. Failed: ${failures.join(", ")}.`,
    };
  }
  return {
    ok: true,
    message: `Synced all ${synced} problem${synced === 1 ? "" : "s"} to DOMjudge!`,
  };
}

const MODEL_LANG_MAP: Record<"cpp" | "java" | "python", { domjudgeLang: string; ext: string }> = {
  cpp: { domjudgeLang: "cpp", ext: "cpp" },
  java: { domjudgeLang: "java", ext: "java" },
  python: { domjudgeLang: "python3", ext: "py" },
};

function modelSolutionFilename(name: string, language: "cpp" | "java" | "python", sourceCode: string): string {
  const ext = MODEL_LANG_MAP[language]?.ext ?? "cpp";
  if (language === "java") {
    const m = sourceCode.match(/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (m?.[1]) return `${m[1]}.java`;
    return "Main.java";
  }
  const baseName = name.replace(/^.+[/\\]/, "").replace(/[^a-zA-Z0-9._-]+/g, "_") || "solution";
  return baseName.endsWith(`.${ext}`) ? baseName : `${baseName}.${ext}`;
}

type ModelSolutionRunItem = {
  sol: typeof icpcProblemSolutions.$inferSelect;
  problemLetter: string;
  domjudgeProblemId: string;
};

async function executeModelSolutionsBatch(opts: {
  slug: string;
  dj: NonNullable<ReturnType<typeof getDomjudgeClient>>;
  djContestId: string;
  items: ModelSolutionRunItem[];
  heading: string;
  pollCapMs: number;
  unsyncedLetters?: string[];
}): Promise<ActionResult> {
  const { slug, dj, djContestId, items, heading, pollCapMs, unsyncedLetters = [] } = opts;

  let juryTeamId: string;
  try {
    juryTeamId = await resolveOrCreateJuryTeamId(dj, djContestId);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not resolve hidden jury team in DOMjudge.",
    };
  }

  // Clear stale cached verdicts before submitting fresh verification runs.
  await db
    .update(icpcProblemSolutions)
    .set({ lastVerdict: null, lastMaxRuntimeMs: null })
    .where(inArray(icpcProblemSolutions.id, items.map((r) => r.sol.id)));

  // Submit in bounded chunks of 6 to avoid flooding DOMjudge with unbounded concurrent POSTs.
  const submitted: Array<{ item: ModelSolutionRunItem; submissionId: string }> = [];
  const submitErrors: string[] = [];
  const CHUNK_SIZE = 6;
  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    const chunk = items.slice(start, start + CHUNK_SIZE);
    const results = await Promise.allSettled(
      chunk.map(async (item) => {
        const langInfo = MODEL_LANG_MAP[item.sol.language] ?? MODEL_LANG_MAP.cpp;
        const filename = modelSolutionFilename(item.sol.name, item.sol.language, item.sol.sourceCode);
        const sub = await dj.submitSolution(djContestId, {
          problemId: item.domjudgeProblemId,
          languageId: langInfo.domjudgeLang,
          code: item.sol.sourceCode,
          filename,
          teamId: juryTeamId,
        });
        return { item, submissionId: sub.id };
      }),
    );
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (r.status === "fulfilled") {
        submitted.push(r.value);
      } else {
        const statusHint = r.reason instanceof DomjudgeApiError ? `HTTP ${r.reason.status}` : "rejected";
        submitErrors.push(`${chunk[i].problemLetter}/${chunk[i].sol.name} (${statusHint})`);
      }
    }
  }

  if (submitted.length === 0) {
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return { ok: false, error: `DOMjudge rejected all model solutions (${submitErrors.join(", ")}).` };
  }

  // Poll until all submitted solutions finish judging (1 bulk call when > 3 pending, else per-sub).
  const pendingIds = new Set(submitted.map((x) => x.submissionId));
  const resolvedBySub = new Map<string, { verdict: string; maxRunTimeMs: number | null }>();
  const deadlineMs = Date.now() + pollCapMs;

  while (pendingIds.size > 0 && Date.now() < deadlineMs) {
    await new Promise((r) => setTimeout(r, 1200));
    if (pendingIds.size > 3) {
      try {
        const allJudgements = await dj.listJudgements(djContestId);
        const latestBySub = latestJudgementsBySubmission(allJudgements);
        for (const sid of Array.from(pendingIds)) {
          const latest = latestBySub.get(sid);
          if (latest && latest.verdict !== "PENDING") {
            resolvedBySub.set(sid, { verdict: latest.verdict, maxRunTimeMs: latest.maxRunTimeMs });
            pendingIds.delete(sid);
          }
        }
      } catch {
        // Retry on next tick until deadline
      }
    } else {
      const batch = Array.from(pendingIds);
      const results = await Promise.allSettled(
        batch.map((sid) => dj.listJudgementsForSubmission(djContestId, sid)),
      );
      for (let i = 0; i < batch.length; i++) {
        const r = results[i];
        if (r.status !== "fulfilled") continue;
        const latest = latestJudgementsBySubmission(r.value).get(batch[i]);
        if (latest && latest.verdict !== "PENDING") {
          resolvedBySub.set(batch[i], { verdict: latest.verdict, maxRunTimeMs: latest.maxRunTimeMs });
          pendingIds.delete(batch[i]);
        }
      }
    }
  }

  let matched = 0;
  let mismatched = 0;
  let stillPending = 0;
  const dbUpdates: Array<Promise<unknown>> = [];

  for (const { item, submissionId } of submitted) {
    const j = resolvedBySub.get(submissionId);
    if (j) {
      dbUpdates.push(
        db
          .update(icpcProblemSolutions)
          .set({ lastVerdict: j.verdict, lastMaxRuntimeMs: j.maxRunTimeMs })
          .where(eq(icpcProblemSolutions.id, item.sol.id)),
      );
      if (j.verdict === item.sol.expectedVerdict) matched++;
      else mismatched++;
    } else {
      stillPending++;
    }
  }
  if (dbUpdates.length > 0) await Promise.all(dbUpdates);

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  const parts = [heading.replace("{count}", String(submitted.length))];
  if (matched > 0) parts.push(`${matched} matched`);
  if (mismatched > 0) parts.push(`${mismatched} MISMATCHED`);
  if (stillPending > 0) parts.push(`${stillPending} still judging (re-run in a moment)`);
  if (unsyncedLetters.length > 0) parts.push(`skipped unsynced ${unsyncedLetters.join(", ")}`);
  if (submitErrors.length > 0) parts.push(`${submitErrors.length} failed to submit`);
  const summary = parts.join(" · ");

  if (mismatched === 0 && stillPending === 0 && submitErrors.length === 0 && unsyncedLetters.length === 0) {
    return { ok: true, message: summary };
  }
  return { ok: false, error: summary };
}

export async function runModelSolutionsAction(slug: string, problemId: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }
  if (!UUID_RE.test(problemId)) return { ok: false, error: "Invalid problem ID." };

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not configured or contest is not linked." };
  }

  const [problem] = await db
    .select()
    .from(icpcProblems)
    .where(and(eq(icpcProblems.id, problemId), eq(icpcProblems.contestId, contest.id)))
    .limit(1);
  if (!problem) return { ok: false, error: "Problem not found in this contest." };
  if (!problem.domjudgeProblemId) {
    return { ok: false, error: `Problem ${problem.letter} is not synced to DOMjudge yet. Click Re-Sync first.` };
  }

  const solutions = await db
    .select()
    .from(icpcProblemSolutions)
    .where(eq(icpcProblemSolutions.problemId, problem.id));
  if (solutions.length === 0) {
    return { ok: false, error: "No model solutions saved for this problem yet." };
  }

  return executeModelSolutionsBatch({
    slug,
    dj,
    djContestId: contest.domjudgeContestId,
    items: solutions.map((sol) => ({
      sol,
      problemLetter: problem.letter,
      domjudgeProblemId: problem.domjudgeProblemId!,
    })),
    heading: `Submitted {count} model solution(s) for Problem ${problem.letter}:`,
    pollCapMs: 12_000,
  });
}

/**
 * Submit and verify all attached model solutions across all DOMjudge-synced problems in a contest
 * in a single click (under the hidden jury team).
 */
export async function runAllModelSolutionsAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const dj = getDomjudgeClient();
  if (!dj || !contest.domjudgeContestId) {
    return { ok: false, error: "DOMjudge is not configured or contest is not linked." };
  }

  const problems = await db
    .select()
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contest.id));
  if (problems.length === 0) {
    return { ok: false, error: "No problems imported for this contest yet." };
  }

  const problemById = new Map(problems.map((p) => [p.id, p]));
  const allSolutions = await db
    .select()
    .from(icpcProblemSolutions)
    .where(inArray(icpcProblemSolutions.problemId, problems.map((p) => p.id)));
  if (allSolutions.length === 0) {
    return { ok: false, error: "No model solutions attached to any problem yet." };
  }

  const unsyncedLetters = new Set<string>();
  const items: ModelSolutionRunItem[] = [];
  const runnableProblemIds = new Set<string>();
  for (const sol of allSolutions) {
    const p = problemById.get(sol.problemId);
    if (!p) continue;
    if (!p.domjudgeProblemId) {
      unsyncedLetters.add(p.letter);
      continue;
    }
    runnableProblemIds.add(p.id);
    items.push({ sol, problemLetter: p.letter, domjudgeProblemId: p.domjudgeProblemId });
  }

  if (items.length === 0) {
    const list = Array.from(unsyncedLetters).sort().join(", ");
    return {
      ok: false,
      error: `None of the problems with model solutions (${list}) are synced to DOMjudge yet. Sync them first.`,
    };
  }

  return executeModelSolutionsBatch({
    slug,
    dj,
    djContestId: contest.domjudgeContestId,
    items,
    heading: `Submitted {count} model solution(s) across ${runnableProblemIds.size} problem(s):`,
    pollCapMs: 20_000,
    unsyncedLetters: Array.from(unsyncedLetters).sort(),
  });
}

// ---------------------------------------------------------------------------
// Team Automation: Forms Import, CSV/Bulk Generate, Walk-In & DOMjudge Sync
// ---------------------------------------------------------------------------

async function resolveDefaultDomjudgeGroupIds(
  dj: NonNullable<ReturnType<typeof getDomjudgeClient>>,
  djContestId: string,
): Promise<string[] | undefined> {
  try {
    const groups = await dj.listGroups(djContestId);
    const participants =
      groups.find((g) => /participant/i.test(g.name) && !g.hidden) ??
      groups.find((g) => !g.hidden) ??
      groups[0];
    return participants ? [participants.id] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 1-click creation of a pre-mapped Arena Form (Solo, Team, or Mixed) linked to this contest.
 */
export async function createAndLinkIcpcRegistrationFormAction(
  slug: string,
): Promise<ActionResult<{ formId: string; formSlug: string; formTitle: string }>> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const policy = await policyForUser(user);
  if (!policy.can("forms.manage")) {
    return { ok: false, error: "You need forms.manage permission to create registration forms." };
  }
  const effectiveStatus = resolveIcpcContestStatus(contest.status, contest.startsAt, contest.endsAt);
  if (effectiveStatus === "ended" || effectiveStatus === "archived") {
    return { ok: false, error: "Cannot create a registration form for an ended or archived contest." };
  }

  try {
    const created = await createLinkedIcpcRegistrationForm({
      contestId: contest.id,
      contestSlug: contest.slug,
      contestTitle: contest.title,
      startsAt: contest.startsAt,
      participantMode: normalizeParticipantMode(contest.participantMode),
      actorUserId: user.id,
    });
    revalidatePath("/", "layout");
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}`);
    revalidatePath("/icpc");
    revalidatePath("/contests");
    revalidatePath("/forms");
    return {
      ok: true,
      message: `Created & linked "${created.formTitle}" — responses will auto-sync into the contest roster.`,
      data: created,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create registration form." };
  }
}

/**
 * Link or unlink an existing Arena Form to an ICPC contest without manual field mapping.
 */
export async function linkIcpcRegistrationFormAction(
  slug: string,
  formId: string | null,
): Promise<ActionResult> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  let nextFormId: string | null = null;
  let linkedTitle: string | null = null;
  if (formId !== null && formId.trim() !== "") {
    const effectiveStatus = resolveIcpcContestStatus(contest.status, contest.startsAt, contest.endsAt);
    if (effectiveStatus === "ended" || effectiveStatus === "archived") {
      return { ok: false, error: "Cannot link a registration form to an ended or archived contest." };
    }
    const policy = await policyForUser(user);
    if (!policy.can("forms.manage")) {
      return { ok: false, error: "You need forms.manage permission to link an Arena form." };
    }
    const cleanId = formId.trim();
    if (!UUID_RE.test(cleanId)) return { ok: false, error: "Invalid form ID." };
    const [activeForm] = await db
      .select({ id: forms.id, title: forms.title })
      .from(forms)
      .where(and(eq(forms.id, cleanId), isNull(forms.deletedAt)))
      .limit(1);
    if (!activeForm) return { ok: false, error: "Selected form was deleted or not found." };
    nextFormId = activeForm.id;
    linkedTitle = activeForm.title;
  }

  await db
    .update(icpcContests)
    .set({
      sourceFormId: nextFormId,
      ...(nextFormId ? { registrationMode: "self_register" as const } : {}),
      updatedAt: new Date(),
    })
    .where(eq(icpcContests.id, contest.id));

  invalidateIcpcCache();
  revalidatePath("/", "layout");
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath("/icpc");
  revalidatePath("/contests");
  return {
    ok: true,
    message: nextFormId
      ? `Linked "${linkedTitle}" — responses will auto-sync to the roster.`
      : "Unlinked registration form.",
  };
}

/**
 * 1-click zero-mapping sync of new responses/teams from the contest's linked Arena Form.
 */
export async function syncLinkedFormRosterAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const policy = await policyForUser(user);
  if (!policy.can("forms.manage")) {
    return { ok: false, error: "You need forms.manage permission to sync form registrations." };
  }
  if (!contest.sourceFormId) {
    return { ok: false, error: "No registration form is linked to this contest yet." };
  }

  try {
    const res = await syncLinkedFormToIcpcContest(contest.id);
    const syncNote =
      res.createdCount > 0 ? await autoSyncImportedTeamsNote(contest.id, effectiveDomjudgeContestId(contest)) : "";
    const dupNote =
      res.skippedDuplicateMembers > 0
        ? ` Skipped ${res.skippedDuplicateMembers} duplicate registration${res.skippedDuplicateMembers === 1 ? "" : "s"} (member already registered).`
        : "";
    const lockNote =
      res.skippedLockedTeamNames.length > 0
        ? ` Skipped locked team(s): ${res.skippedLockedTeamNames.join(", ")}.`
        : "";

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}`);
    revalidatePath(`/icpc/${slug}/print`);
    return {
      ok: true,
      message:
        res.createdCount > 0
          ? `Synced ${res.createdCount} new entry${res.createdCount === 1 ? "" : " entries"}${res.linkedUserCount > 0 ? ` (${res.linkedUserCount} Arena account(s) linked)` : ""}.${syncNote}${dupNote}${lockNote}`
          : `Roster is already up to date.${dupNote}${lockNote}`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Form roster sync failed." };
  }
}

async function syncContestTeamsToDomjudgeInternal(
  contestId: string,
  djContestId: string,
  onlyUnsynced = false,
): Promise<{ synced: number; failed: number; firstError: string | null }> {
  const dj = getDomjudgeClient();
  if (!dj) return { synced: 0, failed: 0, firstError: null };

  const teams = await db
    .select({
      id: icpcTeams.id,
      name: icpcTeams.name,
      loginUsername: icpcTeams.loginUsername,
      domjudgeTeamId: icpcTeams.domjudgeTeamId,
      lab: icpcTeams.lab,
      seat: icpcTeams.seat,
    })
    .from(icpcTeams)
    .where(
      onlyUnsynced
        ? and(eq(icpcTeams.contestId, contestId), isNull(icpcTeams.domjudgeTeamId))
        : eq(icpcTeams.contestId, contestId),
    );
  if (teams.length === 0) return { synced: 0, failed: 0, firstError: null };

  const groupIds = await resolveDefaultDomjudgeGroupIds(dj, djContestId);
  const CONCURRENCY = 5;
  let synced = 0;
  let failed = 0;
  let firstError: string | null = null;

  for (let i = 0; i < teams.length; i += CONCURRENCY) {
    const batch = teams.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (t) => {
        try {
          const location = formatDomjudgeTeamLocation(t.lab, t.seat);
          const res = await dj.upsertTeam(djContestId, {
            id: t.domjudgeTeamId ?? domjudgeTeamExternalId(t.loginUsername, t.id),
            name: t.name,
            display_name: t.name,
            ...(groupIds ? { group_ids: groupIds } : {}),
            ...(location ? { location } : t.domjudgeTeamId ? { location: { description: "" } } : {}),
          });
          if (res.id !== t.domjudgeTeamId) {
            await db.update(icpcTeams).set({ domjudgeTeamId: res.id }).where(eq(icpcTeams.id, t.id));
          }
          synced++;
        } catch (err) {
          failed++;
          if (!firstError) {
            firstError = err instanceof Error ? err.message : "Unknown DOMjudge error";
          }
        }
      }),
    );
    // Bail out early if the entire first batch failed (DOMjudge unreachable/misconfigured) to avoid proxy timeouts.
    if (i === 0 && synced === 0 && failed >= batch.length) {
      failed = teams.length;
      break;
    }
  }

  return { synced, failed, firstError };
}

async function autoSyncImportedTeamsNote(contestId: string, rawDjContestId: string | null): Promise<string> {
  const djContestId = rawDjContestId?.trim() || null;
  if (!djContestId) return "";
  try {
    const syncRes = await syncContestTeamsToDomjudgeInternal(contestId, djContestId, true);
    if (syncRes.failed > 0) {
      const errDetail = syncRes.firstError ? ` (${syncRes.firstError})` : "";
      return ` Synced ${syncRes.synced} to DOMjudge, ${syncRes.failed} failed${errDetail} — retry Sync.`;
    }
    if (syncRes.synced > 0) {
      return ` Auto-synced ${syncRes.synced} to DOMjudge.`;
    }
    return "";
  } catch (err) {
    const msg = err instanceof Error ? err.message : "DOMjudge sync error";
    return ` Auto-sync to DOMjudge failed (${msg}) — retry Sync.`;
  }
}

export async function importTeamsFromFormAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const policy = await policyForUser(user);
  if (!policy.can("forms.manage")) {
    return { ok: false, error: "You need forms.manage permission to import teams from Arena forms." };
  }

  const formId = String(formData.get("formId") ?? "").trim();
  const teamNameFieldId = String(formData.get("teamNameFieldId") ?? "").trim();
  const affiliationFieldId = String(formData.get("affiliationFieldId") ?? "").trim() || undefined;
  const categoryFieldId = String(formData.get("categoryFieldId") ?? "").trim() || undefined;
  const memberNameFieldIds = [
    String(formData.get("member1NameFieldId") ?? "").trim(),
    String(formData.get("member2NameFieldId") ?? "").trim(),
    String(formData.get("member3NameFieldId") ?? "").trim(),
  ];
  const memberStudentIdFieldIds = [
    String(formData.get("member1StudentIdFieldId") ?? "").trim(),
    String(formData.get("member2StudentIdFieldId") ?? "").trim(),
    String(formData.get("member3StudentIdFieldId") ?? "").trim(),
  ];
  const memberEmailFieldIds = [
    String(formData.get("member1EmailFieldId") ?? "").trim(),
    String(formData.get("member2EmailFieldId") ?? "").trim(),
    String(formData.get("member3EmailFieldId") ?? "").trim(),
  ];

  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const prefix = String(formData.get("prefix") ?? "team").trim();
  const labSpecText = String(formData.get("labSpecText") ?? "").trim();

  if (!formId || !UUID_RE.test(formId) || !teamNameFieldId) {
    return { ok: false, error: "Select a form and the Team Name field." };
  }

  try {
    const [activeForm] = await db
      .select({ id: forms.id })
      .from(forms)
      .where(and(eq(forms.id, formId), isNull(forms.deletedAt)))
      .limit(1);
    if (!activeForm) {
      return { ok: false, error: "Selected form was deleted or not found." };
    }

    const [responses, formedTeams, existing] = await Promise.all([
      loadFormResponsesForImport(formId),
      listFormTeams(formId),
      db
        .select({ sourceResponseId: icpcTeams.sourceResponseId, name: icpcTeams.name })
        .from(icpcTeams)
        .where(eq(icpcTeams.contestId, contest.id)),
    ]);
    const already = new Set(existing.map((e) => e.sourceResponseId).filter((x): x is string => Boolean(x)));
    const existingTeamNames = new Set(existing.map((e) => e.name.trim().toLowerCase()));

    const mapping = {
      teamNameFieldId,
      affiliationFieldId,
      categoryFieldId,
      memberNameFieldIds,
      memberStudentIdFieldIds,
      memberEmailFieldIds,
    };

    const { remainingResponses, formedTeamDrafts, skippedLockedTeamNames } = buildIcpcDraftsWithFormedTeams({
      responses,
      formedTeams,
      mapping,
      alreadyImportedResponseIds: already,
      existingTeamNames,
    });

    const skippedNote =
      skippedLockedTeamNames.length > 0
        ? ` Note: skipped locked team${skippedLockedTeamNames.length === 1 ? "" : "s"} (${skippedLockedTeamNames.join(", ")}) because a member was imported earlier — remove the old solo team and re-sync to import the merged team.`
        : "";

    const participantMode = normalizeParticipantMode(contest.participantMode);
    const rawDrafts = [
      ...formedTeamDrafts,
      ...extractTeamsFromFormResponses(remainingResponses, mapping, already),
    ];
    const drafts = rawDrafts.filter((d) => isDraftAllowedForParticipantMode(d, participantMode));
    const skippedFormatCount = rawDrafts.length - drafts.length;
    const formatNote =
      skippedFormatCount > 0
        ? ` Skipped ${skippedFormatCount} ${skippedFormatCount === 1 ? "entry" : "entries"} incompatible with ${participantMode} format.`
        : "";
    if (drafts.length === 0) {
      return { ok: true, message: `No new eligible active form responses to import.${formatNote}${skippedNote}` };
    }

    const { createdCount, linkedUserCount, skippedDuplicateMembers } = await insertIcpcTeamDrafts(
      contest.id,
      drafts,
      {
        usernameMode,
        prefix,
        labSpecText,
        blockDuplicateMembers: true,
      },
    );
    await db.update(icpcContests).set({ sourceFormId: formId, updatedAt: new Date() }).where(eq(icpcContests.id, contest.id));

    const syncNote =
      createdCount > 0 ? await autoSyncImportedTeamsNote(contest.id, effectiveDomjudgeContestId(contest)) : "";
    const linkedNote = linkedUserCount > 0 ? ` (${linkedUserCount} Arena account(s) linked)` : "";
    const dupNote =
      skippedDuplicateMembers > 0
        ? ` Skipped ${skippedDuplicateMembers} duplicate registration${skippedDuplicateMembers === 1 ? "" : "s"}.`
        : "";

    invalidateIcpcCache();
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/print`);
    return {
      ok: true,
      message: `Imported ${createdCount} new team(s) from active form responses${linkedNote}.${syncNote}${dupNote}${formatNote}${skippedNote}`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Form import failed." };
  }
}

export async function importTeamsCsvAction(slug: string, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const csvText = String(formData.get("csvText") ?? "");
  if (csvText.length > 512_000) {
    return { ok: false, error: "CSV payload is too large (max 512 KB)." };
  }
  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const prefix = String(formData.get("prefix") ?? "team").trim();
  const labSpecText = String(formData.get("labSpecText") ?? "").trim();

  const drafts = parseTeamsCsv(csvText);
  if (drafts.length === 0) return { ok: false, error: "No valid teams found in CSV." };

  try {
    const { createdCount } = await insertIcpcTeamDrafts(contest.id, drafts, { usernameMode, prefix, labSpecText });
    const syncNote =
      createdCount > 0 ? await autoSyncImportedTeamsNote(contest.id, effectiveDomjudgeContestId(contest)) : "";

    invalidateIcpcCache();
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/print`);
    return { ok: true, message: `Created ${createdCount} team(s) with credentials.${syncNote}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "CSV import failed." };
  }
}

/** 1-click Walk-In team creation for unregistered students arriving on contest day. */
export async function createWalkInTeamAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult<{ teamId: string; printUrl: string }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const name = String(formData.get("name") ?? "").trim() || `Walk-In ${randomInt(100, 1000)}`;
  const lab = String(formData.get("lab") ?? "").trim() || null;
  const seat = String(formData.get("seat") ?? "").trim() || null;
  const affiliation = String(formData.get("affiliation") ?? "").trim() || "PSUT";
  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const rawMemberEmails = String(formData.get("memberEmails") ?? "").trim();
  const members = rawMemberEmails
    ? rawMemberEmails
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes("@"))
        .slice(0, 5)
        .map((email) => ({ displayName: email.split("@")[0] || email, email }))
    : [];

  try {
    const { firstTeamId } = await insertIcpcTeamDrafts(
      contest.id,
      [{ name, affiliation, category: "official", lab, seat, members }],
      { usernameMode, prefix: "walkin-" },
    );

    const dj = getDomjudgeClient();
    const effectiveDjId = effectiveDomjudgeContestId(contest);
    if (dj && effectiveDjId && firstTeamId) {
      try {
        const groupIds = await resolveDefaultDomjudgeGroupIds(dj, effectiveDjId);
        const location = formatDomjudgeTeamLocation(lab, seat);
        const synced = await dj.upsertTeam(effectiveDjId, {
          id: domjudgeTeamExternalId(name, firstTeamId),
          name,
          display_name: name,
          ...(groupIds ? { group_ids: groupIds } : {}),
          ...(location ? { location } : {}),
        });
        await db.update(icpcTeams).set({ domjudgeTeamId: synced.id }).where(eq(icpcTeams.id, firstTeamId));
      } catch {
        // Non-fatal: admin can re-sync later
      }
    }

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/print`);
    return {
      ok: true,
      message: `Walk-in team "${name}" created.`,
      data: { teamId: firstTeamId!, printUrl: `/icpc/${slug}/print?team=${firstTeamId}&autoprint=1` },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create walk-in team." };
  }
}

/** Register and add a single team (with optional members, affiliation, category, lab/seat) from Admin Studio. */
export async function registerSingleTeamAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult<{ teamId: string }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Team name is required." };

  const affiliation = String(formData.get("affiliation") ?? "").trim() || null;
  const rawCategory = String(formData.get("category") ?? "official").trim().toLowerCase();
  const category: "official" | "unofficial" | "guest" =
    rawCategory === "unofficial" || rawCategory === "guest" ? rawCategory : "official";
  const lab = String(formData.get("lab") ?? "").trim() || null;
  const seat = String(formData.get("seat") ?? "").trim() || null;
  const usernameMode = formData.get("usernameMode") === "prefix" ? "prefix" : "slug";
  const prefix = String(formData.get("prefix") ?? "team").trim() || "team";

  const members: Array<{ displayName: string; email: string | null }> = [];
  for (let i = 1; i <= 3; i++) {
    const mName = String(formData.get(`member${i}Name`) ?? "").trim();
    const mEmail = String(formData.get(`member${i}Email`) ?? "").trim().toLowerCase() || null;
    if (mName || mEmail) {
      members.push({ displayName: mName || mEmail || `Member ${i}`, email: mEmail });
    }
  }

  try {
    const { firstTeamId } = await insertIcpcTeamDrafts(
      contest.id,
      [{ name, affiliation, category, lab, seat, members }],
      { usernameMode, prefix },
    );

    let syncedDj = false;
    const dj = getDomjudgeClient();
    const effectiveDjId = effectiveDomjudgeContestId(contest);
    if (dj && effectiveDjId && firstTeamId) {
      try {
        const groupIds = await resolveDefaultDomjudgeGroupIds(dj, effectiveDjId);
        const location = formatDomjudgeTeamLocation(lab, seat);
        const synced = await dj.upsertTeam(effectiveDjId, {
          id: domjudgeTeamExternalId(name, firstTeamId),
          name,
          display_name: name,
          ...(groupIds ? { group_ids: groupIds } : {}),
          ...(location ? { location } : {}),
        });
        await db.update(icpcTeams).set({ domjudgeTeamId: synced.id }).where(eq(icpcTeams.id, firstTeamId));
        syncedDj = true;
      } catch {
        // Non-fatal: admin can re-sync later
      }
    }

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/print`);
    return {
      ok: true,
      message: `Team "${name}" registered${syncedDj ? " & synced to DOMjudge" : ""}.`,
      data: { teamId: firstTeamId! },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not register team." };
  }
}

export async function updateTeamSeatAction(
  slug: string,
  teamId: string,
  lab: string | null,
  seat: string | null,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasAnyIcpcPermission(user, ["icpc.manage", "icpc.balloons.manage"], contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(teamId)) return { ok: false, error: "Invalid team ID." };

  await db
    .update(icpcTeams)
    .set({ lab: lab?.trim() || null, seat: seat?.trim() || null })
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)));

  invalidateBalloonQueueCache(contest.id, { eventType: "updated" });
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/print`);
  return { ok: true, message: "Seat updated." };
}

export async function syncTeamsToDomjudgeAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const dj = getDomjudgeClient();
  if (!dj) {
    return { ok: false, error: describeDomjudgeConfigError() };
  }
  const djContestId = contest.domjudgeContestId?.trim() || null;
  if (!djContestId) {
    return {
      ok: false,
      error: "This contest has no DOMjudge Contest ID linked yet. Open Overview → DOMjudge Contest ID to enter one or click “+ CREATE IN DOMJUDGE”.",
    };
  }

  const { synced, failed, firstError } = await syncContestTeamsToDomjudgeInternal(contest.id, djContestId, false);
  if (synced === 0 && failed === 0) {
    return { ok: true, message: "No teams to sync." };
  }

  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  if (failed > 0) {
    return {
      ok: false,
      error: `Synced ${synced} team(s), but ${failed} failed${firstError ? ` (${firstError})` : ""}. Check DOMjudge connectivity and retry.`,
    };
  }
  return { ok: true, message: `Synced ${synced} team(s) to DOMjudge.` };
}

export async function deleteIcpcTeamAction(slug: string, teamId: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(teamId)) return { ok: false, error: "Invalid team ID." };

  const deleted = await db
    .delete(icpcTeams)
    .where(and(eq(icpcTeams.id, teamId), eq(icpcTeams.contestId, contest.id)))
    .returning({ id: icpcTeams.id, name: icpcTeams.name, domjudgeTeamId: icpcTeams.domjudgeTeamId });
  if (deleted.length === 0) return { ok: false, error: "Team not found in this contest." };

  invalidateIcpcCache();
  invalidateBalloonQueueCache(contest.id, { eventType: "removed" });
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/print`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  const djNote = deleted[0].domjudgeTeamId
    ? " (DOMjudge's API does not expose team deletion, so existing DOMjudge records remain archived.)"
    : "";
  return { ok: true, message: `Deleted team "${deleted[0].name}" from Arena.${djNote}` };
}

export async function updateIcpcUpsolvingPolicyAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const enabled = formData.get("upsolvingEnabled") === "on" || formData.get("upsolvingEnabled") === "true";
  const codeforcesUrl = String(formData.get("upsolvingCodeforcesUrl") ?? "");
  const note = String(formData.get("upsolvingNote") ?? "");

  const validated = validateUpsolvingPolicy({ enabled, codeforcesUrl, note });
  if (!validated.ok) return { ok: false, error: validated.error };

  await setKv(upsolvingPolicyKvKey(contest.id), JSON.stringify(validated.policy));
  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: validated.policy.enabled
      ? "Post-contest upsolving mode saved (problems stay open for practice after contest end)."
      : "Post-contest upsolving settings saved (disabled).",
  };
}

export async function updateIcpcCodeArchivePolicyAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const allowOwnTeamCode =
    formData.get("allowOwnTeamCode") === "on" || formData.get("allowOwnTeamCode") === "true";
  const allowPublicAccepted =
    formData.get("allowPublicAccepted") === "on" || formData.get("allowPublicAccepted") === "true";

  const validated = validateCodeArchivePolicy({ allowOwnTeamCode, allowPublicAccepted });
  if (!validated.ok) return { ok: false, error: validated.error };

  await setKv(codeArchivePolicyKvKey(contest.id), JSON.stringify(validated.policy));
  invalidateIcpcCache();
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");

  const parts: string[] = [];
  parts.push(
    validated.policy.allowOwnTeamCode
      ? "teams can view/download/import their own code after contest end"
      : "own-team post-contest code access is hidden",
  );
  if (validated.policy.allowPublicAccepted) {
    parts.push("Accepted (AC) solutions are public after contest end");
  }
  return {
    ok: true,
    message: `Post-contest code access saved (${parts.join("; ")}).`,
  };
}

export async function updateIcpcStandingsPolicyAction(
  slug: string,
  formData: FormData,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const hubDefaultScope = String(formData.get("hubDefaultScope") ?? "all");
  const hubAllowToggle =
    formData.get("hubAllowToggle") === "on" || formData.get("hubAllowToggle") === "true";
  const projectorDefaultScope = String(formData.get("projectorDefaultScope") ?? "all");
  const resolverDefaultScope = String(formData.get("resolverDefaultScope") ?? "official");

  const validated = validateStandingsPolicy({
    hubDefaultScope,
    hubAllowToggle,
    projectorDefaultScope,
    resolverDefaultScope,
  });
  if (!validated.ok) return { ok: false, error: validated.error };

  await setKv(standingsPolicyKvKey(contest.id), JSON.stringify(validated.policy));
  invalidateIcpcCache();
  invalidateContestScoreboardCache(contest.id);
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/scoreboard`);
  revalidatePath(`/icpc/${slug}/resolver`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: "Standings & unofficial-team display policy saved.",
  };
}

export async function updateIcpcCeremonyConfigAction(
  slug: string,
  input: IcpcCeremonyConfig,
): Promise<ActionResult<{ config: IcpcCeremonyConfig }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const validated = validateCeremonyConfig(input);
  if (!validated.ok) return { ok: false, error: validated.error };

  await setKv(ceremonyConfigKvKey(contest.id), JSON.stringify(validated.config));
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/resolver`);
  return {
    ok: true,
    message: "Ceremony awards, medals & special prize slides saved.",
    data: { config: validated.config },
  };
}

export async function toggleContestLockdownAction(
  slug: string,
  enabled: boolean,
): Promise<ActionResult<{ enabled: boolean }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Global ICPC admin permission required for site-wide lockdown." };
  }

  await setContestLockdown(enabled);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: enabled
      ? "Contest Lockdown ENABLED — non-contest website features & cats are now disabled."
      : "Contest Lockdown DISABLED — all website features & cats restored.",
    data: { enabled },
  };
}

export async function toggleProdDeployPauseAction(
  slug: string,
  paused: boolean,
): Promise<ActionResult<{ paused: boolean }>> {
  const user = await requireUser();
  if (!user.isAdmin || isTestUser(user)) {
    return { ok: false, error: "Site admin permission required to pause production auto-deploys." };
  }
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };

  const actorLabel = user.cfHandle || user.email;
  const reason = paused ? `ICPC contest freeze (${contest.title})` : null;
  await setProdDeployPauseState({ paused, updatedBy: actorLabel, reason });
  await logAdmin(
    user,
    paused ? "deploy.pause" : "deploy.resume",
    "arena-prod",
    reason ?? `Resumed from ICPC contest (${contest.slug})`,
  );
  revalidatePath("/admin");
  revalidatePath("/icpc", "layout");
  return {
    ok: true,
    message: paused
      ? "Scheduled Arena prod auto-deploys are PAUSED (manual GitHub workflow runs still work)."
      : "Scheduled Arena prod auto-deploys are RESUMED.",
    data: { paused },
  };
}

const ALLOWED_WORKER_POOLS = new Set(["reference", "official", "ide", "emergency"] as const);
const ALLOWED_WORKER_ACTIONS = new Set(["drain", "online", "quarantine", "revoke"] as const);

export async function mintIcpcWorkerTokenAction(
  slug: string,
  input: {
    name: string;
    pool: "reference" | "official" | "ide" | "emergency";
    contestScoped: boolean;
  },
): Promise<ActionResult<{ nodeId: string; token: string; name: string; pool: "reference" | "official" | "ide" | "emergency" }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!ALLOWED_WORKER_POOLS.has(input.pool)) {
    return { ok: false, error: "Invalid worker pool." };
  }

  const isGlobalManager = await hasIcpcPermission(user, "icpc.manage");
  const scopedContestId = input.contestScoped || !isGlobalManager ? contest.id : null;
  const { mintWorkerJoinToken } = await import("@/lib/icpc-worker-scheduler");
  const minted = await mintWorkerJoinToken({
    contestId: scopedContestId,
    name: String(input.name ?? "").trim().slice(0, 64),
    pool: input.pool,
    createdBy: user.id,
  });

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: `Worker token generated for "${minted.name}" (${minted.pool} pool).`,
    data: {
      nodeId: minted.nodeId,
      token: minted.token,
      name: minted.name,
      pool: minted.pool,
    },
  };
}

export async function createIcpcWorkerPairingCodeAction(
  slug: string,
  input: {
    name: string;
    pool: "reference" | "official" | "ide" | "emergency";
    slots: number;
    contestScoped: boolean;
  },
): Promise<
  ActionResult<{
    code: string;
    formattedCode: string;
    expiresAtIso: string;
    name: string;
    pool: "reference" | "official" | "ide" | "emergency";
    slots: number;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!ALLOWED_WORKER_POOLS.has(input.pool)) {
    return { ok: false, error: "Invalid worker pool." };
  }

  const isGlobalManager = await hasIcpcPermission(user, "icpc.manage");
  const scopedContestId = input.contestScoped || !isGlobalManager ? contest.id : null;
  const safeSlots = Math.max(1, Math.min(32, Math.round(Number(input.slots) || 2)));
  const { createWorkerPairingCode } = await import("@/lib/icpc-worker-pairing");
  const created = await createWorkerPairingCode({
    contestId: scopedContestId,
    name: String(input.name ?? "").trim().slice(0, 64),
    pool: input.pool,
    slots: safeSlots,
    createdBy: user.id,
  });

  return {
    ok: true,
    message: `6-digit pairing code ${created.formattedCode} ready for "${created.name}" (expires in 5 min).`,
    data: {
      code: created.code,
      formattedCode: created.formattedCode,
      expiresAtIso: created.expiresAtIso,
      name: created.name,
      pool: created.pool,
      slots: created.slots,
    },
  };
}

export async function manageIcpcWorkerAction(
  slug: string,
  workerId: string,
  action: "drain" | "online" | "quarantine" | "revoke",
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!workerId || workerId.length > 64) {
    return { ok: false, error: "Invalid worker ID." };
  }
  if (!ALLOWED_WORKER_ACTIONS.has(action)) {
    return { ok: false, error: "Invalid worker action." };
  }

  const isGlobalManager = await hasIcpcPermission(user, "icpc.manage");
  const { manageWorkerStatus } = await import("@/lib/icpc-worker-scheduler");
  const res = await manageWorkerStatus({
    workerId,
    contestId: contest.id,
    isGlobalManager,
    action,
  });
  if (!res.ok) return { ok: false, error: res.error ?? "Could not update worker." };

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  const verb =
    action === "drain"
      ? "draining"
      : action === "quarantine"
        ? "quarantined"
        : action === "revoke"
          ? "revoked"
          : "resumed";
  return { ok: true, message: `Worker marked ${verb}.` };
}

export async function triggerIcpcPrewarmAction(
  slug: string,
): Promise<ActionResult<import("@/lib/cas-packfile").ContestPrewarmStatus>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const { getContestPrewarmStatus, triggerContestPrewarm } = await import("@/lib/cas-gc");
  await triggerContestPrewarm(contest.id);
  const status = await getContestPrewarmStatus(contest.id);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message:
      status.totalProblems > 0
        ? `Pre-warm signal recorded for ${status.totalProblems} problem(s). Connected workers sync missing CAS blobs automatically.`
        : "Pre-warm signal recorded. Upload at least one problem package so workers have manifests to prefetch.",
    data: status,
  };
}

export async function runCasGarbageCollectionAction(
  slug: string,
  input: { dryRun: boolean; graceDays?: number },
): Promise<ActionResult<import("@/lib/cas-packfile").CasGcReport>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  // CAS volume is shared globally across all contests, so GC requires global icpc.manage.
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return { ok: false, error: "Global ICPC admin permission is required to run CAS garbage collection." };
  }

  const dryRun = input?.dryRun !== false;
  const rawDays = Number(input?.graceDays ?? 14);
  const graceDays = Number.isFinite(rawDays) ? Math.max(1, Math.min(365, Math.floor(rawDays))) : 14;

  const { runCasGarbageCollection } = await import("@/lib/cas-gc");
  try {
    const report = await runCasGarbageCollection({ dryRun, graceDays });
    const reclaimedMb = (report.reclaimedBytes / (1024 * 1024)).toFixed(2);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message: dryRun
        ? `Dry-run scanned ${report.scannedObjects} CAS object(s): ${report.eligibleObjects} eligible (${reclaimedMb} MB reclaimable), ${report.skippedRecentObjects} protected by ${graceDays}d grace window.`
        : `Swept ${report.deletedObjects} unreferenced CAS object(s) (${reclaimedMb} MB reclaimed) and ${report.cleanedTmpFiles} stale temp file(s).`,
      data: report,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "CAS garbage collection failed.",
    };
  }
}

export async function stageIcpcTestcasePreviewAction(
  slug: string,
  input: {
    problemId: string;
    testcaseName: string;
    groupName: "sample" | "secret";
    inputText: string;
    answerText: string;
    targetScope: "models_only" | "models_and_ac" | "all_submissions";
  },
): Promise<ActionResult<{ previewId: string; totalTargets: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!input || typeof input.problemId !== "string" || !UUID_RE.test(input.problemId)) {
    return { ok: false, error: "Invalid problem ID." };
  }
  if (
    typeof input.testcaseName !== "string" ||
    typeof input.inputText !== "string" ||
    typeof input.answerText !== "string"
  ) {
    return { ok: false, error: "Invalid testcase payload." };
  }
  const groupName = input.groupName === "sample" ? "sample" : "secret";
  const targetScope =
    input.targetScope === "models_only" || input.targetScope === "all_submissions"
      ? input.targetScope
      : "models_and_ac";

  try {
    const { stageTestcasePreview } = await import("@/lib/icpc-testcase-preview");
    const res = await stageTestcasePreview({
      contestId: contest.id,
      problemId: input.problemId,
      testcaseName: input.testcaseName,
      groupName,
      inputText: input.inputText,
      answerText: input.answerText,
      targetScope,
      userId: user.id,
    });
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message:
        res.totalTargets > 0
          ? `Dry-run started against ${res.totalTargets} target(s). Click Refresh Results in a few seconds.`
          : "Draft testcase staged (0 existing model solutions or AC submissions matched).",
      data: res,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not stage testcase preview." };
  }
}

export async function commitIcpcTestcasePreviewAction(
  slug: string,
  input: { previewId: string; applyMode: "fast_apply" | "full_rejudge" | "new_only" },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!input || typeof input.previewId !== "string" || !UUID_RE.test(input.previewId)) {
    return { ok: false, error: "Invalid preview ID." };
  }
  const applyMode =
    input.applyMode === "fast_apply" || input.applyMode === "full_rejudge"
      ? input.applyMode
      : "new_only";

  try {
    const [{ commitTestcasePreview }, { invalidateJudgeConsoleCache }, { invalidateBalloonQueueCache }] =
      await Promise.all([
        import("@/lib/icpc-testcase-preview"),
        import("@/lib/icpc-judge"),
        import("@/lib/icpc-balloons"),
      ]);
    const res = await commitTestcasePreview({
      contestId: contest.id,
      previewId: input.previewId,
      applyMode,
      userId: user.id,
    });
    if (!res.ok) return { ok: false, error: res.error };

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: res.problemLetter,
      summary: `Published testcase ${res.testcasePath} to Problem ${res.problemLetter} (v${res.revision}, ${applyMode}: ${res.fastAppliedCount} fast-applied, ${res.requeuedCount} requeued).`,
      details: {
        previewId: input.previewId,
        revision: res.revision,
        applyMode,
        fastAppliedCount: res.fastAppliedCount,
        requeuedCount: res.requeuedCount,
      },
    }).catch(() => {});

    invalidateIcpcCache();
    invalidateContestScoreboardCache(contest.id);
    invalidateJudgeConsoleCache(contest.id);
    invalidateBalloonQueueCache(contest.id);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/scoreboard`);
    revalidatePath(`/icpc/${slug}/judge`);
    revalidatePath(`/icpc/${slug}/balloons`);
    return {
      ok: true,
      message: `Published revision v${res.revision} (${res.fastAppliedCount} fast-applied, ${res.requeuedCount} queued for rejudge${res.truncated ? "; capped at 500 — run another rejudge batch for remaining" : ""}).`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not commit testcase preview." };
  }
}

export async function discardIcpcTestcasePreviewAction(
  slug: string,
  previewId: string,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (typeof previewId !== "string" || !UUID_RE.test(previewId)) {
    return { ok: false, error: "Invalid preview ID." };
  }

  try {
    const { discardTestcasePreview } = await import("@/lib/icpc-testcase-preview");
    const res = await discardTestcasePreview({ contestId: contest.id, previewId });
    if (!res.ok) return { ok: false, error: res.error ?? "Could not discard preview." };

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return { ok: true, message: "Draft testcase preview discarded." };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not discard preview." };
  }
}

export async function enqueueIcpcSurgicalRejudgeAction(
  slug: string,
  input: {
    problemId?: string | null;
    verdicts?: string[];
    language?: string | null;
    forceFreshRun?: boolean;
    requiredPool?: "official" | "reference";
    onlyOutdatedSpec?: boolean;
    cursorSubmittedAtIso?: string | null;
    cursorSubmissionId?: string | null;
  },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (input?.problemId && (typeof input.problemId !== "string" || !UUID_RE.test(input.problemId))) {
    return { ok: false, error: "Invalid problem ID." };
  }
  const safeVerdicts = Array.isArray(input?.verdicts)
    ? input.verdicts.filter((v): v is string => typeof v === "string")
    : [];

  try {
    const { enqueueSurgicalRejudge } = await import("@/lib/icpc-testcase-preview");
    const res = await enqueueSurgicalRejudge({
      contestId: contest.id,
      problemId: input?.problemId || null,
      verdicts: safeVerdicts,
      language: typeof input?.language === "string" ? input.language : null,
      forceFreshRun: Boolean(input?.forceFreshRun),
      requiredPool: input?.requiredPool === "reference" ? "reference" : "official",
      onlyOutdatedSpec: Boolean(input?.onlyOutdatedSpec),
      cursorSubmittedAtIso: typeof input?.cursorSubmittedAtIso === "string" ? input.cursorSubmittedAtIso : null,
      cursorSubmissionId: typeof input?.cursorSubmissionId === "string" ? input.cursorSubmissionId : null,
    });

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "verdict_override",
      targetType: "contest",
      targetId: contest.id,
      summary: `Surgical rejudge: ${res.enqueued} queued, ${res.memoApplied} reused from cache (matched ${res.matched}, skipped ${res.skippedLocked} locked).`,
      details: {
        problemId: input?.problemId ?? null,
        verdicts: safeVerdicts,
        language: input?.language ?? null,
        forceFreshRun: Boolean(input?.forceFreshRun),
        requiredPool: input?.requiredPool === "reference" ? "reference" : "official",
      },
    }).catch(() => {});

    revalidatePath(`/icpc/${slug}/admin`, "layout");
    revalidatePath(`/icpc/${slug}/judge`);
    if (res.memoApplied > 0) {
      invalidateContestScoreboardCache(contest.id);
      revalidatePath(`/icpc/${slug}/scoreboard`);
      revalidatePath(`/icpc/${slug}/balloons`);
    }
    return {
      ok: true,
      message: `Rejudge ready: ${res.enqueued} queued${res.memoApplied > 0 ? `, ${res.memoApplied} applied from cache` : ""} (matched ${res.matched}, skipped ${res.skippedLocked} manually locked${res.truncated ? "; batch capped at 500" : ""}).`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not enqueue rejudge." };
  }
}

export async function cancelIcpcRejudgesAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  try {
    const { cancelQueuedRejudges } = await import("@/lib/icpc-testcase-preview");
    const canceled = await cancelQueuedRejudges(contest.id);
    if (canceled > 0) {
      await logIcpcAudit(db, {
        contestId: contest.id,
        actorUserId: user.id,
        actorName: user.name ?? user.email ?? "Admin",
        action: "verdict_override",
        targetType: "contest",
        targetId: contest.id,
        summary: `Canceled ${canceled} queued rejudge job(s).`,
        details: { canceled },
      }).catch(() => {});
    }
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message: canceled > 0 ? `Canceled ${canceled} queued rejudge job(s).` : "No queued rejudge jobs to cancel.",
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not cancel queued rejudges." };
  }
}

export async function runIcpcReadinessDrillAction(
  slug: string,
): Promise<ActionResult<import("@/lib/icpc-native-ops").ContestReadinessReport>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  try {
    const { runContestReadinessDrill } = await import("@/lib/icpc-testcase-preview");
    const report = await runContestReadinessDrill(contest.id);
    return {
      ok: true,
      message:
        report.overall === "pass"
          ? "All readiness checks passed — contest is Green Light!"
          : report.overall === "warn"
            ? "Readiness check finished with warnings."
            : "Readiness check found blocking items to fix before start.",
      data: report,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not run readiness check." };
  }
}

export async function mintIcpcClusterNodeAction(
  slug: string,
  input: { name: string; role: "lan_contest" | "cloud_replica"; globalScope?: boolean },
): Promise<
  ActionResult<{
    nodeId: string;
    name: string;
    role: "lan_contest" | "cloud_replica";
    rawToken: string;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const canGlobal = await hasIcpcPermission(user, "icpc.manage");
  if (input?.globalScope && !canGlobal) {
    return { ok: false, error: "Global cluster scope requires global icpc.manage permission." };
  }
  const role = input?.role === "cloud_replica" ? "cloud_replica" : "lan_contest";
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (!name) return { ok: false, error: "Node name is required." };

  try {
    const { mintClusterPeerToken } = await import("@/lib/icpc-cluster-sync");
    const minted = await mintClusterPeerToken({
      name,
      role,
      scopedContestId: input?.globalScope && canGlobal ? null : contest.id,
      createdBy: user.id,
    });
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: minted.nodeId,
      summary: `Minted ${role} cluster node token for "${minted.name}" (${minted.nodeId}).`,
      details: { nodeId: minted.nodeId, role, globalScope: Boolean(input?.globalScope && canGlobal) },
    }).catch(() => {});
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message: `Minted one-time join token for ${minted.name}.`,
      data: minted,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not mint cluster node token." };
  }
}

export async function revokeIcpcClusterNodeAction(
  slug: string,
  nodeId: string,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const cleanNodeId = typeof nodeId === "string" ? nodeId.trim() : "";
  if (!cleanNodeId || cleanNodeId.length > 64) {
    return { ok: false, error: "Invalid node ID." };
  }
  const canGlobal = await hasIcpcPermission(user, "icpc.manage");

  try {
    const { revokeClusterPeerNode } = await import("@/lib/icpc-cluster-sync");
    const res = await revokeClusterPeerNode({
      nodeId: cleanNodeId,
      contestId: contest.id,
      allowGlobal: canGlobal,
    });
    if (!res.ok) return { ok: false, error: res.error ?? "Could not revoke cluster node." };
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: cleanNodeId,
      summary: `Revoked cluster peer node "${cleanNodeId}".`,
      details: { nodeId: cleanNodeId },
    }).catch(() => {});
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return { ok: true, message: `Revoked cluster node ${cleanNodeId}.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not revoke cluster node." };
  }
}

export async function toggleContestProtectionModeAction(
  slug: string,
  enabled: boolean,
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return {
      ok: false,
      error: "Contest Protection Mode affects the entire site and requires global icpc.manage permission.",
    };
  }

  try {
    const { setContestProtectionMode } = await import("@/lib/contest-lockdown");
    await setContestProtectionMode(Boolean(enabled));
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: enabled
        ? "Enabled Contest Protection Mode (shedding public IDE traffic & extending spectator caches)."
        : "Disabled Contest Protection Mode.",
      details: { protectionMode: Boolean(enabled) },
    }).catch(() => {});
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      message: enabled
        ? "Contest Protection Mode enabled — public IDE paused and spectator scoreboard cached 15s."
        : "Contest Protection Mode disabled — normal public traffic restored.",
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not update Contest Protection Mode." };
  }
}

export async function updateIcpcScalingSettingsAction(
  slug: string,
  input: Partial<Record<string, unknown>>,
): Promise<ActionResult & { settings?: import("@/lib/icpc-scaling-settings-core").IcpcScalingSettings }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return {
      ok: false,
      error: "Runtime scaling limits affect the entire VPS and require global icpc.manage permission.",
    };
  }

  try {
    const { saveIcpcScalingSettings } = await import("@/lib/icpc-scaling-settings");
    const settings = await saveIcpcScalingSettings(input);
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: `Updated runtime scaling limits (SSE ${settings.sseContestantCap}, NAT IP ${settings.natLoginIpCap}, TTL ${settings.scoreboardCacheTtlMs}ms).`,
      details: settings,
    }).catch(() => {});
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      settings,
      message: "Runtime scaling limits saved — takes effect immediately with zero restart.",
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not update scaling limits." };
  }
}

export async function applyIcpcScalingPresetAction(
  slug: string,
  presetId: "standard" | "large",
): Promise<ActionResult & { settings?: import("@/lib/icpc-scaling-settings-core").IcpcScalingSettings }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return {
      ok: false,
      error: "Runtime scaling presets affect the entire VPS and require global icpc.manage permission.",
    };
  }
  if (presetId !== "standard" && presetId !== "large") {
    return { ok: false, error: "Invalid scaling preset." };
  }

  try {
    const { applyIcpcScalingPreset } = await import("@/lib/icpc-scaling-settings");
    const settings = await applyIcpcScalingPreset(presetId);
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name ?? user.email ?? "Admin",
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary:
        presetId === "large"
          ? "Applied Large Contest Preset (200–300 Teams)."
          : "Applied Standard Scaling Preset (≤100 Teams).",
      details: { presetId, ...settings },
    }).catch(() => {});
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    return {
      ok: true,
      settings,
      message:
        presetId === "large"
          ? "Applied Large Contest Preset (200–300 Teams) — 2,048 SSE cap, 400 NAT login cap, 10s scoreboard cache."
          : "Applied Standard Scaling Preset (≤100 Teams).",
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not apply scaling preset." };
  }
}

export async function setContestDayModeAction(
  slug: string,
  input: {
    enabled: boolean;
    pauseNonIcpcRoutes?: boolean;
    pauseCrons?: boolean;
    pausePostHog?: boolean;
    minimalContestChrome?: boolean;
    pauseProdDeploys?: boolean;
    contestLockdown?: boolean;
    contestProtectionMode?: boolean;
    applyLargePreset?: boolean;
  },
): Promise<
  ActionResult & {
    dayMode?: import("@/lib/contest-day-mode-core").ContestDayModeConfig;
    prodDeployPaused?: boolean;
    contestLockdown?: boolean;
    contestProtectionMode?: boolean;
    scalingSettings?: import("@/lib/icpc-scaling-settings-core").IcpcScalingSettings;
  }
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return {
      ok: false,
      error: "Contest Day Mode affects site-wide resources and requires global icpc.manage permission.",
    };
  }

  try {
    const enabled = Boolean(input.enabled);
    const canPauseProd = Boolean(user.isAdmin && !isTestUser(user));
    if (typeof input.pauseProdDeploys === "boolean" && !canPauseProd) {
      return {
        ok: false,
        error: "Pausing production auto-deploys requires a non-test admin account.",
      };
    }

    const actorLabel = user.cfHandle || user.name || user.email || "Admin";
    const {
      setContestDayMode,
      setContestLockdown: setLockdown,
      setContestProtectionMode,
    } = await import("@/lib/contest-lockdown");

    const dayMode = await setContestDayMode({
      enabled,
      ...(typeof input.pauseNonIcpcRoutes === "boolean"
        ? { pauseNonIcpcRoutes: input.pauseNonIcpcRoutes }
        : {}),
      ...(typeof input.pauseCrons === "boolean" ? { pauseCrons: input.pauseCrons } : {}),
      ...(typeof input.pausePostHog === "boolean" ? { pausePostHog: input.pausePostHog } : {}),
      ...(typeof input.minimalContestChrome === "boolean"
        ? { minimalContestChrome: input.minimalContestChrome }
        : {}),
      updatedBy: actorLabel,
    });

    const nextLockdown =
      typeof input.contestLockdown === "boolean" ? input.contestLockdown : enabled;
    const nextProtection =
      typeof input.contestProtectionMode === "boolean" ? input.contestProtectionMode : enabled;

    let actualProdPaused = false;
    if (canPauseProd) {
      const nextProdPaused =
        typeof input.pauseProdDeploys === "boolean" ? input.pauseProdDeploys : enabled;
      const savedPause = await setProdDeployPauseState({
        paused: nextProdPaused,
        updatedBy: actorLabel,
        reason: nextProdPaused ? `Contest Day Mode (${contest.title})` : undefined,
      });
      actualProdPaused = Boolean(savedPause.paused);
      await logAdmin(
        user,
        nextProdPaused ? "prod_deploy_pause" : "prod_deploy_resume",
        "arena-prod",
        `Contest Day Mode (${contest.slug})`,
      ).catch(() => {});
    } else {
      const { getProdDeployPauseState } = await import("@/lib/prod-deploy-pause");
      actualProdPaused = Boolean((await getProdDeployPauseState().catch(() => null))?.paused);
    }

    await Promise.all([
      setLockdown(nextLockdown),
      setContestProtectionMode(nextProtection),
    ]);

    let scalingSettings:
      | import("@/lib/icpc-scaling-settings-core").IcpcScalingSettings
      | undefined;
    if (enabled && input.applyLargePreset !== false) {
      const { applyIcpcScalingPreset } = await import("@/lib/icpc-scaling-settings");
      scalingSettings = await applyIcpcScalingPreset("large");
    }

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: actorLabel,
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: enabled
        ? "Enabled Contest Day Mode (Pause Non-ICPC, crons, PostHog & Large Contest Preset)."
        : "Ended Contest Day Mode & resumed normal Arena services.",
      details: {
        dayMode,
        prodDeployPaused: actualProdPaused,
        contestLockdown: nextLockdown,
        contestProtectionMode: nextProtection,
      },
    }).catch(() => {});

    revalidatePath("/", "layout");
    revalidatePath(`/icpc/${slug}/admin`, "layout");

    return {
      ok: true,
      dayMode,
      prodDeployPaused: actualProdPaused,
      contestLockdown: nextLockdown,
      contestProtectionMode: nextProtection,
      ...(scalingSettings ? { scalingSettings } : {}),
      message: enabled
        ? canPauseProd
          ? "Contest Day Mode active — prod deploys, crons, PostHog, and heavy non-ICPC routes paused."
          : "Contest Day Mode active — crons, PostHog, and heavy non-ICPC routes paused (prod deploys require admin)."
        : "Contest Day Mode ended — all Arena services resumed.",
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not update Contest Day Mode.",
    };
  }
}

export async function prewarmContestAllAction(
  slug: string,
): Promise<ActionResult & { report?: import("@/lib/icpc-preflight").ContestPrewarmReport }> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  try {
    const { runContestPrewarmAll } = await import("@/lib/icpc-preflight");
    const report = await runContestPrewarmAll(contest);
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    const pdfMb = (report.pdfTotalBytes / (1024 * 1024)).toFixed(1);
    const bookletMb = (report.bookletBytes / (1024 * 1024)).toFixed(1);
    return {
      ok: true,
      report,
      message: `Pre-warmed ${report.pdfsWarmed} PDFs (${pdfMb} MB), merged Problemset (${bookletMb} MB), ${report.casReadyCount}/${report.problemCount} CAS packages, signaled ${report.onlineWorkers} worker(s), and ran ANALYZE in ${report.durationMs}ms.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not pre-warm contest.",
    };
  }
}

/**
 * 1-click "Verify All Model Solutions" sweep across all 13+ problems (#730):
 * - On Native PXL Judge contests: enqueues all attached model solutions against each problem's
 *   published CAS revision (which also warms & pins custom testlib.h checkers on workers).
 * - On DOMjudge contests: delegates to existing `runAllModelSolutionsAction`.
 */
export async function verifyAllContestModelsAction(slug: string): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const { isNativeBackedContest, submitNativeSolution } = await import("@/lib/icpc-native-judge");
  if (!isNativeBackedContest(contest.judgeBackend)) {
    return runAllModelSolutionsAction(slug);
  }

  const problems = await db
    .select()
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contest.id))
    .orderBy(asc(icpcProblems.letter));
  if (problems.length === 0) {
    return { ok: false, error: "No problems imported for this contest yet." };
  }

  const allSolutions = await db
    .select()
    .from(icpcProblemSolutions)
    .where(inArray(icpcProblemSolutions.problemId, problems.map((p) => p.id)));
  if (allSolutions.length === 0) {
    return { ok: false, error: "No model solutions attached to any problem yet." };
  }

  const problemById = new Map(problems.map((p) => [p.id, p]));
  let queued = 0;
  const skippedNoCas = new Set<string>();
  const problemIdsQueued = new Set<string>();
  const failedItems: string[] = [];

  for (const sol of allSolutions) {
    const prob = problemById.get(sol.problemId);
    if (!prob) continue;
    if (!prob.manifestSha256 || !prob.judgeSpecHash) {
      skippedNoCas.add(prob.letter);
      continue;
    }
    const lang =
      sol.language === "java" || sol.language === "python" ? sol.language : "cpp";
    try {
      await submitNativeSolution({
        contestId: contest.id,
        contestStartsAtMs: contest.startsAt.getTime(),
        problemId: prob.id,
        problemLetter: prob.letter,
        problemJudgingMode: "auto",
        manifestSha256: prob.manifestSha256,
        judgeSpecHash: prob.judgeSpecHash,
        timeLimitMs: prob.timeLimitMs,
        memoryLimitMb: prob.memoryLimitMb,
        teamId: null,
        teamName: null,
        userId: user.id,
        language: lang,
        filename: modelSolutionFilename(sol.name, lang, sol.sourceCode),
        code: sol.sourceCode,
      });
      queued += 1;
      problemIdsQueued.add(prob.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "enqueue failed";
      failedItems.push(`${prob.letter}/${sol.name} (${msg.slice(0, 60)})`);
    }
  }

  if (queued === 0) {
    if (failedItems.length > 0) {
      return {
        ok: false,
        error: `Failed to enqueue model solutions: ${failedItems.slice(0, 4).join("; ")}.`,
      };
    }
    const missing = [...skippedNoCas].sort().join(", ");
    return {
      ok: false,
      error: `No problems with model solutions have published CAS packages yet (${missing || "none"}). Upload/re-index problem ZIPs first.`,
    };
  }

  const notes: string[] = [];
  if (skippedNoCas.size > 0) {
    notes.push(`Skipped missing CAS: ${[...skippedNoCas].sort().join(", ")}.`);
  }
  if (failedItems.length > 0) {
    notes.push(`Failed (${failedItems.length}): ${failedItems.slice(0, 3).join("; ")}.`);
  }
  return {
    ok: true,
    message: `Queued ${queued} model solution(s) across ${problemIdsQueued.size} problem(s) on the Native PXL Worker fleet (also compiles & pins custom checkers).${notes.length > 0 ? ` ${notes.join(" ")}` : ""}`,
  };
}

const autoPrepCooldownCache = getGlobalTtlCache<number>("icpc:autoPrepCooldown", 200);
const AUTO_PREP_COOLDOWN_MS = 30_000;

/**
 * Single batched post-import auto-prep pipeline (#779):
 * 1. Auto-assigns distinct balloon colors if any problems share duplicate colors.
 * 2. Fires one non-blocking background pass via `after()` to pre-warm CAS/PDFs/workers
 *    and enqueue model solution verification so batch imports don't block the UI.
 */
export async function runBatchAutoPrepAction(
  slug: string,
): Promise<
  ActionResult<{
    distinctColorsFixed: number;
    prewarmScheduled: boolean;
    modelsCount: number;
  }>
> {
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.problems.edit", contest.id))) {
    return { ok: false, error: "You need icpc.problems.edit permission." };
  }

  const problems = await db
    .select({
      id: icpcProblems.id,
      letter: icpcProblems.letter,
      balloonColor: icpcProblems.balloonColor,
      manifestSha256: icpcProblems.manifestSha256,
      judgeSpecHash: icpcProblems.judgeSpecHash,
      timeLimitMs: icpcProblems.timeLimitMs,
      memoryLimitMb: icpcProblems.memoryLimitMb,
    })
    .from(icpcProblems)
    .where(eq(icpcProblems.contestId, contest.id))
    .orderBy(asc(icpcProblems.letter));

  if (problems.length === 0) {
    return {
      ok: true,
      message: "No problems to prepare.",
      data: { distinctColorsFixed: 0, prewarmScheduled: false, modelsCount: 0 },
    };
  }

  // 1. Auto-fix duplicate balloon colors when two or more problems share the same hex color
  let distinctColorsFixed = 0;
  const colorSet = new Set(problems.map((p) => p.balloonColor.trim().toUpperCase()));
  if (colorSet.size < problems.length) {
    const assignments = buildDistinctBalloonAssignments(problems);
    for (const a of assignments) {
      const current = problems.find((p) => p.id === a.problemId);
      if (current && current.balloonColor.trim().toUpperCase() !== a.balloonColor.toUpperCase()) {
        distinctColorsFixed += 1;
        await db
          .update(icpcProblems)
          .set({ balloonColor: a.balloonColor, balloonLabel: a.balloonLabel })
          .where(and(eq(icpcProblems.id, a.problemId), eq(icpcProblems.contestId, contest.id)));
      }
    }
    if (distinctColorsFixed > 0) {
      invalidateBalloonQueueCache(contest.id);
    }
  }

  // 2. Cooldown-guarded background pre-warm + native model verification via after()
  const cooldownKey = `autoprep:${contest.id}`;
  if (autoPrepCooldownCache.get(cooldownKey) !== undefined) {
    revalidatePath(`/icpc/${slug}/admin`, "layout");
    const msg =
      distinctColorsFixed > 0
        ? `Assigned ${distinctColorsFixed} distinct balloon color${distinctColorsFixed === 1 ? "" : "s"} (pre-warm already triggered moments ago).`
        : "Auto-prep pre-warm was already triggered moments ago.";
    return {
      ok: true,
      message: msg,
      data: {
        distinctColorsFixed,
        prewarmScheduled: false,
        modelsCount: 0,
      },
    };
  }
  autoPrepCooldownCache.set(cooldownKey, Date.now(), AUTO_PREP_COOLDOWN_MS);

  const { isNativeBackedContest, submitNativeSolution } = await import("@/lib/icpc-native-judge");
  const isNative = isNativeBackedContest(contest.judgeBackend);
  const runnableProblemIds = isNative
    ? problems.filter((p) => Boolean(p.manifestSha256 && p.judgeSpecHash)).map((p) => p.id)
    : [];
  const nativeSolutions =
    runnableProblemIds.length > 0
      ? await db
          .select({
            problemId: icpcProblemSolutions.problemId,
            name: icpcProblemSolutions.name,
            language: icpcProblemSolutions.language,
            sourceCode: icpcProblemSolutions.sourceCode,
          })
          .from(icpcProblemSolutions)
          .where(inArray(icpcProblemSolutions.problemId, runnableProblemIds))
      : [];

  const problemById = new Map(problems.map((p) => [p.id, p]));
  after(async () => {
    try {
      const { runContestPrewarmAll } = await import("@/lib/icpc-preflight");
      await runContestPrewarmAll(contest);
    } catch (err) {
      console.error("[icpc] batch auto-prep prewarm failed:", err);
    }

    try {
      if (isNative && nativeSolutions.length > 0) {
        for (const sol of nativeSolutions) {
          const prob = problemById.get(sol.problemId);
          if (!prob?.manifestSha256 || !prob.judgeSpecHash) continue;
          const lang = sol.language === "java" || sol.language === "python" ? sol.language : "cpp";
          await submitNativeSolution({
            contestId: contest.id,
            contestStartsAtMs: contest.startsAt.getTime(),
            problemId: prob.id,
            problemLetter: prob.letter,
            problemJudgingMode: "auto",
            manifestSha256: prob.manifestSha256,
            judgeSpecHash: prob.judgeSpecHash,
            timeLimitMs: prob.timeLimitMs,
            memoryLimitMb: prob.memoryLimitMb,
            teamId: null,
            teamName: null,
            userId: user.id,
            language: lang,
            filename: modelSolutionFilename(sol.name, lang, sol.sourceCode),
            code: sol.sourceCode,
          }).catch(() => {});
        }
      }
    } catch (err) {
      console.error("[icpc] batch auto-prep model verify failed:", err);
    }
  });

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  const parts: string[] = [];
  if (distinctColorsFixed > 0) {
    parts.push(`assigned ${distinctColorsFixed} distinct balloon color${distinctColorsFixed === 1 ? "" : "s"}`);
  }
  parts.push("started background pre-warm");
  if (nativeSolutions.length > 0) {
    parts.push(`queued ${nativeSolutions.length} model check${nativeSolutions.length === 1 ? "" : "s"}`);
  }

  return {
    ok: true,
    message: `Auto-prep running: ${parts.join(", ")}.`,
    data: {
      distinctColorsFixed,
      prewarmScheduled: true,
      modelsCount: nativeSolutions.length,
    },
  };
}

/**
 * Opt-in scheduled Contest Day Mode toggle per contest (#779):
 * Automatically enables Contest Day Mode `leadMinutes` before start and disables it
 * `trailMinutes` after end (multi-contest guarded so concurrent/upcoming contests stay protected).
 */
export async function setContestDayModeScheduleAction(
  slug: string,
  input: { enabled: boolean; leadMinutes?: number; trailMinutes?: number },
): Promise<ActionResult<{ schedule: import("@/lib/icpc-day-mode-schedule").ContestDayModeSchedule }>> {
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage"))) {
    return {
      ok: false,
      error: "Scheduling global Contest Day Mode requires global icpc.manage permission.",
    };
  }

  const { saveContestDayModeSchedule } = await import("@/lib/icpc-day-mode-schedule-server");
  const schedule = await saveContestDayModeSchedule(
    contest.id,
    {
      enabled: Boolean(input.enabled),
      leadMinutes: input.leadMinutes ?? 15,
      trailMinutes: input.trailMinutes ?? 15,
    },
    user.name || user.email,
  );

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name || user.email,
    action: "contest_status",
    targetType: "contest",
    targetId: contest.id,
    summary: schedule.enabled
      ? `Scheduled Contest Day Mode (${schedule.leadMinutes}m before start → ${schedule.trailMinutes}m after end).`
      : "Disabled scheduled Contest Day Mode auto-toggle.",
  }).catch((err) => console.error("[icpc] failed to audit contest day mode schedule:", err));

  revalidatePath(`/icpc/${slug}/admin`, "layout");
  return {
    ok: true,
    message: schedule.enabled
      ? `Auto-schedule ON: Contest Day Mode will enable ${schedule.leadMinutes}m before start and disable ${schedule.trailMinutes}m after end (multi-contest guarded).`
      : "Auto-schedule OFF.",
    data: { schedule },
  };
}

/**
 * 1-click atomic Post-Contest Wrap-Up action (#779):
 * Applies selected post-contest policies in one call and logs a consolidated audit entry.
 */
export async function wrapUpIcpcContestAction(
  slug: string,
  options: {
    disableDayMode?: boolean;
    releaseOwnCode?: boolean;
    enableUpsolving?: boolean;
    unfreezeBoard?: boolean;
    publishPublicAc?: boolean;
  },
): Promise<ActionResult<{ applied: string[]; skipped: string[] }>> {
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  const effectiveStatus = resolveIcpcContestStatus(contest.status, contest.startsAt, contest.endsAt);
  if (effectiveStatus !== "ended") {
    return { ok: false, error: "Post-contest wrap-up can only run after the contest has ended." };
  }

  const applied: string[] = [];
  const skipped: string[] = [];
  const actorName = user.name || user.email;
  let disabledDayMode = false;

  // 1. Disable global Contest Day Mode (only with global permission + multi-contest safety guard)
  if (options.disableDayMode) {
    const canGlobal = await hasIcpcPermission(user, "icpc.manage");
    if (!canGlobal) {
      skipped.push("Contest Day Mode (requires global icpc.manage)");
    } else {
      const { checkContestDayModeAutoDisableGuard } = await import(
        "@/lib/icpc-day-mode-schedule-server"
      );
      const guard = await checkContestDayModeAutoDisableGuard(contest.id);
      if (!guard.allowed) {
        const names = guard.blockingContests.map((b) => b.title).slice(0, 2).join(", ");
        skipped.push(`Contest Day Mode kept ON (${names} active/starting soon)`);
      } else {
        const { setContestDayMode, setContestProtectionMode } = await import(
          "@/lib/contest-lockdown"
        );
        await setContestDayMode({ enabled: false, updatedBy: actorName });
        await setContestLockdown(false).catch((err) =>
          console.error("[icpc] wrap-up failed to disable contest lockdown:", err),
        );
        await setContestProtectionMode(false).catch((err) =>
          console.error("[icpc] wrap-up failed to disable protection mode:", err),
        );
        disabledDayMode = true;
        applied.push("Disabled Contest Day Mode");
      }
    }
  }

  // 2. Code Archive Policy (release own code / publish public AC) — only write if a flag flips false -> true
  if (options.releaseOwnCode || options.publishPublicAc) {
    const { parseCodeArchivePolicy } = await import("@/lib/icpc-code-policy");
    const current = parseCodeArchivePolicy(await getKv(codeArchivePolicyKvKey(contest.id)));
    const needOwn = Boolean(options.releaseOwnCode && !current.allowOwnTeamCode);
    const needPublicAc = Boolean(options.publishPublicAc && !current.allowPublicAccepted);
    if (needOwn || needPublicAc) {
      const next = {
        ...current,
        allowOwnTeamCode: needOwn ? true : current.allowOwnTeamCode,
        allowPublicAccepted: needPublicAc ? true : current.allowPublicAccepted,
      };
      const validated = validateCodeArchivePolicy(next);
      if (validated.ok) {
        await setKv(codeArchivePolicyKvKey(contest.id), JSON.stringify(validated.policy));
        if (needOwn) applied.push("Released teams' own IDE code");
        if (needPublicAc) applied.push("Published public AC solutions");
      }
    }
  }

  // 3. Upsolving Policy — only write if currently disabled
  if (options.enableUpsolving) {
    const { parseUpsolvingPolicy } = await import("@/lib/icpc-upsolving");
    const current = parseUpsolvingPolicy(await getKv(upsolvingPolicyKvKey(contest.id)));
    if (!current.enabled) {
      const validated = validateUpsolvingPolicy({ ...current, enabled: true });
      if (validated.ok) {
        await setKv(upsolvingPolicyKvKey(contest.id), JSON.stringify(validated.policy));
        applied.push("Enabled Upsolving");
      }
    }
  }

  // 4. Unfreeze Scoreboard
  if (options.unfreezeBoard && contest.isFrozen) {
    await db
      .update(icpcContests)
      .set({ isFrozen: false, updatedAt: new Date() })
      .where(eq(icpcContests.id, contest.id));
    invalidateContestScoreboardCache(contest.id);
    applied.push("Unfroze public scoreboard");
  }

  if (applied.length > 0) {
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName,
      action: "contest_status",
      targetType: "contest",
      targetId: contest.id,
      summary: `Post-contest wrap-up: ${applied.join(", ")}.`,
      details: { applied, skipped },
    }).catch((err) => console.error("[icpc] failed to audit contest wrap-up:", err));
  }

  invalidateIcpcCache();
  if (disabledDayMode) {
    revalidatePath("/", "layout");
  }
  revalidatePath(`/icpc/${slug}`, "layout");
  revalidatePath(`/icpc/${slug}/admin`, "layout");

  const summaryParts: string[] = [];
  if (applied.length > 0) summaryParts.push(`Applied: ${applied.join(", ")}.`);
  if (skipped.length > 0) summaryParts.push(`Skipped: ${skipped.join("; ")}.`);

  return {
    ok: true,
    message: summaryParts.join(" ") || "No changes needed.",
    data: { applied, skipped },
  };
}