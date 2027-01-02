"use server";

import { createHash } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { allowlist, allowlistInvites, clubBadges, dailyProblems, dailySolves, db, duels, kv, memberKinds, minidivs, ratingChanges, semesterHeads, solves, trackTrainers, tracks, userBadges, userCfHandleAliases, users } from "@/db";
import { logAdmin, saveAnnouncement, saveContestFilterAsAdmin, saveGlobalHomeLayoutAsAdmin, saveSetupOrderAsAdmin, setContestOverrideAsAdmin } from "@/lib/admin";
import { CONTEST_KEY_RE, MAX_DURATION_HOURS_MAX, MAX_DURATION_HOURS_MIN, parsePatternsText } from "@/lib/contest-filter";
import { generateInviteCode } from "@/lib/invites";
import {
  botGuilds,
  createTrackedDiscordInvite,
  discordConfigured,
  DiscordError,
  DISCORD_EVENTS,
  DISCORD_PINGS,
  type DiscordEvent,
  type DiscordPing,
  getDiscordConfig,
  md,
  postToDiscord,
  removeTrackedDiscordInvite,
  saveDiscordConfig,
  setupChannels,
  syncArenaRoleForLinkedMembers,
  syncTrackedDiscordInvites,
} from "@/lib/discord";
import { isTestUser } from "@/lib/auth";
import { bustTag } from "@/lib/cache";
import { claimFeedbackIssue, FEEDBACK_LIMITS, isFeedbackStatus, setFeedbackIssue, updateFeedback } from "@/lib/feedback";
import { githubIssuesConfigured, issueFor, openIssue } from "@/lib/github-issues";
import { parseHomeLayout } from "@/lib/home-blocks";
import { parseSetupOrder } from "@/lib/setup-blocks";
import { publishGuide, publishWelcome, registerCommands } from "@/lib/discord-bot";
import { prepareRunner } from "@/lib/ide-runner";
import { invalidateIdeTokenUserCache } from "@/lib/ide-contest";
import { clearJudgeAuthCache, syncJudgeAccessBestEffort } from "@/lib/judge-access";
import { clearAutoBadges } from "@/lib/badges";
import { resolveUserByHandle, resolveUsersByHandles } from "@/lib/cf-handles";
import { endPairsOf } from "@/lib/coaching";
import { normalizeCohortTags, normalizeSkillTier } from "@/lib/tournament-engine";
import { ensureDaily } from "@/lib/daily";
import { setRoundHidden } from "@/lib/live";
import { DAILY_TIERS, dailyWindow } from "@/lib/scoring";
import { refreshMember, syncAll } from "@/lib/sync";
import { autoMatchTle, claimTle, importTleRows } from "@/lib/tle-legacy";
import { parseTleExport } from "@/lib/tle-legacy-rules";
import { type ReactionKind, recordTestReaction, type TestActor } from "@/lib/test-accounts";
import { ammanDateTime, handleList } from "@/lib/track-input";
import { currentSemester, startSemester } from "@/lib/semesters";
import { getTrack, membersByHandles } from "@/lib/tracks";
import { emailReplyTo, sendEmail } from "@/lib/email";
import { getNotifyConfig, notifyUser, recordEmailStatus, saveNotifyConfig, sendBroadcast } from "@/lib/notify";
import {
  bumpPolicyVersion,
  invalidatePolicyCache,
  isTargetUserSuper,
  requireCapability,
  requireSuperAdmin,
  rolesForUsers,
  setUserRoles,
} from "@/lib/policy";
import { pushPolicyToSubscribersBestEffort } from "@/lib/policy-sync";
import { setProdDeployPauseState } from "@/lib/prod-deploy-pause";
import {
  ACTIVE_NOTIFY_CATEGORY_KEYS,
  isNotifyCategory,
  type NotifyChannel,
  readNotifyOverrides,
  sanitizeDiscordInviteUrl,
  sanitizeEmailFooterNote,
  sanitizeNotificationUrl,
  sanitizeReplyToEmail,
  sanitizeSocialUrl,
} from "@/lib/notify-rules";

// Every admin action: checks the caller is an admin, does one thing, writes
// it to the activity log, and refreshes /admin. Forms that show a message
// return AdminState; plain buttons return nothing.

export type AdminState = { error?: string; ok?: string } | undefined;

const done = () => revalidatePath("/admin");

/**
 * Ephemeral test accounts never mutate production tables or fire external
 * Discord/GitHub calls from /admin. Instead, record a test reaction so the
 * developer can verify the action fired and inspect its payload.
 */
async function testIntercept(
  actor: TestActor,
  kind: ReactionKind,
  action: string,
  summary: string,
  payload: Record<string, unknown> = {},
): Promise<AdminState | null> {
  if (!isTestUser(actor)) return null;
  await recordTestReaction(actor, kind, action, summary, payload);
  done();
  return { ok: `[TEST MODE] Simulated: ${summary}` };
}

