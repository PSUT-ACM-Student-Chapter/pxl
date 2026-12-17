"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, icpcStaff } from "@/db";
import { currentUser, isTestUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
  invalidateIcpcCache,
} from "@/lib/icpc";
import { logIcpcAudit } from "@/lib/icpc-control-plane";
import {
  parseRunnerInviteConfig,
  runnerInviteKvKey,
  verifyRunnerInviteCode,
} from "@/lib/icpc-runner-invite";
import { getKv } from "@/lib/kv";

export async function acceptRunnerInviteAction(formData: FormData): Promise<void> {
  const slug = String(formData.get("slug") ?? "").trim();
  const code = String(formData.get("code") ?? "").trim();
  const lab = String(formData.get("lab") ?? "").trim().slice(0, 64);

  const user = await currentUser();
  if (!user) {
    const params = new URLSearchParams();
    if (code) params.set("code", code);
    if (lab) params.set("lab", lab);
    const nextPath = `/icpc/${encodeURIComponent(slug)}/join-runner${params.toString() ? `?${params.toString()}` : ""}`;
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  if (user.banned || isTestUser(user)) {
    redirect(`/icpc/${encodeURIComponent(slug)}/join-runner?error=account`);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest || contest.status === "archived") {
    redirect(`/icpc/${encodeURIComponent(slug)}/join-runner?error=closed`);
  }

  const config = parseRunnerInviteConfig(await getKv(runnerInviteKvKey(contest.id)));
  if (!verifyRunnerInviteCode(config, code)) {
    redirect(`/icpc/${encodeURIComponent(contest.slug)}/join-runner?error=invalid`);
  }

  // Prevent competing contestants in this contest from self-granting staff access
  // (which opens the Print Queue and unfrozen scoreboard) unless already staff.
  const alreadyStaff = await hasAnyIcpcPermission(
    user,
    ["icpc.manage", "icpc.judge", "icpc.balloons.run", "icpc.balloons.manage"],
    contest.id,
  );
  if (!alreadyStaff) {
    const contestantTeam = await findOrLinkIcpcTeamForUser(contest.id, user);
    if (contestantTeam) {
      redirect(`/icpc/${encodeURIComponent(contest.slug)}/join-runner?error=contestant`);
    }
  }

  // Insert balloon_runner without touching or downgrading any existing admin/judge roles.
  const inserted = await db
    .insert(icpcStaff)
    .values({
      contestId: contest.id,
      userId: user.id,
      role: "balloon_runner",
      assignedBy: config?.createdBy ?? null,
    })
    .onConflictDoNothing()
    .returning({ userId: icpcStaff.userId });

  if (inserted.length > 0) {
    await logIcpcAudit(db, {
      contestId: contest.id,
      actorUserId: user.id,
      actorName: user.name || user.email,
      action: "staff_assign",
      targetType: "staff",
      targetId: user.id,
      summary: `${user.name || user.email} joined as Balloon Runner via volunteer QR invite.`,
      details: {
        userId: user.id,
        email: user.email,
        role: "balloon_runner",
        via: "runner_qr_invite",
        lab: lab || null,
      },
    });
  }

  invalidateIcpcCache();
  revalidatePath(`/icpc/${contest.slug}/balloons`);
  revalidatePath(`/icpc/${contest.slug}/admin`);

  const targetParams = new URLSearchParams();
  if (lab) targetParams.set("lab", lab);
  const qs = targetParams.toString();
  redirect(`/icpc/${encodeURIComponent(contest.slug)}/balloons${qs ? `?${qs}` : ""}`);
}
