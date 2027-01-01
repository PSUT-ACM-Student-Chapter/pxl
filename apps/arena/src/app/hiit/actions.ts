"use server";

import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  db,
  hiitChecks,
  hiitDayEngagement,
  hiitDays,
  hiitEditionMembers,
  hiitEditions,
  hiitEditorInvites,
  hiitParticipants,
  hiitSlotClaims,
  notifications,
  users,
} from "@/db";
import { logAdmin } from "@/lib/admin";
import { isTestUser, requireUser } from "@/lib/auth";
import { evaluateBadges } from "@/lib/badges";
import { bustTag } from "@/lib/cache";
import { resolveUserByHandle, resolveUsersByHandles } from "@/lib/cf-handles";
import { serverNow } from "@/lib/clock";
import { postHiitLaunch } from "@/lib/discord";
import { createBoundedRateLimiter } from "@/lib/duel-problems";
import {
  canUseHiitEdition,
  filterIdsByHiitAudience,
  hiitMemberKindOptions,
  userMatchesHiitEdition,
  hasGlobalHiitManage,
  hiitRoleForEdition,
  redeemHiitEditorInvite,
  syncHiitGymSolvesForUser,
  type HiitRole,
} from "@/lib/hiit";
import {
  HIIT_AUDIENCE_MAX_PEOPLE,
  HIIT_RATING_MAX,
  isOpenHiitAudience,
  normalizeHiitAudience,
  normalizeHiitPlacement,
  type HiitAudience,
} from "@/lib/hiit-audience";
import {
  formatAmmanTimeInput,
  HIIT_ROLES,
  HIIT_STATUSES,
  hiitDayDate,
  isHiitDayUnlockedAt,
  isHiitEditorialUnlockedAt,
  isIsoDate,
  isValidUnlockTime,
  normalizeUnlockTime,
  pickOpenDayNumbers,
  sanitizeRefHandle,
} from "@/lib/hiit-rules";
import { generateInviteCode } from "@/lib/invites";
import { getKv } from "@/lib/kv";
import { notifyMany, notifyUser, resolveAudienceIds } from "@/lib/notify";
import { readNotifyOverrides } from "@/lib/notify-rules";
import { guardFeatureWrite } from "@/lib/policy";
import { trackServer } from "@/lib/posthog-server";
import { ammanMidnight } from "@/lib/scoring";
import { refreshMember } from "@/lib/sync";
import { parseHints, parseProblemsBulk, parseProblemUrl, semesterSlug } from "@/lib/track-input";
import { lookupCfProblems, saveSharedProblemRating } from "@/lib/tracks";
import { setArenaUndoToast } from "@/lib/undo-toast";

export type HiitState = { error?: string; ok?: string } | undefined;

const uuid = z.string().uuid();
const DISCORD_SNOWFLAKE_RE = /^\d{17,22}$/;

const refreshHiit = () => {
  bustTag("hiit");
  revalidatePath("/hiit");
  revalidatePath("/hiit/manage");
  revalidatePath("/");
};

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  return e.code === "23505" || e.cause?.code === "23505";
}

async function requireGlobalLead() {
  const user = await requireUser();
  if (!(await hasGlobalHiitManage(user))) return null;
  return user;
}

async function requireEditionAccess(editionId: string, minRole: HiitRole = "author") {
  const user = await requireUser();
  const role = await hiitRoleForEdition(user, editionId);
  if (!role) return null;
  if (minRole === "co_lead" && role !== "co_lead") return null;
  return { user, role };
}

function parseOptionalRating(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 500 && n <= 4000 ? n : null;
}

function parseUnlockOverride(day: string, rawTime: string): Date | null {
  const clean = rawTime.trim();
  if (!clean || !isValidUnlockTime(clean)) return null;
  const [h, m] = clean.split(":").map(Number);
  return new Date(ammanMidnight(day).getTime() + (h * 60 + m) * 60_000);
}

/** Re-anchor an existing per-day `unlockAtOverride` wall-clock Amman time onto a new calendar date. */
function reanchorUnlockOverride(existingOverride: Date | null, newDay: string): Date | null {
  if (!existingOverride) return null;
  const hhmm = formatAmmanTimeInput(existingOverride);
  return parseUnlockOverride(newDay, hhmm);
}

function sanitizeDiscordChannel(raw: string): string | null {
  const clean = raw.trim();
  return DISCORD_SNOWFLAKE_RE.test(clean) ? clean : null;
}

function parseRatingField(raw: FormDataEntryValue | null): number | null | "bad" {
  const clean = String(raw ?? "").trim();
  if (!clean) return null;
  const n = Number(clean);
  return Number.isInteger(n) && n > 0 && n <= HIIT_RATING_MAX ? n : "bad";
}

/**
 * Read the "Who can join" + "Where it shows" settings (#823). Everyone → `{}`.
 * Handles are resolved to user ids (incl. renamed-handle aliases) so a later CF rename keeps access.
 */
async function parseAudienceForm(form: FormData): Promise<{ audience: HiitAudience; placement: ReturnType<typeof normalizeHiitPlacement> } | { error: string }> {
  const placement = normalizeHiitPlacement(form.get("placement"));
  if (form.get("audienceMode") !== "some") return { audience: {}, placement };

  const minRating = parseRatingField(form.get("minRating"));
  const maxRating = parseRatingField(form.get("maxRating"));
  if (minRating === "bad" || maxRating === "bad") return { error: `Ratings must be whole numbers between 1 and ${HIIT_RATING_MAX}.` };
  if (minRating !== null && maxRating !== null && minRating > maxRating) return { error: "The lowest rating must be below the highest rating." };

  const batchTokens = String(form.get("batches") ?? "").split(/[\s,]+/).filter(Boolean);
  const batches = batchTokens.map(Number);
  if (batches.some((b) => !Number.isInteger(b) || b < 2000 || b > 2100)) return { error: "Batches must be years like 2023, 2024." };

  const handleTokens = [...new Set(String(form.get("people") ?? "").split(/[\s,;]+/).map((h) => h.replace(/^@/, "").trim()).filter(Boolean))];
  if (handleTokens.length > HIIT_AUDIENCE_MAX_PEOPLE) return { error: `You can hand-pick up to ${HIIT_AUDIENCE_MAX_PEOPLE} people.` };
  const resolved = handleTokens.length ? await resolveUsersByHandles(handleTokens) : new Map();
  const unknown = handleTokens.filter((h) => !resolved.has(h.toLowerCase()));
  if (unknown.length) {
    const list = unknown.slice(0, 5).map((h) => `@${h}`).join(", ");
    return { error: `No Arena member found for ${list}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ""}.` };
  }

  // Only real member kinds (from the member_kinds table) can be saved.
  const submittedKinds = [...new Set(form.getAll("memberKinds").map(String))];
  const kindSlugs = submittedKinds.length ? new Set((await hiitMemberKindOptions()).map((k) => k.slug)) : new Set<string>();
  const validKinds = submittedKinds.filter((k) => kindSlugs.has(k));

  const audience = normalizeHiitAudience({
    minRating,
    maxRating,
    ratingSource: form.get("ratingSource"),
    batches,
    memberKinds: validKinds,
    // keepUserIds: picked members with no linked handle, carried over from the form (UUIDs re-checked by normalize).
    userIds: [...[...resolved.values()].map((r) => r.user.id), ...form.getAll("keepUserIds").map(String)],
    showLocked: form.get("showLocked") === "on",
  });
  if (isOpenHiitAudience(audience)) return { error: "Add at least one rule or person, or choose \"Everyone\"." };
  return { audience, placement };
}

