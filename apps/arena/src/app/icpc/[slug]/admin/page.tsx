import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getContestNativeEngineSummary } from "@/lib/icpc-native-judge";
import { listContestWorkers } from "@/lib/icpc-worker-scheduler";
import { loadShadowVerdictDiffSummary } from "@/lib/icpc-testcase-preview";
import { isTestUser, requireUser } from "@/lib/auth";
import { baseUrl } from "@/lib/base-url";
import { getContestStudioData, getIcpcContestBySlug, getIcpcRolePolicy, hasIcpcPermission } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import { getIcpcExportPolicy } from "@/lib/icpc-export-access";
import { dateTimeFmt } from "@/components/format";
import { findSessionForTarget } from "@/lib/ide-contest";
import { normalizeIdeRestrictions } from "@/lib/ide-contest-rules";
import { resolveDomjudgeUrl } from "@/lib/judge-auth";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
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
  parseProblemsSubTab,
  parseStudioTab,
  parseTeamsSubTab,
  resolveLegacyStudioTarget,
  type InfraSubTab,
  type StudioTab,
} from "@/lib/icpc-studio-flow";
import {
  getInitialSectionsForStudioTab,
  shouldPollDomjudgeForBackend,
} from "@/lib/icpc-studio-sections";
import { getKv } from "@/lib/kv";
import {
  getContestDayMode,
  getContestLockdown,
  getContestProtectionMode,
} from "@/lib/contest-lockdown";
import { DEFAULT_CONTEST_DAY_MODE } from "@/lib/contest-day-mode-core";
import { policyForUser } from "@/lib/policy";
import { getProdDeployPauseState } from "@/lib/prod-deploy-pause";
import { vapidPublicKey } from "@/lib/web-push";
import { getArenaRatingConfig, getPublishedSourceRatingChanges } from "@/lib/arena-rating";
import { getLinkedFormSyncSummary } from "@/lib/icpc-form-sync";
import {
  normalizeParticipantMode,
  normalizeRegistrationMode,
} from "@/lib/icpc-registration";
import { DEFAULT_ICPC_SCALING_SETTINGS } from "@/lib/icpc-scaling-settings";
import { isLoadTestEnvironmentAllowed } from "@/lib/icpc-loadtest-core";
import {
  contestDayModeScheduleKvKey,
  parseContestDayModeSchedule,
  parsePolygonSourceLink,
  polygonSourceKvKey,
} from "@/lib/icpc-day-mode-schedule";
import { labBlueprintsKvKey, parseLabBlueprints } from "@/lib/icpc-seat-map";
import { SourceRatingPublishBox } from "@/components/SourceRatingPublishBox";
import { AdminContestStudio } from "./AdminContestStudio";
import { createIdleDomjudgeHealth, loadDomjudgeHealth } from "./domjudge-health";
import {
  loadStudioAuditLog,
  loadStudioCeremonyExtras,
  loadStudioForms,
  loadStudioInfraExtras,
  loadStudioRolesExtras,
} from "./_loaders/studio-loaders";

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

  const [policy, canGlobalManage, effective] = await Promise.all([
    policyForUser(user),
    hasIcpcPermission(user, "icpc.manage"),
    getEffectiveContestState(contest),
  ]);

  const canManageForms = policy.can("forms.manage");
  const effectiveStatus = effective.status;
  const legacyAnchorTarget =
    explicitTab === null && rawAnchor
      ? resolveLegacyStudioTarget("overview", rawAnchor, rawSub)
      : null;

  // Determine which optional heavy tab sections are actually needed for this initial render.
  // Non-active tabs load lazily via `/api/icpc/[slug]/admin/section?section=...`.
  const projectedInitialTab: StudioTab =
    legacyAnchorTarget && legacyAnchorTarget.tab !== "overview"
      ? legacyAnchorTarget.tab
      : explicitTab ?? (effectiveStatus === "ended" ? "ceremony" : "overview");
  const projectedResolved = resolveLegacyStudioTarget(projectedInitialTab, rawAnchor, rawSub);
  const initialSections = getInitialSectionsForStudioTab(projectedResolved.tab, {
    initialAnchor: projectedResolved.anchorId,
    canManageForms,
    hasLinkedForm: Boolean(contest.sourceFormId),
  });
  if (rawAnchor === "studio-teams-import" && canManageForms && !initialSections.includes("forms")) {
    initialSections.push("forms");
  }
  if (projectedResolved.tab === "settings" && projectedResolved.settingsSub === "audit" && !initialSections.includes("audit")) {
    initialSections.push("audit");
  }
  const loadFormsNow = initialSections.includes("forms");
  const loadAuditNow = initialSections.includes("audit");
  const loadCeremonyNow = initialSections.includes("ceremony");
  const loadRolesNow = initialSections.includes("roles");
  const loadInfraNow = initialSections.includes("infra");
  const pollDomjudgeNow = shouldPollDomjudgeForBackend(contest.judgeBackend);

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
    availableForms,
    auditLog,
    contestLockdown,
    prodDeployPause,
    rolesExtras,
    nativeEngine,
    workerFleet,
    infraExtras,
    shadowDiff,
    contestProtectionMode,
    contestDayMode,
    ceremonyExtras,
    linkedForm,
    rawPolygonSource,
    rawDayModeSchedule,
    rawLabBlueprints,
  ] = await Promise.all([
    getContestStudioData(contest.id, { includeForms: false }),
    pollDomjudgeNow
      ? loadDomjudgeHealth(contest.domjudgeContestId, effectiveStatus, canGlobalManage)
      : Promise.resolve(createIdleDomjudgeHealth(Boolean(getDomjudgeClient()), contest.domjudgeContestId)),
    getIcpcExportPolicy(contest.id),
    getIcpcRolePolicy(contest.id),
    findSessionForTarget({ icpcContestId: contest.id }),
    getKv(ceremonyConfigKvKey(contest.id)),
    getKv(runnerInviteKvKey(contest.id)),
    getKv(judgeInviteKvKey(contest.id)),
    listContestJudgeRequests(contest.id),
    loadFormsNow ? loadStudioForms() : Promise.resolve([]),
    loadAuditNow ? loadStudioAuditLog(contest.id) : Promise.resolve([]),
    getContestLockdown().catch(() => false),
    getProdDeployPauseState().catch(() => null),
    loadRolesNow
      ? loadStudioRolesExtras({ contestId: contest.id, userId: user.id, canGlobalManage })
      : Promise.resolve({
          pastJudgeContests: [],
          globalPolicyRoles: [],
          staffPushCounts: {} as Record<string, number>,
        }),
    getContestNativeEngineSummary(contest.id).catch(() => null),
    listContestWorkers(contest.id).catch(() => null),
    loadInfraNow
      ? loadStudioInfraExtras({ contestId: contest.id, canGlobalManage })
      : Promise.resolve({
          casPrewarmStatus: null,
          testcasePreviews: [],
          clusterTopology: null,
          scalingSettings: DEFAULT_ICPC_SCALING_SETTINGS,
        }),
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
    getContestProtectionMode().catch(() => false),
    getContestDayMode().catch(() => ({ ...DEFAULT_CONTEST_DAY_MODE })),
    loadCeremonyNow
      ? loadStudioCeremonyExtras(contest.id)
      : Promise.resolve({
          codeArchiveStats: {
            teamsWithFiles: 0,
            totalWorkspaceFiles: 0,
            archivedSubmissions: 0,
          },
        }),
    getLinkedFormSyncSummary(
      contest.id,
      contest.sourceFormId ?? null,
      normalizeParticipantMode(contest.participantMode),
      { includeUnimportedCount: canManageForms },
    ).catch(() => null),
    getKv(polygonSourceKvKey(contest.id)).catch(() => null),
    getKv(contestDayModeScheduleKvKey(contest.id)).catch(() => null),
    getKv(labBlueprintsKvKey(contest.id)).catch(() => null),
  ]);

  const initialPolygonContestId = parsePolygonSourceLink(rawPolygonSource)?.polygonContestId ?? null;
  const initialDayModeSchedule = parseContestDayModeSchedule(rawDayModeSchedule);
  // Project only open PC stations (no floorplans, landmarks, or pixel geometry) for minimal SSR Flight payload.
  const seatMapBlueprints = parseLabBlueprints(rawLabBlueprints).map((b) => ({
    name: b.name,
    seats: b.seats
      .filter((s) => s.kind === "seat" && !s.blocked && s.label.trim().length > 0)
      .map((s) => ({
        label: s.label,
        kind: "seat" as const,
        row: s.row,
        col: s.col,
      })),
  }));

  const staffWithPush = data.staff.map((s) => ({
    ...s,
    pushDeviceCount: rolesExtras.staffPushCounts[s.userId] ?? 0,
  }));
  const upsolvingPolicy = effective.upsolvingPolicy;
  const ceremonyConfig = parseCeremonyConfig(rawCeremony);
  const serverNowMs = effective.nowMs;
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
  const resolvedTarget =
    legacyAnchorTarget && legacyAnchorTarget.tab !== "overview"
      ? legacyAnchorTarget
      : resolveLegacyStudioTarget(defaultTab, rawAnchor, rawSub);
  const initialTab: StudioTab = resolvedTarget.tab;
  const initialInfraSub: InfraSubTab = resolvedTarget.infraSub ?? "engine";
  const initialSettingsSub = resolvedTarget.settingsSub ?? undefined;
  const initialProblemsSub = initialTab === "problems" ? (parseProblemsSubTab(rawSub) ?? undefined) : undefined;
  const initialTeamsSub = initialTab === "teams" ? (parseTeamsSubTab(rawSub) ?? undefined) : undefined;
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
        initialSettingsSub={initialSettingsSub}
        initialProblemsSub={initialProblemsSub}
        initialTeamsSub={initialTeamsSub}
        initialAnchor={initialAnchor}
        initialLoadedSections={pollDomjudgeNow ? [...initialSections, "domjudge"] : initialSections}
        arrivedFromFlow={arrivedFromFlow}
        initialContestLockdown={contestLockdown}
        ceremonyConfig={ceremonyConfig}
        upsolvingPolicy={upsolvingPolicy}
        codeArchivePolicy={effective.codeArchivePolicy}
        codeArchiveStats={ceremonyExtras.codeArchiveStats}
        standingsPolicy={effective.standingsPolicy}
        nativeEngine={nativeEngine}
        workerFleet={workerFleet}
        casPrewarmStatus={infraExtras.casPrewarmStatus}
        testcasePreviews={infraExtras.testcasePreviews}
        shadowDiff={shadowDiff}
        clusterTopology={infraExtras.clusterTopology}
        initialProtectionMode={contestProtectionMode}
        auditLog={auditLog}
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
          casReady: Boolean(p.manifestSha256 && p.judgeSpecHash),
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
        availableForms={availableForms}
        linkedForm={linkedForm}
        canManageForms={canManageForms}
        domjudge={domjudge}
        initialExportPolicy={exportPolicy}
        initialStaff={staffWithPush}
        initialRolePolicy={rolePolicy}
        initialRunnerInvite={initialRunnerInvite}
        initialRunnerShareRef={initialRunnerShareRef}
        initialJudgeInvite={toJudgeInviteAdminView(parseJudgeInviteConfig(rawJudgeInvite))}
        initialJudgeRequests={judgeRequests}
        pastJudgeContests={rolesExtras.pastJudgeContests}
        canGrantDomjudge={canGrantDomjudge}
        baseUrl={origin}
        globalPolicyRoles={rolesExtras.globalPolicyRoles}
        canGlobalManage={canGlobalManage}
        canOpenDomjudge={!isTestUser(user) && policy.can("judge.access") && Boolean(resolveDomjudgeUrl())}
        canManageJudgePolicy={policy.can("policy.manage")}
        pushPublicKey={vapidPublicKey()}
        initialProdDeployPaused={Boolean(prodDeployPause?.paused)}
        canPauseProdDeploys={Boolean(user.isAdmin && !isTestUser(user))}
        initialScalingSettings={infraExtras.scalingSettings}
        initialContestDayMode={contestDayMode}
        initialDayModeSchedule={initialDayModeSchedule}
        initialPolygonContestId={initialPolygonContestId}
        seatMapBlueprints={seatMapBlueprints}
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
