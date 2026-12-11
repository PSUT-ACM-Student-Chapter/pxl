import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, icpcStaff, users } from "@/db";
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
  problemLetter: string | null;
  text: string;
}): Promise<void> {
  try {
    const recipientIds = await getIcpcStaffRecipientIds(input.contestId, ["admin", "judge"]);
    if (recipientIds.length === 0) return;

    const topic = input.problemLetter ? `Problem ${input.problemLetter}` : "General";
    const snippet = input.text.length > 160 ? `${input.text.slice(0, 160)}…` : input.text;

    await notifyMany(recipientIds, {
      category: "admin_ops",
      title: `❓ Clarification (${topic}) — ${input.teamName}`,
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
      pushTag: `icpc-balloons-${input.contestId}`,
      pushRequireInteraction: true,
    });
  } catch (err) {
    console.error("[icpc] notifyIcpcRunnersNewBalloons failed:", err);
  }
}
