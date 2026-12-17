import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, icpcStaff, userRoles, users } from "@/db";
import { api as discordApi, COLOR, discordConfigured, getDiscordConfig, SITE } from "./discord";
import { getIcpcRolePolicy } from "./icpc";
import { formatDeskLabel, type DomjudgeOpsAlert } from "./icpc-ops-alerts";
import {
  globalCapabilitiesForStaffRoles,
  resolveEventStaffRoles,
  type IcpcNotificationEvent,
  type IcpcStaffRole,
} from "./icpc-roles";
import { tryLock } from "./kv";
import { notifyMany } from "./notify";
import { getPolicySnapshot } from "./policy";

const DISCORD_SNOWFLAKE_RE = /^\d{15,22}$/;

async function postIcpcOpsDiscordAlert(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  alerts: readonly DomjudgeOpsAlert[];
  cooldownMs: number;
}): Promise<void> {
  if (!discordConfigured() || input.alerts.length === 0) return;
  try {
    const envChannel = process.env.DISCORD_OPS_CHANNEL_ID?.trim();
    const channelId = envChannel || (await getDiscordConfig()).opsChannelId?.trim();
    if (!channelId || !DISCORD_SNOWFLAKE_RE.test(channelId)) return;

    const primary = input.alerts[0];
    const acquired = await tryLock(`icpc:dj-discord:${input.contestId}:${primary.code}`, input.cooldownMs);
    if (!acquired) return;

    const extra = input.alerts
      .slice(1, 4)
      .map((a) => `• **${a.title}** — ${a.detail}`)
      .join("\n");
    const adminUrl = `${SITE}/icpc/${encodeURIComponent(input.slug)}/admin`;

    await discordApi(`/channels/${channelId}/messages`, {
      method: "POST",
      body: {
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: `🚨 ICPC Ops Alert — ${primary.title}`,
            description: `${primary.detail}${extra ? `\n\n${extra}` : ""}\n\n[Open Admin Studio](${adminUrl})`,
            color: COLOR.signal,
            footer: { text: `Contest: ${input.contestTitle}` },
            timestamp: new Date().toISOString(),
          },
        ],
      },
    });
  } catch (err) {
    console.error("[icpc] postIcpcOpsDiscordAlert failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * Resolve all active Arena user IDs who should receive live staff alerts for an ICPC contest:
 * per-contest `icpc_staff` matching `roles`, global Policy Engine role holders matching those roles,
 * plus global admins when `includeGlobalAdmins` is true (excluding banned/ephemeral test users).
 */
export async function getIcpcStaffRecipientIds(
  contestId: string,
  roles: readonly IcpcStaffRole[],
  opts?: { includeGlobalAdmins?: boolean },
): Promise<string[]> {
  if (roles.length === 0) return [];
  const includeGlobalAdmins = opts?.includeGlobalAdmins ?? true;
  const targetCaps = new Set<string>(globalCapabilitiesForStaffRoles(roles));
  const snapshot = await getPolicySnapshot();
  const matchingPolicyRoleSlugs = snapshot.roles
    .filter((r) => {
      if (r.isSuper) return includeGlobalAdmins && roles.includes("admin");
      return r.capabilities.some((c) => c === "*" || targetCaps.has(c));
    })
    .map((r) => r.slug);

  const [staffRows, policyRoleRows, adminRows] = await Promise.all([
    db
      .select({ userId: icpcStaff.userId })
      .from(icpcStaff)
      .innerJoin(users, eq(icpcStaff.userId, users.id))
      .where(
        and(
          eq(icpcStaff.contestId, contestId),
          inArray(icpcStaff.role, [...roles]),
          eq(users.banned, false),
          isNull(users.testExpiresAt),
        ),
      ),
    matchingPolicyRoleSlugs.length > 0
      ? db
          .select({ userId: userRoles.userId })
          .from(userRoles)
          .innerJoin(users, eq(userRoles.userId, users.id))
          .where(
            and(
              inArray(userRoles.roleSlug, matchingPolicyRoleSlugs),
              eq(users.banned, false),
              isNull(users.testExpiresAt),
            ),
          )
      : Promise.resolve([]),
    includeGlobalAdmins && roles.includes("admin")
      ? db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.isAdmin, true), eq(users.banned, false), isNull(users.testExpiresAt)))
      : Promise.resolve([]),
  ]);

  const ids = new Set<string>();
  for (const r of staffRows) ids.add(r.userId);
  for (const r of policyRoleRows) ids.add(r.userId);
  for (const a of adminRows) ids.add(a.id);
  return [...ids];
}

