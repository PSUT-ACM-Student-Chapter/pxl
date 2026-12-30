import "server-only";

import { and, count, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, forms, icpcContests, icpcStaff, pushSubscriptions, userRoles } from "@/db";
import { getContestPrewarmStatus } from "@/lib/cas-gc";
import { listClusterTopology } from "@/lib/icpc-cluster-sync";
import { loadContestCodeArchiveStats } from "@/lib/icpc-code-archive";
import { listContestAuditLog } from "@/lib/icpc-control-plane";
import { extractFormFieldsFromSchema } from "@/lib/icpc-registration";
import { suggestFormImportMapping } from "@/lib/icpc-rules";
import { DEFAULT_ICPC_SCALING_SETTINGS, getIcpcScalingSettings } from "@/lib/icpc-scaling-settings";
import { listContestTestcasePreviews } from "@/lib/icpc-testcase-preview";
import { getPolicySnapshot } from "@/lib/policy";
import type { GlobalIcpcPolicyRoleSummary, PastJudgeContestOption } from "../RolesAndNotificationsPanel";
import type { AuditLogEntry, FormOption } from "../_types";

export async function loadStudioForms(): Promise<FormOption[]> {
  const rows = await db
    .select({
      id: forms.id,
      title: forms.title,
      category: forms.category,
      schema: forms.schema,
    })
    .from(forms)
    .where(isNull(forms.deletedAt))
    .orderBy(desc(forms.updatedAt))
    .limit(40);

  return rows.map((f) => {
    const fields = extractFormFieldsFromSchema(f.schema);
    return {
      id: f.id,
      title: f.title,
      category: f.category,
      fields: fields.map(({ id, label }) => ({ id, label })),
      suggestedMapping: suggestFormImportMapping(fields),
    };
  });
}

export async function loadStudioAuditLog(contestId: string): Promise<AuditLogEntry[]> {
  const rows = await listContestAuditLog(contestId, 50).catch(() => []);
  return rows.map(({ id, actorName, action, targetType, targetId, summary, createdAt }) => ({
    id,
    actorName,
    action,
    targetType,
    targetId,
    summary,
    createdAt,
  }));
}

export async function loadStudioCeremonyExtras(contestId: string) {
  const codeArchiveStats = await loadContestCodeArchiveStats(contestId).catch(() => ({
    teamsWithFiles: 0,
    totalWorkspaceFiles: 0,
    archivedSubmissions: 0,
  }));
  return { codeArchiveStats };
}

export async function loadStudioRolesExtras(opts: {
  contestId: string;
  userId: string;
  canGlobalManage: boolean;
}): Promise<{
  pastJudgeContests: PastJudgeContestOption[];
  globalPolicyRoles: GlobalIcpcPolicyRoleSummary[];
  staffPushCounts: Record<string, number>;
}> {
  const { contestId, userId, canGlobalManage } = opts;

  const copyableStaffRoles = ["admin", "judge", "balloon_runner"] as const;
  const [policySnapshot, pastJudgeContestRows, resolvedStaffUserIds] = await Promise.all([
    getPolicySnapshot(),
    canGlobalManage
      ? db
          .select({
            id: icpcContests.id,
            title: icpcContests.title,
            staffCount: count(),
            judgeCount: sql<number>`count(*) filter (where ${icpcStaff.role} = 'judge')`,
          })
          .from(icpcStaff)
          .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
          .where(and(inArray(icpcStaff.role, [...copyableStaffRoles]), ne(icpcStaff.contestId, contestId)))
          .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
          .orderBy(desc(icpcContests.startsAt))
          .limit(12)
      : (async () => {
          const managed = await db
            .select({ contestId: icpcStaff.contestId })
            .from(icpcStaff)
            .where(and(eq(icpcStaff.userId, userId), eq(icpcStaff.role, "admin"), ne(icpcStaff.contestId, contestId)));
          const managedIds = managed.map((m) => m.contestId);
          if (managedIds.length === 0) return [];
          return db
            .select({
              id: icpcContests.id,
              title: icpcContests.title,
              staffCount: count(),
              judgeCount: sql<number>`count(*) filter (where ${icpcStaff.role} = 'judge')`,
            })
            .from(icpcStaff)
            .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
            .where(and(inArray(icpcStaff.role, [...copyableStaffRoles]), inArray(icpcStaff.contestId, managedIds)))
            .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
            .orderBy(desc(icpcContests.startsAt))
            .limit(12);
        })(),
    db
      .select({ userId: icpcStaff.userId })
      .from(icpcStaff)
      .where(eq(icpcStaff.contestId, contestId))
      .then((rows) => Array.from(new Set(rows.map((r) => r.userId)))),
  ]);

  const icpcPolicyRoles = policySnapshot.roles.filter(
    (r) => r.isSuper || r.capabilities.some((c) => c === "*" || c.startsWith("icpc.")),
  );

  const [roleCountsRows, staffPushRows] = await Promise.all([
    icpcPolicyRoles.length > 0
      ? db
          .select({ roleSlug: userRoles.roleSlug, n: count() })
          .from(userRoles)
          .where(inArray(userRoles.roleSlug, icpcPolicyRoles.map((r) => r.slug)))
          .groupBy(userRoles.roleSlug)
      : Promise.resolve([]),
    resolvedStaffUserIds.length > 0
      ? db
          .select({ userId: pushSubscriptions.userId, n: count() })
          .from(pushSubscriptions)
          .where(inArray(pushSubscriptions.userId, resolvedStaffUserIds))
          .groupBy(pushSubscriptions.userId)
      : Promise.resolve([]),
  ]);

  const roleCountMap = new Map(roleCountsRows.map((r) => [r.roleSlug, Number(r.n)]));
  const staffPushCounts: Record<string, number> = {};
  for (const row of staffPushRows) {
    staffPushCounts[row.userId] = Number(row.n);
  }

  return {
    pastJudgeContests: pastJudgeContestRows.map((c) => ({
      id: c.id,
      title: c.title,
      staffCount: Number(c.staffCount),
      judgeCount: Number(c.judgeCount),
    })),
    globalPolicyRoles: icpcPolicyRoles.map((r) => ({
      slug: r.slug,
      name: r.name,
      color: r.color,
      isSuper: r.isSuper,
      capabilities: r.capabilities.filter((c) => c === "*" || c.startsWith("icpc.")),
      memberCount: roleCountMap.get(r.slug) ?? 0,
    })),
    staffPushCounts,
  };
}

export async function loadStudioInfraExtras(opts: {
  contestId: string;
  canGlobalManage: boolean;
}) {
  const { contestId, canGlobalManage } = opts;
  const [casPrewarmStatus, testcasePreviews, clusterTopology, scalingSettings] = await Promise.all([
    getContestPrewarmStatus(contestId).catch(() => null),
    listContestTestcasePreviews(contestId).catch(() => []),
    listClusterTopology(contestId, { includeGlobal: canGlobalManage }).catch(() => null),
    getIcpcScalingSettings().catch(() => DEFAULT_ICPC_SCALING_SETTINGS),
  ]);
  return {
    casPrewarmStatus,
    testcasePreviews,
    clusterTopology,
    scalingSettings,
  };
}
