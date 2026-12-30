"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, icpcContests, icpcJudgeRequests, icpcStaff, kv, pushSubscriptions, users } from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import {
  getIcpcBalloonPermissions,
  getIcpcContestBySlug,
  hasIcpcPermission,
  invalidateIcpcCache,
  saveIcpcRolePolicy,
  UUID_RE,
} from "@/lib/icpc";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import { invalidateBalloonQueueCache } from "@/lib/icpc-balloons";
import { closeIcpcBalloonStreams, publishIcpcBalloonEvent } from "@/lib/icpc-balloon-events";
import { closeIcpcJudgeStreams, publishIcpcJudgeEvent } from "@/lib/icpc-judge-events";
import {
  approveJudgeRequest,
  computeInviteExpiryIso,
  denyJudgeRequest,
  findCompetingContestantUserIdsInContest,
  generateJudgeInviteCode,
  generateJudgeRoomCode,
  hashJudgeInvitePasscode,
  isCompetingContestantInContest,
  isJudgeInviteActive,
  judgeInviteKvKey,
  parseJudgeInviteConfig,
  revokeAllLabJudgePasses,
  revokeJudgeRequestGrant,
  revokeUserContestDomjudgeGrants,
  toJudgeInviteAdminView,
  type IcpcJudgeInviteAdminView,
  type IcpcJudgeInviteConfig,
  type JudgeInviteExpiryPreset,
  type JudgeRequestItem,
} from "@/lib/icpc-judge-invite";
import { maskEmailForDelegator } from "@/lib/icpc-judge-invite-utils";
import {
  applyRunnerInviteMutation,
  parseRunnerInviteConfig,
  prepareRunnerInviteForViewer,
  runnerInviteKvKey,
  type IcpcRunnerInviteConfig,
} from "@/lib/icpc-runner-invite";
import {
  ICPC_NOTIFICATION_EVENTS,
  ICPC_ROLE_META,
  icpcRolePolicyKvKey,
  parseIcpcRolePolicy,
  type IcpcContestRolePolicy,
  type IcpcNotificationEvent,
  type IcpcStaffRole,
} from "@/lib/icpc-roles";
import { getIcpcEventRecipientIds } from "@/lib/icpc-staff-notify";
import { notifyMany } from "@/lib/notify";
import { policyForUser } from "@/lib/policy";
import type { ActionResult } from "../../actions";

const staffRoleSchema = z.enum(["admin", "judge", "balloon_runner"]);
const notificationEventSchema = z.enum([
  "balloons",
  "clarifications",
  "submission_reviews",
  "print_jobs",
  "domjudge_alerts",
  "contest_announcements",
]);

const STAFF_SEARCH_WINDOW_MS = 60_000;
const STAFF_SEARCH_MAX_PER_MIN = 25;
const globalForStaffSearchRl = globalThis as typeof globalThis & {
  __pxlStaffSearchBuckets?: Map<string, { count: number; resetAt: number }>;
};
const staffSearchBuckets = (globalForStaffSearchRl.__pxlStaffSearchBuckets ??= new Map());

function checkStaffSearchRateLimit(actorId: string): boolean {
  const now = Date.now();
  const cur = staffSearchBuckets.get(actorId);
  if (!cur || cur.resetAt <= now) {
    if (staffSearchBuckets.size >= 500) {
      const oldest = staffSearchBuckets.keys().next().value;
      if (oldest !== undefined) staffSearchBuckets.delete(oldest);
    }
    staffSearchBuckets.set(actorId, { count: 1, resetAt: now + STAFF_SEARCH_WINDOW_MS });
    return true;
  }
  if (cur.count >= STAFF_SEARCH_MAX_PER_MIN) return false;
  cur.count += 1;
  return true;
}

function revalidateContestRolePaths(slug: string, opts?: { skipGlobalCache?: boolean }) {
  if (!opts?.skipGlobalCache) {
    invalidateIcpcCache();
  }
  revalidatePath("/icpc");
  revalidatePath("/judge");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/admin`, "layout");
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}/join-judge`);
  revalidatePath(`/icpc/${slug}/balloons`);
  revalidatePath(`/icpc/${slug}/print-queue`);
}

async function resolveJudgeDelegationPerms(
  user: Awaited<ReturnType<typeof requireUser>>,
  contestId: string,
): Promise<{ canManage: boolean; canDelegate: boolean }> {
  const canManage = await hasIcpcPermission(user, "icpc.manage", contestId);
  if (canManage) return { canManage: true, canDelegate: true };
  const canDelegate = await hasIcpcPermission(user, "icpc.judge.delegate", contestId);
  return { canManage: false, canDelegate };
}