/**
 * Resolve all active Arena user IDs configured by the contest's role & notification policy
 * to receive alerts for `event`.
 */
export async function getIcpcEventRecipientIds(
  contestId: string,
  event: IcpcNotificationEvent,
): Promise<string[]> {
  const rolePolicy = await getIcpcRolePolicy(contestId);
  const targetRoles = resolveEventStaffRoles(event, rolePolicy);
  if (targetRoles.length === 0) return [];
  return getIcpcStaffRecipientIds(contestId, targetRoles, {
    includeGlobalAdmins: rolePolicy.includeGlobalAdminsInNotifications,
  });
}

/**
 * Push + in-app notification to contest judges & admins when a team asks a new clarification.
 * Uses `pushRequireInteraction: true` so the OS notification stays visible until handled/clicked.
 */
export async function notifyIcpcJudgesNewClarification(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  clarificationId: string;
  teamName: string;
  lab?: string | null;
  seat?: string | null;
  problemLetter: string | null;
  text: string;
}): Promise<void> {
  try {
    const recipientIds = await getIcpcEventRecipientIds(input.contestId, "clarifications");
    if (recipientIds.length === 0) return;

    const topic = input.problemLetter ? `Problem ${input.problemLetter}` : "General";
    const desk = formatDeskLabel(input.lab, input.seat);
    const teamLabel = desk ? `${input.teamName} (${desk})` : input.teamName;
    const snippet = input.text.length > 160 ? `${input.text.slice(0, 160)}…` : input.text;

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `❓ Clarification (${topic}) — ${teamLabel}`,
      body: `${snippet}\n[${input.contestTitle}]`,
      url: `/icpc/${encodeURIComponent(input.slug)}/judge`,
      dedupeKey: `icpc:clar:${input.contestId}:${input.clarificationId}`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-clar-${input.clarificationId}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcJudgesNewClarification failed:", err);
  }
}

const DJ_ALERT_COOLDOWN_MS = 5 * 60_000;
const globalForDjAlert = globalThis as typeof globalThis & {
  __pxlIcpcDjAlertByKey?: Map<string, number>;
};
const lastDjAlertByKey = (globalForDjAlert.__pxlIcpcDjAlertByKey ??= new Map<string, number>());

/**
 * Push + in-app + throttled Discord ops alert to contest admins & judges when DOMjudge enters a critical state
 * (unreachable, 0 active judgehosts, submissions stuck >= 60s, or queue >= 20).
 * Uses an in-memory per-code 5-minute cooldown before touching the DB/Discord plus DB dedupeKey
 * so frequent live polls never spam staff or hammer Postgres during an incident.
 */
export async function notifyIcpcStaffDomjudgeAlert(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  alerts: readonly DomjudgeOpsAlert[];
}): Promise<void> {
  const critical = input.alerts.filter((a) => a.severity === "critical");
  if (critical.length === 0) return;

  const now = Date.now();
  const freshCritical = critical.filter((a) => {
    const key = `${input.contestId}:${a.code}`;
    const prev = lastDjAlertByKey.get(key) ?? 0;
    return now - prev >= DJ_ALERT_COOLDOWN_MS;
  });
  if (freshCritical.length === 0) return;

  // Claim cooldown synchronously before awaiting DB work to collapse concurrent polls.
  for (const a of freshCritical) {
    lastDjAlertByKey.set(`${input.contestId}:${a.code}`, now);
  }
  if (lastDjAlertByKey.size > 500) {
    for (const [k, ts] of lastDjAlertByKey) {
      if (now - ts >= DJ_ALERT_COOLDOWN_MS) lastDjAlertByKey.delete(k);
    }
  }

  // Fire throttled Discord ops alert in parallel with staff push/in-app notifications
  void postIcpcOpsDiscordAlert({
    contestId: input.contestId,
    slug: input.slug,
    contestTitle: input.contestTitle,
    alerts: freshCritical,
    cooldownMs: DJ_ALERT_COOLDOWN_MS,
  });

  try {
    const recipientIds = await getIcpcEventRecipientIds(input.contestId, "domjudge_alerts");
    if (recipientIds.length === 0) return;

    const primary = freshCritical[0];
    const windowBucket = Math.floor(now / DJ_ALERT_COOLDOWN_MS);

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `🚨 DOMjudge Alert — ${primary.title}`,
      body: `${primary.detail}${freshCritical.length > 1 ? ` (+${freshCritical.length - 1} more issue(s))` : ""}\n[${input.contestTitle}]`,
      url: `/icpc/${encodeURIComponent(input.slug)}/admin`,
      dedupeKey: `icpc:dj-alert:${input.contestId}:${primary.code}:${windowBucket}`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-dj-alert-${input.slug}-${primary.code}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcStaffDomjudgeAlert failed:", err);
  }
}

