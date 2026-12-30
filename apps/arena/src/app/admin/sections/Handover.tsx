import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db, userRoles, users } from "@/db";
import { discordConfigured, getDiscordConfig } from "@/lib/discord";
import { bootstrapAdminEmails, rolesWithUsage } from "@/lib/policy";
import { dayKey } from "@/lib/scoring";
import { allSemesters, currentSemester, headsOf } from "@/lib/semesters";
import { collectSystemHealthSnapshot } from "@/lib/system-health";
import { nextSemesterName } from "@/lib/track-input";
import { trackOverview } from "@/lib/tracks";
import { HandoverClient } from "./HandoverClient";

/** Guided 5-step Start New Semester & Committee Handover Wizard (`/admin?section=system&tab=handover`). */
export async function Handover({
  actorId,
  isSuper,
  canManageRoles,
  canManageTraining,
}: {
  actorId: string;
  isSuper: boolean;
  canManageRoles: boolean;
  canManageTraining: boolean;
}) {
  const semester = await currentSemester();
  const bootstrapEmails = bootstrapAdminEmails();
  const bootstrapSet = new Set(bootstrapEmails);

  const officerPredicate = bootstrapEmails.length
    ? or(isNotNull(userRoles.userId), eq(users.isAdmin, true), inArray(users.email, bootstrapEmails))
    : or(isNotNull(userRoles.userId), eq(users.isAdmin, true));

  const [semesters, tracks, heads, roleDefs, officerRows, discordCfg, health] = await Promise.all([
    allSemesters(),
    trackOverview(semester.id).catch(() => []),
    headsOf(semester.id).catch(() => []),
    rolesWithUsage().catch(() => []),
    db
      .select({
        userId: users.id,
        roleSlug: userRoles.roleSlug,
        email: users.email,
        name: users.name,
        cfHandle: users.cfHandle,
        isAdmin: users.isAdmin,
      })
      .from(users)
      .leftJoin(userRoles, eq(userRoles.userId, users.id))
      .where(and(isNull(users.testExpiresAt), officerPredicate))
      .orderBy(asc(users.name))
      .catch(() => []),
    discordConfigured() ? getDiscordConfig().catch(() => null) : Promise.resolve(null),
    collectSystemHealthSnapshot(),
  ]);

  const officerMap = new Map<
    string,
    {
      userId: string;
      name: string;
      email: string | null;
      handle: string | null;
      roles: string[];
      isLegacySuper: boolean;
    }
  >();
  for (const row of officerRows) {
    const isSuperAccount = row.isAdmin || bootstrapSet.has(row.email.trim().toLowerCase());
    let existing = officerMap.get(row.userId);
    if (!existing) {
      existing = {
        userId: row.userId,
        name: row.name,
        email: canManageRoles ? row.email : null,
        handle: row.cfHandle,
        roles: [],
        isLegacySuper: isSuperAccount,
      };
      officerMap.set(row.userId, existing);
    }
    if (row.roleSlug && !existing.roles.includes(row.roleSlug)) {
      existing.roles.push(row.roleSlug);
    }
    if (isSuperAccount && !existing.roles.includes("admin")) {
      existing.roles.push("admin");
    }
  }

  const officers = [...officerMap.values()].sort((a, b) => a.name.localeCompare(b.name));

  const totalStudents = tracks.reduce((sum, t) => sum + t.students, 0);
  const totalLectures = tracks.reduce((sum, t) => sum + t.lectures, 0);
  const totalResources = tracks.reduce((sum, t) => sum + t.resources, 0);
  const totalTrainers = new Set(tracks.flatMap((t) => t.trainers.map((tr) => tr.userId))).size;

  return (
    <HandoverClient
      actorId={actorId}
      isSuper={isSuper}
      canManageRoles={canManageRoles}
      canManageTraining={canManageTraining}
      currentSemester={{
        id: semester.id,
        slug: semester.slug,
        name: semester.name,
        startsAtIso: semester.startsAt.toISOString(),
        students: totalStudents,
        lectures: totalLectures,
        resources: totalResources,
        trainers: totalTrainers,
        heads: heads.map((h) => h.handle ?? h.name),
        trackCount: tracks.length,
      }}
      archivedSemesters={semesters
        .filter((s) => !s.isCurrent)
        .map((s) => ({
          id: s.id,
          slug: s.slug,
          name: s.name,
        }))}
      suggestedName={nextSemesterName(semester.name)}
      defaultStartDate={dayKey(new Date())}
      roleOptions={roleDefs.map((r) => ({
        slug: r.slug,
        name: r.name,
        description: r.description ?? "",
        isSuper: r.isSuper || r.capabilities.includes("*"),
      }))}
      officers={officers}
      discordSummary={{
        guildConnected: Boolean(discordCfg?.guildId),
        announcementsBound: Boolean(discordCfg?.announceChannelId),
      }}
      health={health}
    />
  );
}