/** Create a new HIIT edition (draft by default). Global HIIT managers / track trainers only. */
export async function createEdition(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const user = await requireGlobalLead();
  if (!user) return { error: "Only trainers, heads of training, and admins can create HIIT editions." };

  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  if (name.length < 3) return { error: "Give the edition a name (e.g. HIIT · Fall 2026)." };
  const rawSlug = String(form.get("slug") ?? "").trim();
  const slug = semesterSlug(rawSlug || name);
  if (!slug) return { error: "Could not derive a URL slug from that name." };

  const startsOn = String(form.get("startsOn") ?? "").trim();
  const endsOn = String(form.get("endsOn") ?? "").trim();
  if (!isIsoDate(startsOn) || !isIsoDate(endsOn)) return { error: "Pick valid start and end dates." };
  if (endsOn < startsOn) return { error: "End date must be on or after the start date." };

  const rawUnlockTime = String(form.get("unlockTime") ?? "00:00").trim();
  if (rawUnlockTime && !isValidUnlockTime(rawUnlockTime)) {
    return { error: "Enter a valid Amman unlock time (HH:MM, 00:00–23:59)." };
  }
  const unlockTime = normalizeUnlockTime(rawUnlockTime);
  const discordChannelId = sanitizeDiscordChannel(String(form.get("discordChannelId") ?? ""));
  const dailyRecapEnabled = form.get("dailyRecapEnabled") === "on";

  const subtitle = String(form.get("subtitle") ?? "").trim().slice(0, 120) || "A question a day keeps the moon away";
  const description = String(form.get("description") ?? "").trim().slice(0, 1500) || null;
  const rawStatus = String(form.get("status") ?? "draft");
  const status = (HIIT_STATUSES as readonly string[]).includes(rawStatus) ? (rawStatus as (typeof HIIT_STATUSES)[number]) : "draft";
  const visibility = await parseAudienceForm(form);
  if ("error" in visibility) return { error: visibility.error };
  const { audience, placement } = visibility;

  let createdId: string;
  try {
    const [inserted] = await db
      .insert(hiitEditions)
      .values({
        slug,
        name,
        subtitle,
        description,
        startsOn,
        endsOn,
        unlockTime,
        dailyRecapEnabled,
        discordChannelId,
        status,
        audience,
        placement,
        createdBy: user.id,
      })
      .returning({ id: hiitEditions.id });
    createdId = inserted.id;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return { error: `An edition with slug "${slug}" already exists.` };
    }
    return { error: "Could not create edition right now. Please try again." };
  }

  await logAdmin(user, "hiit.edition.create", slug, name);
  const overrides = readNotifyOverrides(form);
  if (status === "active") {
    const shouldNotifyMembers = form.get("notifyMembers") === "on";
    const actorId = user.id;
    after(async () => {
      await postHiitLaunch({
        id: createdId,
        slug,
        name,
        subtitle,
        description,
        startsOn,
        endsOn,
        unlockTime,
        discordChannelId,
      }).catch((e) => console.error("[hiit] discord launch failed:", e));

      if (shouldNotifyMembers) {
        const ids = await filterIdsByHiitAudience((await resolveAudienceIds("all")).filter((uid) => uid !== actorId), audience);
        if (!ids.length) return;
        await notifyMany(ids, {
          category: "events",
          title: overrides.title ?? `New HIIT Campaign: ${name}`,
          body: overrides.body ?? (description || `${subtitle} (${startsOn} → ${endsOn}). Join on PXL Arena!`),
          discordText: overrides.discordText,
          emailTemplate: overrides.emailTemplate,
          emailBannerLabel: overrides.emailBannerLabel,
          emailCtaLabel: overrides.emailCtaLabel,
          url: `/hiit?edition=${encodeURIComponent(slug)}`,
          actorId,
          dedupeKey: `hiit:edition:${slug}`,
        });
      }
    });
  }
  refreshHiit();
  return { ok: `Created "${name}".` };
}

/** Edit an existing HIIT edition's settings (name, tagline, dates, Amman unlock time, Discord channel). Co-Lead only. */
export async function updateEdition(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const editionId = uuid.safeParse(form.get("editionId"));
  if (!editionId.success) return { error: "Invalid edition." };
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return { error: "Only HIIT Co-Leads and admins can edit edition settings." };

  const [existing] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)));
  if (!existing) return { error: "Edition not found." };

  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  if (name.length < 3) return { error: "Edition name must be at least 3 characters." };
  const startsOn = String(form.get("startsOn") ?? "").trim();
  const endsOn = String(form.get("endsOn") ?? "").trim();
  if (!isIsoDate(startsOn) || !isIsoDate(endsOn)) return { error: "Pick valid start and end dates." };
  if (endsOn < startsOn) return { error: "End date must be on or after the start date." };

  const rawUnlockTime = String(form.get("unlockTime") ?? existing.unlockTime).trim();
  if (!isValidUnlockTime(rawUnlockTime)) return { error: "Enter a valid Amman unlock time (HH:MM, 00:00–23:59)." };

  const subtitle = String(form.get("subtitle") ?? "").trim().slice(0, 120) || "A question a day keeps the moon away";
  const description = String(form.get("description") ?? "").trim().slice(0, 1500) || null;
  const discordChannelId = sanitizeDiscordChannel(String(form.get("discordChannelId") ?? ""));
  const dailyRecapEnabled = form.get("dailyRecapEnabled") === "on";
  const visibility = await parseAudienceForm(form);
  if ("error" in visibility) return { error: visibility.error };
  const { audience, placement } = visibility;

  await db.transaction(async (tx) => {
    await tx
      .update(hiitEditions)
      .set({ name, subtitle, description, startsOn, endsOn, unlockTime: rawUnlockTime, discordChannelId, dailyRecapEnabled, audience, placement })
      .where(eq(hiitEditions.id, editionId.data));

    if (startsOn !== existing.startsOn) {
      const days = await tx
        .select({ id: hiitDays.id, dayNumber: hiitDays.dayNumber, unlockAtOverride: hiitDays.unlockAtOverride })
        .from(hiitDays)
        .where(and(eq(hiitDays.editionId, editionId.data), isNull(hiitDays.deletedAt)));
      if (days.length > 0) {
        const tuples = days.map((d) => {
          const newDay = hiitDayDate(startsOn, d.dayNumber);
          const reanchored = reanchorUnlockOverride(d.unlockAtOverride, newDay);
          return sql`(${d.id}::uuid, ${newDay}::text, ${reanchored ? reanchored.toISOString() : null}::timestamptz)`;
        });
        await tx.execute(sql`
          update ${hiitDays} as t
          set day = v.day, unlock_at_override = v.override
          from (values ${sql.join(tuples, sql`, `)}) as v(id, day, override)
          where t.id = v.id
        `);
      }
    }
  });

  await logAdmin(access.user, "hiit.edition.edit", existing.slug, name);
  refreshHiit();
  return { ok: "Edition settings saved." };
}