const uuid = z.string().uuid();
const emailList = (raw: FormDataEntryValue | null) =>
  String(raw ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/** "YYYY-MM-DD" from a date input → end of that day in Amman, or null if empty. */
function endOfDay(raw: FormDataEntryValue | null) {
  const v = String(raw ?? "");
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error("Pick a valid date.");
  const d = new Date(`${v}T23:59:59+03:00`);
  if (!Number.isFinite(d.getTime())) throw new Error("Pick a valid date.");
  return d;
}

async function kindExists(slug: string) {
  const [k] = await db.select({ slug: memberKinds.slug }).from(memberKinds).where(eq(memberKinds.slug, slug));
  return Boolean(k);
}

// ---------------------------------------------------------------------------
// Allowlist: people without a @std.psut.edu.jo email
// ---------------------------------------------------------------------------

const emailSchema = z.string().email();

/** An allowlist form's member type, note and end date, or what's wrong with them. */
async function allowlistEntry(form: FormData): Promise<{ kind: string; note: string | null; expiresAt: Date | null } | { error: string }> {
  const kind = String(form.get("kind") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 200) || null;
  if (!(await kindExists(kind))) return { error: "Pick a member type." };
  try {
    return { kind, note, expiresAt: endOfDay(form.get("expires")) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Add one or many emails (pasted, separated by spaces, commas or new lines). Existing entries are updated. */
export async function addToAllowlist(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.access");
  const emails = [...new Set(emailList(form.get("emails")))];
  if (!emails.length) return { error: "Enter at least one email." };
  const bad = emails.filter((e) => !emailSchema.safeParse(e).success);
  if (bad.length) return { error: `Not valid emails: ${bad.join(", ")}` };
  if (emails.length > 200) return { error: "At most 200 emails at once." };
  const entry = await allowlistEntry(form);
  if ("error" in entry) return entry;
  const { kind, note, expiresAt } = entry;
  if (expiresAt && expiresAt <= new Date()) return { error: "The end date is already in the past." };
  const sim = await testIntercept(admin, "admin", "allowlist.add", `Add ${emails.length} email(s) as ${kind}`, { emails, kind, note });
  if (sim) return sim;
  await db
    .insert(allowlist)
    .values(emails.map((email) => ({ email, kind, note, expiresAt, addedBy: admin.id })))
    .onConflictDoUpdate({ target: allowlist.email, set: { kind, note, expiresAt } });
  await logAdmin(admin, "allowlist.add", emails.join(", "), `${kind}${expiresAt ? ` until ${String(form.get("expires"))}` : ""}${note ? ` · ${note}` : ""}`);
  done();
  return { ok: `${emails.length === 1 ? emails[0] : `${emails.length} people`} can now sign in as ${kind}.` };
}

/** Change an entry's type, note or end date. */
export async function updateAllowlist(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.access");
  const email = String(form.get("email") ?? "").toLowerCase();
  const entry = await allowlistEntry(form);
  if ("error" in entry) return entry;
  const { kind, note, expiresAt } = entry;
  const sim = await testIntercept(admin, "admin", "allowlist.edit", `Update allowlist entry ${email} (${kind})`, { email, kind, note });
  if (sim) return sim;
  await db.update(allowlist).set({ kind, note, expiresAt }).where(eq(allowlist.email, email));
  // Keep a member who already joined on the same type.
  await db.update(users).set({ kind }).where(and(eq(users.email, email), sql`${users.kind} <> 'student'`));
  await logAdmin(admin, "allowlist.edit", email, `${kind}${expiresAt ? ` until ${String(form.get("expires"))}` : " · no end date"}`);
  done();
  return { ok: `Saved ${email}.` };
}

/** Remove access. If they already joined, they are signed out everywhere and can't sign back in. */
export async function removeFromAllowlist(form: FormData) {
  const { user: admin } = await requireCapability("admin.access");
  const email = String(form.get("email") ?? "").toLowerCase();
  if (await testIntercept(admin, "admin", "allowlist.remove", `Remove ${email} from allowlist`, { email })) return;
  const deleted = await db.delete(allowlist).where(eq(allowlist.email, email)).returning({ email: allowlist.email });
  if (deleted.length === 0) return;
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(and(eq(users.email, email), eq(users.isAdmin, false)));
  clearJudgeAuthCache();
  invalidateIdeTokenUserCache();
  await logAdmin(admin, "allowlist.remove", email);
  done();
}

// ---------------------------------------------------------------------------
// Allowlist invite links
// ---------------------------------------------------------------------------

/** Create a shareable invite link that allowlists visitors when they sign in with Google. */
export async function createAllowlistInvite(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.access");
  const label = String(form.get("label") ?? "").trim().slice(0, 80);
  if (label.length < 2) return { error: "Give the invite link a clear label (2+ characters)." };

  const kind = String(form.get("kind") ?? "");
  if (kind === "student" || !(await kindExists(kind))) return { error: "Pick a non-student member type." };

  const note = String(form.get("note") ?? "").trim().slice(0, 200) || null;
  const rawMax = String(form.get("maxUses") ?? "").trim();
  let maxUses: number | null = null;
  if (rawMax) {
    const parsed = Number(rawMax);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10_000) {
      return { error: "Max uses must be a whole number between 1 and 10,000 (or leave blank for unlimited)." };
    }
    maxUses = parsed;
  }

  let expiresAt: Date | null = null;
  let accessExpiresAt: Date | null = null;
  try {
    expiresAt = endOfDay(form.get("expires"));
    accessExpiresAt = endOfDay(form.get("accessExpires"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const now = new Date();
  if (expiresAt && expiresAt <= now) return { error: "Link expiry date is already in the past." };
  if (accessExpiresAt && accessExpiresAt <= now) return { error: "Member access end date is already in the past." };

  const sim = await testIntercept(admin, "admin", "allowlist.invite.create", `Create invite link "${label}" (${kind})`, {
    label,
    kind,
    maxUses,
  });
  if (sim) return sim;

  const code = generateInviteCode();
  await db.insert(allowlistInvites).values({
    code,
    label,
    kind,
    note,
    maxUses,
    expiresAt,
    accessExpiresAt,
    createdBy: admin.id,
  });
  await logAdmin(
    admin,
    "allowlist.invite.create",
    label,
    `${kind}${maxUses ? ` · max ${maxUses}` : " · unlimited"}${expiresAt ? ` · link until ${String(form.get("expires"))}` : ""}`,
  );
  done();
  return { ok: `Invite link "${label}" created. Copy and share it below.` };
}

/** Revoke or reactivate an invite link without losing its redemption history. */
export async function toggleAllowlistInvite(form: FormData) {
  const { user: admin } = await requireCapability("admin.access");
  const id = String(form.get("id") ?? "");
  const revoke = form.get("revoke") === "1";
  if (!uuid.safeParse(id).success) return;
  const [inv] = await db.select().from(allowlistInvites).where(eq(allowlistInvites.id, id));
  if (!inv) return;
  if (
    await testIntercept(
      admin,
      "admin",
      revoke ? "allowlist.invite.revoke" : "allowlist.invite.reactivate",
      `${revoke ? "Revoke" : "Reactivate"} invite "${inv.label}"`,
      { id },
    )
  ) {
    return;
  }
  await db
    .update(allowlistInvites)
    .set({ revokedAt: revoke ? new Date() : null })
    .where(eq(allowlistInvites.id, id));
  await logAdmin(admin, revoke ? "allowlist.invite.revoke" : "allowlist.invite.reactivate", inv.label);
  done();
}

/** Permanently delete an invite link record. Already-allowlisted members keep their access. */
export async function deleteAllowlistInvite(form: FormData) {
  const { user: admin } = await requireCapability("admin.access");
  const id = String(form.get("id") ?? "");
  if (!uuid.safeParse(id).success) return;
  const [inv] = await db.select().from(allowlistInvites).where(eq(allowlistInvites.id, id));
  if (!inv) return;
  if (await testIntercept(admin, "admin", "allowlist.invite.delete", `Delete invite "${inv.label}"`, { id })) return;
  await db.delete(allowlistInvites).where(eq(allowlistInvites.id, id));
  await logAdmin(admin, "allowlist.invite.delete", inv.label);
  done();
}

// ---------------------------------------------------------------------------
// Member types
// ---------------------------------------------------------------------------

const kindSchema = z.object({
  label: z.string().trim().min(2, "Give the type a name (2+ characters).").max(30),
  description: z.string().trim().max(140),
});

export async function createKind(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.kinds");
  const parsed = kindSchema.safeParse({ label: form.get("label"), description: form.get("description") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const slug = parsed.data.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
  if (!slug) return { error: "Use some letters or numbers in the name." };
  if (await kindExists(slug)) return { error: `There is already a "${slug}" type.` };
  const sim = await testIntercept(admin, "admin", "kind.create", `Create member type "${parsed.data.label}"`, { slug });
  if (sim) return sim;
  await db.insert(memberKinds).values({ slug, label: parsed.data.label, description: parsed.data.description || null });
  await logAdmin(admin, "kind.create", slug, parsed.data.label);
  done();
  return { ok: `Type "${parsed.data.label}" created. Pick it when allowlisting someone.` };
}

export async function updateKind(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.kinds");
  const slug = String(form.get("slug") ?? "");
  const parsed = kindSchema.safeParse({ label: form.get("label"), description: form.get("description") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const sim = await testIntercept(admin, "admin", "kind.edit", `Rename member type "${slug}" → "${parsed.data.label}"`, { slug });
  if (sim) return sim;
  await db.update(memberKinds).set({ label: parsed.data.label, description: parsed.data.description || null }).where(eq(memberKinds.slug, slug));
  await logAdmin(admin, "kind.edit", slug, parsed.data.label);
  done();
  return { ok: "Saved." };
}

/** Delete a custom type nobody uses (built-in types can't be deleted). */
export async function deleteKind(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.kinds");
  const slug = String(form.get("slug") ?? "");
  const [k] = await db.select().from(memberKinds).where(eq(memberKinds.slug, slug));
  if (!k) return { error: "That type no longer exists." };
  if (k.builtIn) return { error: "Built-in types can't be deleted (you can rename them)." };
  const [[m], [a], [inv]] = await Promise.all([
    db.select({ n: count() }).from(users).where(eq(users.kind, slug)),
    db.select({ n: count() }).from(allowlist).where(eq(allowlist.kind, slug)),
    db.select({ n: count() }).from(allowlistInvites).where(eq(allowlistInvites.kind, slug)),
  ]);
  if (m.n || a.n || inv.n) {
    return {
      error: `Still used by ${m.n} member(s), ${a.n} allowlist entr${a.n === 1 ? "y" : "ies"}, and ${inv.n} invite link(s). Move or delete them first.`,
    };
  }
  const sim = await testIntercept(admin, "admin", "kind.delete", `Delete member type "${k.label}"`, { slug });
  if (sim) return sim;
  await db.delete(memberKinds).where(eq(memberKinds.slug, slug));
  await logAdmin(admin, "kind.delete", slug);
  done();
  return { ok: `Deleted "${k.label}".` };
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const memberAction = z.enum([
  "ban",
  "unban",
  "hide",
  "unhide",
  "make-admin",
  "remove-admin",
  "make-developer",
  "remove-developer",
  "make-committee",
  "remove-committee",
  "unlink",
  "sign-out",
  "resync",
]);

const ROLE_MUTATION_ACTIONS = new Set([
  "make-admin",
  "remove-admin",
  "make-developer",
  "remove-developer",
  "make-committee",
  "remove-committee",
]);

export async function updateMember(form: FormData) {
  const { user: admin, policy } = await requireCapability("admin.members");
  const id = uuid.parse(form.get("id"));
  const action = memberAction.parse(form.get("action"));
  if (ROLE_MUTATION_ACTIONS.has(action)) {
    if (!policy.can("admin.members.roles")) return;
    if ((action === "make-admin" || action === "remove-admin") && !policy.isSuper) return;
  }
  if (id === admin.id && (action === "ban" || action === "remove-admin")) return;
  const [m] = await db
    .select({
      handle: users.cfHandle,
      email: users.email,
      isAdmin: users.isAdmin,
      isDeveloper: users.isDeveloper,
      isCommittee: users.isCommittee,
    })
    .from(users)
    .where(eq(users.id, id));
  if (!m) return;
  const restrictedOnSuper =
    action === "ban" || action === "unlink" || action === "sign-out" || ROLE_MUTATION_ACTIONS.has(action);
  if (!policy.isSuper && restrictedOnSuper && (await isTargetUserSuper(id))) {
    return;
  }
  const label = m.handle ?? m.email;
  if (await testIntercept(admin, "admin", `member.${action}`, `Member action ${action} on ${label}`, { id, action })) return;

  if (action === "unlink") {
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ cfHandle: null, cfHandleLower: null, cfVerifiedAt: null, cfRating: null, cfMaxRating: null, cfRank: null, cfAvatar: null, cfLastSubmissionId: null, cfSyncedAt: null, lastSolvedAt: null })
        .where(eq(users.id, id));
      await tx.delete(userCfHandleAliases).where(eq(userCfHandleAliases.userId, id));
      await tx.delete(solves).where(eq(solves.userId, id));
      await tx.delete(ratingChanges).where(eq(ratingChanges.userId, id));
    });
    await clearAutoBadges(id);
  } else if (action === "resync") {
    try {
      await refreshMember(id, 0);
    } catch (e) {
      await logAdmin(admin, "member.resync-failed", label, (e as Error).message);
      done();
      return;
    }
  } else if (ROLE_MUTATION_ACTIONS.has(action)) {
    const currentMap = await rolesForUsers([id]);
    const nextSlugs = new Set(currentMap.get(id) ?? []);
    if (m.isAdmin) nextSlugs.add("admin");
    if (m.isDeveloper) nextSlugs.add("developer");
    if (m.isCommittee) nextSlugs.add("committee");
    if (action === "make-admin") nextSlugs.add("admin");
    else if (action === "remove-admin") nextSlugs.delete("admin");
    else if (action === "make-developer") nextSlugs.add("developer");
    else if (action === "remove-developer") nextSlugs.delete("developer");
    else if (action === "make-committee") nextSlugs.add("committee");
    else if (action === "remove-committee") nextSlugs.delete("committee");
    const res = await setUserRoles(admin.id, id, [...nextSlugs], policy.isSuper);
    if (!res.ok) return;
    clearJudgeAuthCache();
    after(() => {
      void syncJudgeAccessBestEffort();
      void pushPolicyToSubscribersBestEffort();
    });
  } else {
    const bump = { sessionVersion: sql`${users.sessionVersion} + 1` };
    const patch = {
      // Banning also ends their open sessions.
      ban: { banned: true, ...bump },
      unban: { banned: false },
      hide: { hidden: true },
      unhide: { hidden: false },
      "sign-out": bump,
    }[action as "ban" | "unban" | "hide" | "unhide" | "sign-out"];
    if (action === "ban" || action === "unban") {
      await db.transaction(async (tx) => {
        await tx.update(users).set(patch).where(eq(users.id, id));
        await bumpPolicyVersion(tx);
      });
      invalidatePolicyCache();
    } else {
      await db.update(users).set(patch).where(eq(users.id, id));
    }
    if (action === "ban" || action === "unban" || action === "hide" || action === "unhide") bustTag("boards");
    if (action === "ban" || action === "unban" || action === "sign-out") {
      clearJudgeAuthCache();
      invalidateIdeTokenUserCache(id);
      if (action !== "sign-out") {
        after(() => {
          void syncJudgeAccessBestEffort();
          void pushPolicyToSubscribersBestEffort();
        });
      }
    }
  }
  await logAdmin(admin, `member.${action}`, label);
  done();
}

export async function setMemberKind(form: FormData) {
  const { user: admin } = await requireCapability("admin.members");
  const id = uuid.parse(form.get("id"));
  const kind = String(form.get("kind") ?? "");
  if (!(await kindExists(kind))) return;
  if (await testIntercept(admin, "admin", "member.kind", `Set member ${id} kind to ${kind}`, { id, kind })) return;
  const [m] = await db.update(users).set({ kind }).where(eq(users.id, id)).returning({ handle: users.cfHandle, email: users.email });
  if (m) await logAdmin(admin, "member.kind", m.handle ?? m.email, kind);
  done();
}

export async function setMemberBatch(form: FormData) {
  const { user: admin } = await requireCapability("admin.members");
  const id = uuid.parse(form.get("id"));
  const raw = String(form.get("batch") ?? "");
  const year = new Date().getFullYear();
  const batch = raw ? Number(raw) : null;
  if (batch !== null && (!Number.isInteger(batch) || batch < 2000 || batch > year)) return;
  if (await testIntercept(admin, "admin", "member.batch", `Set member ${id} batch to ${batch ?? "cleared"}`, { id, batch })) return;
  const [m] = await db.update(users).set({ batch }).where(eq(users.id, id)).returning({ handle: users.cfHandle, email: users.email });
  if (m) await logAdmin(admin, "member.batch", m.handle ?? m.email, batch ? String(batch) : "cleared");
  bustTag("boards");
  done();
}

export async function setMemberSkillProfile(form: FormData) {
  const { user: admin } = await requireCapability("admin.members");
  const id = uuid.parse(form.get("id"));
  const skillTier = normalizeSkillTier(form.get("skillTier"));
  const cohortTags = normalizeCohortTags(String(form.get("cohortTags") ?? ""));
  if (
    await testIntercept(
      admin,
      "admin",
      "member.skill_tier",
      `Set member ${id} skill tier to ${skillTier ?? "auto"} (${cohortTags.join(", ") || "no cohorts"})`,
      { id, skillTier, cohortTags },
    )
  ) {
    return;
  }
  const [m] = await db
    .update(users)
    .set({ skillTier, cohortTags })
    .where(eq(users.id, id))
    .returning({ handle: users.cfHandle, email: users.email });
  if (m) {
    await logAdmin(
      admin,
      "member.skill_tier",
      m.handle ?? m.email,
      `${skillTier ?? "auto"}${cohortTags.length ? ` [${cohortTags.join(", ")}]` : ""}`,
    );
  }
  revalidatePath("/tournaments");
  done();
}

/** Delete an account and everything tied to it (for privacy requests). The admin types the email to confirm. */
export async function deleteMember(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin, policy } = await requireCapability("admin.members");
  const id = uuid.parse(form.get("id"));
  const [m] = await db.select().from(users).where(eq(users.id, id));
  if (!m) return { error: "That account no longer exists." };
  if (m.id === admin.id) return { error: "You can't delete your own account here." };
  if (!policy.isSuper && (await isTargetUserSuper(id))) return { error: "Only a super-admin can delete a super-admin account." };
  if (String(form.get("confirm") ?? "").trim().toLowerCase() !== m.email) return { error: `Type ${m.email} to confirm.` };
  const sim = await testIntercept(admin, "admin", "member.delete", `Delete member ${m.cfHandle ?? m.email}`, { id, email: m.email });
  if (sim) return sim;
  // Their pairs stay in the archive, but end first so their trainees can get a new coach.
  await endPairsOf(id, admin.id);
  await db.delete(users).where(eq(users.id, id));
  clearJudgeAuthCache();
  after(() => syncJudgeAccessBestEffort());
  await logAdmin(admin, "member.delete", m.cfHandle ?? m.email, m.email);
  done();
  return { ok: `Deleted ${m.cfHandle ?? m.email} and all their data.` };
}

// ---------------------------------------------------------------------------
// GIT GUD points from the old TLE bot
// ---------------------------------------------------------------------------

export async function importTle(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.members");
  const parsed = parseTleExport(String(form.get("json") ?? ""));
  if (!parsed.ok) return { error: parsed.error };
  const sim = await testIntercept(admin, "admin", "tle.import", `Import ${parsed.rows.length} old-bot rows`);
  if (sim) return sim;
  await importTleRows(parsed.rows);
  const claimed = await autoMatchTle();
  const gp = parsed.rows.reduce((s, r) => s + r.gp, 0);
  await logAdmin(admin, "tle.import", `${parsed.rows.length} rows`, `${gp} GP, ${claimed} claimed`);
  done();
  const warn = parsed.mismatches.length ? ` Score doesn't match solves for: ${parsed.mismatches.join(", ")}.` : "";
  return { ok: `Imported ${parsed.rows.length} people (${gp} GP). ${claimed} matched a member.${warn}` };
}

export async function autoMatchTleNow(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.members");
  const sim = await testIntercept(admin, "admin", "tle.match", "Match old-bot GP to members");
  if (sim) return sim;
  const claimed = await autoMatchTle();
  await logAdmin(admin, "tle.match", null, `${claimed} claimed`);
  done();
  return { ok: claimed ? `${claimed} more matched.` : "Nobody new matched." };
}

export async function assignTle(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.members");
  const discordId = String(form.get("discordId") ?? "");
  const handle = String(form.get("handle") ?? "").trim().toLowerCase();
  if (!handle) return { error: "Type the member's Codeforces handle." };
  const resolved = await resolveUserByHandle(handle);
  if (!resolved) return { error: `No member has the handle "${handle}" yet.` };
  const m = { id: resolved.user.id, handle: resolved.user.cfHandle };
  const sim = await testIntercept(admin, "admin", "tle.assign", `Give old-bot GP ${discordId} to ${m.handle}`, { discordId });
  if (sim) return sim;
  const gp = await claimTle(discordId, m.id);
  if (gp == null) return { error: `Not given: that row is already claimed, or ${m.handle} already has old-bot GP.` };
  await logAdmin(admin, "tle.assign", m.handle, `${gp} GP from Discord ${discordId}`);
  done();
  return { ok: `Gave ${gp} GP to ${m.handle}.` };
}

// ---------------------------------------------------------------------------
// Sync, season, announcement
// ---------------------------------------------------------------------------

export async function setSeasonStart(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.data");
  const raw = String(form.get("date") ?? "");
  const sim = await testIntercept(admin, "admin", raw ? "season.set" : "season.reset", raw ? `Set season start to ${raw}` : "Reset season start");
  if (sim) return sim;
  if (!raw) {
    await db.delete(kv).where(eq(kv.key, "season:start"));
    await logAdmin(admin, "season.reset");
    revalidatePath("/", "layout");
    return { ok: "Season start reset to the automatic semester date." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: "Pick a date." };
  const value = new Date(`${raw}T00:00:00+03:00`).toISOString();
  await db.insert(kv).values({ key: "season:start", value }).onConflictDoUpdate({ target: kv.key, set: { value, updatedAt: new Date() } });
  await logAdmin(admin, "season.set", raw);
  revalidatePath("/", "layout");
  return { ok: `Season now starts ${raw}.` };
}

export async function setProdDeployPaused(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireSuperAdmin();
  const paused = String(form.get("paused") ?? "") === "1";
  const reason = String(form.get("reason") ?? "").trim() || null;
  const sim = await testIntercept(
    admin,
    "admin",
    paused ? "deploy.pause" : "deploy.resume",
    paused ? `Pause Arena prod auto-deploys${reason ? ` (${reason})` : ""}` : "Resume Arena prod auto-deploys",
    { paused, reason },
  );
  if (sim) return sim;
  const actorLabel = admin.cfHandle || admin.email;
  const saved = await setProdDeployPauseState({ paused, updatedBy: actorLabel, reason });
  await logAdmin(
    admin,
    paused ? "deploy.pause" : "deploy.resume",
    "arena-prod",
    saved.reason ?? (paused ? "Scheduled prod auto-deploys paused" : "Scheduled prod auto-deploys resumed"),
  );
  revalidatePath("/admin");
  revalidatePath("/icpc", "layout");
  return {
    ok: paused
      ? "Scheduled Arena prod auto-deploys are now PAUSED (manual GitHub workflow runs still work)."
      : "Scheduled Arena prod auto-deploys are RESUMED (daily 15:00 Amman promotion active).",
  };
}

export async function syncNow(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.data");
  const sim = await testIntercept(admin, "admin", "sync.run", "Run full Codeforces sync");
  if (sim) return sim;
  try {
    const r = await syncAll({ daily: true });
    revalidatePath("/", "layout");
    if (r.skipped) return { error: `Skipped: ${r.skipped}.` };
    await logAdmin(admin, "sync.run", null, `${r.refreshed}/${r.members} members`);
    return {
      ok: `Synced ${r.refreshed}/${r.members} members${r.problems ? `, ${r.problems} problems` : ""}.${r.errors?.length ? ` Errors: ${r.errors.join("; ")}` : ""}`,
    };
  } catch (e) {
    return { error: `Sync failed: ${(e as Error).message}` };
  }
}

const announcementSchema = z.object({
  text: z.string().trim().min(3, "Write the announcement.").max(280),
  tone: z.enum(["info", "warning", "celebrate"]),
  link: z.union([z.literal(""), z.string().trim().url("The link must be a full URL (https://…).").startsWith("https://", "Use an https:// link.")]),
});

/** The site-wide banner (and optional Discord post): anyone with club.announcements (admins, committee, head of training). */
export async function setAnnouncement(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.announcements");
  if (form.get("clear") === "1") {
    const sim = await testIntercept(admin, "admin", "announcement.clear", "Clear site-wide announcement");
    if (sim) return sim;
    await saveAnnouncement(null);
    await logAdmin(admin, "announcement.clear");
    revalidatePath("/", "layout");
    return { ok: "Announcement removed." };
  }
  const parsed = announcementSchema.safeParse({ text: form.get("text"), tone: form.get("tone"), link: form.get("link") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  let until: Date | null;
  try {
    until = endOfDay(form.get("until"));
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (isTestUser(admin)) {
    const alsoDiscord = form.get("discord") === "1";
    await recordTestReaction(
      admin,
      alsoDiscord ? "discord" : "admin",
      alsoDiscord ? "announcement.set+discord" : "announcement.set",
      `Set announcement "${parsed.data.text}"${alsoDiscord ? " + post to #arena-announcements" : ""}`,
      { ...parsed.data, discord: alsoDiscord, ping: form.get("ping") === "1" },
    );
    done();
    return { ok: `[TEST MODE] Simulated announcement${alsoDiscord ? " + Discord post" : ""}.` };
  }
  await saveAnnouncement({ ...parsed.data, link: parsed.data.link || null, until: until?.toISOString() ?? null });
  await logAdmin(admin, "announcement.set", null, parsed.data.text);
  revalidatePath("/", "layout");
  if (form.get("discord") === "1") {
    const color = { info: 0x0085ca, celebrate: 0x3ddc5f, warning: 0xf2b134 }[parsed.data.tone];
    const posted = await postToDiscord(
      "announce",
      { embeds: [{ title: "📣 PXL Arena", description: md(parsed.data.text), url: parsed.data.link || undefined, color }] },
      form.get("ping") === "1" ? "announcements" : undefined,
    );
    return posted ? { ok: "Announcement is live on every page and posted in #arena-announcements." } : { error: "Live on the site, but posting to Discord failed (is it set up under DISCORD?)." };
  }
  return { ok: "Announcement is live on every page." };
}

// ---------------------------------------------------------------------------
// Games: Daily Gud, duels, Mini Divs
// ---------------------------------------------------------------------------

/** Replace today's problem for one tier (e.g. a broken or leaked problem). Its solves so far are removed. */
export async function rerollDaily(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.games");
  const tier = Number(form.get("tier"));
  if (!(DAILY_TIERS as readonly number[]).includes(tier)) return { error: "Pick a tier." };
  const sim = await testIntercept(admin, "admin", "daily.reroll", `Reroll today's Daily Gud tier ${tier}`, { tier });
  if (sim) return sim;
  const { day } = dailyWindow();
  const [old] = await db.select().from(dailyProblems).where(and(eq(dailyProblems.day, day), eq(dailyProblems.tier, tier)));
  await db.delete(dailySolves).where(and(eq(dailySolves.day, day), eq(dailySolves.tier, tier)));
  await db.delete(dailyProblems).where(and(eq(dailyProblems.day, day), eq(dailyProblems.tier, tier)));
  const { problems } = await ensureDaily();
  const fresh = problems.find((p) => p.tier === tier);
  await logAdmin(admin, "daily.reroll", `${day} · ${tier}`, `${old?.problemKey ?? "none"} → ${fresh?.problemKey ?? "none"}`);
  revalidatePath("/", "layout");
  return fresh ? { ok: `Today's ${tier} is now ${fresh.problemKey.replace("-", "")} · ${fresh.problemName}.` } : { error: "No fresh problem found for that tier." };
}

/** Stop a pending or running duel without a result (no rating change). */
export async function cancelDuelAsAdmin(form: FormData) {
  const { user: admin } = await requireCapability("club.games");
  const id = uuid.parse(form.get("id"));
  if (await testIntercept(admin, "admin", "duel.cancel", `Cancel duel ${id}`, { id })) return;
  const [d] = await db
    .update(duels)
    .set({ status: "cancelled", startsAt: null, endsAt: null })
    .where(and(eq(duels.id, id), inArray(duels.status, ["pending", "active"])))
    .returning({ id: duels.id });
  if (d) {
    const { endContestSessionForTarget } = await import("@/lib/ide-contest");
    await endContestSessionForTarget({ duelId: id }).catch(() => {});
    await logAdmin(admin, "duel.cancel", id);
  }
  revalidatePath("/", "layout");
}

/** Stop a Mini Div in its lobby or while running. */
export async function cancelMinidivAsAdmin(form: FormData) {
  const { user: admin } = await requireCapability("club.games");
  const id = uuid.parse(form.get("id"));
  if (await testIntercept(admin, "admin", "minidiv.cancel", `Cancel Mini Div ${id}`, { id })) return;
  const [m] = await db
    .update(minidivs)
    .set({ status: "cancelled" })
    .where(and(eq(minidivs.id, id), inArray(minidivs.status, ["lobby", "running"])))
    .returning({ title: minidivs.title });
  if (m) await logAdmin(admin, "minidiv.cancel", m.title);
  revalidatePath("/", "layout");
}

/** Hide a Codeforces round everywhere (an unrated round the name check missed), or show it again. From the Live tab. */
export async function setLiveRoundHidden(form: FormData) {
  const { user: admin } = await requireCapability("club.games");
  const hide = form.get("hide") === "1";
  const round = { id: z.coerce.number().int().positive().parse(form.get("id")), name: z.string().trim().min(1).max(200).parse(form.get("name")) };
  const action = hide ? "round.hide" : "round.show";
  if (await testIntercept(admin, "admin", action, `${hide ? "Hide" : "Show"} round ${round.name}`, round)) return;
  await setRoundHidden(round, hide);
  await logAdmin(admin, action, round.name, String(round.id));
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Club badges (Marathon finalist, PCPC team…)
// ---------------------------------------------------------------------------

const clubSchema = z.object({
  name: z.string().trim().min(2, "Give it a name.").max(40),
  icon: z.string().trim().min(1, "Pick an icon (one or two characters).").max(2),
  description: z.string().trim().min(3, "Say what it's for.").max(140),
});

/** Create a badge, or update the icon and description of the one with that name. */
export async function createClubBadge(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.badges");
  const parsed = clubSchema.safeParse({ name: form.get("name"), icon: form.get("icon"), description: form.get("description") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const slug = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!slug) return { error: "Use some letters or numbers in the name." };
  const sim = await testIntercept(admin, "admin", "badge.save", `Create/update club badge "${parsed.data.name.toUpperCase()}"`, { slug });
  if (sim) return sim;
  await db
    .insert(clubBadges)
    .values({ slug, ...parsed.data, name: parsed.data.name.toUpperCase() })
    .onConflictDoUpdate({ target: clubBadges.slug, set: { icon: parsed.data.icon, description: parsed.data.description } });
  bustTag("badges");
  await logAdmin(admin, "badge.save", parsed.data.name.toUpperCase());
  done();
  return { ok: `Badge "${parsed.data.name.toUpperCase()}" is ready to award.` };
}

export async function awardClubBadge(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.badges");
  const slug = z.string().min(1).parse(form.get("slug"));
  const handles = String(form.get("handles") ?? "")
    .split(/[\s,;]+/)
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!handles.length) return { error: "Enter at least one handle." };
  const sim = await testIntercept(admin, "admin", "badge.award", `Award club badge "${slug}" to ${handles.join(", ")}`, { slug, handles });
  if (sim) return sim;
  const resolvedMap = await resolveUsersByHandles(handles);
  const seenIds = new Set<string>();
  const found: { id: string; handle: string }[] = [];
  const missing: string[] = [];
  for (const h of handles) {
    const hit = resolvedMap.get(h);
    if (!hit) {
      missing.push(h);
      continue;
    }
    if (!seenIds.has(hit.user.id)) {
      seenIds.add(hit.user.id);
      found.push({ id: hit.user.id, handle: hit.user.cfHandle });
    }
  }
  if (found.length) {
    await db
      .insert(userBadges)
      .values(found.map((f) => ({ userId: f.id, badgeId: `club:${slug}`, awardedBy: admin.id })))
      .onConflictDoNothing();
    bustTag("badges");
    await logAdmin(admin, "badge.award", found.map((f) => f.handle).join(", "), slug);
  }
  done();
  return found.length
    ? { ok: `Awarded to ${found.map((f) => f.handle).join(", ")}.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}` }
    : { error: `No Arena members with those handles: ${missing.join(", ")}.` };
}

export async function revokeClubBadge(form: FormData) {
  const { user: admin } = await requireCapability("club.badges");
  const slug = z.string().min(1).parse(form.get("slug"));
  const userId = uuid.parse(form.get("userId"));
  if (await testIntercept(admin, "admin", "badge.revoke", `Revoke club badge "${slug}" from ${userId}`, { slug, userId })) return;
  await db.delete(userBadges).where(and(eq(userBadges.userId, userId), eq(userBadges.badgeId, `club:${slug}`)));
  bustTag("badges");
  await logAdmin(admin, "badge.revoke", userId, slug);
  done();
}

export async function deleteClubBadge(form: FormData) {
  const { user: admin } = await requireCapability("club.badges");
  const slug = z.string().min(1).parse(form.get("slug"));
  if (await testIntercept(admin, "admin", "badge.delete", `Delete club badge "${slug}"`, { slug })) return;
  await db.delete(userBadges).where(eq(userBadges.badgeId, `club:${slug}`));
  await db.delete(clubBadges).where(eq(clubBadges.slug, slug));
  bustTag("badges");
  await logAdmin(admin, "badge.delete", slug);
  done();
}

// ---------------------------------------------------------------------------
// Discord (the PXL bot)
// ---------------------------------------------------------------------------

/** Pick the server the bot posts in (from the servers it has been invited to). */
export async function setDiscordGuild(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const id = String(form.get("guild") ?? "");
  const sim = await testIntercept(admin, "discord", "discord.server", `Set Discord server to ${id}`, { guildId: id });
  if (sim) return sim;
  if (!discordConfigured()) return { error: "Add DISCORD_BOT_TOKEN to the environment first." };
  const guild = (await botGuilds().catch(() => [])).find((g) => g.id === id);
  if (!guild) return { error: "The bot isn't in that server. Invite it first." };
  await saveDiscordConfig({ guildId: guild.id, guildName: guild.name });
  await logAdmin(admin, "discord.server", guild.name);
  done();
  return { ok: `Using ${guild.name}. Now create the channels.` };
}

/** Create or repair the PXL ARENA channels and their permissions. */
export async function setupDiscordChannels(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const sim = await testIntercept(admin, "discord", "discord.channels", "Create/repair Discord channels and permissions");
  if (sim) return sim;
  const config = await getDiscordConfig();
  if (!config.guildId) return { error: "Pick the server first." };
  try {
    const c = await setupChannels(config.guildId);
    await logAdmin(admin, "discord.channels", config.guildName, `#arena ${c.arenaChannelId} · #arena-announcements ${c.announceChannelId} · #contest-announcements ${c.contestsChannelId}`);
    done();
    return { ok: "The @Arena role, #arena, #arena-announcements and #contest-announcements are ready, with their permissions set." };
  } catch (e) {
    return { error: `Discord said: ${(e as Error).message}. Check that the bot was invited with the permissions from the invite link.` };
  }
}

export async function saveDiscordEvents(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const events = Object.fromEntries((Object.keys(DISCORD_EVENTS) as DiscordEvent[]).map((k) => [k, form.get(k) === "on"])) as Record<DiscordEvent, boolean>;
  const pings = Object.fromEntries((Object.keys(DISCORD_PINGS) as DiscordPing[]).map((k) => [k, form.get(`ping-${k}`) === "on"])) as Record<DiscordPing, boolean>;
  const sim = await testIntercept(admin, "discord", "discord.events", "Save Discord event & ping preferences", { events, pings });
  if (sim) return sim;
  await saveDiscordConfig({ events, pings });
  await logAdmin(admin, "discord.events", null, Object.entries(events).filter(([, v]) => v).map(([k]) => k).join(", ") || "none");
  done();
  return { ok: "Saved." };
}

export async function sendDiscordTest(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const raw = form.get("where");
  const where = raw === "announce" ? "announce" : raw === "contests" ? "contests" : "arena";
  const sim = await testIntercept(admin, "discord", "discord.test", `Send test message to #${where}`, { where });
  if (sim) return sim;
  const ok = await postToDiscord(where, { embeds: [{ title: "✅ PXL is connected", description: `Test message from the Arena admin panel, sent by ${md(admin.cfHandle ?? "an admin")}.`, color: 0x3ddc5f }] });
  return ok ? { ok: `Sent to #${{ arena: "arena", announce: "arena-announcements", contests: "contest-announcements" }[where]}.` } : { error: "Couldn't post. Create the channels first, and check the bot's permissions." };
}

/** Register (or update) the bot's slash commands on the club server. */
export async function registerDiscordCommands(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const sim = await testIntercept(admin, "discord", "discord.commands", "Register Discord slash commands");
  if (sim) return sim;
  try {
    const n = await registerCommands();
    await logAdmin(admin, "discord.commands", null, `${n} commands`);
    return { ok: `${n} slash commands are live on the server. Type / in Discord to see them.` };
  } catch (e) {
    return { error: `Discord said: ${(e as Error).message}` };
  }
}

/** Post (or update) the commands guide in #arena-commands and pin it. */
export async function publishDiscordGuide(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const sim = await testIntercept(admin, "discord", "discord.guide", "Publish & pin Discord commands guide");
  if (sim) return sim;
  try {
    const { pinned } = await publishGuide();
    await logAdmin(admin, "discord.guide");
    return { ok: `The commands guide is in #arena-commands${pinned ? " and pinned" : ". Pin it by hand (hover → ⋯ → Pin): the bot isn't allowed to pin"}.` };
  } catch (e) {
    return { error: `Discord said: ${(e as Error).message}` };
  }
}

/** Post (or update) the welcome announcement with the 🔔 pings button in #arena-announcements and pin it. */
export async function publishDiscordWelcome(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const sim = await testIntercept(admin, "discord", "discord.welcome", "Publish & pin Discord welcome message");
  if (sim) return sim;
  try {
    const { pinned } = await publishWelcome();
    await logAdmin(admin, "discord.welcome");
    return { ok: `The welcome is in #arena-announcements${pinned ? " and pinned" : ". Pin it by hand (hover → ⋯ → Pin): the bot isn't allowed to pin"}.` };
  } catch (e) {
    return { error: `Discord said: ${(e as Error).message}` };
  }
}

/** Grant the @Arena role to all currently linked members on demand. */
export async function syncDiscordArenaRole(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.discord");
  const sim = await testIntercept(admin, "discord", "discord.arena-role", "Sync @Arena role to linked members");
  if (sim) return sim;
  if (!discordConfigured()) return { error: "DISCORD_BOT_TOKEN is not set." };
  const config = await getDiscordConfig();
  if (!config.guildId || !config.arenaRoleId) return { error: "Create the Discord channels and @Arena role first (step 4)." };
  try {
    const r = await syncArenaRoleForLinkedMembers();
    const parts = [`Granted @Arena to ${r.granted} of ${r.total} linked member${r.total === 1 ? "" : "s"}`];
    if (r.notInServer) parts.push(`${r.notInServer} not in server`);
    if (r.failed) parts.push(`${r.failed} failed`);
    if (r.remaining) parts.push(`${r.remaining} remaining (run again to continue)`);
    const summary = `${parts.join(" · ")}.`;
    await logAdmin(admin, "discord.arena-role", null, summary);
    return { ok: summary };
  } catch (e) {
    if (e instanceof DiscordError) return { error: `Discord said: ${e.message}` };
    return { error: (e as Error).message };
  }
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

/** Set a help report's status and the reply its sender sees. */
export async function saveFeedback(form: FormData) {
  const { user: me } = await requireCapability("admin.feedback");
  const id = uuid.parse(form.get("id"));
  const status = form.get("status");
  if (!isFeedbackStatus(status)) return;
  const reply = String(form.get("reply") ?? "").trim().slice(0, FEEDBACK_LIMITS.reply) || null;
  if (await testIntercept(me, "admin", "feedback.update", `Set feedback ${id} status to ${status}`, { id, status, reply })) return;
  const row = await updateFeedback(id, status, reply);
  if (row) {
    await logAdmin(me, "feedback.update", row.title.slice(0, 80), `${status}${reply ? `: ${reply.slice(0, 120)}` : ""}`);
    if (reply && row.userId !== me.id) {
      const hash = createHash("sha256").update(`${id}:${status}:${reply}`).digest("hex").slice(0, 16);
      after(async () => {
        await notifyUser(row.userId, {
          category: "requests",
          title: `Reply on your /help report: ${row.title}`,
          body: `Status: ${status.toUpperCase()}\n${reply}`,
          url: "/help",
          actorId: me.id,
          dedupeKey: `feedback:reply:${hash}`,
        });
      });
    }
  }
  done();
}

/** Open a help report as a GitHub issue (super-admins only). Claims the report first so a double press makes one issue. */
export async function openFeedbackIssue(_: AdminState, form: FormData): Promise<AdminState> {
  const { user: me } = await requireSuperAdmin();
  const id = uuid.parse(form.get("id"));
  const sim = await testIntercept(me, "github", "github.openIssue", `Open GitHub issue for feedback ${id}`, { id });
  if (sim) return sim;
  if (!githubIssuesConfigured()) return { error: "GitHub issues aren't set up (GITHUB_ISSUES_TOKEN)." };
  const row = await claimFeedbackIssue(id);
  if (!row) return { error: "This report already has a GitHub issue." };
  let url: string;
  try {
    url = await openIssue(issueFor(row));
  } catch (e) {
    await setFeedbackIssue(row.id, null);
    console.error("GitHub issue failed:", (e as Error).message);
    return { error: "GitHub didn't take it. Try again in a minute." };
  }
  // The issue exists now: never free the claim after this point, or a retry makes a second one.
  await setFeedbackIssue(row.id, url);
  await logAdmin(me, "feedback.github", row.title.slice(0, 80), url);
  done();
  return { ok: "Opened on GitHub." };
}

// ---------------------------------------------------------------------------
// PXL IDE
// ---------------------------------------------------------------------------

/** One-time (or repair): create the IDE runner sandbox and install the compilers. Takes a minute or two. */
export async function prepareIdeRunner(): Promise<AdminState> {
  const { user: admin } = await requireCapability("admin.ide");
  const sim = await testIntercept(admin, "admin", "ide.prepare", "Prepare PXL IDE sandbox runner");
  if (sim) return sim;
  try {
    const info = await prepareRunner();
    await logAdmin(admin, "ide.prepare", null, info.versions.replace(/\n/g, " · "));
    return { ok: `The runner is ready: ${info.versions.replace(/\n/g, " · ")}` };
  } catch (e) {
    return { error: `Setting up the runner failed: ${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Training tracks: who trains each one, its Discord channel and description
// ---------------------------------------------------------------------------

const trackSlug = z.string().regex(/^[a-z0-9-]{1,40}$/);

/** Make members trainers of a track this semester (by Codeforces handle). Students become the "trainer" type; alumni keep theirs. */
export async function assignTrainers(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("training.manage_all");
  const slug = trackSlug.safeParse(form.get("track"));
  const track = slug.success ? await getTrack(slug.data) : null;
  if (!track) return { error: "Pick a track." };
  const handles = handleList(String(form.get("handles") ?? "")).slice(0, 20);
  if (!handles.length) return { error: "Enter at least one Codeforces handle." };
  const sim = await testIntercept(admin, "training", "training.trainers.add", `Assign trainers (${handles.join(", ")}) to ${track.name}`, { track: track.slug, handles });
  if (sim) return sim;
  const { found, missing } = await membersByHandles(handles);
  if (found.length) {
    const semester = await currentSemester();
    await db.insert(trackTrainers).values(found.map((f) => ({ semesterId: semester.id, trackSlug: track.slug, userId: f.id }))).onConflictDoNothing();
    await db.update(users).set({ kind: "trainer" }).where(and(inArray(users.id, found.map((f) => f.id)), eq(users.kind, "student")));
    await logAdmin(admin, "training.trainers.add", track.slug, found.map((f) => f.handle).join(", "));
  }
  done();
  revalidatePath("/training");
  const added = found.length ? `${found.map((f) => f.handle).join(", ")} can now edit ${track.name}.` : "Nobody added.";
  return missing.length ? { error: `${added} Not found on the Arena: ${missing.join(", ")}.` } : { ok: added };
}

export async function removeTrainer(form: FormData) {
  const { user: admin } = await requireCapability("training.manage_all");
  const slug = trackSlug.safeParse(form.get("track"));
  const id = uuid.safeParse(form.get("user"));
  if (!slug.success || !id.success) return;
  if (await testIntercept(admin, "training", "training.trainers.remove", `Remove trainer ${id.data} from ${slug.data}`, { track: slug.data, userId: id.data })) return;
  const semester = await currentSemester();
  await db
    .delete(trackTrainers)
    .where(and(eq(trackTrainers.semesterId, semester.id), eq(trackTrainers.trackSlug, slug.data), eq(trackTrainers.userId, id.data)));
  await logAdmin(admin, "training.trainers.remove", slug.data, id.data);
  done();
  revalidatePath("/training");
}

const trackSettings = z.object({
  description: z.string().trim().max(300, "Keep the description under 300 characters."),
  channel: z.union([z.literal(""), z.string().regex(/^\d{5,25}$/, "Pick a channel from the list.")]),
});

/** A track's description and the Discord channel its new lectures go to. */
export async function saveTrackSettings(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("training.manage_all");
  const slug = trackSlug.safeParse(form.get("track"));
  const track = slug.success ? await getTrack(slug.data) : null;
  if (!track) return { error: "Pick a track." };
  const parsed = trackSettings.safeParse({ description: form.get("description") ?? "", channel: form.get("channel") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const sim = await testIntercept(admin, "training", "training.track.save", `Save track settings for ${track.name}`, { track: track.slug, ...parsed.data });
  if (sim) return sim;
  await db
    .update(tracks)
    .set({ description: parsed.data.description || null, discordChannelId: parsed.data.channel || null })
    .where(eq(tracks.slug, track.slug));
  bustTag("tracks");
  await logAdmin(admin, "training.track.save", track.slug, parsed.data.channel ? `channel ${parsed.data.channel}` : "no channel");
  done();
  revalidatePath("/training");
  revalidatePath(`/training/${track.slug}`);
  return { ok: `${track.name} saved.` };
}

/** Make members head of training this semester: trainer powers on every track, and the site announcement. */
export async function addHeadOfTraining(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("training.manage_all");
  const handles = handleList(String(form.get("handles") ?? "")).slice(0, 5);
  if (!handles.length) return { error: "Enter a Codeforces handle." };
  const sim = await testIntercept(admin, "training", "training.head.add", `Add head(s) of training: ${handles.join(", ")}`, { handles });
  if (sim) return sim;
  const { found, missing } = await membersByHandles(handles);
  if (found.length) {
    const ids = found.map((f) => f.id);
    const semester = await currentSemester();
    await db.insert(semesterHeads).values(ids.map((userId) => ({ semesterId: semester.id, userId }))).onConflictDoNothing();
    await db.update(users).set({ kind: "trainer" }).where(and(inArray(users.id, ids), eq(users.kind, "student")));
    await logAdmin(admin, "training.head.add", semester.name, found.map((f) => f.handle).join(", "));
  }
  done();
  revalidatePath("/training");
  const added = found.length ? `${found.map((f) => f.handle).join(", ")} can now edit every track this semester.` : "Nobody added.";
  return missing.length ? { error: `${added} Not found on the Arena: ${missing.join(", ")}.` } : { ok: added };
}

export async function removeHeadOfTraining(form: FormData) {
  const { user: admin } = await requireCapability("training.manage_all");
  const id = uuid.safeParse(form.get("user"));
  if (!id.success) return;
  if (await testIntercept(admin, "training", "training.head.remove", `Remove head of training ${id.data}`, { userId: id.data })) return;
  const semester = await currentSemester();
  await db.delete(semesterHeads).where(and(eq(semesterHeads.semesterId, semester.id), eq(semesterHeads.userId, id.data)));
  await logAdmin(admin, "training.head.remove", semester.name, id.data);
  done();
  revalidatePath("/training");
}

const newSemesterSchema = z.object({
  name: z.string().trim().min(3, "Name the semester, like Spring 2027.").max(40),
  starts: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the day it starts."),
});

/**
 * Start the next semester. The current one goes to the archive (nothing is
 * deleted); trainers and heads carry over if ticked; students don't.
 */
export async function startNewSemester(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("training.manage_all");
  const parsed = newSemesterSchema.safeParse({ name: form.get("name"), starts: form.get("starts") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  if (String(form.get("confirm") ?? "").trim().toLowerCase() !== parsed.data.name.toLowerCase()) {
    return { error: `Type the new semester's name (${parsed.data.name}) in the last box to confirm.` };
  }
  const startsAt = ammanDateTime(`${parsed.data.starts}T00:00`);
  if (!startsAt) return { error: "Pick the day it starts." };
  const sim = await testIntercept(admin, "admin", "semester.start", `Start new semester "${parsed.data.name}" (${parsed.data.starts})`, parsed.data);
  if (sim) return sim;
  const r = await startSemester({ name: parsed.data.name, startsAt, copyTrainers: form.get("copyTrainers") === "on", copyHeads: form.get("copyHeads") === "on" });
  if (!r.ok) return { error: r.error };
  await logAdmin(admin, "semester.start", r.semester.name, `after ${r.previous.name}`);
  revalidatePath("/", "layout");
  return { ok: `${r.semester.name} has started. ${r.previous.name} is in the archive.` };
}

// ---------------------------------------------------------------------------
// Notifications (global switches & admin broadcasts)
// ---------------------------------------------------------------------------

export async function saveNotifySettings(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  const sim = await testIntercept(admin, "admin", "notifications.config", "Save notification & social links config");
  if (sim) return sim;
  const current = await getNotifyConfig();
  const channels = {
    inApp: form.get("ch:inApp") === "on",
    discord: form.get("ch:discord") === "on",
    email: form.get("ch:email") === "on",
  };
  const categories = { ...current.categories };
  for (const k of ACTIVE_NOTIFY_CATEGORY_KEYS) categories[k] = form.get(`cat:${k}`) === "on";
  const rawInvite = String(form.get("discordInviteUrl") ?? "").trim();
  const discordInviteUrl = rawInvite ? sanitizeDiscordInviteUrl(rawInvite) : null;
  if (rawInvite && !discordInviteUrl) {
    return { error: "Discord invite link must be a valid https://discord.gg/<code> URL." };
  }

  const rawInstagram = String(form.get("social:instagram") ?? "").trim();
  const rawLinkedin = String(form.get("social:linkedin") ?? "").trim();
  const rawWebsite = String(form.get("social:website") ?? "").trim();
  const instagram = rawInstagram ? sanitizeSocialUrl(rawInstagram) : null;
  const linkedin = rawLinkedin ? sanitizeSocialUrl(rawLinkedin) : null;
  const website = rawWebsite ? sanitizeSocialUrl(rawWebsite) : null;
  if (rawInstagram && !instagram) return { error: "Instagram link must be a valid https:// URL." };
  if (rawLinkedin && !linkedin) return { error: "LinkedIn link must be a valid https:// URL." };
  if (rawWebsite && !website) return { error: "Website / Linktree link must be a valid https:// URL." };

  const rawReplyTo = String(form.get("replyToEmail") ?? "").trim();
  const replyToEmail = rawReplyTo ? sanitizeReplyToEmail(rawReplyTo) : emailReplyTo();
  if (rawReplyTo && !replyToEmail) {
    return { error: "Reply-To email must be a valid email address (e.g. acm-club@std.psut.edu.jo)." };
  }

  const rawFooterNote = form.get("emailFooterNote");
  const emailFooterNote = sanitizeEmailFooterNote(typeof rawFooterNote === "string" ? rawFooterNote : "");

  await saveNotifyConfig({
    channels,
    categories,
    discordInviteUrl,
    socialLinks: { instagram, linkedin, website },
    replyToEmail,
    emailFooterNote,
  });
  await logAdmin(
    admin,
    "notifications.config",
    null,
    `inApp=${channels.inApp} discord=${channels.discord} email=${channels.email} invite=${discordInviteUrl ? "set" : "none"} replyTo=${replyToEmail ?? emailReplyTo()} socials=${[instagram && "ig", linkedin && "li", website && "web"].filter(Boolean).join(",") || "none"}`,
  );
  done();
  return { ok: "Notification & social links saved." };
}

/** Generate a bot-tracked Discord invite link and optionally make it the active global notification invite. */
export async function generateTrackedDiscordInviteAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  const sim = await testIntercept(admin, "discord", "discord.invite.create", "Generate tracked Discord invite link");
  if (sim) return sim;
  const label = String(form.get("label") ?? "").trim();
  if (label.length < 2) return { error: "Give this invite a short label (e.g. Form Nudges or Instagram Bio)." };
  const maxAgeSeconds = Number(form.get("maxAgeSeconds") ?? 0);
  const maxUses = Number(form.get("maxUses") ?? 0);
  const setAsDefault = form.get("setAsDefault") === "on";

  const res = await createTrackedDiscordInvite({
    label,
    maxAgeSeconds: Number.isFinite(maxAgeSeconds) ? maxAgeSeconds : 0,
    maxUses: Number.isFinite(maxUses) ? maxUses : 0,
    createdBy: admin.cfHandle ?? admin.name,
  });
  if (!res.ok) return { error: res.error };

  if (setAsDefault) {
    await saveNotifyConfig({ discordInviteUrl: res.invite.url });
  }
  await logAdmin(
    admin,
    "discord.invite.create",
    res.invite.code,
    `${res.invite.label} (${res.invite.url})${setAsDefault ? " [active in emails]" : ""}`,
  );
  done();
  return {
    ok: `Created tracked invite ${res.invite.url}${setAsDefault ? " and set as active in notifications & emails" : ""}.`,
  };
}

/** Refresh live join counts (`uses`) for all bot-tracked Discord invites. */
export async function syncTrackedDiscordInvitesAction(): Promise<AdminState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  const sim = await testIntercept(admin, "discord", "discord.invite.sync", "Sync tracked Discord invite join counts");
  if (sim) return sim;
  const res = await syncTrackedDiscordInvites();
  if (!res.ok) {
    done();
    return { error: res.error };
  }
  let clearedExpiredActive = false;
  const cfg = await getNotifyConfig();
  if (cfg.discordInviteUrl && res.invites.some((inv) => inv.expired && inv.url === cfg.discordInviteUrl)) {
    await saveNotifyConfig({ discordInviteUrl: null });
    clearedExpiredActive = true;
  }
  done();
  return {
    ok: `Synced ${res.invites.length} tracked invite${res.invites.length === 1 ? "" : "s"} (${res.updated} updated).${clearedExpiredActive ? " Cleared expired active email invite — pick a new active link." : ""}`,
  };
}

/** Switch which tracked Discord invite is used in notification emails & form nudges. */
export async function setActiveDiscordInviteAction(form: FormData) {
  const { user: admin } = await requireCapability("notifications.broadcast");
  if (await testIntercept(admin, "admin", "discord.invite.activate", "Set active notification Discord invite")) return;
  const raw = String(form.get("url") ?? "").trim();
  const url = sanitizeDiscordInviteUrl(raw);
  if (!url) return;
  await saveNotifyConfig({ discordInviteUrl: url });
  await logAdmin(admin, "discord.invite.activate", url, "Set active notification Discord invite");
  done();
}

/** Remove a tracked invite (and optionally revoke it on Discord). */
export async function deleteTrackedDiscordInviteAction(form: FormData) {
  const { user: admin } = await requireCapability("notifications.broadcast");
  if (await testIntercept(admin, "discord", "discord.invite.delete", "Remove/revoke tracked Discord invite")) return;
  const code = String(form.get("code") ?? "").trim();
  const revoke = form.get("revoke") === "1";
  if (!code) return;
  const { removedUrl, revokedOnDiscord } = await removeTrackedDiscordInvite(code, revoke);
  if (removedUrl) {
    const cfg = await getNotifyConfig();
    if (cfg.discordInviteUrl === removedUrl) {
      await saveNotifyConfig({ discordInviteUrl: null });
    }
  }
  await logAdmin(
    admin,
    "discord.invite.delete",
    code,
    revokedOnDiscord
      ? "Revoked on Discord & removed"
      : revoke
        ? "Removed from tracking (Discord revoke skipped/already expired)"
        : "Removed from tracking",
  );
  done();
}

/** 1-click Resend diagnostic: send a test email directly to the signed-in admin's email address. */
export async function sendTestEmailAction(): Promise<AdminState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  if (admin.testExpiresAt) return { error: "Test accounts use synthetic emails and cannot receive real emails." };
  if (!admin.email) return { error: "Your account has no email address on file." };
  const config = await getNotifyConfig();
  const res = await sendEmail({
    to: admin.email,
    userId: admin.id,
    category: "admin_ops",
    title: "Test email from PXL Arena",
    body: "If you can read this, Resend email delivery is configured and working properly.",
    url: "/admin?section=notifications",
    discordInviteUrl: config.discordInviteUrl ?? null,
    socialLinks: config.socialLinks,
    replyTo: config.replyToEmail ?? null,
    footerNote: config.emailFooterNote ?? null,
  });
  await recordEmailStatus(res.ok ? null : res.error ?? "Email delivery failed.");
  done();
  if (!res.ok) return { error: `Resend failed: ${res.error ?? "unknown error"}` };
  return { ok: `Test email sent to ${admin.email}.` };
}

const broadcastSchema = z.object({
  scope: z.string().trim().min(1).max(60),
  category: z.string().refine(isNotifyCategory, "Pick a category."),
  title: z.string().trim().min(3, "Give it a title (3+ characters).").max(160),
  body: z.string().trim().min(5, "Write a short message (5+ characters).").max(2000),
  url: z.string().trim().max(300).optional(),
});

export async function sendAdminBroadcast(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("notifications.broadcast");
  const parsed = broadcastSchema.safeParse({
    scope: form.get("scope") ?? "all",
    category: form.get("category") ?? "events",
    title: form.get("title") ?? "",
    body: form.get("body") ?? "",
    url: form.get("url") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };

  let safeUrl: string | null = null;
  if (parsed.data.url) {
    safeUrl = sanitizeNotificationUrl(parsed.data.url);
    if (!safeUrl) return { error: "Link must be a relative path like /contests or a valid https:// URL." };
  }

  const onlyChannels: NotifyChannel[] = [];
  if (form.get("ch:in_app") === "on") onlyChannels.push("in_app");
  if (form.get("ch:discord") === "on") onlyChannels.push("discord");
  if (form.get("ch:email") === "on") onlyChannels.push("email");
  if (!onlyChannels.length) return { error: "Pick at least one channel." };

  const critical = form.get("critical") === "on";
  const forceEmail = form.get("forceEmail") === "on";
  const testOnly = form.get("mode") === "test";

  const overrides = readNotifyOverrides(form);

  const sim = await testIntercept(
    admin,
    "admin",
    "notifications.broadcast",
    `${testOnly ? "Test broadcast" : "Broadcast"} "${parsed.data.title}" to ${parsed.data.scope}`,
    { scope: parsed.data.scope, category: parsed.data.category, channels: onlyChannels, testOnly },
  );
  if (sim) return sim;

  const res = await sendBroadcast(admin.id, {
    scope: parsed.data.scope,
    category: parsed.data.category,
    title: parsed.data.title,
    body: parsed.data.body,
    url: safeUrl,
    discordText: overrides.discordText,
    emailTemplate: overrides.emailTemplate,
    emailBannerLabel: overrides.emailBannerLabel,
    emailCtaLabel: overrides.emailCtaLabel,
    critical,
    forceEmail,
    onlyChannels,
    testOnly,
  });

  if (!testOnly) {
    await logAdmin(
      admin,
      "notifications.broadcast",
      parsed.data.scope,
      `${parsed.data.title.slice(0, 80)} (inApp=${res.inApp}, dm=${res.discord}, email=${res.email})`,
    );
  }
  done();
  revalidatePath("/", "layout");
  const errNote = res.emailError ? ` · Email error: ${res.emailError}` : "";
  if (testOnly && res.emailError) {
    return {
      error: `Test finished with email error (In-App: ${res.inApp}, Discord DM: ${res.discord}, Email: ${res.email}): ${res.emailError}`,
    };
  }
  return {
    ok: testOnly
      ? `Test sent to you (In-App: ${res.inApp}, Discord DM: ${res.discord}, Email: ${res.email}${res.failed ? `, Failed: ${res.failed}` : ""}).`
      : `Sent to ${res.reached}/${res.total} target${res.total === 1 ? "" : "s"} — In-App: ${res.inApp}, Discord DM: ${res.discord}, Email: ${res.email}${res.failed ? `, Failed: ${res.failed}` : ""}${errNote}.`,
  };
}

/** Save the committee's global default order and visibility for home-page blocks. */
export async function saveHomeLayout(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.home_layout");
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("layout") ?? ""));
  } catch {
    return { error: "Invalid home layout." };
  }
  const parsed = parseHomeLayout(raw);
  if (!parsed) return { error: "Invalid home layout." };
  const intercepted = await testIntercept(admin, "admin", "home.layout", "Save global home layout", parsed);
  if (intercepted) return intercepted;
  await saveGlobalHomeLayoutAsAdmin(admin, parsed);
  revalidatePath("/");
  done();
  return { ok: "Global home layout saved. Visitors and members without a personal override will see this layout." };
}

/** Save the committee's order for setup sections on /me (admin-only). */
export async function saveSetupOrder(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.home_layout");
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("order") ?? ""));
  } catch {
    return { error: "Invalid setup order." };
  }
  const parsed = parseSetupOrder(raw);
  if (!parsed) return { error: "Invalid setup order." };
  const intercepted = await testIntercept(admin, "admin", "setup.order", "Save /me setup section order", { order: parsed });
  if (intercepted) return intercepted;
  await saveSetupOrderAsAdmin(admin, parsed);
  revalidatePath("/me");
  done();
  return { ok: "Setup section order saved. Members now see sections in this order on /me." };
}

/** Save the contest hide rules (max duration in hours + title patterns to ignore). */
export async function saveContestFilterAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  const { user: admin } = await requireCapability("club.games");
  const rawHours = String(form.get("maxDurationHours") ?? "").trim();
  let maxDurationHours: number | null = null;
  if (rawHours) {
    const n = Number(rawHours);
    if (!Number.isFinite(n) || n < MAX_DURATION_HOURS_MIN || n > MAX_DURATION_HOURS_MAX) {
      return { error: `Max duration must be between ${MAX_DURATION_HOURS_MIN} and ${MAX_DURATION_HOURS_MAX} hours (or leave blank for no limit).` };
    }
    maxDurationHours = Math.round(n * 100) / 100;
  }
  const ignorePatterns = parsePatternsText(String(form.get("ignorePatterns") ?? ""));
  const rules = { maxDurationHours, ignorePatterns };
  const intercepted = await testIntercept(admin, "admin", "contests.filter", "Save contest filter rules", rules);
  if (intercepted) return intercepted;
  await saveContestFilterAsAdmin(admin, rules);
  revalidatePath("/", "layout");
  return { ok: "Contest filter saved." };
}

/** Override the contest filter for one specific contest (show it anyway, or remove the override). */
export async function setContestFilterOverrideAction(form: FormData) {
  const { user: admin } = await requireCapability("club.games");
  const key = z.string().regex(CONTEST_KEY_RE).parse(form.get("key"));
  const name = z.string().trim().min(1).transform((s) => s.slice(0, 200)).parse(form.get("name"));
  const allow = form.get("allow") === "1";
  const action = allow ? "contests.override.allow" : "contests.override.remove";
  if (await testIntercept(admin, "admin", action, `${allow ? "Override (show)" : "Remove override for"} ${name}`, { key, allow })) return;
  if (allow && key.startsWith("cf:")) {
    const cfId = Number(key.slice(3));
    await setRoundHidden({ id: cfId, name }, false);
  }
  await setContestOverrideAsAdmin(admin, key, name, allow);
  revalidatePath("/", "layout");
}