export type StaffSearchCandidate = {
  id: string;
  name: string;
  email: string;
  cfHandle: string | null;
};

export async function searchUsersForIcpcStaffAction(
  slug: string,
  query: string,
): Promise<ActionResult<StaffSearchCandidate[]>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canManage, canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canDelegate) {
    return { ok: false, error: "Permission denied." };
  }

  if (!checkStaffSearchRateLimit(user.id)) {
    return { ok: false, error: "Too many searches — please wait a moment." };
  }

  const trimmed = query.trim();
  const minLen = canManage ? 2 : 3;
  if (trimmed.length < minLen) return { ok: true, data: [] };

  const pattern = `%${trimmed.replace(/[%_\\]/g, "\\$&")}%`;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      cfHandle: users.cfHandle,
    })
    .from(users)
    .where(
      and(
        eq(users.banned, false),
        isNull(users.testExpiresAt),
        canManage
          ? or(ilike(users.name, pattern), ilike(users.email, pattern), ilike(users.cfHandle, pattern))
          : or(
              ilike(users.name, pattern),
              ilike(users.cfHandle, pattern),
              sql`lower(${users.email}) = ${trimmed.toLowerCase()}`,
            ),
      ),
    )
    .orderBy(asc(users.name))
    .limit(12);

  const exactLower = trimmed.toLowerCase();
  const data = canManage
    ? rows
    : rows.map((r) => ({
        ...r,
        email: r.email.toLowerCase() === exactLower ? r.email : maskEmailForDelegator(r.email),
      }));

  return { ok: true, data };
}

export async function assignIcpcStaffRoleAction(
  slug: string,
  input: { userIdOrEmail: string; role: IcpcStaffRole },
): Promise<ActionResult<{ userId: string; role: IcpcStaffRole; name: string; email: string; pushDeviceCount: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (contest.status === "archived") {
    return { ok: false, error: "Cannot modify staff on an archived contest." };
  }

  const parsedRole = staffRoleSchema.safeParse(input.role);
  if (!parsedRole.success) return { ok: false, error: "Invalid ICPC role." };
  const role = parsedRole.data;

  const { canManage, canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canManage && !(canDelegate && role === "judge")) {
    return { ok: false, error: "Permission denied." };
  }

  const targetRaw = String(input.userIdOrEmail ?? "").trim();
  if (!targetRaw) return { ok: false, error: "Select a member or enter an email address." };

  const [targetUser] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(
      UUID_RE.test(targetRaw)
        ? eq(users.id, targetRaw)
        : sql`lower(${users.email}) = ${targetRaw.toLowerCase()}`,
    )
    .limit(1);

  if (!targetUser) {
    return { ok: false, error: `No Arena account found for "${targetRaw}".` };
  }
  if (targetUser.banned) {
    return { ok: false, error: "Cannot assign a banned account to contest staff." };
  }
  if (targetUser.testExpiresAt !== null) {
    return { ok: false, error: "Cannot assign an ephemeral test account to contest staff." };
  }

  if (
    !canManage &&
    role === "judge" &&
    (await isCompetingContestantInContest(contest.id, {
      userId: targetUser.id,
      email: targetUser.email,
      studentId: targetUser.studentId,
    }))
  ) {
    return {
      ok: false,
      error: `${targetUser.name || targetUser.email} is registered on a competing team in this contest and cannot be added as a judge.`,
    };
  }

  await db
    .insert(icpcStaff)
    .values({
      contestId: contest.id,
      userId: targetUser.id,
      role,
      assignedBy: user.id,
    })
    .onConflictDoNothing();

  const [pushRow] = await db
    .select({ n: count() })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, targetUser.id));

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name || user.email,
    action: "staff_assign",
    targetType: "staff",
    targetId: targetUser.id,
    summary: `Assigned ${targetUser.name || targetUser.email} as ${ICPC_ROLE_META[role].label}.`,
    details: { userId: targetUser.id, email: targetUser.email, role, delegated: !canManage },
  });

  publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  revalidateContestRolePaths(slug);
  return {
    ok: true,
    message: `${targetUser.name || targetUser.email} added as ${ICPC_ROLE_META[role].label}.`,
    data: {
      userId: targetUser.id,
      role,
      name: targetUser.name,
      email: canManage ? targetUser.email : maskEmailForDelegator(targetUser.email),
      pushDeviceCount: Number(pushRow?.n ?? 0),
    },
  };
}