/** Change an edition's status (draft / active / finished), posting to Discord & optional member broadcast on draft → active. Co-Lead only. */
export async function setEditionStatus(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("editionId"));
  const status = z.enum(HIIT_STATUSES).safeParse(form.get("status"));
  if (!id.success || !status.success) return;
  const access = await requireEditionAccess(id.data, "co_lead");
  if (!access) return;

  const [prev] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, id.data), isNull(hiitEditions.deletedAt)));
  if (!prev || prev.status === status.data) return;

  await db.update(hiitEditions).set({ status: status.data }).where(eq(hiitEditions.id, id.data));
  await logAdmin(access.user, "hiit.edition.status", id.data, status.data);

  if (prev.status === "draft" && status.data === "active") {
    const shouldNotifyMembers = form.get("notifyMembers") === "on";
    const actorId = access.user.id;
    after(async () => {
      await postHiitLaunch({
        id: prev.id,
        slug: prev.slug,
        name: prev.name,
        subtitle: prev.subtitle,
        description: prev.description,
        startsOn: prev.startsOn,
        endsOn: prev.endsOn,
        unlockTime: prev.unlockTime,
        discordChannelId: prev.discordChannelId,
      }).catch((e) => console.error("[hiit] discord launch failed:", e));

      if (shouldNotifyMembers) {
        const ids = await filterIdsByHiitAudience((await resolveAudienceIds("all")).filter((uid) => uid !== actorId), prev.audience);
        if (!ids.length) return;
        await notifyMany(ids, {
          category: "events",
          title: `New HIIT Campaign: ${prev.name}`,
          body: prev.description || `${prev.subtitle} (${prev.startsOn} → ${prev.endsOn}). Join on PXL Arena!`,
          url: `/hiit?edition=${encodeURIComponent(prev.slug)}`,
          actorId,
          dedupeKey: `hiit:edition:${prev.slug}`,
        });
      }
    });
  }
  refreshHiit();
}

export async function deleteEdition(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const id = uuid.safeParse(form.get("editionId"));
  if (!id.success) return;
  const access = await requireEditionAccess(id.data, "co_lead");
  if (!access) return;

  const [trashed] = await db
    .update(hiitEditions)
    .set({ deletedAt: new Date() })
    .where(and(eq(hiitEditions.id, id.data), isNull(hiitEditions.deletedAt)))
    .returning({ name: hiitEditions.name });
  if (trashed) {
    await logAdmin(access.user, "hiit.edition.trash", id.data, trashed.name);
    await setArenaUndoToast({
      message: `Moved HIIT edition "${trashed.name}" to Trash (kept for 30 days).`,
      kind: "hiit_edition",
      id: id.data,
    });
  }
  refreshHiit();
}

/**
 * Add one or more daily questions (Search/Single or Bulk Paste: CF, Gym, Private Group, shorthand IDs, or external links).
 * Fills empty day slots first inside a transaction (starting from `targetDayNumber` if given) and extends `endsOn` automatically.
 */
