import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getContestNativeEngineSummary } from "@/lib/icpc-native-judge";
import { getContestPrewarmStatus } from "@/lib/cas-gc";
import { listClusterTopology } from "@/lib/icpc-cluster-sync";
import { listContestTestcasePreviews, loadShadowVerdictDiffSummary } from "@/lib/icpc-testcase-preview";
import { listContestWorkers } from "@/lib/icpc-worker-scheduler";
import { and, count, desc, eq, inArray, ne } from "drizzle-orm";
import { db, icpcContests, icpcStaff, pushSubscriptions, userRoles } from "@/db";
import { isTestUser, requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getContestStudioData, getIcpcContestBySlug, getIcpcRolePolicy, hasIcpcPermission } from "@/lib/icpc";
import { getIcpcExportPolicy } from "@/lib/icpc-export-access";
import { dateTimeFmt } from "@/components/format";
import { findSessionForTarget } from "@/lib/ide-contest";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { resolveDomjudgeUrl } from "@/lib/judge-auth";
import { getEffectiveContestState, listContestAuditLog } from "@/lib/icpc-control-plane";
import { loadContestCodeArchiveStats } from "@/lib/icpc-code-archive";
import { ceremonyConfigKvKey, parseCeremonyConfig } from "@/lib/icpc-ceremony";
import {
  judgeInviteKvKey,
  listContestJudgeRequests,
  parseJudgeInviteConfig,
  toJudgeInviteAdminView,
} from "@/lib/icpc-judge-invite";
import {
  parseRunnerInviteConfig,
  prepareRunnerInviteForViewer,
  runnerInviteKvKey,
} from "@/lib/icpc-runner-invite";
import {
  parseStudioAnchor,
  parseStudioTab,
  resolveLegacyStudioTarget,
  type InfraSubTab,
  type StudioTab,
} from "@/lib/icpc-studio-flow";
import { getKv } from "@/lib/kv";
import {
  getContestDayMode,
  getContestLockdown,
  getContestProtectionMode,
} from "@/lib/contest-lockdown";
import { DEFAULT_CONTEST_DAY_MODE } from "@/lib/contest-day-mode-core";
import { getPolicySnapshot, policyForUser } from "@/lib/policy";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { vapidPublicKey } from "@/lib/web-push";
import { suggestFormImportMapping } from "@/lib/icpc-rules";
import { getArenaRatingConfig, getPublishedSourceRatingChanges } from "@/lib/arena-rating";
import { getLinkedFormSyncSummary } from "@/lib/icpc-form-sync";
import {
  extractFormFieldsFromSchema,
  normalizeParticipantMode,
  normalizeRegistrationMode,
} from "@/lib/icpc-registration";
import { getIcpcScalingSettings, DEFAULT_ICPC_SCALING_SETTINGS } from "@/lib/icpc-scaling-settings";
import { isLoadTestEnvironmentAllowed } from "@/lib/icpc-loadtest-core";
import { SourceRatingPublishBox } from "@/components/SourceRatingPublishBox";
import { AdminContestStudio } from "./AdminContestStudio";
import { loadDomjudgeHealth } from "./domjudge-health";

export const metadata: Metadata = { title: "ICPC Contest Studio · PXL Arena" };