export async function removeIcpcStaffRoleAction(
  slug: string,
  input: { userId: string; role: IcpcStaffRole },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };

  const parsedRole = staffRoleSchema.safeParse(input.role);
  if (!parsedRole.success || !UUID_RE.test(input.userId)) {
    return { ok: false, error: "Invalid staff role removal request." };
  }
  const role = parsedRole.data;

  const { canManage, canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canManage && !(canDelegate && role === "judge")) {
    return { ok: false, error: "Permission denied." };
  }

  if (!canManage) {
    const [targetAdminRow] = await db
      .select({ userId: icpcStaff.userId })
      .from(icpcStaff)
      .where(
        and(
          eq(icpcStaff.contestId, contest.id),
          eq(icpcStaff.userId, input.userId),
          eq(icpcStaff.role, "admin"),
        ),
      )
      .limit(1);
    if (targetAdminRow) {
      return { ok: false, error: "Only Contest Admins can modify a Contest Admin's staff roles." };
    }
  }

  let canRevokeDomjudge = canManage;
  if (role === "judge") {
    if (!canRevokeDomjudge) {
      const policy = await policyForUser(user);
      canRevokeDomjudge =
        !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));
    }
    if (!canRevokeDomjudge) {
      const [activeDomjudgeGrant] = await db
        .select({ id: icpcJudgeRequests.id })
        .from(icpcJudgeRequests)
        .where(
          and(
            eq(icpcJudgeRequests.contestId, contest.id),
            eq(icpcJudgeRequests.userId, input.userId),
            eq(icpcJudgeRequests.status, "approved"),
            eq(icpcJudgeRequests.grantDomjudge, true),
            gt(icpcJudgeRequests.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (activeDomjudgeGrant) {
        return {
          ok: false,
          error:
            "This judge holds an active DOMjudge grant — ask a Contest Admin or DOMjudge manager to remove them.",
        };
      }
    }
  }

  const [targetUser] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  const deleted = await db
    .delete(icpcStaff)
    .where(
      and(
        eq(icpcStaff.contestId, contest.id),
        eq(icpcStaff.userId, input.userId),
        eq(icpcStaff.role, role),
      ),
    )
    .returning({ userId: icpcStaff.userId });

  if (deleted.length === 0) {
    return { ok: false, error: "Staff assignment not found." };
  }

  if (role === "judge") {
    if (canRevokeDomjudge) {
      await revokeUserContestDomjudgeGrants(contest.id, input.userId);
    }
    closeIcpcJudgeStreams(contest.id, (actorId) => actorId === input.userId);
  }
  // Judges, admins, and balloon runners can all hold balloon permissions; close streams so reconnect re-checks auth.
  closeIcpcBalloonStreams(contest.id, (actorId) => actorId === input.userId);

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name || user.email,
    action: "staff_remove",
    targetType: "staff",
    targetId: input.userId,
    summary: `Removed ${ICPC_ROLE_META[role].label} role from ${targetUser?.name || targetUser?.email || input.userId}.`,
    details: { userId: input.userId, role, delegated: !canManage },
  });

  publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  revalidateContestRolePaths(slug);
  return {
    ok: true,
    message: `Removed ${ICPC_ROLE_META[role].label} role.`,
  };
}

export async function saveIcpcRolePolicyAction(
  slug: string,
  policy: IcpcContestRolePolicy,
): Promise<ActionResult<IcpcContestRolePolicy>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const clean = parseIcpcRolePolicy(JSON.stringify(policy));
  const saved = await saveIcpcRolePolicy(contest.id, clean);

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name || user.email,
    action: "role_policy_update",
    targetType: "contest",
    targetId: contest.id,
    summary: "Updated ICPC role access capabilities and notification routing policy.",
    details: saved,
  });

  closeIcpcJudgeStreams(contest.id);
  closeIcpcBalloonStreams(contest.id);
  publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  revalidateContestRolePaths(slug);
  return {
    ok: true,
    message: "Role access & notification policy saved.",
    data: saved,
  };
}