export async function addHiitDays(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const editionId = uuid.safeParse(form.get("editionId"));
  if (!editionId.success) return { error: "Pick an edition first." };
  const access = await requireEditionAccess(editionId.data, "author");
  if (!access) return { error: "You don't have permission to add questions to this edition." };

  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)));
  if (!edition) return { error: "Edition not found." };

  const mode = String(form.get("mode") ?? "bulk");
  const rawTarget = String(form.get("targetDayNumber") ?? "").trim();
  const parsedTarget = rawTarget ? Number(rawTarget) : null;
  const targetDayNumber = parsedTarget && Number.isInteger(parsedTarget) && parsedTarget >= 1 && parsedTarget <= 366 ? parsedTarget : null;

  type CandidateItem = {
    url: string;
    problemKey: string | null;
    contestId: number | null;
    groupCode: string | null;
    customTitle: string | null;
    fallbackTitle: string;
    topic: string | null;
    rating: number | null;
    note: string | null;
    hints: string[];
    editorial: string | null;
    allowManualCheck: boolean;
    unlockTimeOverrideRaw: string;
  };

  let items: CandidateItem[] = [];

  if (mode === "single") {
    const rawProblem = String(form.get("problemInput") ?? "").trim();
    const parsed = parseProblemUrl(rawProblem);
    if (!parsed) return { error: "Enter a valid Codeforces problem ID (e.g. 1950C), Gym/Group URL, or https:// link." };
    const unlockTimeOverrideRaw = String(form.get("unlockTimeOverride") ?? "").trim();
    if (unlockTimeOverrideRaw && !isValidUnlockTime(unlockTimeOverrideRaw)) {
      return { error: "Unlock time override must be HH:MM (Amman time) or left blank." };
    }
    items = [
      {
        url: parsed.url,
        problemKey: parsed.problemKey,
        contestId: parsed.contestId,
        groupCode: parsed.groupCode,
        customTitle: String(form.get("title") ?? "").trim().slice(0, 140) || null,
        fallbackTitle: parsed.fallbackTitle,
        topic: String(form.get("topic") ?? "").trim().slice(0, 40) || null,
        rating: parseOptionalRating(String(form.get("rating") ?? "")),
        note: String(form.get("note") ?? "").trim().slice(0, 500) || null,
        hints: parseHints(String(form.get("hints") ?? "")),
        editorial: String(form.get("editorial") ?? "").trim().slice(0, 10_000) || null,
        allowManualCheck: form.get("allowManualCheck") === "on",
        unlockTimeOverrideRaw,
      },
    ];
  } else {
    const parsed = parseProblemsBulk(String(form.get("links") ?? ""), "homework");
    if ("error" in parsed) return { error: parsed.error };
    items = parsed.problems.map((p) => ({
      url: p.url,
      problemKey: p.problemKey,
      contestId: p.contestId,
      groupCode: p.groupCode,
      customTitle: p.customTitle,
      fallbackTitle: p.fallbackTitle,
      topic: null,
      rating: null,
      note: null,
      hints: [],
      editorial: null,
      allowManualCheck: false,
      unlockTimeOverrideRaw: "",
    }));
  }

  const keys = items.map((p) => p.problemKey).filter((k): k is string => Boolean(k));
  const cfMap = await lookupCfProblems(keys);

  let assignedNums: number[] = [];
  let savedRows: Array<{ problemKey: string | null; contestId: number | null; groupCode: string | null; rating: number | null }> = [];

  try {
    const txRes = await db.transaction(async (tx) => {
      // Lock edition row and re-read authoritative startsOn/endsOn so concurrent edits never clash.
      const [locked] = await tx
        .select({ id: hiitEditions.id, startsOn: hiitEditions.startsOn, endsOn: hiitEditions.endsOn })
        .from(hiitEditions)
        .where(and(eq(hiitEditions.id, edition.id), isNull(hiitEditions.deletedAt)))
        .for("update");
      if (!locked) return { error: "Edition not found." };

      const existingDays = await tx
        .select({ dayNumber: hiitDays.dayNumber })
        .from(hiitDays)
        .where(and(eq(hiitDays.editionId, locked.id), isNull(hiitDays.deletedAt)))
        .orderBy(asc(hiitDays.dayNumber));

      const occupied = new Set(existingDays.map((d) => d.dayNumber));
      if (targetDayNumber != null && occupied.has(targetDayNumber)) {
        return { error: `Day ${targetDayNumber} already has a question. Pick an open slot or remove Day ${targetDayNumber} first.` };
      }

      const nums = pickOpenDayNumbers(occupied, items.length, targetDayNumber ?? 1);
      if (nums.length < items.length) {
        return { error: "Campaign exceeds the 366-day limit. Remove unused days or start a new edition." };
      }

      const rows = items.map((p, idx) => {
        const dayNum = nums[idx]!;
        const day = hiitDayDate(locked.startsOn, dayNum);
        const cfInfo = p.problemKey ? cfMap.get(p.problemKey) : undefined;
        const rating = p.rating ?? cfInfo?.rating ?? null;
        return {
          editionId: locked.id,
          dayNumber: dayNum,
          day,
          title: p.customTitle || cfInfo?.name || p.fallbackTitle,
          topic: p.topic,
          url: p.url,
          problemKey: p.problemKey,
          contestId: p.contestId,
          groupCode: p.groupCode,
          rating,
          note: p.note,
          hints: p.hints,
          editorial: p.editorial,
          authorId: access.user.id,
          unlockAtOverride: parseUnlockOverride(day, p.unlockTimeOverrideRaw),
          allowManualCheck: p.allowManualCheck,
        };
      });

      const maxDayDate = rows.reduce((max, r) => (r.day > max ? r.day : max), locked.endsOn);
      await tx.insert(hiitDays).values(rows);
      await tx
        .delete(hiitSlotClaims)
        .where(and(eq(hiitSlotClaims.editionId, locked.id), inArray(hiitSlotClaims.dayNumber, nums)));
      if (maxDayDate > locked.endsOn) {
        await tx.update(hiitEditions).set({ endsOn: maxDayDate }).where(eq(hiitEditions.id, locked.id));
      }
      return { nums, rows };
    });

    if ("error" in txRes) return { error: txRes.error };
    assignedNums = txRes.nums;
    savedRows = txRes.rows;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      return { error: "Another editor just filled that day slot. Refresh and try again." };
    }
    throw err;
  }

  for (const r of savedRows) {
    if (r.rating && r.problemKey && (r.groupCode || (r.contestId && r.contestId >= 100_000))) {
      await saveSharedProblemRating(r.problemKey, r.rating, access.user.id);
    }
  }

  await logAdmin(access.user, "hiit.days.add", edition.slug, `+${savedRows.length} days`);
  refreshHiit();
  const label =
    assignedNums.length === 1
      ? `Day ${assignedNums[0]}`
      : `Days ${assignedNums[0]}–${assignedNums[assignedNums.length - 1]}`;
  return { ok: `Scheduled ${savedRows.length} question${savedRows.length === 1 ? "" : "s"} (${label}).` };
}

/** Edit a single HIIT day's date, title, topic, rating, note, progressive hints, editorial, manual-check flag, and unlock override. */
export async function updateHiitDay(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!dayId.success) return { error: "Invalid day." };

  const [existingDay] = await db
    .select({
      editionId: hiitDays.editionId,
      problemKey: hiitDays.problemKey,
      contestId: hiitDays.contestId,
      groupCode: hiitDays.groupCode,
    })
    .from(hiitDays)
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));
  if (!existingDay) return { error: "Day not found." };

  const access = await requireEditionAccess(existingDay.editionId, "author");
  if (!access) return { error: "Not authorized to edit this edition." };

  const day = String(form.get("day") ?? "").trim();
  if (!isIsoDate(day)) return { error: "Enter a valid YYYY-MM-DD release date." };
  const title = String(form.get("title") ?? "").trim().slice(0, 140);
  if (!title) return { error: "Give the question a title." };
  const topic = String(form.get("topic") ?? "").trim().slice(0, 40) || null;
  const rating = parseOptionalRating(String(form.get("rating") ?? ""));
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const hints = parseHints(String(form.get("hints") ?? ""));
  const editorial = String(form.get("editorial") ?? "").trim().slice(0, 10_000) || null;
  const allowManualCheck = form.get("allowManualCheck") === "on";
  const rawOverrideTime = String(form.get("unlockTimeOverride") ?? "").trim();
  if (rawOverrideTime && !isValidUnlockTime(rawOverrideTime)) {
    return { error: "Unlock time override must be HH:MM (Amman time) or left blank." };
  }
  const unlockAtOverride = parseUnlockOverride(day, rawOverrideTime);

  await db
    .update(hiitDays)
    .set({ day, title, topic, rating, note, hints, editorial, allowManualCheck, unlockAtOverride })
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));

  if (rating && existingDay.problemKey && (existingDay.groupCode || (existingDay.contestId && existingDay.contestId >= 100_000))) {
    await saveSharedProblemRating(existingDay.problemKey, rating, access.user.id);
  }
  await logAdmin(access.user, "hiit.day.edit", dayId.data, title);
  refreshHiit();
  return { ok: "Day saved." };
}

/**
 * Remove a HIIT day (soft-deleted to Trash for 30 days).
 * Leaves the day slot open by default; pass `shift=1` to pull later days up by 1 slot
 * (batched SQL update, re-anchoring per-day unlock overrides and clearing conflicting slot claims).
 */