/**
 * Push + in-app notification to configured roles when new unclaimed balloons enter the queue.
 */
export async function notifyIcpcRunnersNewBalloons(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  addedCount: number;
  summary?: string;
}): Promise<void> {
  if (input.addedCount <= 0) return;
  try {
    const recipientIds = await getIcpcEventRecipientIds(input.contestId, "balloons");
    if (recipientIds.length === 0) return;

    const title =
      input.addedCount === 1
        ? `🎈 New Balloon Ready — ${input.contestTitle}`
        : `🎈 ${input.addedCount} New Balloons Ready — ${input.contestTitle}`;
    const body = input.summary
      ? `${input.summary} · Tap to claim in Balloon Queue.`
      : `${input.addedCount} unclaimed balloon(s) waiting in the runner queue.`;

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title,
      body,
      url: `/icpc/${encodeURIComponent(input.slug)}/balloons`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-balloons-${input.slug}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcRunnersNewBalloons failed:", err);
  }
}

/**
 * Push + in-app notification to configured roles when a submission needs manual review
 * (hybrid `auto_manual` judging mode).
 */
export async function notifyIcpcJudgesNewSubmissionReview(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  submissionId: string;
  teamName: string;
  lab?: string | null;
  seat?: string | null;
  problemLetter: string;
  language: string;
}): Promise<void> {
  try {
    const recipientIds = await getIcpcEventRecipientIds(input.contestId, "submission_reviews");
    if (recipientIds.length === 0) return;

    const desk = formatDeskLabel(input.lab, input.seat);
    const teamLabel = desk ? `${input.teamName} (${desk})` : input.teamName;

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `⚖️ Review Needed — Problem ${input.problemLetter} (${teamLabel})`,
      body: `Submission #${input.submissionId} (${input.language.toUpperCase()}) is awaiting manual judge review.\n[${input.contestTitle}]`,
      url: `/icpc/${encodeURIComponent(input.slug)}/judge`,
      dedupeKey: `icpc:review:${input.contestId}:${input.submissionId}`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-review-${input.submissionId}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcJudgesNewSubmissionReview failed:", err);
  }
}

/**
 * Push + in-app notification to configured roles when a team queues a new print job.
 */
export async function notifyIcpcStaffNewPrintJob(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  printJobId: string;
  teamName: string;
  lab?: string | null;
  seat?: string | null;
  filename: string;
  pages: number;
}): Promise<void> {
  try {
    const recipientIds = await getIcpcEventRecipientIds(input.contestId, "print_jobs");
    if (recipientIds.length === 0) return;

    const desk = formatDeskLabel(input.lab, input.seat);
    const teamLabel = desk ? `${input.teamName} (${desk})` : input.teamName;

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `🖨️ Print Request — ${teamLabel}`,
      body: `${input.filename} (${input.pages} page${input.pages === 1 ? "" : "s"}) waiting in Print Queue.\n[${input.contestTitle}]`,
      url: `/icpc/${encodeURIComponent(input.slug)}/print-queue`,
      dedupeKey: `icpc:print:${input.contestId}:${input.printJobId}`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-print-${input.printJobId}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcStaffNewPrintJob failed:", err);
  }
}