export async function sendIcpcTestNotificationAction(
  slug: string,
  input: { event: IcpcNotificationEvent; scope: "self" | "recipients" },
): Promise<ActionResult<{ recipientCount: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const parsedEvent = notificationEventSchema.safeParse(input.event);
  if (!parsedEvent.success) return { ok: false, error: "Invalid notification event." };
  const event = parsedEvent.data;
  const meta = ICPC_NOTIFICATION_EVENTS.find((e) => e.key === event)!;

  const recipientIds =
    input.scope === "recipients"
      ? await getIcpcEventRecipientIds(contest.id, event)
      : [user.id];

  if (recipientIds.length === 0) {
    return {
      ok: false,
      error: `No staff recipients are currently routed for "${meta.label}". Enable at least one role or assign staff first.`,
    };
  }

  const targetUrl =
    event === "balloons"
      ? `/icpc/${encodeURIComponent(contest.slug)}/balloons`
      : event === "print_jobs"
        ? `/icpc/${encodeURIComponent(contest.slug)}/print-queue`
        : event === "clarifications" || event === "submission_reviews"
          ? `/icpc/${encodeURIComponent(contest.slug)}/judge`
          : `/icpc/${encodeURIComponent(contest.slug)}/admin`;

  await notifyMany(recipientIds, {
    category: "admin_ops",
    title: `${meta.icon} Test Alert: ${meta.label}`,
    body: `Live notification check for ${contest.title}. If you see this, alerts are working on your device.`,
    url: targetUrl,
    onlyChannels: ["in_app"],
    critical: true,
    skipRateLimit: true,
    pushTag: `icpc-test-${contest.slug}-${event}`,
  });

  return {
    ok: true,
    message:
      input.scope === "self"
        ? `Sent test "${meta.label}" alert to your device.`
        : `Sent test "${meta.label}" alert to ${recipientIds.length} recipient${recipientIds.length === 1 ? "" : "s"}.`,
    data: { recipientCount: recipientIds.length },
  };
}

const runnerQrShareModeSchema = z.enum(["managers_only", "runners_share", "runners_create"]);
const runnerInviteMutationSchema = z.object({
  action: z.enum(["enable", "rotate", "disable", "update_policy"]),
  runnerAccess: runnerQrShareModeSchema.optional(),
  expiresInMinutes: z.number().int().min(15).max(1440).nullable().optional(),
});

export type UpsertRunnerInviteInput = z.infer<typeof runnerInviteMutationSchema>;

export async function upsertRunnerInviteAction(
  slug: string,
  input: UpsertRunnerInviteInput,
): Promise<
  ActionResult<{
    config: IcpcRunnerInviteConfig | null;
    shareRefToken: string | null;
    serverNowMs: number;
  }>
> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };

  const { canManageQr: canManage, canRun } = await getIcpcBalloonPermissions(user, contest.id);
  if (!canManage && !canRun) return { ok: false, error: "Permission denied." };

  const parsed = runnerInviteMutationSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid runner invite request." };

  const key = runnerInviteKvKey(contest.id);
  const nowMs = Date.now();

  const txResult = await db.transaction(async (tx) => {
    // Serialize concurrent runner-QR mutations per contest so a runner's in-flight
    // rotate/enable can never overwrite an organizer's simultaneous disable/lockdown.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73420, hashtext(${contest.id}))`);

    const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, key));
    const existing = parseRunnerInviteConfig(row?.value ?? null);

    const transition = applyRunnerInviteMutation({
      existing,
      input: parsed.data,
      actorUserId: user.id,
      canManage,
      canRun,
      contestStatus: contest.status,
      nowMs,
    });
    if (!transition.ok) {
      return transition;
    }

    const { next, message, auditSummary } = transition;
    const serialized = JSON.stringify(next);
    await tx
      .insert(kv)
      .values({ key, value: serialized })
      .onConflictDoUpdate({ target: kv.key, set: { value: serialized, updatedAt: new Date(nowMs) } });

    await logIcpcAudit(tx, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: auditSummary,
      details: {
        runnerInviteAction: parsed.data.action,
        enabled: next.enabled,
        runnerAccess: next.runnerAccess,
        expiresAt: next.expiresAt,
        actorWasManager: canManage,
      },
    });

    return { ok: true as const, next, message };
  });

  if (!txResult.ok) {
    return { ok: false, error: txResult.error };
  }

  invalidateBalloonQueueCache(contest.id, { skipPublish: true });
  publishIcpcBalloonEvent({
    contestId: contest.id,
    type: "runner_invite",
    needsResync: true,
  });
  revalidateContestRolePaths(contest.slug);
  const { runnerInvite: config, runnerShareRef: shareRefToken } = prepareRunnerInviteForViewer(
    contest.id,
    txResult.next,
    user.id,
    { canManage, canRun },
    nowMs,
  );

  return {
    ok: true,
    message: txResult.message,
    data: { config, shareRefToken, serverNowMs: nowMs },
  };
}