export async function deleteHiitDay(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!dayId.success) return;
  const shift = String(form.get("shift") ?? "") === "1";

  const [target] = await db
    .select({ id: hiitDays.id, editionId: hiitDays.editionId, dayNumber: hiitDays.dayNumber, title: hiitDays.title })
    .from(hiitDays)
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt)));
  if (!target) return;

  const access = await requireEditionAccess(target.editionId, "author");
  if (!access) return;

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from ${hiitEditions} where id = ${target.editionId} for update`);
    await tx
      .update(hiitDays)
      .set({ deletedAt: new Date() })
      .where(and(eq(hiitDays.id, target.id), isNull(hiitDays.deletedAt)));

    if (shift) {
      const [edition] = await tx
        .select({ startsOn: hiitEditions.startsOn })
        .from(hiitEditions)
        .where(eq(hiitEditions.id, target.editionId));
      if (edition) {
        const later = await tx
          .select({ id: hiitDays.id, dayNumber: hiitDays.dayNumber, unlockAtOverride: hiitDays.unlockAtOverride })
          .from(hiitDays)
          .where(and(eq(hiitDays.editionId, target.editionId), isNull(hiitDays.deletedAt), sql`${hiitDays.dayNumber} > ${target.dayNumber}`))
          .orderBy(asc(hiitDays.dayNumber));
        if (later.length > 0) {
          const tempTuples = later.map((d, i) => sql`(${d.id}::uuid, ${20_000 + i}::int)`);
          await tx.execute(sql`
            update ${hiitDays} as t
            set day_number = v.num
            from (values ${sql.join(tempTuples, sql`, `)}) as v(id, num)
            where t.id = v.id
          `);
          const nextNums: number[] = [];
          const finalTuples = later.map((d) => {
            const nextNum = d.dayNumber - 1;
            nextNums.push(nextNum);
            const newDay = hiitDayDate(edition.startsOn, nextNum);
            const reanchored = reanchorUnlockOverride(d.unlockAtOverride, newDay);
            return sql`(${d.id}::uuid, ${nextNum}::int, ${newDay}::text, ${reanchored ? reanchored.toISOString() : null}::timestamptz)`;
          });
          await tx.execute(sql`
            update ${hiitDays} as t
            set day_number = v.num, day = v.day, unlock_at_override = v.override
            from (values ${sql.join(finalTuples, sql`, `)}) as v(id, num, day, override)
            where t.id = v.id
          `);
          await tx
            .delete(hiitSlotClaims)
            .where(and(eq(hiitSlotClaims.editionId, target.editionId), inArray(hiitSlotClaims.dayNumber, nextNums)));
        }
      }
    }
  });

  await logAdmin(access.user, "hiit.day.trash", dayId.data, `${target.title}${shift ? " (shifted)" : ""}`);
  await setArenaUndoToast({
    message: `Moved Day ${target.dayNumber} ("${target.title}") to Trash (kept for 30 days).`,
    kind: "hiit_day",
    id: dayId.data,
  });
  refreshHiit();
}

/** Bulk-remove multiple selected HIIT days (soft-deleted to Trash, leaving their calendar slots open). */
export async function bulkDeleteHiitDays(editionId: string, dayIds: string[]): Promise<{ ok: boolean; count?: number; error?: string }> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { ok: false, error: fg.error };
  if (!uuid.safeParse(editionId).success) return { ok: false, error: "Invalid edition." };
  const access = await requireEditionAccess(editionId, "author");
  if (!access) return { ok: false, error: "Not authorized." };

  const validIds = [...new Set(dayIds.filter((id) => uuid.safeParse(id).success))].slice(0, 366);
  if (!validIds.length) return { ok: false, error: "Select at least one day to remove." };

  const trashed = await db
    .update(hiitDays)
    .set({ deletedAt: new Date() })
    .where(and(eq(hiitDays.editionId, editionId), inArray(hiitDays.id, validIds), isNull(hiitDays.deletedAt)))
    .returning({ id: hiitDays.id });

  if (trashed.length) {
    await logAdmin(access.user, "hiit.days.bulk_trash", editionId, `-${trashed.length} days`);
  }
  refreshHiit();
  return { ok: true, count: trashed.length };
}

/** Drag-and-drop reorder HIIT days in 2 batched SQL updates, preserving empty calendar gaps and re-anchoring unlock overrides. */
export async function reorderHiitDays(
  editionId: string,
  orderedDayIds: string[],
): Promise<{ ok: boolean; error?: string }> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { ok: false, error: fg.error };
  if (!uuid.safeParse(editionId).success) return { ok: false, error: "Invalid edition." };
  const access = await requireEditionAccess(editionId, "author");
  if (!access) return { ok: false, error: "Not authorized." };

  const [edition] = await db
    .select()
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId), isNull(hiitEditions.deletedAt)));
  if (!edition) return { ok: false, error: "Edition not found." };

  const validIds = [...new Set(orderedDayIds.filter((id) => uuid.safeParse(id).success))].slice(0, 366);
  if (!validIds.length) return { ok: false, error: "Nothing to reorder." };

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from ${hiitEditions} where id = ${edition.id} for update`);
    const currentDays = await tx
      .select({ id: hiitDays.id, dayNumber: hiitDays.dayNumber, unlockAtOverride: hiitDays.unlockAtOverride })
      .from(hiitDays)
      .where(and(eq(hiitDays.editionId, edition.id), inArray(hiitDays.id, validIds), isNull(hiitDays.deletedAt)));
    if (!currentDays.length) return;

    const byId = new Map(currentDays.map((d) => [d.id, d]));
    const cleanOrdered = validIds.filter((id) => byId.has(id));
    const targetSlots = currentDays.map((d) => d.dayNumber).sort((a, b) => a - b);

    const tempTuples = cleanOrdered.map((id, i) => sql`(${id}::uuid, ${10_000 + i}::int)`);
    await tx.execute(sql`
      update ${hiitDays} as t
      set day_number = v.num
      from (values ${sql.join(tempTuples, sql`, `)}) as v(id, num)
      where t.id = v.id
    `);

    const finalTuples = cleanOrdered.map((id, i) => {
      const dayNumber = targetSlots[i] ?? i + 1;
      const newDay = hiitDayDate(edition.startsOn, dayNumber);
      const reanchored = reanchorUnlockOverride(byId.get(id)?.unlockAtOverride ?? null, newDay);
      return sql`(${id}::uuid, ${dayNumber}::int, ${newDay}::text, ${reanchored ? reanchored.toISOString() : null}::timestamptz)`;
    });
    await tx.execute(sql`
      update ${hiitDays} as t
      set day_number = v.num, day = v.day, unlock_at_override = v.override
      from (values ${sql.join(finalTuples, sql`, `)}) as v(id, num, day, override)
      where t.id = v.id
    `);
  });

  refreshHiit();
  return { ok: true };
}

