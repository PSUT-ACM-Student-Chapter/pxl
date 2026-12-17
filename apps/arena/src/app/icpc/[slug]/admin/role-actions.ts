"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, icpcContests, icpcStaff, kv, pushSubscriptions, users } from "@/db";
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
import {
  approveJudgeRequest,
  computeInviteExpiryIso,
  denyJudgeRequest,
  findCompetingContestantUserIdsInContest,
  generateJudgeInviteCode,
  generateJudgeRoomCode,
  hashJudgeInvitePasscode,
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
import {
  applyRunnerInviteMutation,
  parseRunnerInviteConfig,
  prepareRunnerInviteForViewer,
  runnerInviteKvKey,
  type IcpcRunnerInviteConfig,
} from "@/lib/icpc-runner-invite";
import { getKv, setKv } from "@/lib/kv";
import {
  ICPC_NOTIFICATION_EVENTS,
  ICPC_ROLE_META,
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

function revalidateContestRolePaths(slug: string) {
  invalidateIcpcCache();
  revalidatePath("/icpc");
  revalidatePath(`/icpc/${slug}`);
  revalidatePath(`/icpc/${slug}/admin`);
  revalidatePath(`/icpc/${slug}/judge`);
  revalidatePath(`/icpc/${slug}/join-judge`);
  revalidatePath(`/icpc/${slug}/balloons`);
  revalidatePath(`/icpc/${slug}/print-queue`);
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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const trimmed = query.trim();
  if (trimmed.length < 2) return { ok: true, data: [] };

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
        or(ilike(users.name, pattern), ilike(users.email, pattern), ilike(users.cfHandle, pattern)),
      ),
    )
    .orderBy(asc(users.name))
    .limit(12);

  return { ok: true, data: rows };
}