export default async function IcpcAdminStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string; sub?: string; anchor?: string; from?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const explicitTab: StudioTab | null = parseStudioTab(query.tab);
  const rawAnchor = parseStudioAnchor(query.anchor);
  const rawSub = typeof query.sub === "string" ? query.sub : null;
  const arrivedFromFlow = query.from === "flow";
  const user = await requireUser();
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) notFound();
  if (!(await hasIcpcPermission(user, "icpc.manage", contest.id))) notFound();

  const [policy, canGlobalManage, policySnapshot, effective] = await Promise.all([
    policyForUser(user),
    hasIcpcPermission(user, "icpc.manage"),
    getPolicySnapshot(),
    getEffectiveContestState(contest),
  ]);
  const icpcPolicyRoles = policySnapshot.roles.filter(
    (r) => r.isSuper || r.capabilities.some((c) => c === "*" || c.startsWith("icpc.")),
  );
  const [
    data,
    domjudge,
    exportPolicy,
    rolePolicy,
    linkedContestMode,
    rawCeremony,
    rawRunnerInvite,
    rawJudgeInvite,
    judgeRequests,
    pastJudgeContestRows,
    auditLog,
    contestLockdown,
    prodDeployPause,
    roleCountsRows,
    nativeEngine,
    workerFleet,
    casPrewarmStatus,
    testcasePreviews,
    shadowDiff,
    clusterTopology,
    contestProtectionMode,
    contestDayMode,
    codeArchiveStats,
    linkedForm,
    scalingSettings,
  ] =
    await Promise.all([
      getContestStudioData(contest.id, { includeForms: policy.can("forms.manage") }),
      loadDomjudgeHealth(contest.domjudgeContestId, effective.status, canGlobalManage),
      getIcpcExportPolicy(contest.id),
      getIcpcRolePolicy(contest.id),
      findSessionForTarget({ icpcContestId: contest.id }),
      getKv(ceremonyConfigKvKey(contest.id)),
      getKv(runnerInviteKvKey(contest.id)),
      getKv(judgeInviteKvKey(contest.id)),
      listContestJudgeRequests(contest.id),
      canGlobalManage
        ? db
            .select({
              id: icpcContests.id,
              title: icpcContests.title,
              judgeCount: count(),
            })
            .from(icpcStaff)
            .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
            .where(and(eq(icpcStaff.role, "judge"), ne(icpcStaff.contestId, contest.id)))
            .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
            .orderBy(desc(icpcContests.startsAt))
            .limit(12)
        : (async () => {
            const managed = await db
              .select({ contestId: icpcStaff.contestId })
              .from(icpcStaff)
              .where(and(eq(icpcStaff.userId, user.id), eq(icpcStaff.role, "admin"), ne(icpcStaff.contestId, contest.id)));
            const managedIds = managed.map((m) => m.contestId);
            if (managedIds.length === 0) return [];
            return db
              .select({
                id: icpcContests.id,
                title: icpcContests.title,
                judgeCount: count(),
              })
              .from(icpcStaff)
              .innerJoin(icpcContests, eq(icpcStaff.contestId, icpcContests.id))
              .where(and(eq(icpcStaff.role, "judge"), inArray(icpcStaff.contestId, managedIds)))
              .groupBy(icpcContests.id, icpcContests.title, icpcContests.startsAt)
              .orderBy(desc(icpcContests.startsAt))
              .limit(12);
          })(),
      listContestAuditLog(contest.id, 50).catch(() => []),
      getContestLockdown().catch(() => false),
      getProdDeployPauseState().catch(() => null),
      icpcPolicyRoles.length > 0
        ? db
            .select({ roleSlug: userRoles.roleSlug, n: count() })
            .from(userRoles)
            .where(inArray(userRoles.roleSlug, icpcPolicyRoles.map((r) => r.slug)))
            .groupBy(userRoles.roleSlug)
        : Promise.resolve([]),
      getContestNativeEngineSummary(contest.id).catch(() => null),
      listContestWorkers(contest.id).catch(() => null),
      getContestPrewarmStatus(contest.id).catch(() => null),
      listContestTestcasePreviews(contest.id).catch(() => []),
      contest.judgeBackend === "shadow"
        ? loadShadowVerdictDiffSummary(contest.id, contest.domjudgeContestId).catch(() => null)
        : Promise.resolve({
            comparedCount: 0,
            matchedCount: 0,
            mismatchCount: 0,
            pendingComparisonCount: 0,
            mismatchRatePct: 0,
            parityStatus: "idle" as const,
            mismatches: [],
          }),
      listClusterTopology(contest.id, { includeGlobal: canGlobalManage }).catch(() => null),
      getContestProtectionMode().catch(() => false),
      getContestDayMode().catch(() => ({ ...DEFAULT_CONTEST_DAY_MODE })),
      loadContestCodeArchiveStats(contest.id).catch(() => ({
        teamsWithFiles: 0,
        totalWorkspaceFiles: 0,
        archivedSubmissions: 0,
      })),
      getLinkedFormSyncSummary(
        contest.id,
        contest.sourceFormId ?? null,
        normalizeParticipantMode(contest.participantMode),
        { includeUnimportedCount: policy.can("forms.manage") },
      ).catch(() => null),
      getIcpcScalingSettings().catch(() => DEFAULT_ICPC_SCALING_SETTINGS),
    ]);
  const roleCountMap = new Map(roleCountsRows.map((r) => [r.roleSlug, Number(r.n)]));
  const staffUserIds = Array.from(new Set(data.staff.map((s) => s.userId)));
  const staffPushRows =
    staffUserIds.length > 0
      ? await db
          .select({ userId: pushSubscriptions.userId, n: count() })
          .from(pushSubscriptions)
          .where(inArray(pushSubscriptions.userId, staffUserIds))
          .groupBy(pushSubscriptions.userId)
      : [];
  const staffPushMap = new Map(staffPushRows.map((r) => [r.userId, Number(r.n)]));
  const staffWithPush = data.staff.map((s) => ({
    ...s,
    pushDeviceCount: staffPushMap.get(s.userId) ?? 0,
  }));
  const globalPolicyRoles = icpcPolicyRoles.map((r) => ({
    slug: r.slug,
    name: r.name,
    color: r.color,
    isSuper: r.isSuper,
    capabilities: r.capabilities.filter((c) => c === "*" || c.startsWith("icpc.")),
    memberCount: roleCountMap.get(r.slug) ?? 0,
  }));
  const upsolvingPolicy = effective.upsolvingPolicy;
  const ceremonyConfig = parseCeremonyConfig(rawCeremony);
  const serverNowMs = effective.nowMs;
  const effectiveStatus = effective.status;
  const isEffectivelyFrozen =
    effective.isEffectivelyFrozen ||
    Boolean(domjudge.state?.frozen && !domjudge.state?.thawed);

  const defaultTab: StudioTab =
    explicitTab ??
    (effectiveStatus === "ended"
      ? "ceremony"
      : effectiveStatus === "draft" && data.problems.length === 0
        ? "problems"
        : effectiveStatus === "draft" && data.teams.length === 0
          ? "teams"
          : "overview");
  const legacyAnchorTarget =
    explicitTab === null && rawAnchor
      ? resolveLegacyStudioTarget("overview", rawAnchor, rawSub)
      : null;
  const resolvedTarget =
    legacyAnchorTarget && legacyAnchorTarget.tab === "infra"
      ? legacyAnchorTarget
      : resolveLegacyStudioTarget(defaultTab, rawAnchor, rawSub);
  const initialTab: StudioTab = resolvedTarget.tab;
  const initialInfraSub: InfraSubTab = resolvedTarget.infraSub ?? "engine";
  const initialAnchor = resolvedTarget.anchorId;

  const origin = (await baseUrl()).replace(/\/+$/, "");
  const canGrantDomjudge = !isTestUser(user) && (policy.can("judge.access") || policy.can("policy.manage"));
  const { runnerInvite: initialRunnerInvite, runnerShareRef: initialRunnerShareRef } =
    prepareRunnerInviteForViewer(
      contest.id,
      parseRunnerInviteConfig(rawRunnerInvite),
      user.id,
      { canManage: true, canRun: false },
      serverNowMs,
    );

  const [arenaRatingConfig, publishedRating] =
    contest.participantMode === "solo" && contest.arenaRated
      ? await Promise.all([getArenaRatingConfig(), getPublishedSourceRatingChanges("icpc", contest.id)])
      : [null, null];

  return (
    <div className="space-y-6">
      <AdminContestStudio
      initialTab={initialTab}
      initialInfraSub={initialInfraSub}
      initialAnchor={initialAnchor}
      arrivedFromFlow={arrivedFromFlow}
      initialContestLockdown={contestLockdown}
      ceremonyConfig={ceremonyConfig}
      upsolvingPolicy={upsolvingPolicy}
      codeArchivePolicy={effective.codeArchivePolicy}
      codeArchiveStats={codeArchiveStats}
      standingsPolicy={effective.standingsPolicy}
      nativeEngine={nativeEngine}
      workerFleet={workerFleet}
      casPrewarmStatus={casPrewarmStatus}
      testcasePreviews={testcasePreviews}
      shadowDiff={shadowDiff}
      clusterTopology={clusterTopology}
      initialProtectionMode={contestProtectionMode}
      auditLog={auditLog.map(({ id, actorName, action, targetType, targetId, summary, createdAt }) => ({
        id,
        actorName,
        action,
        targetType,
        targetId,
        summary,
        createdAt,
      }))}
      contest={{
        id: contest.id,
        slug: contest.slug,
        shortCode: contest.shortCode,
        title: contest.title,
        description: contest.description ?? "",
        status: effectiveStatus,
        participantMode: normalizeParticipantMode(contest.participantMode),
        registrationMode: normalizeRegistrationMode(contest.registrationMode),
        promoteInBanner: Boolean(contest.promoteInBanner),
        sourceFormId: contest.sourceFormId ?? null,
        isFrozen: contest.isFrozen,
        isEffectivelyFrozen,
        idePolicy: contest.idePolicy,
        ideRestrictions: normalizeIdeRestrictions(contest.ideRestrictions),
        judgeBackend: contest.judgeBackend,
        judgingMode: contest.judgingMode,
        blockPostAcSubmissions: contest.blockPostAcSubmissions,
        showSubmissionDetails: contest.showSubmissionDetails,
        contestModeSession: linkedContestMode
          ? {
              id: linkedContestMode.id,
              status:
                effectiveStatus === "ended" || effectiveStatus === "archived"
                  ? ("ended" as const)
                  : linkedContestMode.status,
              joinCode: linkedContestMode.joinCode,
              strictMode: linkedContestMode.strictMode,
            }
          : null,
        submissionCooldownSec: contest.submissionCooldownSec,
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        freezeMode: effective.blindHour.freezeMode,
        scheduledFreezeAtIso: effective.blindHourPolicy.scheduledFreezeAt ?? null,
        freezeStartsAtIso:
          effective.freezeStartsAtMs !== null ? new Date(effective.freezeStartsAtMs).toISOString() : null,
        announcements: contest.announcements ?? [],
        projectorKey: contest.projectorKey ?? null,
        domjudgeContestId: contest.domjudgeContestId?.trim() || null,
        balloonRules: contest.balloonRules,
        startsAtIso: contest.startsAt.toISOString(),
        endsAtIso: contest.endsAt.toISOString(),
        startsAtLabel: dateTimeFmt.format(contest.startsAt),
        endsAtLabel: dateTimeFmt.format(contest.endsAt),
      }}
      problems={data.problems.map((p) => ({
        id: p.id,
        letter: p.letter,
        title: p.title,
        domjudgeProblemId: p.domjudgeProblemId ?? null,
        balloonColor: p.balloonColor,
        balloonLabel: p.balloonLabel,
        timeLimitMs: p.timeLimitMs,
        memoryLimitMb: p.memoryLimitMb,
        judgingMode: p.judgingMode ?? null,
        statementVersion: p.statementVersion,
        hasStatementPdf: Boolean(p.statementPath),
        samples: p.samples,
        solutions: p.solutions.map((s) => ({
          id: s.id,
          name: s.name,
          language: s.language,
          expectedVerdict: s.expectedVerdict,
          lastVerdict: s.lastVerdict,
          lastMaxRuntimeMs: s.lastMaxRuntimeMs,
        })),
      }))}
      teams={data.teams.map((t) => ({
        ...t,
        lastSeenAt: t.lastSeenAt ? t.lastSeenAt.toISOString() : null,
      }))}
      serverNowMs={serverNowMs}
      balloonSummary={data.balloonSummary}
      availableForms={data.availableForms.map((f) => {
        const fields = extractFormFieldsFromSchema(f.schema);
        return {
          id: f.id,
          title: f.title,
          category: f.category,
          fields: fields.map(({ id, label }) => ({ id, label })),
          suggestedMapping: suggestFormImportMapping(fields),
        };
      })}
      linkedForm={linkedForm}
      canManageForms={policy.can("forms.manage")}
      domjudge={domjudge}
      initialExportPolicy={exportPolicy}
      initialStaff={staffWithPush}
      initialRolePolicy={rolePolicy}
      initialRunnerInvite={initialRunnerInvite}
      initialRunnerShareRef={initialRunnerShareRef}
      initialJudgeInvite={toJudgeInviteAdminView(parseJudgeInviteConfig(rawJudgeInvite))}
      initialJudgeRequests={judgeRequests}
      pastJudgeContests={pastJudgeContestRows.map((c) => ({
        id: c.id,
        title: c.title,
        judgeCount: Number(c.judgeCount),
      }))}
      canGrantDomjudge={canGrantDomjudge}
      baseUrl={origin}
      globalPolicyRoles={globalPolicyRoles}
      canGlobalManage={canGlobalManage}
      canOpenDomjudge={!isTestUser(user) && policy.can("judge.access") && Boolean(resolveDomjudgeUrl())}
      canManageJudgePolicy={policy.can("policy.manage")}
      pushPublicKey={vapidPublicKey()}
      initialProdDeployPaused={Boolean(prodDeployPause?.paused)}
      canPauseProdDeploys={Boolean(user.isAdmin && !isTestUser(user))}
      initialScalingSettings={scalingSettings}
      initialContestDayMode={contestDayMode}
      isNonProd={isLoadTestEnvironmentAllowed(process.env, [origin])}
    />
      {contest.participantMode === "solo" && contest.arenaRated && arenaRatingConfig ? (
        <SourceRatingPublishBox
          sourceType="icpc"
          sourceId={contest.id}
          revalidateHref={`/icpc/${encodeURIComponent(contest.slug)}`}
          canPublish={policy.can("ratings.manage")}
          isPublished={publishedRating?.event?.status === "finalized"}
          existingStatus={publishedRating?.event?.status ?? null}
          publishedAtIso={publishedRating?.event?.publishedAt?.toISOString() ?? null}
          rankLadder={arenaRatingConfig.rankLadder}
          provisionalCount={arenaRatingConfig.provisionalCount}
        />
      ) : null}
    </div>
  );
}