/** Claim or unclaim an empty calendar slot so collaborating authors know who is preparing that day. */
export async function toggleSlotClaim(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const editionId = uuid.safeParse(form.get("editionId"));
  const dayNumber = Number(form.get("dayNumber"));
  if (!editionId.success || !Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 366) return;
  const access = await requireEditionAccess(editionId.data, "author");
  if (!access) return;

  const [existing] = await db
    .select({ userId: hiitSlotClaims.userId })
    .from(hiitSlotClaims)
    .where(and(eq(hiitSlotClaims.editionId, editionId.data), eq(hiitSlotClaims.dayNumber, dayNumber)));

  if (existing) {
    if (existing.userId === access.user.id || access.role === "co_lead") {
      await db
        .delete(hiitSlotClaims)
        .where(and(eq(hiitSlotClaims.editionId, editionId.data), eq(hiitSlotClaims.dayNumber, dayNumber)));
    }
  } else {
    await db
      .insert(hiitSlotClaims)
      .values({ editionId: editionId.data, dayNumber, userId: access.user.id })
      .onConflictDoNothing();
  }
  refreshHiit();
}

/**
 * Co-Lead action: add or update a per-edition HIIT editor (instant access + notification).
 * Global HIIT leads may look up by CF handle or email; delegated per-edition Co-Leads look up by CF handle only
 * to prevent email-to-handle enumeration.
 */
export async function addEditionEditor(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const editionId = uuid.safeParse(form.get("editionId"));
  const role = z.enum(HIIT_ROLES).safeParse(form.get("role"));
  if (!editionId.success || !role.success) return { error: "Invalid editor request." };
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return { error: "Only HIIT Co-Leads and admins can manage edition editors." };

  const query = String(form.get("identifier") ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!query) return { error: "Enter a Codeforces handle." };

  const allowEmail = await hasGlobalHiitManage(access.user);
  const lookupCondition = allowEmail
    ? or(eq(users.cfHandleLower, query), eq(users.email, query))
    : eq(users.cfHandleLower, query);

  const [target] = await db
    .select({ id: users.id, handle: users.cfHandle, name: users.name })
    .from(users)
    .where(and(lookupCondition, eq(users.banned, false), isNull(users.testExpiresAt)))
    .limit(1);
  if (!target) {
    return {
      error: allowEmail
        ? `No active Arena member found for "${query}".`
        : `No active Arena member found with handle "${query}".`,
    };
  }

  const [edition] = await db
    .select({ slug: hiitEditions.slug, name: hiitEditions.name })
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)));
  if (!edition) return { error: "Edition not found." };

  await db
    .insert(hiitEditionMembers)
    .values({ editionId: editionId.data, userId: target.id, role: role.data, addedBy: access.user.id })
    .onConflictDoUpdate({
      target: [hiitEditionMembers.editionId, hiitEditionMembers.userId],
      set: { role: role.data, addedBy: access.user.id },
    });

  await logAdmin(access.user, "hiit.editor.add", edition.slug, `${target.handle ?? target.name ?? target.id} (${role.data})`);
  if (target.id !== access.user.id) {
    const roleLabel = role.data === "co_lead" ? "Co-Lead" : "Question Author";
    after(async () => {
      await notifyUser(target.id, {
        category: "events",
        title: `You're now a HIIT ${roleLabel} · ${edition.name}`,
        body: `You were added as a ${roleLabel} for ${edition.name}. Open /hiit/manage to schedule questions, hints, and editorials.`,
        url: "/hiit/manage",
        actorId: access.user.id,
        dedupeKey: `hiit:editor:${editionId.data}:${target.id}:${role.data}`,
      });
    });
  }
  refreshHiit();
  return { ok: `Added ${target.handle ?? target.name ?? "member"} as ${role.data === "co_lead" ? "Co-Lead" : "Author"}.` };
}

/** Co-Lead action: switch a per-edition editor between Author and Co-Lead. */
export async function updateEditionEditorRole(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const editionId = uuid.safeParse(form.get("editionId"));
  const userId = uuid.safeParse(form.get("userId"));
  const role = z.enum(HIIT_ROLES).safeParse(form.get("role"));
  if (!editionId.success || !userId.success || !role.success) return;
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return;

  await db
    .update(hiitEditionMembers)
    .set({ role: role.data })
    .where(and(eq(hiitEditionMembers.editionId, editionId.data), eq(hiitEditionMembers.userId, userId.data)));
  await logAdmin(access.user, "hiit.editor.role", editionId.data, `${userId.data} -> ${role.data}`);
  refreshHiit();
}

/** Co-Lead action: remove a per-edition editor. */
export async function removeEditionEditor(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const editionId = uuid.safeParse(form.get("editionId"));
  const userId = uuid.safeParse(form.get("userId"));
  if (!editionId.success || !userId.success) return;
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return;

  await db
    .delete(hiitEditionMembers)
    .where(and(eq(hiitEditionMembers.editionId, editionId.data), eq(hiitEditionMembers.userId, userId.data)));
  await logAdmin(access.user, "hiit.editor.remove", editionId.data, userId.data);
  refreshHiit();
}

/** Co-Lead action: create a revocable shareable editor invite link for an edition. */
export async function createEditorInvite(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const editionId = uuid.safeParse(form.get("editionId"));
  const role = z.enum(HIIT_ROLES).safeParse(form.get("role"));
  if (!editionId.success || !role.success) return { error: "Invalid invite configuration." };
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return { error: "Only HIIT Co-Leads and admins can create editor invite links." };

  const label = String(form.get("label") ?? "").trim().slice(0, 80) || `${role.data === "co_lead" ? "Co-Lead" : "Author"} invite`;
  const rawMax = String(form.get("maxUses") ?? "").trim();
  const maxUsesNum = rawMax ? Number(rawMax) : null;
  const maxUses = maxUsesNum != null && Number.isInteger(maxUsesNum) && maxUsesNum >= 1 && maxUsesNum <= 100 ? maxUsesNum : null;
  const rawDays = Number(form.get("expiresInDays") ?? "7");
  const expiresInDays = Number.isFinite(rawDays) && rawDays > 0 ? Math.min(90, Math.floor(rawDays)) : 7;
  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);

  const code = generateInviteCode();
  await db.insert(hiitEditorInvites).values({
    editionId: editionId.data,
    code,
    role: role.data,
    label,
    maxUses,
    expiresAt,
    createdBy: access.user.id,
  });

  await logAdmin(access.user, "hiit.editor_invite.create", editionId.data, `${label} (${role.data})`);
  refreshHiit();
  return { ok: `Invite link created (/hiit/invite/${code}).` };
}

/** Co-Lead action: revoke an editor invite link immediately. */
export async function revokeEditorInvite(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const editionId = uuid.safeParse(form.get("editionId"));
  const inviteId = uuid.safeParse(form.get("inviteId"));
  if (!editionId.success || !inviteId.success) return;
  const access = await requireEditionAccess(editionId.data, "co_lead");
  if (!access) return;

  await db
    .update(hiitEditorInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(hiitEditorInvites.id, inviteId.data), eq(hiitEditorInvites.editionId, editionId.data), isNull(hiitEditorInvites.revokedAt)));
  await logAdmin(access.user, "hiit.editor_invite.revoke", editionId.data, inviteId.data);
  refreshHiit();
}