export async function assignIcpcStaffRoleAction(
  slug: string,
  input: { userIdOrEmail: string; role: IcpcStaffRole },
): Promise<ActionResult<{ userId: string; role: IcpcStaffRole; name: string; email: string; pushDeviceCount: number }>> {
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return { ok: false, error: "Contest not found." };
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const parsedRole = staffRoleSchema.safeParse(input.role);
  if (!parsedRole.success) return { ok: false, error: "Invalid ICPC role." };
  const role = parsedRole.data;

  const targetRaw = String(input.userIdOrEmail ?? "").trim();
  if (!targetRaw) return { ok: false, error: "Select a member or enter an email address." };

  const [targetUser] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      banned: users.banned,
      testExpiresAt: users.testExpiresAt,
    })
    .from(users)
    .where(UUID_RE.test(targetRaw) ? eq(users.id, targetRaw) : ilike(users.email, targetRaw))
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
    details: { userId: targetUser.id, email: targetUser.email, role },
  });

  revalidateContestRolePaths(slug);
  return {
    ok: true,
    message: `${targetUser.name || targetUser.email} added as ${ICPC_ROLE_META[role].label}.`,
    data: {
      userId: targetUser.id,
      role,
      name: targetUser.name,
      email: targetUser.email,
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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const parsedRole = staffRoleSchema.safeParse(input.role);
  if (!parsedRole.success || !UUID_RE.test(input.userId)) {
    return { ok: false, error: "Invalid staff role removal request." };
  }
  const role = parsedRole.data;

  const [targetUser] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  await db
    .delete(icpcStaff)
    .where(
      and(
        eq(icpcStaff.contestId, contest.id),
        eq(icpcStaff.userId, input.userId),
        eq(icpcStaff.role, role),
      ),
    );

  if (role === "judge") {
    await revokeUserContestDomjudgeGrants(contest.id, input.userId);
  }

  await logIcpcAudit(db, {
    contestId: contest.id,
    actorUserId: user.id,
    actorName: user.name || user.email,
    action: "staff_remove",
    targetType: "staff",
    targetId: input.userId,
    summary: `Removed ${ICPC_ROLE_META[role].label} role from ${targetUser?.name || targetUser?.email || input.userId}.`,
    details: { userId: input.userId, role },
  });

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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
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

  const key = judgeInviteKvKey(contest.id);
  const existing = parseJudgeInviteConfig(await getKv(key));
  const nowMs = Date.now();

  let passcodeHash: string | null = existing?.passcodeHash ?? null;
  if (input.passcodeAction === "clear") {
    passcodeHash = null;
  } else if (input.passcodeAction === "set") {
    const cleanPass = (input.passcode ?? "").trim();
    if (cleanPass.length < 4) {
      return { ok: false, error: "Passcode must be at least 4 characters." };
    }
    passcodeHash = await hashJudgeInvitePasscode(cleanPass);
  }

  // Only admins with DOMjudge / policy access may enable `grantDomjudge` on an invite.
  let grantDomjudge = existing?.grantDomjudge ?? false;
  if (typeof input.grantDomjudge === "boolean") {
    if (input.grantDomjudge && !canConfigureDomjudge) {
      return {
        ok: false,
        error: "Only admins with DOMjudge (judge.access) or Policy Engine permissions can enable DOMjudge grants.",
      };
    }
    grantDomjudge = input.grantDomjudge;
  }

  const existingExpired = Boolean(existing?.expiresAt && !isJudgeInviteActive({ enabled: true, expiresAt: existing.expiresAt }, nowMs));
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

  await setKv(key, JSON.stringify(next));

  await logIcpcAudit(db, {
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

  revalidateContestRolePaths(contest.slug);
  const view = toJudgeInviteAdminView(next)!;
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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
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
    revalidateContestRolePaths(contest.slug);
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

  revalidateContestRolePaths(contest.slug);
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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }
  if (!UUID_RE.test(input.requestId)) {
    return { ok: false, error: "Invalid pass ID." };
  }

  const res = await revokeJudgeRequestGrant({
    contest: { id: contest.id, slug: contest.slug },
    requestId: input.requestId,
    actor: { id: user.id, name: user.name || user.email },
  });
  if (!res.ok) return res;
  revalidateContestRolePaths(contest.slug);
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
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) {
    return { ok: false, error: "Permission denied." };
  }

  const n = await revokeAllLabJudgePasses({
    contest: { id: contest.id, slug: contest.slug },
    actor: { id: user.id, name: user.name || user.email },
  });
  revalidateContestRolePaths(contest.slug);
  return {
    ok: true,
    message: n > 0 ? `Revoked ${n} active Lab PC Judge Pass${n === 1 ? "" : "es"}.` : "No active Lab PC passes to revoke.",
    data: { count: n },
  };
}

export async function copyJudgesFromContestAction(
  slug: string,
  sourceContestId: string,
): Promise<
  ActionResult<{
    added: Array<{ userId: string; role: IcpcStaffRole; name: string; email: string; pushDeviceCount: number }>;
  }>
> {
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

  const sourceJudges = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      studentId: users.studentId,
    })
    .from(icpcStaff)
    .innerJoin(users, eq(icpcStaff.userId, users.id))
    .where(
      and(
        eq(icpcStaff.contestId, sourceContest.id),
        eq(icpcStaff.role, "judge"),
        eq(users.banned, false),
        isNull(users.testExpiresAt),
      ),
    );

  if (sourceJudges.length === 0) {
    return { ok: false, error: `No judges found in "${sourceContest.title}".` };
  }

  // Exclude anyone registered as a competing contestant in the destination contest (single batch query).
  const competingIds = await findCompetingContestantUserIdsInContest(contest.id, sourceJudges);
  const eligibleJudges = sourceJudges.filter((j) => !competingIds.has(j.userId));
  const skippedContestants = sourceJudges.length - eligibleJudges.length;

  if (eligibleJudges.length === 0) {
    return {
      ok: false,
      error: `All judges from "${sourceContest.title}" are competing on teams in this contest.`,
    };
  }

  const inserted = await db
    .insert(icpcStaff)
    .values(
      eligibleJudges.map((j) => ({
        contestId: contest.id,
        userId: j.userId,
        role: "judge" as const,
        assignedBy: user.id,
      })),
    )
    .onConflictDoNothing()
    .returning({ userId: icpcStaff.userId });

  const insertedSet = new Set(inserted.map((r) => r.userId));
  const newlyAdded = eligibleJudges.filter((j) => insertedSet.has(j.userId));

  if (newlyAdded.length > 0) {
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "staff_assign",
      targetType: "contest",
      targetId: contest.id,
      summary: `Copied ${newlyAdded.length} judge${newlyAdded.length === 1 ? "" : "s"} from "${sourceContest.title}".`,
      details: {
        sourceContestId: sourceContest.id,
        addedUserIds: newlyAdded.map((j) => j.userId),
        skippedContestants,
      },
    });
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
        ? `Added ${newlyAdded.length} judge${newlyAdded.length === 1 ? "" : "s"} from "${sourceContest.title}"${skipNote}.`
        : `All eligible judges from "${sourceContest.title}" are already assigned to this contest${skipNote}.`,
    data: {
      added: newlyAdded.map((j) => ({
        userId: j.userId,
        role: "judge" as const,
        name: j.name,
        email: j.email,
        pushDeviceCount: 0,
      })),
    },
  };
}