// ---------------------------------------------------------------------------
// Judge Onboarding Invite, Passcode Gate, Approval Queue & Lab PC Passes
// ---------------------------------------------------------------------------

const judgeInviteInputSchema = z.object({
  action: z.enum(["enable", "rotate", "disable", "update"]),
  expiryPreset: z.enum(["1h", "2h", "6h", "contest_end", "none"]).optional(),
  allowJudgeApprovals: z.boolean().optional(),
  allowExternalGuests: z.boolean().optional(),
  allowLabPass: z.boolean().optional(),
  grantDomjudge: z.boolean().optional(),
  passcodeAction: z.enum(["keep", "set", "clear"]).optional(),
  passcode: z.string().max(64).optional(),
});

export type UpsertJudgeInviteInput = z.infer<typeof judgeInviteInputSchema>;

export async function upsertJudgeInviteAction(
  slug: string,
  rawInput: UpsertJudgeInviteInput,
): Promise<ActionResult<IcpcJudgeInviteAdminView>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canDelegate) {
    return { ok: false, error: "Permission denied." };
  }

  const parsed = judgeInviteInputSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "Invalid judge invite settings." };
  const input = parsed.data;

  if (contest.status === "archived" && input.action !== "disable") {
    return { ok: false, error: "Cannot enable judge onboarding on an archived contest." };
  }

  const policy = await policyForUser(user);
  const canConfigureDomjudge = !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));

  // Pre-hash passcode outside the transaction so scrypt never holds a Postgres connection/lock.
  let preparedPasscodeHash: string | null | undefined;
  if (input.passcodeAction === "clear") {
    preparedPasscodeHash = null;
  } else if (input.passcodeAction === "set") {
    const cleanPass = (input.passcode ?? "").trim();
    if (cleanPass.length < 4) {
      return { ok: false, error: "Passcode must be at least 4 characters." };
    }
    preparedPasscodeHash = await hashJudgeInvitePasscode(cleanPass);
  }

  const key = judgeInviteKvKey(contest.id);
  const nowMs = Date.now();

  const txResult = await db.transaction(async (tx) => {
    // Serialize concurrent judge-invite updates per contest so rotate/enable cannot resurrect a disable.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73421, hashtext(${contest.id}))`);

    const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, key)).limit(1);
    const existing = parseJudgeInviteConfig(row?.value ?? null);

    const passcodeHash: string | null =
      preparedPasscodeHash !== undefined ? preparedPasscodeHash : (existing?.passcodeHash ?? null);

    // Only admins with DOMjudge / policy access may change `grantDomjudge` in either direction.
    let grantDomjudge = existing?.grantDomjudge ?? false;
    if (typeof input.grantDomjudge === "boolean" && input.grantDomjudge !== grantDomjudge) {
      if (!canConfigureDomjudge) {
        return {
          ok: false as const,
          error:
            "Only admins with DOMjudge (judge.access) or Policy Engine permissions can change DOMjudge grant settings.",
        };
      }
      grantDomjudge = input.grantDomjudge;
    }

    const existingExpired = Boolean(
      existing?.expiresAt && !isJudgeInviteActive({ enabled: true, expiresAt: existing.expiresAt }, nowMs),
    );
    const preset: JudgeInviteExpiryPreset | undefined =
      input.expiryPreset ??
      (input.action === "enable" && (!existing || existingExpired)
        ? "2h"
        : input.action === "rotate" && (!existing || existing.expiresAt !== null)
          ? "2h"
          : undefined);
    const expiresAt =
      preset !== undefined
        ? computeInviteExpiryIso(preset, contest.endsAt.getTime(), nowMs)
        : existing
          ? existing.expiresAt
          : computeInviteExpiryIso("2h", contest.endsAt.getTime(), nowMs);

    const next: IcpcJudgeInviteConfig = {
      code:
        input.action === "rotate" || !existing?.code
          ? generateJudgeInviteCode()
          : existing.code,
      roomCode:
        input.action === "rotate" || !existing?.roomCode
          ? generateJudgeRoomCode()
          : existing.roomCode,
      enabled: input.action === "disable" ? false : input.action === "update" ? Boolean(existing?.enabled) : true,
      expiresAt,
      passcodeHash,
      allowJudgeApprovals: input.allowJudgeApprovals ?? existing?.allowJudgeApprovals ?? false,
      allowExternalGuests: input.allowExternalGuests ?? existing?.allowExternalGuests ?? true,
      allowLabPass: input.allowLabPass ?? existing?.allowLabPass ?? true,
      grantDomjudge,
      createdAt:
        input.action === "rotate" || !existing?.createdAt ? new Date(nowMs).toISOString() : existing.createdAt,
      createdBy: input.action === "rotate" || !existing?.createdBy ? user.id : existing.createdBy,
    };

    const serialized = JSON.stringify(next);
    await tx
      .insert(kv)
      .values({ key, value: serialized })
      .onConflictDoUpdate({ target: kv.key, set: { value: serialized, updatedAt: new Date(nowMs) } });

    await logIcpcAudit(tx, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary:
        input.action === "disable"
          ? "Disabled Judge Onboarding invite link & room code."
          : input.action === "rotate"
            ? "Rotated Judge Onboarding invite link & room code."
            : input.action === "enable"
              ? "Enabled Judge Onboarding invite link & room code."
              : "Updated Judge Onboarding invite settings.",
      details: {
        judgeInviteAction: input.action,
        enabled: next.enabled,
        hasPasscode: Boolean(next.passcodeHash),
        allowJudgeApprovals: next.allowJudgeApprovals,
        allowExternalGuests: next.allowExternalGuests,
        allowLabPass: next.allowLabPass,
        grantDomjudge: next.grantDomjudge,
        expiresAt: next.expiresAt,
      },
    });

    return { ok: true as const, next };
  });

  if (!txResult.ok) return txResult;

  publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  revalidateContestRolePaths(contest.slug, { skipGlobalCache: true });
  const view = toJudgeInviteAdminView(txResult.next)!;
  return {
    ok: true,
    message:
      input.action === "disable"
        ? "Judge onboarding invite disabled."
        : input.action === "rotate"
          ? "Rotated judge link & room code — old links and room codes are now invalid."
          : input.action === "enable"
            ? "Judge onboarding invite is now active."
            : "Judge onboarding settings saved.",
    data: view,
  };
}