/** Signed-in member action: accept a shareable HIIT editor invite link on `/hiit/invite/[code]`. */
export async function acceptHiitEditorInvite(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const user = await requireUser();
  if (isTestUser(user)) return { error: "Test accounts cannot join as HIIT editors." };
  const code = String(form.get("code") ?? "").trim();
  const res = await redeemHiitEditorInvite(code, user.id);
  if (!res.ok) {
    const msg =
      res.reason === "expired"
        ? "This invite link has expired."
        : res.reason === "full"
          ? "This invite link has reached its maximum uses."
          : res.reason === "revoked"
            ? "This invite link was revoked or your access was removed."
            : "Invite link not found.";
    return { error: msg };
  }
  refreshHiit();
  const roleLabel = res.role === "co_lead" ? "Co-Lead" : "Question Author";
  return { ok: `You're now a ${roleLabel} on "${res.editionName}". Open /hiit/manage to get started!` };
}

/** Member action: toggle a manual solved checkmark on an unlocked HIIT day (external, private-group, or manually-enabled days only). */
export async function toggleHiitCheck(form: FormData) {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const user = await requireUser();
  const dayId = uuid.safeParse(form.get("dayId"));
  if (!dayId.success) return;

  const [row] = await db
    .select({
      day: hiitDays.day,
      problemKey: hiitDays.problemKey,
      groupCode: hiitDays.groupCode,
      allowManualCheck: hiitDays.allowManualCheck,
      unlockAtOverride: hiitDays.unlockAtOverride,
      editionId: hiitEditions.id,
      editionAudience: hiitEditions.audience,
      editionStatus: hiitEditions.status,
      editionUnlockTime: hiitEditions.unlockTime,
    })
    .from(hiitDays)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitDays.editionId))
    .where(and(eq(hiitDays.id, dayId.data), isNull(hiitDays.deletedAt), isNull(hiitEditions.deletedAt)));
  if (!row) return;
  if (!(await canUseHiitEdition(user, { id: row.editionId, audience: row.editionAudience }))) return;

  // Enforce unlock gate + manual-check eligibility on the server.
  if (row.editionStatus === "draft") return;
  if (row.editionStatus !== "finished" && !isHiitDayUnlockedAt(new Date(), row.day, row.editionUnlockTime, row.unlockAtOverride)) {
    return;
  }
  if (row.problemKey && !row.groupCode && !row.allowManualCheck) return;

  const [existing] = await db
    .select({ id: hiitChecks.hiitDayId })
    .from(hiitChecks)
    .where(and(eq(hiitChecks.userId, user.id), eq(hiitChecks.hiitDayId, dayId.data)));

  if (existing) {
    await db.delete(hiitChecks).where(and(eq(hiitChecks.userId, user.id), eq(hiitChecks.hiitDayId, dayId.data)));
  } else {
    const inserted = await db
      .insert(hiitChecks)
      .values({ userId: user.id, hiitDayId: dayId.data })
      .onConflictDoNothing()
      .returning({ id: hiitChecks.hiitDayId });
    if (inserted.length > 0) {
      trackServer(user.id, "hiit_checked_in", { source: "manual" }, { isTestAccount: Boolean(user.testExpiresAt) });
      if (!isTestUser(user) && user.cfHandle) {
        const uid = user.id;
        after(async () => {
          await evaluateBadges([uid], { recent: true }).catch((e) => console.error("[hiit] badge eval failed:", e));
        });
      }
    }
  }
  refreshHiit();
}

/** Member action: explicitly enroll in an active HIIT edition (for reminder opt-in & friend-invite attribution). */
export async function joinHiitEdition(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const user = await requireUser();
  if (isTestUser(user)) return { error: "Test accounts cannot enroll in HIIT." };

  const editionId = uuid.safeParse(form.get("editionId"));
  if (!editionId.success) return { error: "Invalid edition." };

  const [edition] = await db
    .select({ id: hiitEditions.id, name: hiitEditions.name, status: hiitEditions.status, audience: hiitEditions.audience })
    .from(hiitEditions)
    .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)))
    .limit(1);
  if (!edition || edition.status !== "active") {
    return { error: "Only active HIIT campaigns are open to join." };
  }
  if (!(await canUseHiitEdition(user, edition))) return { error: "This HIIT campaign is for a specific group of members." };

  let invitedByUserId: string | null = null;
  const ref = sanitizeRefHandle(String(form.get("ref") ?? ""));
  if (ref) {
    const resolved = await resolveUserByHandle(ref);
    if (
      resolved &&
      !resolved.user.hidden &&
      !resolved.user.banned &&
      !resolved.user.testExpiresAt &&
      resolved.user.id !== user.id
    ) {
      invitedByUserId = resolved.user.id;
    }
  }

  const inserted = await db
    .insert(hiitParticipants)
    .values({ editionId: edition.id, userId: user.id, invitedByUserId })
    .onConflictDoNothing()
    .returning({ userId: hiitParticipants.userId });

  if (inserted.length > 0) {
    trackServer(user.id, "hiit_joined", { edition_id: edition.id, has_referrer: Boolean(invitedByUserId) });
    revalidatePath("/hiit");
  }
  return { ok: `You're in for "${edition.name}"! Solve today's question to start your streak.` };
}

const allowFriendInvite = createBoundedRateLimiter({ maxPerWindow: 5, windowMs: 3600_000, maxTracked: 512 });

