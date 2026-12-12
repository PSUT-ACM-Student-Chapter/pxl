import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, icpcStaff, users } from "@/db";
import { formatDeskLabel, type DomjudgeOpsAlert } from "./icpc-ops-alerts";
import { notifyMany } from "./notify";

/**
 * Resolve all active Arena user IDs who should receive live staff alerts for an ICPC contest:
 * per-contest `icpc_staff` matching `roles` plus global admins (excluding banned/ephemeral test users).
 */
export async function getIcpcStaffRecipientIds(
  contestId: string,
  roles: readonly ("admin" | "judge" | "balloon_runner")[],
): Promise<string[]> {
  const [staffRows, adminRows] = await Promise.all([
    roles.length > 0
      ? db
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
          )
      : Promise.resolve([]),
    db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.isAdmin, true), eq(users.banned, false), isNull(users.testExpiresAt))),
  ]);

  const ids = new Set<string>();
  for (const r of staffRows) ids.add(r.userId);
  for (const a of adminRows) ids.add(a.id);
  return [...ids];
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
    const recipientIds = await getIcpcStaffRecipientIds(input.contestId, ["admin", "judge"]);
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

/**
 * Push + in-app alert to contest admins & judges when DOMjudge enters a critical state
 * (unreachable, 0 active judgehosts, submissions stuck >= 60s, or queue >= 20).
 * Deduplicated per alert code in 5-minute windows so frequent live polls never spam staff.
 */
export async function notifyIcpcStaffDomjudgeAlert(input: {
  contestId: string;
  slug: string;
  contestTitle: string;
  alerts: readonly DomjudgeOpsAlert[];
}): Promise<void> {
  const critical = input.alerts.filter((a) => a.severity === "critical");
  if (critical.length === 0) return;
  try {
    const recipientIds = await getIcpcStaffRecipientIds(input.contestId, ["admin", "judge"]);
    if (recipientIds.length === 0) return;

    const primary = critical[0];
    const windowBucket = Math.floor(Date.now() / (5 * 60_000));
    const codesKey = critical
      .map((a) => a.code)
      .sort()
      .join(",");

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `🚨 DOMjudge Alert — ${primary.title}`,
      body: `${primary.detail}${critical.length > 1 ? ` (+${critical.length - 1} more issue(s))` : ""}\n[${input.contestTitle}]`,
      url: `/icpc/${encodeURIComponent(input.slug)}/admin`,
      dedupeKey: `icpc:dj-alert:${input.contestId}:${codesKey}:${windowBucket}`,
      onlyChannels: ["in_app"],
      critical: true,
      skipRateLimit: true,
      pushTag: `icpc-dj-alert-${input.slug}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcStaffDomjudgeAlert failed:", err);
  }
}

/**
 * Push + in-app notification to balloon runners, judges & admins when new unclaimed balloons enter the queue.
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
    const recipientIds = await getIcpcStaffRecipientIds(input.contestId, ["admin", "judge", "balloon_runner"]);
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