export async function decideJudgeRequestAction(
  slug: string,
  input: { requestId: string; decision: "approve" | "deny"; grantDomjudge?: boolean },
): Promise<ActionResult<{ request?: JudgeRequestItem }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canDelegate) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(input.requestId)) {
    return { ok: false, error: "Invalid request ID." };
  }

  if (input.decision === "deny") {
    const res = await denyJudgeRequest({
      contest: { id: contest.id, slug: contest.slug },
      requestId: input.requestId,
      approver: { id: user.id, name: user.name || user.email },
    });
    if (!res.ok) return res;
    revalidateContestRolePaths(contest.slug, { skipGlobalCache: true });
    return { ok: true, message: "Judge request denied.", data: {} };
  }

  const policy = await policyForUser(user);
  const canGrantDomjudge = !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));

  const res = await approveJudgeRequest({
    contest: { id: contest.id, slug: contest.slug, title: contest.title, endsAt: contest.endsAt },
    requestId: input.requestId,
    approver: {
      id: user.id,
      name: user.name || user.email,
      canGrantDomjudge,
    },
    grantDomjudgeOverride: canGrantDomjudge ? input.grantDomjudge : false,
  });
  if (!res.ok) return res;

  revalidateContestRolePaths(contest.slug, { skipGlobalCache: res.request.mode === "lab_pass" });
  return {
    ok: true,
    message:
      res.request.mode === "lab_pass"
        ? `Approved Lab PC Judge Pass for ${res.request.displayName}.`
        : `Approved ${res.request.displayName} as Judge${res.request.grantDomjudge ? " (+ DOMjudge)" : ""}.`,
    data: { request: res.request },
  };
}

export async function revokeJudgePassAction(
  slug: string,
  input: { requestId: string },
): Promise<ActionResult> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canDelegate) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(input.requestId)) {
    return { ok: false, error: "Invalid pass ID." };
  }

  const policy = await policyForUser(user);
  const allowDomjudgeRevoke =
    !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));

  const res = await revokeJudgeRequestGrant({
    contest: { id: contest.id, slug: contest.slug },
    requestId: input.requestId,
    actor: { id: user.id, name: user.name || user.email },
    allowDomjudgeRevoke,
  });
  if (!res.ok) return res;
  revalidateContestRolePaths(contest.slug, { skipGlobalCache: res.mode === "lab_pass" });
  return {
    ok: true,
    message:
      res.mode === "lab_pass"
        ? "Lab PC Judge Pass revoked immediately."
        : "Contest DOMjudge access grant revoked.",
  };
}