/** Member action: send a friendly in-app nudge inviting another visible Arena member to join an active HIIT edition. */
export async function inviteFriendToHiit(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const user = await requireUser();
  if (isTestUser(user)) return { error: "Test accounts cannot send invites." };

  const editionId = uuid.safeParse(form.get("editionId"));
  if (!editionId.success) return { error: "Invalid edition." };

  const handle = sanitizeRefHandle(String(form.get("handle") ?? ""));
  if (!handle) return { error: "Enter a valid Codeforces handle." };

  const [edition, resolvedTarget] = await Promise.all([
    db
      .select({
        id: hiitEditions.id,
        slug: hiitEditions.slug,
        name: hiitEditions.name,
        status: hiitEditions.status,
        audience: hiitEditions.audience,
      })
      .from(hiitEditions)
      .where(and(eq(hiitEditions.id, editionId.data), isNull(hiitEditions.deletedAt)))
      .limit(1)
      .then((r) => r[0] ?? null),
    resolveUserByHandle(handle),
  ]);

  if (!edition || edition.status !== "active") return { error: "Only active HIIT campaigns accept friend invites." };
  const target =
    resolvedTarget && !resolvedTarget.user.hidden && !resolvedTarget.user.banned && !resolvedTarget.user.testExpiresAt
      ? resolvedTarget.user
      : null;
  if (!target) return { error: `No Arena member found with handle "${handle}".` };
  if (target.id === user.id) return { error: "You can't invite yourself." };
  if (!(await canUseHiitEdition(user, edition))) return { error: "This HIIT campaign is for a specific group of members." };
  if (!(await userMatchesHiitEdition(target.id, edition))) {
    return { error: `@${target.cfHandle} isn't in this campaign's group, so they can't join it.` };
  }

  const dedupeKey = `hiit:friend:${edition.id}:${user.id}:${target.id}`;
  const [alreadyInApp, alreadyKv] = await Promise.all([
    db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.userId, target.id), eq(notifications.dedupeKey, dedupeKey)))
      .limit(1),
    getKv(`notify:once:${target.id}:${dedupeKey}`),
  ]);
  if (alreadyInApp.length > 0 || alreadyKv) {
    return { ok: `You already sent a HIIT invite to @${target.cfHandle} for this edition.` };
  }

  if (!allowFriendInvite(user.id)) return { error: "You've sent 5 invites this hour — try again in a bit." };

  const senderHandle = user.cfHandle && !user.hidden ? user.cfHandle : null;
  const senderLabel = senderHandle ? `@${senderHandle}` : "A teammate";
  const refParam = senderHandle ? `&ref=${encodeURIComponent(senderHandle)}` : "";
  const url = `/hiit?edition=${encodeURIComponent(edition.slug)}${refParam}`;

  after(async () => {
    try {
      await notifyUser(target.id, {
        category: "events",
        title: `${senderLabel} invited you to ${edition.name}`,
        body: `Join ${senderLabel} on today's HIIT daily problem on PXL Arena and build your streak together!`,
        url,
        actorId: user.id,
        dedupeKey,
      });
    } catch (e) {
      console.error("[hiit] inviteFriendToHiit notify failed:", e);
    }
  });

  trackServer(user.id, "hiit_friend_invited", { edition_id: edition.id });
  return { ok: `Sent a HIIT invite to @${target.cfHandle}!` };
}

/** Member action: refresh their Codeforces solves immediately from `/hiit` (including rate-limited Gym/Group `contest.status` fallback). */
export async function syncHiitSolves(_prev: HiitState, form: FormData): Promise<HiitState> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return { error: fg.error };
  const user = await requireUser();
  if (!user.cfHandle) return { error: "Link your Codeforces handle in Settings first." };
  const ran = await refreshMember(user.id, 15_000);
  if (!ran) return { ok: "Already checked moments ago." };
  const parsedEd = uuid.safeParse(form.get("editionId"));
  let editionId: string | null = null;
  if (parsedEd.success) {
    const [ed] = await db
      .select({ id: hiitEditions.id, audience: hiitEditions.audience })
      .from(hiitEditions)
      .where(and(eq(hiitEditions.id, parsedEd.data), isNull(hiitEditions.deletedAt)))
      .limit(1);
    if (ed && (await canUseHiitEdition(user, ed))) editionId = ed.id;
  }
  const gymAdded = await syncHiitGymSolvesForUser(user.id, editionId).catch(() => 0);
  if (gymAdded > 0 && !isTestUser(user)) {
    const uid = user.id;
    after(async () => {
      await evaluateBadges([uid], { recent: true }).catch((e) => console.error("[hiit] gym badge eval failed:", e));
    });
  }
  refreshHiit();
  if (gymAdded > 0) return { ok: `Synced latest Codeforces & Gym solves (+${gymAdded} new).` };
  return { ok: "Synced latest Codeforces solves." };
}

const allowEngagementPing = createBoundedRateLimiter({ maxPerWindow: 60, windowMs: 60_000, maxTracked: 1000 });

/**
 * Lightweight, idempotent student engagement ping for HIIT problem evaluation analytics
 * (progressive hints revealed & editorial opens). Does not revalidate RSC pages to avoid
 * interrupting students while reading.
 */
export async function recordHiitEngagement(input: {
  dayId: string;
  hintsRevealed?: number;
  openedEditorial?: boolean;
}): Promise<void> {
  const fg = await guardFeatureWrite("hiit");
  if (!fg.ok) return;
  const parsedDay = uuid.safeParse(input?.dayId);
  if (!parsedDay.success) return;

  const user = await requireUser().catch(() => null);
  if (!user || isTestUser(user)) return;
  if (!allowEngagementPing(user.id)) return;

  const hintsCount =
    typeof input.hintsRevealed === "number" && Number.isFinite(input.hintsRevealed)
      ? Math.max(0, Math.min(20, Math.floor(input.hintsRevealed)))
      : 0;
  const wantsEditorial = Boolean(input.openedEditorial);
  if (hintsCount === 0 && !wantsEditorial) return;

  const [row] = await db
    .select({
      dayId: hiitDays.id,
      editionId: hiitDays.editionId,
      day: hiitDays.day,
      hints: hiitDays.hints,
      editorial: hiitDays.editorial,
      unlockAtOverride: hiitDays.unlockAtOverride,
      editionStatus: hiitEditions.status,
      unlockTime: hiitEditions.unlockTime,
      audience: hiitEditions.audience,
    })
    .from(hiitDays)
    .innerJoin(hiitEditions, eq(hiitEditions.id, hiitDays.editionId))
    .where(and(eq(hiitDays.id, parsedDay.data), isNull(hiitDays.deletedAt), isNull(hiitEditions.deletedAt)))
    .limit(1);

  if (!row || row.editionStatus === "draft") return;
  if (!(await canUseHiitEdition(user, { id: row.editionId, audience: row.audience }))) return;
  const now = new Date(await serverNow());
  const isFinished = row.editionStatus === "finished";
  if (!isFinished && !isHiitDayUnlockedAt(now, row.day, row.unlockTime, row.unlockAtOverride)) return;

  const clampedHints = Math.min(hintsCount, row.hints.length);
  const allowEditorial =
    wantsEditorial &&
    Boolean(row.editorial) &&
    (isFinished || isHiitEditorialUnlockedAt(now, row.day, row.unlockTime, row.unlockAtOverride));
  if (clampedHints === 0 && !allowEditorial) return;

  await db
    .insert(hiitDayEngagement)
    .values({
      hiitDayId: row.dayId,
      editionId: row.editionId,
      userId: user.id,
      hintsRevealed: clampedHints,
      editorialOpenedAt: allowEditorial ? now : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [hiitDayEngagement.hiitDayId, hiitDayEngagement.userId],
      set: {
        hintsRevealed: sql`greatest(${hiitDayEngagement.hintsRevealed}, ${clampedHints})`,
        ...(allowEditorial
          ? { editorialOpenedAt: sql`coalesce(${hiitDayEngagement.editorialOpenedAt}, ${now.toISOString()}::timestamptz)` }
          : {}),
        updatedAt: now,
      },
    });
}