export async function revokeAllLabJudgePassesAction(slug: string): Promise<ActionResult<{ count: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  const { canDelegate } = await resolveJudgeDelegationPerms(user, contest.id);
  if (!canDelegate) {
    return { ok: false, error: "Permission denied." };
  }

  const n = await revokeAllLabJudgePasses({
    contest: { id: contest.id, slug: contest.slug },
    actor: { id: user.id, name: user.name || user.email },
  });
  revalidateContestRolePaths(contest.slug, { skipGlobalCache: true });
  return {
    ok: true,
    message: n > 0 ? `Revoked ${n} active Lab PC Judge Pass${n === 1 ? "" : "es"}.` : "No active Lab PC passes to revoke.",
    data: { count: n },
  };
}

export async function toggleJudgeDelegationPolicyAction(
  slug: string,
  allowJudgesToDelegate: boolean,
): Promise<ActionResult<{ judgesCanDelegate: boolean }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Only Contest Admins can change Policy Engine delegation settings." };
  }

  const key = icpcRolePolicyKvKey(contest.id);
  const now = new Date();
  const updated = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(73422, hashtext(${contest.id}))`);
    const [row] = await tx.select({ value: kv.value }).from(kv).where(eq(kv.key, key)).limit(1);
    const current = parseIcpcRolePolicy(row?.value ?? null);
    const nextJudgeCaps = allowJudgesToDelegate
      ? [...new Set([...current.roleCapabilities.judge, "icpc.judge.delegate" as const])]
      : current.roleCapabilities.judge.filter((c) => c !== "icpc.judge.delegate");
    const clean = parseIcpcRolePolicy(
      JSON.stringify({
        ...current,
        roleCapabilities: {
          ...current.roleCapabilities,
          judge: nextJudgeCaps,
        },
      }),
    );
    const serialized = JSON.stringify(clean);
    await tx
      .insert(kv)
      .values({ key, value: serialized, updatedAt: now })
      .onConflictDoUpdate({ target: kv.key, set: { value: serialized, updatedAt: now } });

    await logIcpcAudit(tx, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "role_policy_update",
      targetType: "contest",
      targetId: contest.id,
      summary: allowJudgesToDelegate
        ? "Enabled Policy Engine judge delegation (icpc.judge.delegate) for contest Judges."
        : "Disabled Policy Engine judge delegation (icpc.judge.delegate) for contest Judges.",
      details: { allowJudgesToDelegate, judgeCapabilities: clean.roleCapabilities.judge },
    });

    return clean;
  });

  publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  revalidateContestRolePaths(contest.slug);
  return {
    ok: true,
    message: allowJudgesToDelegate
      ? "Contest Judges can now share judge invites and add/approve other judges."
      : "Judge delegation restricted back to Contest Admins and Policy Engine roles with icpc.judge.delegate.",
    data: { judgesCanDelegate: updated.roleCapabilities.judge.includes("icpc.judge.delegate") },
  };
}

async function copyContestStaffRoles(
  slug: string,
  sourceContestId: string,
  roles: readonly IcpcStaffRole[],
): Promise<
  ActionResult<{
    added: Array<{ userId: string; role: IcpcStaffRole; name: string; email: string; pushDeviceCount: number }>;
  }>
> {
  const { guardFeatureWrite } = await import("@/lib/policy");
  const write = await guardFeatureWrite("icpc");
  if (!write.ok) return { ok: false, error: write.error };
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(sourceContestId) || sourceContestId === contest.id) {
    return { ok: false, error: "Select a valid previous contest." };
  }
  if (!(await hasIcpcPermission(user, "icpc.manage", sourceContestId))) {
    return { ok: false, error: "You do not have manage permission on the source contest." };
  }

  const [sourceContest] = await db
    .select({ id: icpcContests.id, title: icpcContests.title })
    .from(icpcContests)
    .where(eq(icpcContests.id, sourceContestId))
    .limit(1);
  if (!sourceContest) return { ok: false, error: "Source contest not found." };

  const judgesOnly = roles.length === 1 && roles[0] === "judge";
  const nounPlural = judgesOnly ? "judges" : "staff";

  const sourceStaff = await db
    .select({
      userId: users.id,
      role: icpcStaff.role,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
    })
    .from(icpcStaff)
    .innerJoin(users, eq(icpcStaff.userId, users.id))
    .where(
      and(
        eq(icpcStaff.contestId, sourceContest.id),
        inArray(icpcStaff.role, [...roles]),
        eq(users.banned, false),
        isNull(users.testExpiresAt),
      ),
    );

  if (sourceStaff.length === 0) {
    return { ok: false, error: `No ${nounPlural} found in "${sourceContest.title}".` };
  }

  // Exclude anyone registered as a competing contestant in the destination contest (single batch query).
  const competingIds = await findCompetingContestantUserIdsInContest(contest.id, sourceStaff);
  const eligible = sourceStaff.filter((s) => !competingIds.has(s.userId));
  const skippedContestants = new Set(
    sourceStaff.filter((s) => competingIds.has(s.userId)).map((s) => s.userId),
  ).size;

  if (eligible.length === 0) {
    return {
      ok: false,
      error: `All ${nounPlural} from "${sourceContest.title}" are competing on teams in this contest.`,
    };
  }

  const inserted = await db
    .insert(icpcStaff)
    .values(
      eligible.map((s) => ({
        contestId: contest.id,
        userId: s.userId,
        role: s.role as IcpcStaffRole,
        assignedBy: user.id,
      })),
    )
    .onConflictDoNothing()
    .returning({ userId: icpcStaff.userId, role: icpcStaff.role });

  const insertedKeys = new Set(inserted.map((r) => `${r.userId}:${r.role}`));
  const newlyAdded = eligible.filter((s) => insertedKeys.has(`${s.userId}:${s.role}`));

  const pushCountByUser = new Map<string, number>();
  if (newlyAdded.length > 0) {
    const addedUserIds = Array.from(new Set(newlyAdded.map((s) => s.userId)));
    const pushRows = await db
      .select({ userId: pushSubscriptions.userId, c: count() })
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, addedUserIds))
      .groupBy(pushSubscriptions.userId);
    for (const r of pushRows) pushCountByUser.set(r.userId, Number(r.c));

    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "staff_assign",
      targetType: "contest",
      targetId: contest.id,
      summary: judgesOnly
        ? `Copied ${newlyAdded.length} judge${newlyAdded.length === 1 ? "" : "s"} from "${sourceContest.title}".`
        : `Copied ${newlyAdded.length} staff assignment${newlyAdded.length === 1 ? "" : "s"} (admins/judges/runners) from "${sourceContest.title}".`,
      details: {
        sourceContestId: sourceContest.id,
        addedRoles: newlyAdded.map((s) => ({ userId: s.userId, role: s.role })),
        skippedContestants,
      },
    });
    publishIcpcJudgeEvent({ type: "staff", contestId: contest.id });
  }

  revalidateContestRolePaths(contest.slug);
  const skipNote =
    skippedContestants > 0
      ? ` (skipped ${skippedContestants} competing contestant${skippedContestants === 1 ? "" : "s"})`
      : "";
  return {
    ok: true,
    message:
      newlyAdded.length > 0
        ? judgesOnly
          ? `Added ${newlyAdded.length} judge${newlyAdded.length === 1 ? "" : "s"} from "${sourceContest.title}"${skipNote}.`
          : `Copied ${newlyAdded.length} staff role${newlyAdded.length === 1 ? "" : "s"} from "${sourceContest.title}"${skipNote}.`
        : `All eligible ${nounPlural} from "${sourceContest.title}" are already assigned to this contest${skipNote}.`,
    data: {
      added: newlyAdded.map((s) => ({
        userId: s.userId,
        role: s.role as IcpcStaffRole,
        name: s.name,
        email: s.email,
        pushDeviceCount: pushCountByUser.get(s.userId) ?? 0,
      })),
    },
  };
}

export async function copyJudgesFromContestAction(slug: string, sourceContestId: string) {
  return copyContestStaffRoles(slug, sourceContestId, ["judge"]);
}

/**
 * Copy all staff roles (admin, judge, balloon_runner) from a previous contest in 1 click (#779).
 * Excludes anyone registered as a competing contestant in the destination contest.
 */
export async function copyStaffFromContestAction(slug: string, sourceContestId: string) {
  return copyContestStaffRoles(slug, sourceContestId, ["admin", "judge", "balloon_runner"]);
}
