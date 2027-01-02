"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { evaluateModelSolutions, TimeLimitImpactReport } from "@/lib/icpc-client";
import { splitPolygonContestZipInBrowser } from "@/lib/icpc-client-zip";
import { formatHubCountdown } from "@/lib/icpc-hub-alerts";
import { dateTimeFmt, dateTimeSecFmt } from "@/components/format";
import { Badge, Button, ButtonLink, Card } from "@/components/ui";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { SubTabs } from "@/components/ui/SubTabs";
import { Switch } from "@/components/ui/Switch";
import {
  computeEffectiveFreezeMinutes,
  evaluateFreezeChangeImpact,
  resolveNextFreezeSchedule,
  resolveScheduledFreezeStartMs,
  type IcpcFreezeMode,
} from "@/lib/icpc-blind-hour";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { IcpcTeamDetailsModal } from "@/components/IcpcTeamDetailsModal";
import {
  confirmIcpcIdePolicy,
  confirmIcpcJudgingMode,
  confirmIcpcParticipantMode,
  confirmIcpcRegistrationMode,
} from "@/lib/state-confirm";
import { IDE_RESTRICTION_OPTIONS, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import type { StudioSectionKey } from "@/lib/icpc-studio-sections";
import { LiveOpsTelemetrySection } from "./AdminControlRoom";
import { AdminLiveBar, type AdminLiveTelemetry } from "./AdminLiveBar";
import type { SmartPollStore } from "./_hooks/useSmartPoll";
import { useStudioLazySections } from "./_hooks/useStudioLazySections";
import { BalloonRulesCard } from "./_components/BalloonRulesCard";
import type { NativeEngineSummaryData } from "./NativeEnginePanel";
import type { ContestPrewarmStatus } from "@/lib/cas-packfile";
import type { ClusterTopologySummary } from "@/lib/icpc-cluster-sync";
import type { ShadowVerdictDiffSummary } from "@/lib/icpc-native-ops";
import type { TestcasePreviewSummary } from "@/lib/icpc-testcase-preview";
import type { WorkerFleetSummary } from "@/lib/icpc-worker-scheduler";
import {
  createAndLinkIcpcRegistrationFormAction,
  createDomjudgeContestAction,
  createWalkInTeamAction,
  deleteIcpcContestAction,
  deleteIcpcProblemAction,
  deleteIcpcTeamAction,
  importTeamsCsvAction,
  importTeamsFromFormAction,
  linkIcpcRegistrationFormAction,
  pinIcpcAnnouncementAction,
  previewTimeLimitImpactAction,
  prewarmContestAllAction,
  registerSingleTeamAction,
  removeIcpcAnnouncementAction,
  resyncAllUnsyncedProblemsAction,
  resyncIcpcProblemAction,
  runAllModelSolutionsAction,
  runBatchAutoPrepAction,
  runModelSolutionsAction,
  saveModelSolutionAction,
  setAllIcpcProblemsJudgingModeAction,
  setIcpcProblemJudgingModeAction,
  setProjectorKeyAction,
  syncLinkedFormRosterAction,
  syncTeamsToDomjudgeAction,
  tweakIcpcProblemAction,
  updateIcpcContestSettingsAction,
  updateIcpcProblemBalloonAction,
  updateTeamAdjustmentAction,
  updateTeamSeatAction,
} from "../../actions";
import type { LinkedFormSummary } from "@/lib/icpc-form-sync";
import {
  resolveProblemJudgingMode,
  summarizeContestJudgingModes,
  type IcpcJudgingMode,
} from "@/lib/icpc-rules";
import {
  DEFAULT_ICPC_EXPORT_POLICY,
  type IcpcExportPolicy,
} from "@/lib/icpc-export-formats";
import { DEFAULT_UPSOLVING_POLICY, type IcpcUpsolvingPolicy } from "@/lib/icpc-upsolving";
import { DEFAULT_CODE_ARCHIVE_POLICY, type IcpcCodeArchivePolicy } from "@/lib/icpc-code-policy";
import { DEFAULT_STANDINGS_POLICY, type IcpcStandingsPolicy } from "@/lib/icpc-standings-policy";
import { DEFAULT_CEREMONY_CONFIG, type IcpcCeremonyConfig } from "@/lib/icpc-ceremony";
import {
  evaluateStudioFlow,
  parseProblemsSubTab,
  parseStudioTab,
  parseTeamsSubTab,
  resolveLegacyStudioTarget,
  summarizeModelSolutions,
  type InfraSubTab,
  type ProblemsSubTab,
  type SettingsSubTab,
  type StudioTab,
  type TeamsSubTab,
} from "@/lib/icpc-studio-flow";
import { DEFAULT_ICPC_ROLE_POLICY, type IcpcContestRolePolicy } from "@/lib/icpc-roles";
import type { IcpcJudgeInviteAdminView, JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import type { IcpcRunnerInviteConfig } from "@/lib/icpc-runner-utils";
import type {
  ContestStaffEntry,
  GlobalIcpcPolicyRoleSummary,
  PastJudgeContestOption,
} from "./RolesAndNotificationsPanel";
import { useStudioFlowPrefs, useStudioWorkspacePrefs } from "./use-studio-flow-prefs";
import { StudioSidebar } from "./StudioSidebar";
import { BalloonPaletteBulkEditor } from "./BalloonPaletteBulkEditor";
import {
  DEFAULT_CONTEST_DAY_MODE,
  type ContestDayModeConfig,
} from "@/lib/contest-day-mode-core";
import {
  DEFAULT_CONTEST_DAY_MODE_SCHEDULE,
  type ContestDayModeSchedule,
} from "@/lib/icpc-day-mode-schedule";
import { suggestNextOpenSeat, type SeatBlueprintSummary } from "@/lib/icpc-seat-suggest";
import { DEFAULT_BALLOON_PALETTE, isLightBalloonHex } from "@/lib/icpc-balloon-palette";
import {
  DEFAULT_ICPC_SCALING_SETTINGS,
  type IcpcScalingSettings,
} from "@/lib/icpc-scaling-settings-core";
import {
  buildQuickJumpItems,
  getAvailableStudioStationIds,
  isStudioWidgetVisible,
  resolveStudioContextVisibility,
  STUDIO_PRESET_MAP,
  type QuickJumpItem,
} from "@/lib/icpc-studio-prefs";
import {
  STATUS_BADGE_STYLE,
  STATUS_BTN_ACTIVE,
  STATUS_BTN_INACTIVE,
  type AuditLogEntry,
  type DomjudgeStatus,
  type FormOption,
  type StudioContest,
  type StudioFlash,
  type StudioProblem,
  type StudioTeam,
} from "./_types";
import { computeInfraHealthSummary } from "@/lib/icpc-infra-health";
import { PinnedSafeguardsCard, PinnedWorkersSummaryCard } from "./_components/ControlRoomPinnedCards";
import { HealthSummaryStrip } from "./_components/HealthSummaryStrip";
import { LabCheckInGrid } from "./_components/LabCheckInGrid";
import { PostContestWrapUpModal } from "./_components/PostContestWrapUpModal";
import { ReadinessCheckModal } from "./_components/ReadinessCheckModal";
import { StudioCustomizeModal } from "./_components/StudioCustomizeModal";
import { StudioHeader } from "./_components/StudioHeader";
import { StudioLiveClock } from "./_components/StudioLiveClock";
import { StudioQuickJump } from "./_components/StudioQuickJump";

function TabLoading({ label }: { label: string }) {
  return (
    <Card padding="md" className="animate-pulse motion-reduce:animate-none">
      <p className="font-mono text-xs text-ink/65">Loading {label}…</p>
    </Card>
  );
}

const InfraTab = dynamic(() => import("./_tabs/InfraTab").then((m) => m.InfraTab), {
  ssr: false,
  loading: () => <TabLoading label="Infrastructure & Judging" />,
});

const CeremonyTab = dynamic(() => import("./_tabs/CeremonyTab").then((m) => m.CeremonyTab), {
  ssr: false,
  loading: () => <TabLoading label="Ceremony & Awards" />,
});

const RolesAndNotificationsPanel = dynamic(
  () => import("./RolesAndNotificationsPanel").then((m) => m.RolesAndNotificationsPanel),
  { ssr: false, loading: () => <TabLoading label="Roles & Staff" /> },
);

const BALLOON_COLOR_PRESETS = DEFAULT_BALLOON_PALETTE;
const isLightHex = isLightBalloonHex;

export function AdminContestStudio({
  initialTab = "overview",
  initialInfraSub = "engine",
  initialSettingsSub,
  initialProblemsSub,
  initialTeamsSub,
  initialAnchor = null,
  initialLoadedSections = [],
  arrivedFromFlow = false,
  ceremonyConfig = DEFAULT_CEREMONY_CONFIG,
  contest,
  problems,
  teams,
  serverNowMs,
  balloonSummary,
  availableForms: ssrAvailableForms,
  linkedForm = null,
  canManageForms = false,
  domjudge: ssrDomjudge,
  initialExportPolicy = DEFAULT_ICPC_EXPORT_POLICY,
  initialStaff = [],
  initialRolePolicy = DEFAULT_ICPC_ROLE_POLICY,
  initialRunnerInvite = null,
  initialRunnerShareRef = null,
  initialJudgeInvite = null,
  initialJudgeRequests = { pending: [], activeLabPasses: [], activeDomjudgeGrants: [] },
  pastJudgeContests: ssrPastJudgeContests = [],
  canGrantDomjudge = false,
  baseUrl = "https://arena.psutacm.com",
  globalPolicyRoles: ssrGlobalPolicyRoles = [],
  upsolvingPolicy = DEFAULT_UPSOLVING_POLICY,
  codeArchivePolicy = DEFAULT_CODE_ARCHIVE_POLICY,
  codeArchiveStats: ssrCodeArchiveStats = { teamsWithFiles: 0, totalWorkspaceFiles: 0, archivedSubmissions: 0 },
  standingsPolicy = DEFAULT_STANDINGS_POLICY,
  nativeEngine = null,
  workerFleet = null,
  casPrewarmStatus: ssrCasPrewarmStatus = null,
  testcasePreviews: ssrTestcasePreviews = [],
  shadowDiff = null,
  clusterTopology: ssrClusterTopology = null,
  initialProtectionMode = false,
  auditLog: ssrAuditLog = [],
  canGlobalManage,
  canOpenDomjudge = false,
  canManageJudgePolicy = false,
  pushPublicKey = null,
  initialContestLockdown = false,
  initialProdDeployPaused = false,
  canPauseProdDeploys = false,
  initialScalingSettings: ssrScalingSettings = DEFAULT_ICPC_SCALING_SETTINGS,
  initialContestDayMode = DEFAULT_CONTEST_DAY_MODE,
  initialDayModeSchedule = DEFAULT_CONTEST_DAY_MODE_SCHEDULE,
  initialPolygonContestId = null,
  seatMapBlueprints = [],
  isNonProd = false,
}: {
  initialTab?: StudioTab;
  initialInfraSub?: InfraSubTab;
  initialSettingsSub?: SettingsSubTab;
  initialProblemsSub?: ProblemsSubTab;
  initialTeamsSub?: TeamsSubTab;
  initialAnchor?: string | null;
  initialLoadedSections?: StudioSectionKey[];
  arrivedFromFlow?: boolean;
  ceremonyConfig?: IcpcCeremonyConfig;
  contest: StudioContest;
  problems: StudioProblem[];
  teams: StudioTeam[];
  serverNowMs: number;
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  availableForms: FormOption[];
  linkedForm?: LinkedFormSummary | null;
  canManageForms?: boolean;
  domjudge: DomjudgeStatus;
  initialExportPolicy?: IcpcExportPolicy;
  initialStaff?: ContestStaffEntry[];
  initialRolePolicy?: IcpcContestRolePolicy;
  initialRunnerInvite?: IcpcRunnerInviteConfig | null;
  initialRunnerShareRef?: string | null;
  initialJudgeInvite?: IcpcJudgeInviteAdminView | null;
  initialJudgeRequests?: {
    pending: JudgeRequestItem[];
    activeLabPasses: JudgeRequestItem[];
    activeDomjudgeGrants: JudgeRequestItem[];
  };
  pastJudgeContests?: PastJudgeContestOption[];
  canGrantDomjudge?: boolean;
  baseUrl?: string;
  globalPolicyRoles?: GlobalIcpcPolicyRoleSummary[];
  upsolvingPolicy?: IcpcUpsolvingPolicy;
  codeArchivePolicy?: IcpcCodeArchivePolicy;
  codeArchiveStats?: {
    teamsWithFiles: number;
    totalWorkspaceFiles: number;
    archivedSubmissions: number;
  };
  standingsPolicy?: IcpcStandingsPolicy;
  nativeEngine?: NativeEngineSummaryData | null;
  workerFleet?: WorkerFleetSummary | null;
  casPrewarmStatus?: ContestPrewarmStatus | null;
  testcasePreviews?: TestcasePreviewSummary[];
  shadowDiff?: ShadowVerdictDiffSummary | null;
  clusterTopology?: ClusterTopologySummary | null;
  initialProtectionMode?: boolean;
  auditLog?: AuditLogEntry[];
  canGlobalManage: boolean;
  canOpenDomjudge?: boolean;
  canManageJudgePolicy?: boolean;
  pushPublicKey?: string | null;
  initialContestLockdown?: boolean;
  initialProdDeployPaused?: boolean;
  canPauseProdDeploys?: boolean;
  initialScalingSettings?: IcpcScalingSettings;
  initialContestDayMode?: ContestDayModeConfig;
  initialDayModeSchedule?: ContestDayModeSchedule;
  initialPolygonContestId?: number | null;
  seatMapBlueprints?: SeatBlueprintSummary[];
  isNonProd?: boolean;
}) {
  const lazySections = useStudioLazySections({
    slug: contest.slug,
    refreshEpoch: serverNowMs,
    initialLoadedSections,
    availableForms: ssrAvailableForms,
    auditLog: ssrAuditLog,
    codeArchiveStats: ssrCodeArchiveStats,
    pastJudgeContests: ssrPastJudgeContests,
    globalPolicyRoles: ssrGlobalPolicyRoles,
    casPrewarmStatus: ssrCasPrewarmStatus,
    testcasePreviews: ssrTestcasePreviews,
    clusterTopology: ssrClusterTopology,
    initialScalingSettings: ssrScalingSettings,
    domjudge: ssrDomjudge,
  });
  const {
    availableForms,
    auditLog,
    codeArchiveStats,
    pastJudgeContests,
    globalPolicyRoles,
    casPrewarmStatus,
    testcasePreviews,
    clusterTopology,
    scalingSettings: initialScalingSettings,
    domjudge,
    ensureSection,
  } = lazySections;

  const [announcements, setAnnouncements] = useState(contest.announcements);
  useEffect(() => {
    const t = setTimeout(() => setAnnouncements(contest.announcements), 0);
    return () => clearTimeout(t);
  }, [contest.announcements]);

  const [projectorKey, setProjectorKey] = useState<string | null>(contest.projectorKey);
  useEffect(() => {
    const t = setTimeout(() => setProjectorKey(contest.projectorKey), 0);
    return () => clearTimeout(t);
  }, [contest.projectorKey]);

  const [liveTelemetry, setLiveTelemetry] = useState<AdminLiveTelemetry | null>(null);
  const [livePollStore, setLivePollStore] = useState<SmartPollStore | null>(null);
  const [systemToolsOpen, setSystemToolsOpen] = useState(false);
  const [lockdownOn, setLockdownOn] = useState(initialContestLockdown);
  useEffect(() => {
    const t = setTimeout(() => setLockdownOn(initialContestLockdown), 0);
    return () => clearTimeout(t);
  }, [initialContestLockdown]);
  const [showBackToFlow, setShowBackToFlow] = useState(arrivedFromFlow);
  const [prodDeployPaused, setProdDeployPaused] = useState(initialProdDeployPaused);
  useEffect(() => {
    const t = setTimeout(() => setProdDeployPaused(initialProdDeployPaused), 0);
    return () => clearTimeout(t);
  }, [initialProdDeployPaused]);
  const [protectionMode, setProtectionMode] = useState(initialProtectionMode);
  const [prevInitialProtectionMode, setPrevInitialProtectionMode] = useState(initialProtectionMode);
  if (prevInitialProtectionMode !== initialProtectionMode) {
    setPrevInitialProtectionMode(initialProtectionMode);
    setProtectionMode(initialProtectionMode);
  }
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [infraSub, setInfraSub] = useState<InfraSubTab>(initialInfraSub);
  const [runnerInvite, setRunnerInvite] = useState<IcpcRunnerInviteConfig | null>(initialRunnerInvite);
  const [runnerShareRef, setRunnerShareRef] = useState<string | null>(initialRunnerShareRef);
  const [runnerServerNowMs, setRunnerServerNowMs] = useState<number>(serverNowMs);
  const [judgeInvite, setJudgeInvite] = useState<IcpcJudgeInviteAdminView | null>(initialJudgeInvite);
  const [decidedJudgeReqIds, setDecidedJudgeReqIds] = useState<string[]>([]);
  const [activeLabPasses, setActiveLabPasses] = useState<JudgeRequestItem[]>(initialJudgeRequests.activeLabPasses);
  const [activeDomjudgeGrants, setActiveDomjudgeGrants] = useState<JudgeRequestItem[]>(
    initialJudgeRequests.activeDomjudgeGrants,
  );
  const [studioStaff, setStudioStaff] = useState<ContestStaffEntry[]>(initialStaff);
  useEffect(() => {
    const t = setTimeout(() => setStudioStaff(initialStaff), 0);
    return () => clearTimeout(t);
  }, [initialStaff]);
  const studioStaffWithPush = useMemo(() => {
    const counts = lazySections.staffPushCounts;
    if (!counts) return studioStaff;
    return studioStaff.map((s) => ({
      ...s,
      pushDeviceCount: counts[s.userId] ?? s.pushDeviceCount ?? 0,
    }));
  }, [studioStaff, lazySections.staffPushCounts]);

  const handleJudgeRequestDecided = useCallback(
    (req: JudgeRequestItem, decision: "approve" | "deny", updated?: JudgeRequestItem) => {
      setDecidedJudgeReqIds((prev) => (prev.includes(req.id) ? prev : [...prev, req.id]));
      setLiveTelemetry((prev) =>
        prev
          ? { ...prev, pendingJudgeRequests: prev.pendingJudgeRequests.filter((r) => r.id !== req.id) }
          : prev,
      );
      if (decision === "approve") {
        const approved = updated ?? req;
        if (approved.mode === "lab_pass") {
          setActiveLabPasses((prev) => [approved, ...prev.filter((p) => p.id !== approved.id)]);
        } else {
          if (approved.grantDomjudge) {
            setActiveDomjudgeGrants((prev) => [approved, ...prev.filter((g) => g.id !== approved.id)]);
          }
          if (approved.userId && approved.email) {
            const added: ContestStaffEntry = {
              userId: approved.userId,
              role: "judge",
              name: approved.displayName,
              email: approved.email,
              pushDeviceCount: 0,
            };
            setStudioStaff((prev) =>
              prev.some((s) => s.userId === added.userId && s.role === "judge") ? prev : [...prev, added],
            );
          }
        }
      }
    },
    [],
  );

  const handleJudgePassRevoked = useCallback((requestId: string) => {
    setActiveLabPasses((prev) => prev.filter((p) => p.id !== requestId));
    setActiveDomjudgeGrants((prev) => prev.filter((g) => g.id !== requestId));
  }, []);

  const handleAllLabPassesRevoked = useCallback(() => {
    setActiveLabPasses([]);
  }, []);

  const handleJudgeStaffRemoved = useCallback((userId: string) => {
    setActiveDomjudgeGrants((prev) => prev.filter((g) => g.userId !== userId));
  }, []);

  const syncedPendingJudgeRequests = useMemo(() => {
    const source = liveTelemetry ? liveTelemetry.pendingJudgeRequests : initialJudgeRequests.pending;
    if (decidedJudgeReqIds.length === 0) return source;
    const decidedSet = new Set(decidedJudgeReqIds);
    return source.filter((r) => !decidedSet.has(r.id));
  }, [liveTelemetry, initialJudgeRequests.pending, decidedJudgeReqIds]);
  const [problemsView, setProblemsView] = useState<ProblemsSubTab>(
    initialProblemsSub ??
      (initialAnchor === "studio-problems-import" || problems.length === 0 ? "import" : "problemset"),
  );
  const [problemDrawer, setProblemDrawer] = useState<"polygon" | "upload">("polygon");
  const [teamsView, setTeamsView] = useState<TeamsSubTab>(
    initialTeamsSub ??
      (initialAnchor === "studio-checkin"
        ? "checkin"
        : initialAnchor === "studio-teams-import"
          ? "import"
          : initialAnchor === "studio-teams-roster"
            ? "roster"
            : teams.length === 0
              ? "import"
              : "roster"),
  );
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<SettingsSubTab>(
    initialSettingsSub ??
      (initialAnchor === "studio-format-registration"
        ? "registration"
        : initialAnchor === "studio-domjudge-link" ||
            initialAnchor === "studio-adjustments" ||
            initialAnchor === "studio-balloon-rules"
          ? "policy"
          : initialAnchor === "studio-audit-log"
            ? "audit"
            : "general"),
  );
  // Optimistic instant-save toggles for Settings boolean controls
  const [optPromoteBanner, setOptPromoteBanner] = useState(contest.promoteInBanner);
  const [optBlockPostAc, setOptBlockPostAc] = useState(contest.blockPostAcSubmissions);
  const [optShowSubDetails, setOptShowSubDetails] = useState(contest.showSubmissionDetails);
  const [settingsSwitchState, setSettingsSwitchState] = useState<
    Record<"promoteInBanner" | "blockPostAcSubmissions" | "showSubmissionDetails", { status: "idle" | "saving" | "saved"; error: string | null }>
  >({
    promoteInBanner: { status: "idle", error: null },
    blockPostAcSubmissions: { status: "idle", error: null },
    showSubmissionDetails: { status: "idle", error: null },
  });
  const settingsSavingRef = useRef<Record<"promoteInBanner" | "blockPostAcSubmissions" | "showSubmissionDetails", boolean>>({
    promoteInBanner: false,
    blockPostAcSubmissions: false,
    showSubmissionDetails: false,
  });
  const settingsSwitchTimersRef = useRef<Partial<Record<"promoteInBanner" | "blockPostAcSubmissions" | "showSubmissionDetails", ReturnType<typeof setTimeout>>>>({});
  const studioMountedRef = useRef(true);

  useEffect(() => {
    if (settingsSavingRef.current.promoteInBanner) return;
    const t = setTimeout(() => setOptPromoteBanner(contest.promoteInBanner), 0);
    return () => clearTimeout(t);
  }, [contest.promoteInBanner]);

  useEffect(() => {
    if (settingsSavingRef.current.blockPostAcSubmissions) return;
    const t = setTimeout(() => setOptBlockPostAc(contest.blockPostAcSubmissions), 0);
    return () => clearTimeout(t);
  }, [contest.blockPostAcSubmissions]);

  useEffect(() => {
    if (settingsSavingRef.current.showSubmissionDetails) return;
    const t = setTimeout(() => setOptShowSubDetails(contest.showSubmissionDetails), 0);
    return () => clearTimeout(t);
  }, [contest.showSubmissionDetails]);

  useEffect(() => {
    studioMountedRef.current = true;
    const timers = settingsSwitchTimersRef.current;
    return () => {
      studioMountedRef.current = false;
      Object.values(timers).forEach((t) => {
        if (t) clearTimeout(t);
      });
    };
  }, []);

  async function toggleContestBoolSetting(
    key: "promoteInBanner" | "blockPostAcSubmissions" | "showSubmissionDetails",
    nextVal: boolean,
  ) {
    if (settingsSavingRef.current[key]) return;
    const prevVal =
      key === "promoteInBanner"
        ? optPromoteBanner
        : key === "blockPostAcSubmissions"
          ? optBlockPostAc
          : optShowSubDetails;
    const setVal =
      key === "promoteInBanner"
        ? setOptPromoteBanner
        : key === "blockPostAcSubmissions"
          ? setOptBlockPostAc
          : setOptShowSubDetails;

    settingsSavingRef.current[key] = true;
    setVal(nextVal);
    setSettingsSwitchState((s) => ({ ...s, [key]: { status: "saving", error: null } }));
    try {
      const res = await updateIcpcContestSettingsAction(contest.slug, { [key]: nextVal });
      if (!studioMountedRef.current) return;
      if (!res.ok) {
        setVal(prevVal);
        setSettingsSwitchState((s) => ({
          ...s,
          [key]: { status: "idle", error: res.error ?? "Could not save setting." },
        }));
        return;
      }
      setSettingsSwitchState((s) => ({ ...s, [key]: { status: "saved", error: null } }));
      const prevTimer = settingsSwitchTimersRef.current[key];
      if (prevTimer) clearTimeout(prevTimer);
      settingsSwitchTimersRef.current[key] = setTimeout(() => {
        if (!studioMountedRef.current) return;
        setSettingsSwitchState((s) => ({ ...s, [key]: { ...s[key], status: "idle" } }));
      }, 1800);
    } catch {
      if (!studioMountedRef.current) return;
      setVal(prevVal);
      setSettingsSwitchState((s) => ({
        ...s,
        [key]: { status: "idle", error: "Network error while saving setting." },
      }));
    } finally {
      settingsSavingRef.current[key] = false;
    }
  }
  const [contestDayMode, setContestDayMode] = useState<ContestDayModeConfig>(initialContestDayMode);
  useEffect(() => {
    const t = setTimeout(() => setContestDayMode(initialContestDayMode), 0);
    return () => clearTimeout(t);
  }, [initialContestDayMode]);
  const [domjudgeOpsOpen, setDomjudgeOpsOpen] = useState(
    initialAnchor === "studio-domjudge-ops" ||
      ((nativeEngine?.judgeBackend ?? contest.judgeBackend) !== "native" &&
        (!domjudge.ok ||
          !contest.domjudgeContestId ||
          domjudge.contestLinkStatus === "not_found" ||
          domjudge.pressure !== "ok")),
  );

  // Lazily hydrate heavy non-active Studio sections on demand (cached until router.refresh()).
  useEffect(() => {
    if (
      tab === "teams" &&
      teamsView === "import" &&
      canManageForms &&
      !lazySections.loaded.forms &&
      !lazySections.errors.forms
    ) {
      void ensureSection("forms");
    } else if (tab === "settings") {
      if (
        settingsView === "registration" &&
        !linkedForm &&
        canManageForms &&
        !lazySections.loaded.forms &&
        !lazySections.errors.forms
      ) {
        void ensureSection("forms");
      }
      if (settingsView === "audit" && !lazySections.loaded.audit && !lazySections.errors.audit) {
        void ensureSection("audit");
      }
    } else if (tab === "ceremony" && !lazySections.loaded.ceremony && !lazySections.errors.ceremony) {
      void ensureSection("ceremony");
    } else if (tab === "roles" && !lazySections.loaded.roles && !lazySections.errors.roles) {
      void ensureSection("roles");
    } else if (tab === "infra") {
      if (!lazySections.loaded.infra && !lazySections.errors.infra) void ensureSection("infra");
      if (
        domjudgeOpsOpen &&
        domjudge.configured &&
        domjudge.skipped &&
        !lazySections.loaded.domjudge &&
        !lazySections.errors.domjudge
      ) {
        void ensureSection("domjudge");
      }
    }
  }, [
    tab,
    teamsView,
    settingsView,
    domjudgeOpsOpen,
    canManageForms,
    linkedForm,
    domjudge.configured,
    domjudge.skipped,
    lazySections.loaded,
    lazySections.errors,
    ensureSection,
  ]);

  const { manualChecks } = useStudioFlowPrefs(contest.id);
  const workspace = useStudioWorkspacePrefs();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [wrapUpOpen, setWrapUpOpen] = useState(false);
  const [autoPrepStatus, setAutoPrepStatus] = useState<string | null>(null);
  const [linkedPolygonId, setLinkedPolygonId] = useState<number | null>(initialPolygonContestId);

  const suggestedWalkIn = useMemo(
    () => suggestNextOpenSeat(teams, seatMapBlueprints),
    [teams, seatMapBlueprints],
  );
  const [walkInSeatOverride, setWalkInSeatOverride] = useState<{ lab: string; seat: string } | null>(null);
  const [formMappingOverride, setFormMappingOverride] = useState<{ formId: string; open: boolean } | null>(null);

  const hasAssignedLabsOrSeats = useMemo(
    () => teams.some((t) => Boolean(t.lab?.trim() || t.seat?.trim())),
    [teams],
  );
  const contextVis = useMemo(
    () =>
      resolveStudioContextVisibility({
        participantMode: contest.participantMode,
        hasAssignedLabsOrSeats,
        showLabToolsOverride: workspace.prefs.showLabToolsOverride,
      }),
    [contest.participantMode, hasAssignedLabsOrSeats, workspace.prefs.showLabToolsOverride],
  );
  const effectiveTeamsView: TeamsSubTab =
    !contextVis.showLabTools && teamsView === "checkin" ? "roster" : teamsView;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !e.isComposing && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setCustomizeOpen(false);
        setQuickJumpOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const [launchGateOpen, setLaunchGateOpen] = useState(false);
  const clockBaseMs = Math.max(serverNowMs, runnerServerNowMs);
  const [clockTick, setClockTick] = useState<{ baseMs: number; elapsedMs: number }>({
    baseMs: clockBaseMs,
    elapsedMs: 0,
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setRunnerInvite(initialRunnerInvite);
      setRunnerShareRef(initialRunnerShareRef);
      setRunnerServerNowMs((prev) => Math.max(prev, serverNowMs));
    }, 0);
    return () => clearTimeout(t);
  }, [initialRunnerInvite, initialRunnerShareRef, serverNowMs]);

  const hasTimedRunnerQr = Boolean(runnerInvite?.enabled && runnerInvite.expiresAt);
  const hasExpiringJudgeInvite = Boolean(judgeInvite?.enabled && judgeInvite.expiresAt);

  useEffect(() => {
    if (
      contest.status !== "running" &&
      contest.status !== "scheduled" &&
      !hasTimedRunnerQr &&
      !hasExpiringJudgeInvite
    ) {
      return;
    }
    const startedAt = Date.now();
    const id = setInterval(() => {
      setClockTick({ baseMs: clockBaseMs, elapsedMs: Date.now() - startedAt });
    }, 15_000);
    return () => clearInterval(id);
  }, [contest.status, clockBaseMs, hasTimedRunnerQr, hasExpiringJudgeInvite]);

  const effectiveNowMs =
    clockTick.baseMs === clockBaseMs ? clockBaseMs + clockTick.elapsedMs : clockBaseMs;

  const effectiveJudgeBackend = nativeEngine?.judgeBackend ?? contest.judgeBackend;
  const isPureNative = effectiveJudgeBackend === "native";

  const flowReport = useMemo(
    () =>
      evaluateStudioFlow({
        contest: { ...contest, judgeBackend: effectiveJudgeBackend, projectorKey },
        problems,
        teams,
        balloonSummary,
        domjudge,
        serverNowMs: effectiveNowMs,
        manualChecks,
      }),
    [contest, effectiveJudgeBackend, projectorKey, problems, teams, balloonSummary, domjudge, effectiveNowMs, manualChecks],
  );

  const [pendingJump, setPendingJump] = useState<{ anchorId: string | null; nonce: number }>({
    anchorId: initialAnchor,
    nonce: initialAnchor ? 1 : 0,
  });
  const handledJumpNonceRef = useRef<number>(0);
  const highlightRef = useRef<{ el: HTMLElement | null; timer: ReturnType<typeof setTimeout> | null }>({
    el: null,
    timer: null,
  });

  function clearHighlight() {
    if (highlightRef.current.timer) {
      clearTimeout(highlightRef.current.timer);
      highlightRef.current.timer = null;
    }
    if (highlightRef.current.el) {
      highlightRef.current.el.classList.remove("ring-2", "ring-acm", "ring-offset-2");
      highlightRef.current.el = null;
    }
  }

  useEffect(() => {
    return () => clearHighlight();
  }, []);

  useEffect(() => {
    if (!pendingJump.anchorId || handledJumpNonceRef.current === pendingJump.nonce) return;
    const targetAnchorId = pendingJump.anchorId;

    const tryJump = () => {
      const el = document.getElementById(targetAnchorId);
      if (!el) return false;
      handledJumpNonceRef.current = pendingJump.nonce;
      clearHighlight();
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("ring-2", "ring-acm", "ring-offset-2");
      highlightRef.current.el = el;
      highlightRef.current.timer = setTimeout(() => {
        clearHighlight();
      }, 1800);
      return true;
    };

    if (tryJump()) return;
    let attempts = 0;
    const retryId = setInterval(() => {
      attempts += 1;
      if (tryJump()) {
        clearInterval(retryId);
      } else if (attempts >= 20) {
        handledJumpNonceRef.current = pendingJump.nonce;
        clearInterval(retryId);
      }
    }, 100);
    return () => clearInterval(retryId);
  }, [tab, infraSub, problemsView, problemDrawer, teamsView, settingsView, domjudgeOpsOpen, pendingJump]);

  useEffect(() => {
    const onPopState = () => {
      try {
        const sp = new URL(window.location.href).searchParams;
        const parsedTab = parseStudioTab(sp.get("tab"));
        const rawAnchor = sp.get("anchor");
        const rawSub = sp.get("sub");
        const legacyAnchorTarget =
          parsedTab === null && rawAnchor
            ? resolveLegacyStudioTarget("overview", rawAnchor, rawSub)
            : null;
        const resolved =
          legacyAnchorTarget && legacyAnchorTarget.tab !== "overview"
            ? legacyAnchorTarget
            : resolveLegacyStudioTarget(parsedTab ?? initialTab, rawAnchor, rawSub);
        setTab(resolved.tab);
        if (resolved.tab === "infra") {
          setInfraSub(resolved.infraSub ?? "engine");
        } else if (resolved.tab === "settings") {
          setSettingsView(resolved.settingsSub ?? "general");
        } else if (resolved.tab === "problems") {
          const parsedP = parseProblemsSubTab(rawSub);
          if (parsedP) {
            setProblemsView(parsedP);
          } else if (resolved.anchorId === "studio-problems-import") {
            setProblemsView("import");
            setProblemDrawer("polygon");
          } else if (resolved.anchorId === "studio-problems-list") {
            setProblemsView("problemset");
          }
        } else if (resolved.tab === "teams") {
          const parsedT = parseTeamsSubTab(rawSub);
          if (parsedT) {
            setTeamsView(parsedT);
          } else if (resolved.anchorId === "studio-teams-import") {
            setTeamsView("import");
          } else if (resolved.anchorId === "studio-teams-roster") {
            setTeamsView("roster");
          } else if (resolved.anchorId === "studio-checkin") {
            setTeamsView("checkin");
          }
        }
        if (resolved.anchorId === "studio-domjudge-ops") {
          setDomjudgeOpsOpen(true);
        }
        if (resolved.anchorId) {
          setPendingJump((prev) => ({ anchorId: resolved.anchorId, nonce: prev.nonce + 1 }));
        }
      } catch {
        // Ignore URL parsing errors
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [initialTab]);

  function dismissBackToFlow() {
    setShowBackToFlow(false);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("from")) {
        url.searchParams.delete("from");
        const qs = url.searchParams.toString();
        window.history.replaceState(window.history.state, "", qs ? `${url.pathname}?${qs}` : url.pathname);
      }
    } catch {
      // Ignore history errors
    }
  }

  function selectTab(nextTab: StudioTab, nextInfraSub?: InfraSubTab) {
    setPendingJump((prev) => ({ anchorId: null, nonce: prev.nonce }));
    setTab(nextTab);
    if (nextTab === "infra" && nextInfraSub) {
      setInfraSub(nextInfraSub);
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      if (nextTab === "infra") {
        url.searchParams.set("sub", nextInfraSub ?? infraSub);
      } else {
        url.searchParams.delete("sub");
      }
      url.searchParams.delete("anchor");
      if (!showBackToFlow) url.searchParams.delete("from");
      window.history.replaceState(window.history.state, "", `${url.pathname}?${url.searchParams.toString()}`);
    } catch {
      // Ignore history errors in restricted environments
    }
  }

  function syncSubTabUrl(tabName: StudioTab, nextSub: string, options?: { preservePendingJump?: boolean }) {
    if (!options?.preservePendingJump) {
      setPendingJump((prev) => ({ anchorId: null, nonce: prev.nonce }));
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tabName);
      url.searchParams.set("sub", nextSub);
      url.searchParams.delete("anchor");
      window.history.replaceState(window.history.state, "", `${url.pathname}?${url.searchParams.toString()}`);
    } catch {
      // Ignore history errors in restricted environments
    }
  }

  function selectInfraSub(nextSub: InfraSubTab) {
    setInfraSub(nextSub);
    syncSubTabUrl("infra", nextSub);
  }

  function selectProblemsSub(nextSub: ProblemsSubTab) {
    setProblemsView(nextSub);
    syncSubTabUrl("problems", nextSub);
  }

  function selectTeamsSub(nextSub: TeamsSubTab) {
    setTeamsView(nextSub);
    syncSubTabUrl("teams", nextSub);
  }

  function selectSettingsSub(nextSub: SettingsSubTab) {
    setSettingsView(nextSub);
    syncSubTabUrl("settings", nextSub);
  }

  function jumpToStudioSection(
    targetTab: StudioTab,
    anchorId?: string,
    explicitInfraSub?: InfraSubTab,
    explicitSub?: string,
  ) {
    const resolved = resolveLegacyStudioTarget(targetTab, anchorId, explicitInfraSub);
    selectTab(resolved.tab, resolved.infraSub ?? explicitInfraSub);
    const safeAnchor = resolved.anchorId;
    let resolvedSubForUrl: string | null = null;
    if (safeAnchor === "studio-problems-import") {
      setProblemsView("import");
      setProblemDrawer("polygon");
      resolvedSubForUrl = "import";
    }
    if (safeAnchor === "studio-problems-list") {
      setProblemsView("problemset");
      resolvedSubForUrl = "problemset";
    }
    if (safeAnchor === "studio-teams-import") {
      setTeamsView("import");
      resolvedSubForUrl = "import";
    }
    if (safeAnchor === "studio-teams-roster") {
      setTeamsView("roster");
      resolvedSubForUrl = "roster";
    }
    if (safeAnchor === "studio-checkin") {
      setTeamsView("checkin");
      resolvedSubForUrl = "checkin";
    }
    if (safeAnchor === "studio-domjudge-ops") setDomjudgeOpsOpen(true);
    if (resolved.tab === "settings" && resolved.settingsSub) {
      setSettingsView(resolved.settingsSub);
      resolvedSubForUrl = resolved.settingsSub;
    } else {
      if (safeAnchor === "studio-schedule") {
        setSettingsView("general");
        resolvedSubForUrl = "general";
      }
      if (safeAnchor === "studio-format-registration") {
        setSettingsView("registration");
        resolvedSubForUrl = "registration";
      }
      if (safeAnchor === "studio-domjudge-link" || safeAnchor === "studio-adjustments" || safeAnchor === "studio-balloon-rules") {
        setSettingsView("policy");
        resolvedSubForUrl = "policy";
      }
      if (safeAnchor === "studio-audit-log") {
        setSettingsView("audit");
        resolvedSubForUrl = "audit";
      }
    }
    if (!resolvedSubForUrl && explicitSub && resolved.tab !== "infra") {
      if (resolved.tab === "problems") {
        setProblemsView(explicitSub as ProblemsSubTab);
        resolvedSubForUrl = explicitSub;
      } else if (resolved.tab === "teams") {
        setTeamsView(explicitSub as TeamsSubTab);
        resolvedSubForUrl = explicitSub;
      } else if (resolved.tab === "settings") {
        setSettingsView(explicitSub as SettingsSubTab);
        resolvedSubForUrl = explicitSub;
      }
    }
    if (resolvedSubForUrl && resolved.tab !== "infra") {
      syncSubTabUrl(resolved.tab, resolvedSubForUrl, { preservePendingJump: true });
    }
    if (safeAnchor) {
      setPendingJump((prev) => ({ anchorId: safeAnchor, nonce: prev.nonce + 1 }));
    }
  }

  const [flash, setFlash] = useState<StudioFlash | null>(null);
  const [pending, start] = useTransition();
  const [healthChecking, setHealthChecking] = useState(false);
  const [runningAllModels, setRunningAllModels] = useState(false);
  const [liveHealth, setLiveHealth] = useState<{
    status: "ok" | "degraded" | "down";
    summary: string;
  } | null>(null);

  // Clock offset ref (used on demand for status confirmations; live ticking is isolated in StudioLiveClock)
  const clockOffsetRef = useRef(0);
  const router = useRouter();
  const contestStartsAtMs = Date.parse(contest.startsAtIso);
  const contestEndsAtMs = Date.parse(contest.endsAtIso);

  useEffect(() => {
    clockOffsetRef.current = serverNowMs - Date.now();
  }, [serverNowMs]);

  async function runHealthCheck() {
    if (healthChecking) return;
    setHealthChecking(true);
    try {
      const res = await fetch("/api/health/icpc?fresh=1", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as {
        status?: "ok" | "degraded" | "down";
        checks?: {
          db?: { ok: boolean };
          domjudge?: { status: string; activeJudgehosts: number; totalJudgehosts: number };
          storage?: { ok: boolean };
          chunkStaging?: { status: string; usedMb: number; quotaMb: number };
        };
      } | null;
      if (!data?.checks) {
        setLiveHealth({ status: "down", summary: `Health endpoint error (HTTP ${res.status})` });
        return;
      }
      const dj = data.checks.domjudge;
      const stg = data.checks.chunkStaging;
      setLiveHealth({
        status: data.status ?? (res.ok ? "ok" : "down"),
        summary: [
          `DB ${data.checks.db?.ok ? "OK" : "DOWN"}`,
          `DJ ${dj?.status ?? "?"} (${dj?.activeJudgehosts ?? 0}/${dj?.totalJudgehosts ?? 0} hosts)`,
          `Disk ${data.checks.storage?.ok ? "OK" : "RO"}`,
          `Tmp ${stg?.usedMb ?? 0}/${stg?.quotaMb ?? 512}MB`,
        ].join(" · "),
      });
      const djOkNow = dj?.status === "ok" || dj?.status === "degraded";
      const healthChanged =
        dj !== undefined &&
        (djOkNow !== domjudge.ok ||
          (dj.activeJudgehosts ?? 0) !== domjudge.activeJudgehosts ||
          (dj.totalJudgehosts ?? 0) !== domjudge.totalJudgehosts);
      if (healthChanged) {
        router.refresh();
      }
    } catch {
      setLiveHealth({ status: "down", summary: "Network error reaching /api/health/icpc" });
    } finally {
      setHealthChecking(false);
    }
  }

  // Overview & Settings state
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    target: StudioContest["status"];
    clickedAtMs: number;
  } | null>(null);
  const [pendingStateConfirm, setPendingStateConfirm] = useState<PendingConfirm | null>(null);
  const [confirmDangerAction, setConfirmDangerAction] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmDangerAction && !pendingStatusChange && !launchGateOpen && !systemToolsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pending || customizeOpen || quickJumpOpen || readinessOpen || wrapUpOpen || pendingStateConfirm) return;
      if (confirmDangerAction) setConfirmDangerAction(null);
      if (pendingStatusChange) setPendingStatusChange(null);
      if (launchGateOpen) setLaunchGateOpen(false);
      if (systemToolsOpen) setSystemToolsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDangerAction, pendingStatusChange, launchGateOpen, systemToolsOpen, pending, customizeOpen, quickJumpOpen, readinessOpen, wrapUpOpen, pendingStateConfirm]);
  const [djContestId, setDjContestId] = useState(contest.domjudgeContestId ?? "");
  const [confirmCreateDj, setConfirmCreateDj] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteSlugInput, setDeleteSlugInput] = useState("");
  const [cooldownSec, setCooldownSec] = useState(contest.submissionCooldownSec);
  const [annSeverity, setAnnSeverity] = useState<"info" | "warning" | "urgent">("info");
  const [annText, setAnnText] = useState("");

  const [ideRestrictions, setIdeRestrictions] = useState<IdeContestRestrictions>(contest.ideRestrictions);

  // Teams swipeable card mode ("bulk" CSV/Sheets vs "single" 1-team registration)
  const [teamAddCardMode, setTeamAddCardMode] = useState<"bulk" | "single">("bulk");
  const teamSwipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const formatLocalDatetime = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const currentDurationMin = Math.max(
    15,
    Math.round((Date.parse(contest.endsAtIso) - Date.parse(contest.startsAtIso)) / 60_000) || 300,
  );
  const currentStartsAtLocal = formatLocalDatetime(contest.startsAtIso);
  const currentScheduledFreezeAtIso = contest.scheduledFreezeAtIso ?? null;
  const currentFreezeResolved = resolveScheduledFreezeStartMs(
    Date.parse(contest.endsAtIso),
    contest.freezeMinutesBeforeEnd,
    currentScheduledFreezeAtIso,
  );
  const defaultFreezeAtLocal = formatLocalDatetime(
    currentScheduledFreezeAtIso ??
      (currentFreezeResolved.freezeStartsAtMs !== null
        ? new Date(currentFreezeResolved.freezeStartsAtMs).toISOString()
        : new Date(Math.max(Date.parse(contest.startsAtIso), Date.parse(contest.endsAtIso) - 60 * 60_000)).toISOString()),
  );

  // Settings tab editable details & schedule (resynced whenever server contest props change)
  const [confirmUnlinkForm, setConfirmUnlinkForm] = useState(false);
  const [editTitle, setEditTitle] = useState(contest.title);
  const [editDescription, setEditDescription] = useState(contest.description);
  const [editShortCode, setEditShortCode] = useState(contest.shortCode);
  const [editStartsAtLocal, setEditStartsAtLocal] = useState(currentStartsAtLocal);
  const [editDurationInput, setEditDurationInput] = useState(String(currentDurationMin));
  const [editFreezeMode, setEditFreezeMode] = useState<"duration" | "at_time">(
    currentScheduledFreezeAtIso ? "at_time" : "duration",
  );
  const [editFreezeInput, setEditFreezeInput] = useState(String(contest.freezeMinutesBeforeEnd));
  const [editFreezeAtLocal, setEditFreezeAtLocal] = useState(defaultFreezeAtLocal);
  const [freezeEditorOpen, setFreezeEditorOpen] = useState(false);
  const [pendingScheduleConfirm, setPendingScheduleConfirm] = useState<
    | {
        kind: "freeze";
        mode: "duration" | "at_time";
        minutesBeforeEnd: number;
        scheduledFreezeAtIso: string | null;
        clickedAtMs: number;
      }
    | {
        kind: "extend";
        deltaMin: number;
        preserveFreeze: boolean;
        clickedAtMs: number;
        origin: "overview" | "settings";
      }
    | {
        kind: "delay_start";
        deltaMin: number;
        clickedAtMs: number;
      }
    | {
        kind: "details_form";
        title: string;
        description: string | null;
        shortCode: string;
        startsAtIso?: string;
        durationMinutes?: number;
        freezeMinutesBeforeEnd?: number;
        scheduledFreezeAt?: string | null;
        nextStartsAtMs: number;
        nextEndsAtMs: number;
        nextFreezeMin: number;
        nextScheduledFreezeAt: string | null;
        clickedAtMs: number;
      }
    | null
  >(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const nextDuration = Math.max(
        15,
        Math.round((Date.parse(contest.endsAtIso) - Date.parse(contest.startsAtIso)) / 60_000) || 300,
      );
      const nextResolved = resolveScheduledFreezeStartMs(
        Date.parse(contest.endsAtIso),
        contest.freezeMinutesBeforeEnd,
        contest.scheduledFreezeAtIso ?? null,
      );
      const nextFreezeLocal = formatLocalDatetime(
        contest.scheduledFreezeAtIso ??
          (nextResolved.freezeStartsAtMs !== null
            ? new Date(nextResolved.freezeStartsAtMs).toISOString()
            : new Date(
                Math.max(Date.parse(contest.startsAtIso), Date.parse(contest.endsAtIso) - 60 * 60_000),
              ).toISOString()),
      );
      setEditTitle(contest.title);
      setEditDescription(contest.description);
      setEditShortCode(contest.shortCode);
      setEditStartsAtLocal(formatLocalDatetime(contest.startsAtIso));
      setEditDurationInput(String(nextDuration));
      setEditFreezeMode(contest.scheduledFreezeAtIso ? "at_time" : "duration");
      setEditFreezeInput(String(contest.freezeMinutesBeforeEnd));
      setEditFreezeAtLocal(nextFreezeLocal);
      setDjContestId(contest.domjudgeContestId ?? "");
      setCooldownSec(contest.submissionCooldownSec);
    }, 0);
    return () => clearTimeout(t);
  }, [
    contest.title,
    contest.description,
    contest.shortCode,
    contest.startsAtIso,
    contest.endsAtIso,
    contest.freezeMinutesBeforeEnd,
    contest.scheduledFreezeAtIso,
    contest.domjudgeContestId,
    contest.submissionCooldownSec,
  ]);

  // Team penalty / disqualification adjustments state
  const [adjTeamId, setAdjTeamId] = useState(teams[0]?.id ?? "");
  const selectedAdjTeam = teams.find((t) => t.id === adjTeamId) ?? teams[0] ?? null;
  const [adjPenaltyInput, setAdjPenaltyInput] = useState<string>(String(selectedAdjTeam?.penaltyAdjustmentMin ?? 0));
  const [adjCategory, setAdjCategory] = useState<"official" | "unofficial" | "guest">(
    (selectedAdjTeam?.category as "official" | "unofficial" | "guest") ?? "official",
  );
  const [adjDisqualified, setAdjDisqualified] = useState<boolean>(selectedAdjTeam?.isDisqualified ?? false);
  const nativeOpsProblems = useMemo(
    () => problems.map((p) => ({ id: p.id, letter: p.letter, title: p.title })),
    [problems],
  );

  // Problems tweak & confirmation state
  const [editingProblemId, setEditingProblemId] = useState<string | null>(null);
  const [colorEditProblemId, setColorEditProblemId] = useState<string | null>(null);
  const [colorDraftHex, setColorDraftHex] = useState<string>("#3B82F6");
  const [colorDraftLabel, setColorDraftLabel] = useState<string>("Blue");
  const [savingColorProblemId, setSavingColorProblemId] = useState<string | null>(null);
  const [pendingJudgingKey, setPendingJudgingKey] = useState<string | null>(null);

  function openColorEditor(problem: StudioProblem) {
    if (colorEditProblemId === problem.id) {
      setColorEditProblemId(null);
      return;
    }
    setColorEditProblemId(problem.id);
    setColorDraftHex(problem.balloonColor.toUpperCase());
    setColorDraftLabel(problem.balloonLabel);
  }

  async function saveProblemColor(problem: StudioProblem) {
    const normalized = colorDraftHex.trim().toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(normalized)) {
      notify({ ok: false, error: "Enter a valid 6-digit hex color like #EF4444." });
      return;
    }
    setSavingColorProblemId(problem.id);
    try {
      const res = await updateIcpcProblemBalloonAction(
        contest.slug,
        problem.id,
        normalized,
        colorDraftLabel.trim() || problem.balloonLabel,
      );
      notify(res);
      if (res.ok) {
        setColorEditProblemId((cur) => (cur === problem.id ? null : cur));
        router.refresh();
      }
    } catch (err) {
      notify({ ok: false, error: err instanceof Error ? err.message : "Could not update problem color." });
    } finally {
      setSavingColorProblemId(null);
    }
  }
  const [confirmDeleteProblemId, setConfirmDeleteProblemId] = useState<string | null>(null);
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);
  const [runningModelProblemId, setRunningModelProblemId] = useState<string | null>(null);
  const [impactPreview, setImpactPreview] = useState<{
    problemId: string;
    proposedMs: number;
    teamImpact: TimeLimitImpactReport | null;
    modelCheck: ReturnType<typeof evaluateModelSolutions>;
  } | null>(null);

  // Multi-file & full Polygon contest upload state
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadStartLetter, setUploadStartLetter] = useState(
    String.fromCharCode(65 + Math.min(25, problems.length)),
  );
  const [uploadColor, setUploadColor] = useState("#3B82F6");
  const [uploadLabel, setUploadLabel] = useState("Blue");
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadLog, setUploadLog] = useState<
    Array<{ id: string; label: string; status: "pending" | "uploading" | "ok" | "err"; detail?: string }>
  >([]);

  // Direct Codeforces Polygon API Pull & Sync state (creds stay in memory only, never saved to DB)
  type PolygonRow = {
    letter: string;
    polygonProblemId: number;
    name: string;
    revision: number;
    latestLinuxPackageId: number | null;
    latestLinuxRevision: number | null;
    outdated: boolean;
    fetchError?: string | null;
  };
  const [polyContestId, setPolyContestId] = useState(
    initialPolygonContestId ? String(initialPolygonContestId) : "",
  );
  const [polyKey, setPolyKey] = useState("");
  const [polySecret, setPolySecret] = useState("");
  const [polyPin, setPolyPin] = useState("");
  const [polyRows, setPolyRows] = useState<PolygonRow[]>([]);
  const [polySelected, setPolySelected] = useState<Record<string, boolean>>({});
  const [polyBusy, setPolyBusy] = useState(false);
  const [polyProgress, setPolyProgress] = useState<{ current: number; total: number } | null>(null);
  const polyMountedRef = useRef(true);
  const polyAbortRef = useRef<AbortController | null>(null);
  const importBusy = uploading || polyBusy;

  useEffect(() => {
    polyMountedRef.current = true;
    return () => {
      polyMountedRef.current = false;
      polyAbortRef.current?.abort();
      polyAbortRef.current = null;
    };
  }, [contest.slug]);

  function makeUploadId(): string {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 150_000): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function handlePolygonFetch(contestIdOverride?: string) {
    const effectivePolyId = (contestIdOverride ?? polyContestId).trim();
    if (!effectivePolyId || importBusy || runningAllModels) return;
    setPolyBusy(true);
    setFlash(null);
    const controller = new AbortController();
    polyAbortRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(contest.slug)}/polygon`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "list",
            polygonContestId: Number(effectivePolyId),
            apiKey: polyKey.trim() || undefined,
            apiSecret: polySecret.trim() || undefined,
            pin: polyPin.trim() || undefined,
          }),
          signal: controller.signal,
        },
      );
      if (!polyMountedRef.current) return;
      const data = (await res.json().catch(() => null)) as
        | { ok: true; problems: PolygonRow[]; linkedPolygonContestId?: number }
        | { ok: false; error?: string }
        | null;
      if (res.ok && data?.ok) {
        if (typeof data.linkedPolygonContestId === "number" && data.linkedPolygonContestId > 0) {
          setLinkedPolygonId(data.linkedPolygonContestId);
        }
        setPolyRows(data.problems);
        // Drop stale Polygon pull log entries from any previous contest fetch.
        setUploadLog((prev) => prev.filter((x) => !x.id.startsWith("poly:")));
        const sel: Record<string, boolean> = {};
        for (const p of data.problems) {
          sel[p.letter] = p.latestLinuxPackageId !== null;
        }
        setPolySelected(sel);
        const readyCount = data.problems.filter((p) => p.latestLinuxPackageId !== null).length;
        notify({
          ok: true,
          message: `Found ${data.problems.length} problem(s) in Polygon contest ${effectivePolyId} (${readyCount} ready with Linux packages).`,
        });
      } else {
        notify({ ok: false, error: (data && !data.ok && data.error) || `Polygon request failed (HTTP ${res.status}).` });
      }
    } catch {
      if (!polyMountedRef.current) return;
      notify({ ok: false, error: "Network or timeout error reaching Arena Polygon sync endpoint." });
    } finally {
      clearTimeout(timer);
      if (polyAbortRef.current === controller) polyAbortRef.current = null;
      if (polyMountedRef.current) setPolyBusy(false);
    }
  }

  async function pullSinglePolygonProblem(
    endpoint: string,
    p: PolygonRow,
    onStageDetail: (detail: string) => void,
  ): Promise<{ ok: true; message: string } | { ok: false; error: string; cancelled?: boolean }> {
    const controller = new AbortController();
    polyAbortRef.current = controller;
    const INACTIVITY_TIMEOUT_MS = 65_000;
    let watchdogTimedOut = false;
    let timer = setTimeout(() => {
      watchdogTimedOut = true;
      controller.abort();
    }, INACTIVITY_TIMEOUT_MS);
    const resetWatchdog = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        watchdogTimedOut = true;
        controller.abort();
      }, INACTIVITY_TIMEOUT_MS);
    };

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "pull",
          stream: true,
          polygonProblemId: p.polygonProblemId,
          packageId: p.latestLinuxPackageId,
          letter: p.letter,
          paletteIndex: Math.max(0, p.letter.charCodeAt(0) - 65),
          apiKey: polyKey.trim() || undefined,
          apiSecret: polySecret.trim() || undefined,
          pin: polyPin.trim() || undefined,
        }),
        signal: controller.signal,
      });
      resetWatchdog();

      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok || !contentType.includes("application/x-ndjson") || !res.body) {
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; message?: string; error?: string }
          | null;
        if (res.ok && data?.ok) {
          return { ok: true, message: data.message ?? `Problem ${p.letter} imported from Polygon.` };
        }
        if (res.ok) {
          return {
            ok: false,
            error: data?.error ?? "Unexpected non-streaming response from server — refresh and retry.",
          };
        }
        const fallback =
          res.status === 502 || res.status === 504
            ? `HTTP ${res.status} (server/proxy gateway error — check server logs or retry)`
            : `HTTP ${res.status}`;
        return { ok: false, error: data?.error ?? fallback };
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminal: { ok: true; message: string } | { ok: false; error: string } | null = null;

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let ev:
          | { type: "progress"; stage: "downloading"; downloadedBytes: number; totalBytes: number | null }
          | { type: "progress"; stage: "converting" | "syncing_domjudge" | "saving" }
          | { type: "ping" }
          | { type: "done"; ok: true; message: string }
          | { type: "done"; ok: false; error: string };
        try {
          ev = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (ev.type === "progress") {
          if (ev.stage === "downloading") {
            const mb = (ev.downloadedBytes / (1024 * 1024)).toFixed(1);
            const detail =
              ev.totalBytes && ev.totalBytes > 0
                ? `Downloading from Polygon (${mb} / ${(ev.totalBytes / (1024 * 1024)).toFixed(1)} MB)…`
                : ev.downloadedBytes > 0
                  ? `Downloading from Polygon (${mb} MB)…`
                  : "Connecting to Polygon…";
            onStageDetail(detail);
          } else if (ev.stage === "converting") {
            onStageDetail(isPureNative ? "Preparing problem package…" : "Converting Polygon package to DOMjudge CDP…");
          } else if (ev.stage === "syncing_domjudge") {
            onStageDetail("Uploading & syncing to DOMjudge…");
          } else if (ev.stage === "saving") {
            onStageDetail("Saving problem metadata & PDF…");
          }
        } else if (ev.type === "done") {
          terminal = ev.ok
            ? { ok: true, message: ev.message }
            : { ok: false, error: ev.error || "Polygon sync failed." };
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          resetWatchdog();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) handleLine(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
      } finally {
        reader.releaseLock();
      }

      return terminal ?? { ok: false, error: "Connection closed before Polygon sync finished. Click Retry Failed." };
    } catch {
      if (!polyMountedRef.current) {
        return { ok: false, error: "Cancelled.", cancelled: true };
      }
      if (watchdogTimedOut) {
        return { ok: false, error: "Timed out waiting for server progress. Refresh or click Retry Failed." };
      }
      return { ok: false, error: "Network or stream error reaching Arena Polygon sync endpoint. Click Retry Failed." };
    } finally {
      clearTimeout(timer);
      if (polyAbortRef.current === controller) polyAbortRef.current = null;
    }
  }

  async function handlePolygonPullSelected(onlyLetters?: Set<string>) {
    const targets = polyRows.filter(
      (p) =>
        p.latestLinuxPackageId !== null &&
        (onlyLetters ? onlyLetters.has(p.letter) : Boolean(polySelected[p.letter])),
    );
    if (targets.length === 0 || importBusy || runningAllModels) return;
    setPolyBusy(true);
    setFlash(null);
    setPolyProgress({ current: 0, total: targets.length });

    const labelFor = (p: PolygonRow) =>
      `Problem ${p.letter} · ${p.name} (Polygon rev ${p.latestLinuxRevision ?? p.revision})`;
    const targetByLetter = new Map(targets.map((p) => [p.letter, p]));

    if (onlyLetters) {
      setUploadLog((prev) =>
        prev.map((x) => {
          if (!x.id.startsWith("poly:")) return x;
          const row = targetByLetter.get(x.id.slice(5));
          return row ? { ...x, label: labelFor(row), status: "pending", detail: undefined } : x;
        }),
      );
    } else {
      setUploadLog(
        targets.map((p) => ({
          id: `poly:${p.letter}`,
          label: labelFor(p),
          status: "pending",
        })),
      );
    }

    let okCount = 0;
    let errCount = 0;
    const endpoint = `/api/icpc/${encodeURIComponent(contest.slug)}/polygon`;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (!polyMountedRef.current) break;
        const p = targets[i];
        const logId = `poly:${p.letter}`;
        setPolyProgress({ current: i + 1, total: targets.length });
        setUploadLog((prev) =>
          prev.map((x) => (x.id === logId ? { ...x, status: "uploading", detail: "Connecting to Polygon…" } : x)),
        );

        const result = await pullSinglePolygonProblem(endpoint, p, (detail) => {
          if (!polyMountedRef.current) return;
          setUploadLog((prev) => prev.map((x) => (x.id === logId ? { ...x, detail } : x)));
        });

        if (!polyMountedRef.current || ("cancelled" in result && result.cancelled)) break;

        if (result.ok) {
          okCount++;
          setUploadLog((prev) =>
            prev.map((x) => (x.id === logId ? { ...x, status: "ok", detail: result.message } : x)),
          );
        } else {
          errCount++;
          setUploadLog((prev) =>
            prev.map((x) => (x.id === logId ? { ...x, status: "err", detail: result.error } : x)),
          );
        }

        // Brief breather between consecutive problem downloads so Polygon doesn't rate-limit bursts.
        if (i + 1 < targets.length && polyMountedRef.current) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }

      if (!polyMountedRef.current) return;

      if (okCount > 0) {
        router.refresh();
      }
      const verifyOutcome = okCount > 0 ? await autoVerifyModelsAfterImport() : null;
      if (!polyMountedRef.current) return;
      if (errCount === 0 && (!verifyOutcome || verifyOutcome.ok)) {
        notify({
          ok: true,
          message: verifyOutcome?.detail
            ? `Synced ${okCount} problem(s) from Polygon · ${verifyOutcome.detail}`
            : `Synced ${okCount} problem(s) directly from Polygon.`,
        });
      } else if (errCount === 0 && verifyOutcome && !verifyOutcome.ok) {
        notify({
          ok: false,
          error: `Synced ${okCount} problem(s) from Polygon, but verification flagged issues: ${verifyOutcome.detail}`,
        });
      } else {
        notify({ ok: false, error: `Synced ${okCount}/${targets.length} problem(s). Check the sync log below.` });
      }
    } finally {
      if (polyMountedRef.current) {
        setPolyBusy(false);
        setPolyProgress(null);
      }
    }
  }

  // Teams & Forms state
  const [selectedFormId, setSelectedFormId] = useState(availableForms[0]?.id ?? "");
  const effectiveSelectedFormId = availableForms.some((f) => f.id === selectedFormId)
    ? selectedFormId
    : (availableForms[0]?.id ?? "");
  const [teamQuery, setTeamQuery] = useState("");
  const [teamLabFilter, setTeamLabFilter] = useState<string>("ALL");
  const [teamCategoryFilter, setTeamCategoryFilter] = useState<string>("ALL");
  const [teamCheckinFilter, setTeamCheckinFilter] = useState<"all" | "checked_in" | "missing">("all");
  const [teamPage, setTeamPage] = useState(1);
  const [revealPasscodes, setRevealPasscodes] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);

  const selectedForm = availableForms.find((f) => f.id === effectiveSelectedFormId);
  const rosterLabs = useMemo(
    () =>
      Array.from(new Set(teams.map((t) => t.lab?.trim()).filter((v): v is string => Boolean(v)))).sort(
        (a, b) => a.localeCompare(b, undefined, { numeric: true }),
      ),
    [teams],
  );
  const rosterCategories = useMemo(
    () =>
      Array.from(new Set(teams.map((t) => t.category?.trim()).filter((v): v is string => Boolean(v)))).sort(),
    [teams],
  );
  const filteredTeams = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return teams.filter((t) => {
      if (teamLabFilter === "__UNASSIGNED__") {
        if (t.lab?.trim()) return false;
      } else if (teamLabFilter !== "ALL" && (t.lab?.trim() ?? "") !== teamLabFilter) {
        return false;
      }
      if (teamCategoryFilter !== "ALL" && (t.category?.trim() ?? "") !== teamCategoryFilter) {
        return false;
      }
      if (teamCheckinFilter === "checked_in" && !t.lastSeenAt) return false;
      if (teamCheckinFilter === "missing" && Boolean(t.lastSeenAt)) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.loginUsername.toLowerCase().includes(q) ||
        (t.lab ?? "").toLowerCase().includes(q) ||
        (t.seat ?? "").toLowerCase().includes(q) ||
        (t.affiliation ?? "").toLowerCase().includes(q) ||
        t.members.some(
          (m) =>
            m.displayName.toLowerCase().includes(q) ||
            (m.email ?? "").toLowerCase().includes(q),
        )
      );
    });
  }, [teams, teamQuery, teamLabFilter, teamCategoryFilter, teamCheckinFilter]);
  const ROSTER_PAGE_SIZE = 30;
  const rosterPageCount = Math.max(1, Math.ceil(filteredTeams.length / ROSTER_PAGE_SIZE));
  const safeRosterPage = Math.min(Math.max(1, teamPage), rosterPageCount);
  const pagedTeams = useMemo(() => {
    const start = (safeRosterPage - 1) * ROSTER_PAGE_SIZE;
    return filteredTeams.slice(start, start + ROSTER_PAGE_SIZE);
  }, [filteredTeams, safeRosterPage]);

  function notify(
    res: { ok: boolean; message?: string; error?: string },
    extra?: { href?: string; hrefLabel?: string; goToSettings?: boolean },
  ) {
    if (res.ok) {
      setFlash({ kind: "ok", text: res.message ?? "Saved.", href: extra?.href, hrefLabel: extra?.hrefLabel });
    } else {
      setFlash({ kind: "err", text: res.error ?? "Action failed.", goToSettings: extra?.goToSettings });
    }
  }

  function runAction<T extends { ok: boolean; message?: string; error?: string }>(
    fn: () => Promise<T>,
    onSuccess?: (res: T) => void,
    goToSettingsOnError?: boolean,
  ) {
    start(async () => {
      try {
        const res = await fn();
        notify(res, goToSettingsOnError ? { goToSettings: true } : undefined);
        if (res.ok) {
          onSuccess?.(res);
          router.refresh();
        }
      } catch (err) {
        notify(
          { ok: false, error: err instanceof Error ? err.message : "Action failed. Please try again." },
          goToSettingsOnError ? { goToSettings: true } : undefined,
        );
      }
    });
  }

  function runJudgingUpdate(key: string, fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) {
    setPendingJudgingKey(key);
    start(async () => {
      try {
        const res = await fn();
        notify(res);
        if (res.ok) router.refresh();
      } catch (err) {
        notify({ ok: false, error: err instanceof Error ? err.message : "Could not update judging mode." });
      } finally {
        setPendingJudgingKey(null);
      }
    });
  }

  async function handleRunAllModels() {
    if (runningAllModels) return;
    setRunningAllModels(true);
    try {
      const res = await runAllModelSolutionsAction(contest.slug);
      notify(res);
    } catch (err) {
      notify({
        ok: false,
        error: err instanceof Error ? err.message : "Could not run model solutions on DOMjudge.",
      });
    } finally {
      setRunningAllModels(false);
      router.refresh();
    }
  }

  async function autoVerifyModelsAfterImport(): Promise<{ ok: boolean; detail: string } | null> {
    const prepLogId = "autoprep:batch";
    setAutoPrepStatus("Auto-prep running…");
    setUploadLog((prev) => [
      ...prev.filter((x) => x.id !== prepLogId),
      {
        id: prepLogId,
        label: "Batched Auto-Prep",
        status: "uploading",
        detail: "Assigning distinct balloon colors, starting background pre-warm & model verification…",
      },
    ]);

    let prepSummary = "";
    try {
      const prepRes = await runBatchAutoPrepAction(contest.slug);
      if (prepRes.ok) {
        prepSummary = prepRes.message ?? "Background pre-warm & model checks started.";
        setAutoPrepStatus(prepSummary);
        setUploadLog((prev) =>
          prev.map((x) => (x.id === prepLogId ? { ...x, status: "ok", detail: prepSummary } : x)),
        );
      } else {
        setAutoPrepStatus(null);
        setUploadLog((prev) =>
          prev.map((x) =>
            x.id === prepLogId ? { ...x, status: "err", detail: prepRes.error ?? "Auto-prep skipped." } : x,
          ),
        );
      }
    } catch {
      setAutoPrepStatus(null);
      setUploadLog((prev) =>
        prev.map((x) => (x.id === prepLogId ? { ...x, status: "err", detail: "Auto-prep request failed." } : x)),
      );
    }

    if (isPureNative || !contest.domjudgeContestId || !domjudge.ok) {
      router.refresh();
      return prepSummary ? { ok: true, detail: prepSummary } : null;
    }

    const logId = "verify:models";
    setUploadLog((prev) => [
      ...prev.filter((x) => x.id !== logId),
      {
        id: logId,
        label: "DOMjudge Model Solutions",
        status: "uploading",
        detail: "Running attached model solutions on DOMjudge…",
      },
    ]);
    setRunningAllModels(true);
    try {
      const res = await runAllModelSolutionsAction(contest.slug);
      if (res.ok) {
        const detail = res.message ?? "All model solutions verified.";
        setUploadLog((prev) =>
          prev.map((x) => (x.id === logId ? { ...x, status: "ok", detail } : x)),
        );
        return { ok: true, detail: [prepSummary, detail].filter(Boolean).join(" · ") };
      }
      if (res.error === "No model solutions attached to any problem yet.") {
        setUploadLog((prev) =>
          prev.map((x) =>
            x.id === logId ? { ...x, status: "ok", detail: "No model solutions attached to verify." } : x,
          ),
        );
        return { ok: true, detail: prepSummary };
      }
      const detail = res.error ?? "Model solution verification reported issues.";
      setUploadLog((prev) =>
        prev.map((x) => (x.id === logId ? { ...x, status: "err", detail } : x)),
      );
      return { ok: false, detail };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Could not run model solutions on DOMjudge.";
      setUploadLog((prev) =>
        prev.map((x) => (x.id === logId ? { ...x, status: "err", detail } : x)),
      );
      return { ok: false, detail };
    } finally {
      setRunningAllModels(false);
      router.refresh();
    }
  }

  async function handleUploadBatch() {
    if (uploadFiles.length === 0 || importBusy) return;
    setUploading(true);
    setFlash(null);

    const palette: Array<[string, string]> = [
      ["#EF4444", "Red"],
      ["#3B82F6", "Blue"],
      ["#10B981", "Green"],
      ["#F59E0B", "Amber"],
      ["#8B5CF6", "Purple"],
      ["#EC4899", "Pink"],
      ["#06B6D4", "Cyan"],
      ["#F97316", "Orange"],
      ["#84CC16", "Lime"],
      ["#6366F1", "Indigo"],
      ["#14B8A6", "Teal"],
      ["#E11D48", "Rose"],
    ];

    type Job = {
      id: string;
      sourceFile: File;
      letter: string;
      color: string;
      label: string;
      filename: string;
      blob: Blob;
    };
    const jobs: Job[] = [];
    const preErrors: Array<{ id: string; label: string; status: "err"; detail: string }> = [];
    const startChar = (uploadStartLetter.trim().toUpperCase().replace(/[^A-Z]/g, "") || "A").charCodeAt(0);
    const startIdx = Math.max(0, Math.min(25, startChar - 65));

    try {
      let nextIdx = startIdx;
      const MAX_BROWSER_ZIP_BYTES = 512 * 1024 * 1024;
      for (let fi = 0; fi < uploadFiles.length; fi++) {
        const file = uploadFiles[fi];
        if (file.size > MAX_BROWSER_ZIP_BYTES) {
          preErrors.push({
            id: `err:${fi}:${file.name}`,
            label: file.name,
            status: "err",
            detail: `Archive is ${(file.size / (1024 * 1024)).toFixed(0)} MB (exceeds 512 MB browser safety cap). Use Polygon Sync instead.`,
          });
          continue;
        }
        let splitParts = null;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          splitParts = await splitPolygonContestZipInBrowser(bytes);
        } catch (err) {
          preErrors.push({
            id: `err:${fi}:${file.name}`,
            label: file.name,
            status: "err",
            detail: err instanceof Error ? err.message : "Could not read ZIP archive.",
          });
          continue;
        }

        if (splitParts && splitParts.length > 0) {
          splitParts.forEach((part, idx) => {
            const [color, label] = palette[idx % palette.length];
            const buf = part.bytes.buffer as ArrayBuffer;
            const blob = new Blob([buf.slice(part.bytes.byteOffset, part.bytes.byteOffset + part.bytes.byteLength)], {
              type: "application/zip",
            });
            jobs.push({
              id: `${file.name}:${part.letter}:${idx}`,
              sourceFile: file,
              letter: part.letter,
              color,
              label,
              filename: part.filename,
              blob,
            });
          });
        } else {
          const letter = String.fromCharCode(65 + Math.min(25, nextIdx));
          const [color, label] =
            jobs.length === 0 && uploadFiles.length === 1
              ? [uploadColor, uploadLabel]
              : palette[nextIdx % palette.length];
          jobs.push({
            id: `${file.name}:${letter}:${nextIdx}`,
            sourceFile: file,
            letter,
            color,
            label,
            filename: file.name,
            blob: file,
          });
          nextIdx++;
        }
      }

      setUploadLog([
        ...preErrors,
        ...jobs.map((j) => ({
          id: j.id,
          label: `Problem ${j.letter} (${j.filename} · ${(j.blob.size / (1024 * 1024)).toFixed(1)} MB)`,
          status: "pending" as const,
        })),
      ]);

      const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB chunks (well under Cloudflare's 100 MB cap)
      const MAX_CHUNKED_BYTES = 250 * 1024 * 1024;
      let okCount = 0;
      let errCount = preErrors.length;
      let sawAmbiguousOutcome = false;
      const failedSourceFiles = new Set<File>();
      const singleEndpoint = `/api/icpc/${encodeURIComponent(contest.slug)}/problems/upload`;
      const chunkEndpoint = `/api/icpc/${encodeURIComponent(contest.slug)}/problems/upload/chunk`;

      for (const job of jobs) {
        if (job.blob.size > MAX_CHUNKED_BYTES) {
          errCount++;
          failedSourceFiles.add(job.sourceFile);
          setUploadLog((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: "err",
                    detail: `Archive is ${(job.blob.size / (1024 * 1024)).toFixed(1)} MB (exceeds 250 MB limit).`,
                  }
                : x,
            ),
          );
          continue;
        }

        setUploadLog((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: "uploading" } : x)));

        let sawAmbiguousInJob = false;
        if (job.blob.size <= CHUNK_SIZE) {
          const fd = new FormData();
          fd.set("letter", job.letter);
          fd.set("balloonColor", job.color);
          fd.set("balloonLabel", job.label);
          fd.set("zip", job.blob, job.filename);

          try {
            const res = await fetchWithTimeout(singleEndpoint, { method: "POST", body: fd }, 150_000);
            const data = (await res.json().catch(() => null)) as
              | { ok: boolean; message?: string; error?: string }
              | null;
            if (res.ok && data?.ok) {
              okCount++;
              setUploadLog((prev) =>
                prev.map((x) => (x.id === job.id ? { ...x, status: "ok", detail: data.message } : x)),
              );
            } else {
              errCount++;
              failedSourceFiles.add(job.sourceFile);
              setUploadLog((prev) =>
                prev.map((x) =>
                  x.id === job.id ? { ...x, status: "err", detail: data?.error ?? `HTTP ${res.status}` } : x,
                ),
              );
              if (res.status === 502 || res.status === 504) sawAmbiguousInJob = true;
            }
          } catch {
            errCount++;
            failedSourceFiles.add(job.sourceFile);
            setUploadLog((prev) =>
              prev.map((x) =>
                x.id === job.id
                  ? { ...x, status: "err", detail: "Upload timed out or network failed — check if problem appeared below." }
                  : x,
              ),
            );
            sawAmbiguousInJob = true;
          }
          if (sawAmbiguousInJob) sawAmbiguousOutcome = true;
          continue;
        }

        // Large file (> 8 MB): send sequentially in 8 MB chunks with retries for intermediate chunks.
        // Never retry the final assembly chunk (server already cleaned parts & may have linked the problem).
        const uploadId = makeUploadId();
        const totalChunks = Math.ceil(job.blob.size / CHUNK_SIZE);
        let jobSucceeded = false;
        let lastErr = "Chunked upload failed.";

        for (let ci = 0; ci < totalChunks; ci++) {
          const isFinalChunk = ci === totalChunks - 1;
          const startByte = ci * CHUNK_SIZE;
          const slice = job.blob.slice(startByte, Math.min(job.blob.size, startByte + CHUNK_SIZE));
          const pct = Math.round(((ci + 1) / totalChunks) * 100);
          setUploadLog((prev) =>
            prev.map((x) =>
              x.id === job.id
                ? {
                    ...x,
                    status: "uploading",
                    detail: isFinalChunk
                      ? !isPureNative && contest.domjudgeContestId
                        ? `Uploading final chunk (${ci + 1}/${totalChunks}) & syncing to DOMjudge…`
                        : `Uploading final chunk (${ci + 1}/${totalChunks}) & indexing package…`
                      : `Uploading chunk ${ci + 1}/${totalChunks} (${pct}%)…`,
                  }
                : x,
            ),
          );

          let chunkOk = false;
          const maxAttempts = isFinalChunk ? 1 : 3;
          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const fd = new FormData();
            fd.set("uploadId", uploadId);
            fd.set("chunkIndex", String(ci));
            fd.set("totalChunks", String(totalChunks));
            fd.set("chunk", slice, `${job.filename}.part${ci}`);
            if (isFinalChunk) {
              fd.set("letter", job.letter);
              fd.set("balloonColor", job.color);
              fd.set("balloonLabel", job.label);
            }

            try {
              const res = await fetchWithTimeout(
                chunkEndpoint,
                { method: "POST", body: fd },
                isFinalChunk ? 150_000 : 60_000,
              );
              const data = (await res.json().catch(() => null)) as
                | { ok: boolean; message?: string; error?: string }
                | null;
              if (res.ok && data?.ok) {
                chunkOk = true;
                if (isFinalChunk) {
                  jobSucceeded = true;
                  okCount++;
                  setUploadLog((prev) =>
                    prev.map((x) => (x.id === job.id ? { ...x, status: "ok", detail: data.message } : x)),
                  );
                }
                break;
              }
              lastErr = data?.error ?? `HTTP ${res.status}`;
              if (isFinalChunk && (res.status === 502 || res.status === 504)) {
                sawAmbiguousOutcome = true;
              }
              // Do not retry 4xx validation errors
              if (res.status >= 400 && res.status < 500) break;
            } catch {
              lastErr = isFinalChunk
                ? "Final sync timed out — check if problem already appeared below."
                : "Network error while sending chunk.";
              if (isFinalChunk) sawAmbiguousOutcome = true;
            }
            if (attempt < maxAttempts - 1) {
              await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            }
          }

          if (!chunkOk) break;
        }

        if (!jobSucceeded) {
          errCount++;
          failedSourceFiles.add(job.sourceFile);
          setUploadLog((prev) =>
            prev.map((x) => (x.id === job.id ? { ...x, status: "err", detail: lastErr } : x)),
          );
        }
      }

      if (okCount > 0 || sawAmbiguousOutcome) router.refresh();
      // Keep only files that failed so retrying does not duplicate already-imported problems.
      setUploadFiles((prev) => prev.filter((f) => failedSourceFiles.has(f)));

      const verifyOutcome = okCount > 0 ? await autoVerifyModelsAfterImport() : null;
      if (errCount === 0 && (!verifyOutcome || verifyOutcome.ok)) {
        const djSuffix =
          !isPureNative && contest.domjudgeContestId && domjudge.ok ? " & synced to DOMjudge" : "";
        notify({
          ok: true,
          message: verifyOutcome?.detail
            ? `Imported ${okCount} problem(s)${djSuffix} · ${verifyOutcome.detail}`
            : `Imported ${okCount} problem(s) successfully.`,
        });
      } else if (errCount === 0 && verifyOutcome && !verifyOutcome.ok) {
        notify({
          ok: false,
          error: `Imported ${okCount} problem(s), but model solution check flagged issues: ${verifyOutcome.detail}`,
        });
      } else {
        notify({
          ok: false,
          error: `Imported ${okCount}/${jobs.length + preErrors.length} problem(s). See details in the upload log below.`,
        });
      }
    } catch (err) {
      notify({ ok: false, error: err instanceof Error ? err.message : "Upload failed unexpectedly." });
    } finally {
      setUploading(false);
    }
  }

  const topModelsSummary = useMemo(
    () => summarizeModelSolutions(problems, { isPureNative }),
    [problems, isPureNative],
  );
  const syncedProblemsCount = isPureNative
    ? problems.length
    : problems.filter((p) => Boolean(p.domjudgeProblemId)).length;
  const syncedTeamsCount = isPureNative
    ? teams.length
    : teams.filter((t) => Boolean(t.domjudgeTeamId)).length;
  const unindexedNativeProblemsCount = isPureNative
    ? problems.filter((p) => p.casReady === false).length
    : 0;
  const unsyncedProblemsCount = isPureNative
    ? unindexedNativeProblemsCount
    : problems.length - syncedProblemsCount;
  const unsyncedTeamsCount = isPureNative ? 0 : teams.length - syncedTeamsCount;
  const problemsStageReady =
    problems.length > 0 &&
    unsyncedProblemsCount === 0 &&
    topModelsSummary.mismatched === 0 &&
    topModelsSummary.unranRunnable === 0;
  const teamsStageReady = teams.length > 0 && (isPureNative || syncedTeamsCount === teams.length);
  const effectiveFrozen = Boolean(
    liveTelemetry?.contest.isFrozen ?? contest.isEffectivelyFrozen ?? contest.isFrozen,
  );
  const currentFreezeStartsAtMs = currentFreezeResolved.freezeStartsAtMs;
  const currentFreezeDurationMin = computeEffectiveFreezeMinutes(contestEndsAtMs, currentFreezeStartsAtMs);

  const formatClockTime = (ms: number) => dateTimeFmt.format(new Date(ms));

  const describeFreezeSchedule = (
    mode: IcpcFreezeMode,
    freezeStartsAtMs: number | null,
    durationMin: number,
  ): string => {
    if (mode === "off" || freezeStartsAtMs === null) return "Off (no auto-freeze)";
    const atLabel = formatClockTime(freezeStartsAtMs);
    if (mode === "at_time") return `At ${atLabel} (${durationMin}m before end)`;
    return `Last ${durationMin}m (${atLabel})`;
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setConfirmDangerAction(null);
      setPendingScheduleConfirm(null);
      setPendingStateConfirm(null);
    }, 0);
    return () => clearTimeout(t);
  }, [tab, settingsView, contest.status, effectiveFrozen]);

  useEffect(() => {
    if (!pendingScheduleConfirm && !freezeEditorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pendingStateConfirm) return;
      if (pendingScheduleConfirm) {
        setPendingScheduleConfirm(null);
      } else if (freezeEditorOpen) {
        setFreezeEditorOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingScheduleConfirm, freezeEditorOpen, pendingStateConfirm]);

  function openExtendConfirmation(deltaMin: number, origin: "overview" | "settings", nowMs: number) {
    const candidateEndMs = contestEndsAtMs + deltaMin * 60_000;
    if (candidateEndMs <= contestStartsAtMs + 5 * 60_000) {
      setFlash({ kind: "err", text: "End time must remain at least 5 minutes after start time." });
      return;
    }
    const rawImpact = evaluateFreezeChangeImpact({
      contestStatus: contest.status,
      isFrozenFlag: contest.isFrozen,
      isEffectivelyFrozen: effectiveFrozen,
      startsAtMs: contestStartsAtMs,
      endsAtMs: contestEndsAtMs,
      freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
      scheduledFreezeAt: currentScheduledFreezeAtIso,
      nextStartsAtMs: contestStartsAtMs,
      nextEndsAtMs: candidateEndMs,
      nextFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
      nextScheduledFreezeAt: currentScheduledFreezeAtIso,
      nowMs,
    });
    // Default to keeping the scoreboard frozen when extending an already-frozen duration-mode contest.
    const shouldDefaultPreserve =
      deltaMin > 0 && rawImpact.willUnfreezeImmediately && !currentScheduledFreezeAtIso;
    setPendingStatusChange(null);
    setConfirmDangerAction(null);
    setPendingScheduleConfirm({
      kind: "extend",
      deltaMin,
      preserveFreeze: shouldDefaultPreserve,
      clickedAtMs: nowMs,
      origin,
    });
  }

  function openDelayStartConfirmation(deltaMin: number, nowMs: number) {
    setPendingStatusChange(null);
    setConfirmDangerAction(null);
    setPendingScheduleConfirm({
      kind: "delay_start",
      deltaMin,
      clickedAtMs: nowMs,
    });
  }

  function openFreezeConfirmation(
    mode: "duration" | "at_time",
    minutesInput: string,
    atLocalInput: string,
    nowMs: number,
  ) {
    if (mode === "at_time") {
      if (!atLocalInput.trim()) {
        setFlash({ kind: "err", text: "Pick a freeze date and time first." });
        return;
      }
      const parsedAt = new Date(atLocalInput);
      if (Number.isNaN(parsedAt.getTime())) {
        setFlash({ kind: "err", text: "Invalid freeze date/time." });
        return;
      }
      const nextIso = parsedAt.toISOString();
      const effMin = computeEffectiveFreezeMinutes(contestEndsAtMs, parsedAt.getTime());
      setPendingStatusChange(null);
      setConfirmDangerAction(null);
      setPendingScheduleConfirm({
        kind: "freeze",
        mode: "at_time",
        minutesBeforeEnd: Math.min(300, effMin),
        scheduledFreezeAtIso: nextIso,
        clickedAtMs: nowMs,
      });
      return;
    }
    const parsedMin = Number(minutesInput);
    const maxMin = Math.min(300, Math.max(0, currentDurationMin - 1));
    const resolvedMin =
      minutesInput.trim() !== "" && Number.isFinite(parsedMin)
        ? Math.max(0, Math.min(maxMin, Math.round(parsedMin)))
        : contest.freezeMinutesBeforeEnd;
    setEditFreezeInput(String(resolvedMin));
    setPendingStatusChange(null);
    setConfirmDangerAction(null);
    setPendingScheduleConfirm({
      kind: "freeze",
      mode: "duration",
      minutesBeforeEnd: resolvedMin,
      scheduledFreezeAtIso: null,
      clickedAtMs: nowMs,
    });
  }

  function renderScheduleConfirmBanner(scope: "overview" | "settings") {
    if (!pendingScheduleConfirm) return null;
    if (scope === "overview" && pendingScheduleConfirm.kind === "details_form") return null;
    if (scope === "overview" && pendingScheduleConfirm.kind === "extend" && pendingScheduleConfirm.origin !== "overview") {
      return null;
    }
    if (scope === "settings" && (pendingScheduleConfirm.kind === "freeze" || pendingScheduleConfirm.kind === "delay_start")) {
      return null;
    }
    if (scope === "settings" && pendingScheduleConfirm.kind === "extend" && pendingScheduleConfirm.origin !== "settings") {
      return null;
    }

    const nowMs = pendingScheduleConfirm.clickedAtMs;
    const origDurMs = Math.max(15 * 60_000, contestEndsAtMs - contestStartsAtMs);

    let title = "";
    let nextStartsAtMs = contestStartsAtMs;
    let nextEndsAtMs = contestEndsAtMs;
    let nextFreezeMin = contest.freezeMinutesBeforeEnd;
    let nextScheduledFreezeAt: string | null = currentScheduledFreezeAtIso;
    let showKeepFrozenOption = false;
    let confirmLabel = "CONFIRM";

    if (pendingScheduleConfirm.kind === "freeze") {
      title =
        pendingScheduleConfirm.mode === "at_time"
          ? "CONFIRM AUTO-FREEZE START TIME?"
          : pendingScheduleConfirm.minutesBeforeEnd === 0
            ? "TURN OFF AUTOMATIC FREEZE?"
            : "CONFIRM SCOREBOARD FREEZE DURATION?";
      nextFreezeMin = pendingScheduleConfirm.minutesBeforeEnd;
      nextScheduledFreezeAt = pendingScheduleConfirm.scheduledFreezeAtIso;
      confirmLabel = "CONFIRM FREEZE";
    } else if (pendingScheduleConfirm.kind === "extend") {
      const d = pendingScheduleConfirm.deltaMin;
      title = d > 0 ? `EXTEND CONTEST BY +${d} MIN?` : `SHORTEN CONTEST BY ${d} MIN?`;
      nextEndsAtMs = contestEndsAtMs + d * 60_000;
      const unpinnedResolved = resolveNextFreezeSchedule({
        prevStartsAtMs: contestStartsAtMs,
        prevEndsAtMs: contestEndsAtMs,
        prevFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        prevScheduledFreezeAt: currentScheduledFreezeAtIso,
        prevIsEffectivelyFrozen: effectiveFrozen,
        nextStartsAtMs,
        nextEndsAtMs,
        preserveFreezeOnExtend: false,
      });
      const unpinnedImpact = evaluateFreezeChangeImpact({
        contestStatus: contest.status,
        isFrozenFlag: contest.isFrozen,
        isEffectivelyFrozen: effectiveFrozen,
        startsAtMs: contestStartsAtMs,
        endsAtMs: contestEndsAtMs,
        freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        scheduledFreezeAt: currentScheduledFreezeAtIso,
        nextStartsAtMs,
        nextEndsAtMs,
        nextFreezeMinutesBeforeEnd: unpinnedResolved.nextFreezeMinutesBeforeEnd,
        nextScheduledFreezeAt: unpinnedResolved.nextScheduledFreezeAt,
        nowMs,
      });
      showKeepFrozenOption =
        d > 0 && unpinnedImpact.willUnfreezeImmediately && !currentScheduledFreezeAtIso && currentFreezeStartsAtMs !== null;
      const resolved = resolveNextFreezeSchedule({
        prevStartsAtMs: contestStartsAtMs,
        prevEndsAtMs: contestEndsAtMs,
        prevFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        prevScheduledFreezeAt: currentScheduledFreezeAtIso,
        prevIsEffectivelyFrozen: effectiveFrozen,
        nextStartsAtMs,
        nextEndsAtMs,
        preserveFreezeOnExtend: showKeepFrozenOption && pendingScheduleConfirm.preserveFreeze,
      });
      nextScheduledFreezeAt = resolved.nextScheduledFreezeAt;
      nextFreezeMin = resolved.nextFreezeMinutesBeforeEnd;
      confirmLabel = d > 0 ? `CONFIRM +${d}m` : `CONFIRM ${d}m`;
    } else if (pendingScheduleConfirm.kind === "delay_start") {
      const d = pendingScheduleConfirm.deltaMin;
      title = `DELAY CONTEST START BY +${d} MIN?`;
      nextStartsAtMs = (d > 0 ? Math.max(contestStartsAtMs, nowMs) : contestStartsAtMs) + d * 60_000;
      nextEndsAtMs = nextStartsAtMs + origDurMs;
      const resolved = resolveNextFreezeSchedule({
        prevStartsAtMs: contestStartsAtMs,
        prevEndsAtMs: contestEndsAtMs,
        prevFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
        prevScheduledFreezeAt: currentScheduledFreezeAtIso,
        prevIsEffectivelyFrozen: effectiveFrozen,
        nextStartsAtMs,
        nextEndsAtMs,
      });
      nextScheduledFreezeAt = resolved.nextScheduledFreezeAt;
      nextFreezeMin = resolved.nextFreezeMinutesBeforeEnd;
      confirmLabel = `CONFIRM +${d}m DELAY`;
    } else {
      title = "CONFIRM SCHEDULE & FREEZE CHANGES?";
      nextStartsAtMs = pendingScheduleConfirm.nextStartsAtMs;
      nextEndsAtMs = pendingScheduleConfirm.nextEndsAtMs;
      nextFreezeMin = pendingScheduleConfirm.nextFreezeMin;
      nextScheduledFreezeAt = pendingScheduleConfirm.nextScheduledFreezeAt;
      confirmLabel = "CONFIRM & SAVE";
    }

    const impact = evaluateFreezeChangeImpact({
      contestStatus: contest.status,
      isFrozenFlag: contest.isFrozen,
      isEffectivelyFrozen: effectiveFrozen,
      startsAtMs: contestStartsAtMs,
      endsAtMs: contestEndsAtMs,
      freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
      scheduledFreezeAt: currentScheduledFreezeAtIso,
      nextStartsAtMs,
      nextEndsAtMs,
      nextFreezeMinutesBeforeEnd: nextFreezeMin,
      nextScheduledFreezeAt,
      nowMs,
    });

    const tone =
      impact.willUnfreezeImmediately
        ? "border-signal bg-signal/10"
        : impact.willFreezeImmediately || impact.outsideWindow
          ? "border-amber-600 bg-amber-500/15"
          : "border-sky-500 bg-sky-500/10";

    const executeConfirm = () => {
      const current = pendingScheduleConfirm;
      const closeOnSuccess = () => {
        setPendingScheduleConfirm(null);
        if (current.kind === "freeze") setFreezeEditorOpen(false);
      };
      if (current.kind === "freeze") {
        runAction(
          () =>
            updateIcpcContestSettingsAction(
              contest.slug,
              current.mode === "at_time"
                ? { scheduledFreezeAt: current.scheduledFreezeAtIso }
                : { freezeMinutesBeforeEnd: current.minutesBeforeEnd, scheduledFreezeAt: null },
            ),
          closeOnSuccess,
        );
      } else if (current.kind === "extend") {
        runAction(
          () =>
            updateIcpcContestSettingsAction(contest.slug, {
              extendMinutes: current.deltaMin,
              ...(current.preserveFreeze ? { preserveFreezeOnExtend: true } : {}),
            }),
          closeOnSuccess,
        );
      } else if (current.kind === "delay_start") {
        runAction(
          () =>
            updateIcpcContestSettingsAction(contest.slug, { shiftStartMinutes: current.deltaMin }),
          closeOnSuccess,
        );
      } else {
        runAction(
          () =>
            updateIcpcContestSettingsAction(contest.slug, {
              title: current.title,
              description: current.description,
              shortCode: current.shortCode,
              ...(current.startsAtIso !== undefined ? { startsAtIso: current.startsAtIso } : {}),
              ...(current.durationMinutes !== undefined ? { durationMinutes: current.durationMinutes } : {}),
              ...(current.freezeMinutesBeforeEnd !== undefined
                ? { freezeMinutesBeforeEnd: current.freezeMinutesBeforeEnd }
                : {}),
              ...(current.scheduledFreezeAt !== undefined ? { scheduledFreezeAt: current.scheduledFreezeAt } : {}),
            }),
          closeOnSuccess,
        );
      }
    };

    return (
      <div role="region" aria-label={title} className={`space-y-2.5 border-2 p-3.5 ${tone}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-48 flex-1 space-y-1">
            <p className="font-mono text-xs font-bold uppercase text-ink">{title}</p>
            {(nextStartsAtMs !== contestStartsAtMs || nextEndsAtMs !== contestEndsAtMs) && (
              <p className="font-mono text-xs text-ink/85">
                <span className="text-ink/60">Window:</span>{" "}
                <strong>
                  {formatClockTime(nextStartsAtMs)} → {formatClockTime(nextEndsAtMs)}
                </strong>{" "}
                ({Math.max(1, Math.round((nextEndsAtMs - nextStartsAtMs) / 60_000))}m total)
              </p>
            )}
            <p className="font-mono text-xs text-ink/85">
              <span className="text-ink/60">Scoreboard Freeze:</span>{" "}
              {describeFreezeSchedule(impact.currentMode, impact.currentFreezeStartsAtMs, impact.currentFreezeDurationMin)}
              {" → "}
              <strong>
                {describeFreezeSchedule(impact.nextMode, impact.nextFreezeStartsAtMs, impact.nextFreezeDurationMin)}
              </strong>
            </p>
            {impact.willFreezeImmediately && (
              <p className="font-term text-sm font-semibold text-amber-950 dark:text-amber-200">
                ❄ Freeze start time has already passed — confirming will freeze the public scoreboard immediately.
              </p>
            )}
            {impact.willUnfreezeImmediately && (
              <p className="font-term text-sm font-semibold text-rose-800 dark:text-rose-200">
                ⚠ Scoreboard is currently frozen — confirming will UNFREEZE it
                {impact.nextFreezeStartsAtMs !== null ? ` until ${formatClockTime(impact.nextFreezeStartsAtMs)}` : ""} and expose recent verdicts!
              </p>
            )}
            {impact.outsideWindow === "before_start" && (
              <p className="font-term text-sm font-semibold text-amber-950 dark:text-amber-200">
                ⚠ Freeze time is at or before contest start — the scoreboard will stay frozen for the entire contest.
              </p>
            )}
            {impact.outsideWindow === "after_end" && (
              <p className="font-term text-sm font-semibold text-amber-950 dark:text-amber-200">
                ⚠ Freeze time is at or after contest end — auto-freeze will not trigger before the contest ends.
              </p>
            )}
            {showKeepFrozenOption && pendingScheduleConfirm.kind === "extend" && currentFreezeStartsAtMs !== null && (
              <label className="mt-1 inline-flex cursor-pointer items-center gap-2 border border-line/40 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink">
                <input
                  type="checkbox"
                  checked={pendingScheduleConfirm.preserveFreeze}
                  onChange={(e) =>
                    setPendingScheduleConfirm((prev) =>
                      prev && prev.kind === "extend" ? { ...prev, preserveFreeze: e.target.checked } : prev,
                    )
                  }
                />
                <span>
                  Keep scoreboard frozen from <strong>{formatClockTime(currentFreezeStartsAtMs)}</strong> (prevents leaking verdicts)
                </span>
              </label>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => setPendingScheduleConfirm(null)}
              className="btn btn-ghost text-xs"
            >
              CANCEL
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={executeConfirm}
              className={`border-2 border-line px-3 py-1.5 font-mono text-xs font-bold uppercase text-white hover:brightness-110 disabled:opacity-50 ${
                impact.willUnfreezeImmediately ? "bg-signal" : "bg-acm"
              }`}
            >
              {pending ? "SAVING…" : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }

  function triggerPrimaryLifecycleCta() {
    const nowMs = Date.now() + clockOffsetRef.current;
    if (contest.status === "draft" || contest.status === "scheduled") {
      jumpToStudioSection("overview", "studio-live-controls");
      if (flowReport.launchBlockers.length > 0 || flowReport.launchWarnings.length > 0) {
        setPendingStatusChange(null);
        setLaunchGateOpen(true);
      } else {
        setLaunchGateOpen(false);
        setPendingStatusChange({ target: "running", clickedAtMs: nowMs });
      }
      return;
    }
    if (contest.status === "running" && !effectiveFrozen) {
      setConfirmDangerAction("header_freeze");
      return;
    }
    if (contest.status === "running" && effectiveFrozen) {
      jumpToStudioSection("overview", "studio-live-controls");
      setLaunchGateOpen(false);
      setPendingStatusChange({ target: "ended", clickedAtMs: nowMs });
      return;
    }
    const resolverHref = `/icpc/${encodeURIComponent(contest.slug)}/resolver`;
    if (contest.status === "ended" && effectiveFrozen) {
      setConfirmDangerAction("header_unfreeze_resolver");
      return;
    }
    if (contest.status === "ended") {
      window.open(resolverHref, "_blank", "noopener,noreferrer");
    }
  }

  function executeHeaderUnfreezeResolver() {
    setConfirmDangerAction(null);
    const resolverHref = `/icpc/${encodeURIComponent(contest.slug)}/resolver`;
    start(async () => {
      try {
        const res = await updateIcpcContestSettingsAction(contest.slug, { isFrozen: false });
        notify(res, res.ok ? { href: resolverHref, hrefLabel: "OPEN RESOLVER ↗" } : undefined);
        if (res.ok) {
          router.refresh();
          window.open(resolverHref, "_blank", "noopener,noreferrer");
        }
      } catch (err) {
        notify({ ok: false, error: err instanceof Error ? err.message : "Could not unfreeze scoreboard." });
      }
    });
  }

  const showFlowPreLaunch = flowReport.stage === "setup" || flowReport.stage === "scheduled";
  const flowHref = `/icpc/${encodeURIComponent(contest.slug)}/admin/flow`;
  const uniqueStaffCount = new Set(studioStaff.map((s) => s.userId)).size;
  const infraHealth = computeInfraHealthSummary({
    contestStatus: contest.status,
    judgeBackend: nativeEngine?.judgeBackend ?? contest.judgeBackend,
    nativeEngineLoaded: nativeEngine !== null,
    workerFleet: workerFleet
      ? {
          onlineCount: workerFleet.onlineCount,
          totalCount: workerFleet.workers.length,
          queuedCount:
            workerFleet.queue.p0 +
            workerFleet.queue.p1 +
            workerFleet.queue.p2 +
            workerFleet.queue.p3,
        }
      : null,
    domjudge: {
      configured: domjudge.configured,
      ok: liveTelemetry ? liveTelemetry.domjudge.ok : domjudge.ok,
      activeJudgehosts: liveTelemetry?.domjudge.activeJudgehosts ?? domjudge.activeJudgehosts,
      totalJudgehosts: liveTelemetry?.domjudge.totalJudgehosts ?? domjudge.totalJudgehosts,
      pendingSubmissions: liveTelemetry?.domjudge.pendingSubmissions ?? domjudge.pendingSubmissions,
      pressure: liveTelemetry?.domjudge.pressure ?? domjudge.pressure,
    },
  });

  const quickJumpItems = useMemo(
    () =>
      buildQuickJumpItems({
        slug: contest.slug,
        shortCode: contest.shortCode,
        contestStatus: contest.status,
        effectiveFrozen,
        judgeBackend: infraHealth.backend,
        canGlobalManage,
        canOpenDomjudge,
        showLabTools: contextVis.showLabTools,
        contestModeSessionId: contest.contestModeSession?.id ?? null,
        isNonProd,
      }),
    [
      contest.slug,
      contest.shortCode,
      contest.status,
      contest.contestModeSession?.id,
      effectiveFrozen,
      infraHealth.backend,
      canGlobalManage,
      canOpenDomjudge,
      contextVis.showLabTools,
      isNonProd,
    ],
  );

  const availableStationIds = useMemo(
    () =>
      getAvailableStudioStationIds({
        contestModeSessionId: contest.contestModeSession?.id ?? null,
        canOpenDomjudge,
        judgeBackend: infraHealth.backend,
        isNonProd,
      }),
    [contest.contestModeSession?.id, canOpenDomjudge, infraHealth.backend, isNonProd],
  );

  function handleToggleLabTools() {
    const next = !contextVis.showLabTools;
    const defaultVal = !contextVis.isSoloOnlineDefault;
    workspace.setShowLabToolsOverride(next === defaultVal ? null : next);
    if (!next && tab === "teams" && teamsView === "checkin") {
      selectTeamsSub("roster");
    }
  }

  function handleQuickJumpSelect(item: QuickJumpItem) {
    const target = item.target;
    if (target.kind === "tab") {
      if (target.tab === "infra") {
        jumpToStudioSection("infra", target.anchorId, target.sub as InfraSubTab | undefined);
      } else {
        jumpToStudioSection(target.tab, target.anchorId, undefined, target.sub);
      }
      return;
    }
    if (target.kind === "link") {
      if (target.external) {
        window.open(target.href, "_blank", "noopener,noreferrer");
      } else {
        router.push(target.href);
      }
      return;
    }
    switch (target.actionId) {
      case "customize":
        setCustomizeOpen(true);
        break;
      case "walk_in":
        selectTab("teams");
        setWalkInOpen(true);
        break;
      case "freeze_or_lifecycle":
        triggerPrimaryLifecycleCta();
        break;
      case "health_check":
        setReadinessOpen(true);
        break;
      case "toggle_lab_tools":
        handleToggleLabTools();
        break;
    }
  }

  return (
    <div data-wide-workspace="true" className="space-y-4 pb-8">
      {/* Slim Command Bar */}
      <StudioHeader
        contest={contest}
        effectiveFrozen={effectiveFrozen}
        flowHref={flowHref}
        flowReport={flowReport}
        showFlowPreLaunch={showFlowPreLaunch}
        systemToolsOpen={systemToolsOpen}
        onToggleSystemTools={() => setSystemToolsOpen((v) => !v)}
        workspacePresetLabel={
          workspace.prefs.preset === "simple" ? undefined : STUDIO_PRESET_MAP[workspace.prefs.preset].shortLabel
        }
        onOpenCustomize={() => setCustomizeOpen(true)}
        onOpenQuickJump={() => setQuickJumpOpen(true)}
        infraTone={infraHealth.tone}
        lockdownOn={lockdownOn}
        pending={pending}
        confirmDangerAction={confirmDangerAction}
        onSetConfirmDangerAction={setConfirmDangerAction}
        onConfirmFreezeNow={() => {
          setConfirmDangerAction(null);
          runAction(() => updateIcpcContestSettingsAction(contest.slug, { isFrozen: true }));
        }}
        onConfirmUnfreezeResolver={executeHeaderUnfreezeResolver}
        onTriggerPrimaryLifecycleCta={triggerPrimaryLifecycleCta}
      />

      {/* Contextual Return Bar when jumping in from /admin/flow */}
      {showBackToFlow && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-acm/70 bg-acm/10 px-4 py-2 font-mono text-xs">
          <span className="text-ink">
            <strong>🧭 Opened from Contest Flow</strong> — finish your update below, then jump right back to your checklist.
          </span>
          <div className="flex items-center gap-2">
            <Link
              href={flowHref}
              className="border-2 border-line bg-acm px-2.5 py-1 font-bold uppercase text-white hover:opacity-90"
            >
              ← Back to Contest Flow
            </Link>
            <button
              type="button"
              onClick={dismissBackToFlow}
              aria-label="Dismiss Contest Flow return banner"
              className="border border-line/40 bg-surface px-2 py-1 text-ink/75 hover:border-line hover:text-ink"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Urgent-Only Alerts + Collapsible System & Safeguards Panel */}
      <AdminLiveBar
        toolsOpen={systemToolsOpen}
        judgeBackend={infraHealth.backend}
        infraTone={infraHealth.tone}
        workerOnlineCount={infraHealth.onlineWorkers}
        workerTotalCount={infraHealth.totalWorkers}
        onToolsOpenChange={setSystemToolsOpen}
        onOpenSafeguards={() => selectTab("infra", "safeguards")}
        slug={contest.slug}
        contestStatus={contest.status}
        initialBalloonUnclaimed={balloonSummary.unclaimed}
        initialActiveJudgehosts={domjudge.activeJudgehosts}
        initialTotalJudgehosts={domjudge.totalJudgehosts}
        initialPendingSubmissions={domjudge.pendingSubmissions}
        initialPendingJudgeRequests={initialJudgeRequests.pending}
        decidedJudgeRequestIds={decidedJudgeReqIds}
        canGrantDomjudge={canGrantDomjudge}
        pushPublicKey={pushPublicKey}
        initialContestLockdown={lockdownOn}
        canGlobalManage={canGlobalManage}
        initialProdDeployPaused={prodDeployPaused}
        canPauseProdDeploys={canPauseProdDeploys}
        onTelemetry={setLiveTelemetry}
        onPollStoreChange={setLivePollStore}
        onJudgeRequestDecided={handleJudgeRequestDecided}
      />

      {/* Initial SSR Resource & Judgehost Pressure Banner (only for DOMjudge/Shadow contests; superseded once liveTelemetry arrives) */}
      {!liveTelemetry && !infraHealth.isPureNative && domjudge.configured && domjudge.pressure !== "ok" && (
        <div
          role="alert"
          className={`border-2 px-4 py-3 font-term text-base ${
            domjudge.pressure === "critical"
              ? "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
              : "border-amber bg-amber/15 text-ink"
          }`}
        >
          <p className="font-mono text-xs font-bold uppercase">
            {domjudge.pressure === "critical" ? "⚠ JUDGE RESOURCES CRITICAL" : "⚠ JUDGING QUEUE TIGHT"}
          </p>
          <p className="mt-0.5">
            {!domjudge.ok
              ? "DOMjudge API is currently unreachable — retry shortly or contact the technical team."
              : domjudge.telemetryError
                ? "DOMjudge queue or judgehost telemetry timed out — the judge server may be under heavy load. Refresh to recheck."
                : domjudge.activeJudgehosts === 0
                  ? "0 active judgehosts are polling DOMjudge — submissions will remain PENDING until a judgehost comes online."
                  : `${domjudge.pendingSubmissions} submission(s) waiting (oldest ${domjudge.oldestPendingSec}s). Consider attaching a burst committee laptop (burst-laptop.sh) or temporary cloud judgehost.`}
          </p>
        </div>
      )}

      {liveHealth && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border px-3 py-2 font-mono text-xs ${
            liveHealth.status === "ok"
              ? "border-acm/60 bg-acm/10 text-acm-dark"
              : liveHealth.status === "degraded"
                ? "border-amber bg-amber/15 text-ink"
                : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>🩺 {liveHealth.summary}</span>
          <button
            type="button"
            onClick={() => setLiveHealth(null)}
            className="underline opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Floating toast notification (fixed so errors/feedback are always visible regardless of scroll) */}
      {flash && (
        <div
          role={flash.kind === "err" ? "alert" : "status"}
          aria-live={flash.kind === "err" ? "assertive" : "polite"}
          className={`fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-4 z-50 border-[3px] border-line px-4 py-3.5 shadow-pixel sm:left-auto sm:max-w-xl md:bottom-4 ${
            flash.kind === "ok"
              ? "bg-emerald-700 text-white"
              : "bg-signal text-white"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-1.5 py-0.5 font-pixel text-[9px] uppercase bg-black/25 text-white">
                  {flash.kind === "ok" ? "DONE" : "ERROR"}
                </span>
                <p className="font-term text-lg leading-snug font-semibold break-words">
                  {flash.text}
                </p>
              </div>
              {((flash.goToSettings && tab !== "settings") || flash.href) && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {flash.goToSettings && tab !== "settings" && (
                    <button
                      type="button"
                      onClick={() => {
                        selectTab("settings");
                        setFlash(null);
                      }}
                      className="border-2 border-line bg-console px-2.5 py-1 font-mono text-xs font-bold uppercase text-paper hover:bg-amber hover:text-console"
                    >
                      OPEN SETTINGS →
                    </button>
                  )}
                  {flash.href && (
                    <a
                      href={flash.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="border-2 border-line bg-console px-2.5 py-1 font-mono text-xs font-bold uppercase text-paper hover:bg-amber hover:text-console"
                    >
                      {flash.hrefLabel ?? "OPEN ↗"}
                    </a>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFlash(null)}
              aria-label="Dismiss notification"
              className={`shrink-0 border border-current/40 px-2 py-0.5 font-mono text-xs font-bold ${
                flash.kind === "ok"
                  ? "hover:bg-black/10"
                  : "hover:bg-black/20"
              }`}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* 2-Column Spacious Workspace: Sticky Left Sidebar + Wide Content Canvas */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <StudioSidebar
          slug={contest.slug}
          shortCode={contest.shortCode}
          contestStatus={contest.status}
          judgeBackend={effectiveJudgeBackend}
          activeTab={tab}
          onSelectTab={(next) => selectTab(next)}
          flowReport={flowReport}
          problemsCount={problems.length}
          unsyncedProblemsCount={unsyncedProblemsCount}
          problemsReady={problemsStageReady}
          teamsCount={teams.length}
          unsyncedTeamsCount={unsyncedTeamsCount}
          teamsReady={teamsStageReady}
          staffCount={uniqueStaffCount}
          pendingJudgeRequestsCount={syncedPendingJudgeRequests.length}
          liveTelemetry={liveTelemetry}
          initialBalloonUnclaimed={balloonSummary.unclaimed}
          contestModeSessionId={contest.contestModeSession?.id ?? null}
          canOpenDomjudge={canOpenDomjudge}
          workerOnlineCount={infraHealth.onlineWorkers}
          workerTotalCount={infraHealth.totalWorkers}
          infraAlertTone={infraHealth.tone}
          contestDayModeActive={contestDayMode.enabled}
          isNonProd={isNonProd}
          workspacePrefs={workspace.prefs}
          showLabTools={contextVis.showLabTools}
          isSoloOnlineDefault={contextVis.isSoloOnlineDefault}
          onToggleLabTools={handleToggleLabTools}
        />

        <div className="min-w-0 flex-1 space-y-6">
      {/* TAB: INFRASTRUCTURE & JUDGING (code-split sub-tabs) */}
      {tab === "infra" && (
        <InfraTab
          subTab={infraSub}
          onSelectSubTab={selectInfraSub}
          contest={contest}
          baseUrl={baseUrl}
          effectiveNowMs={effectiveNowMs}
          canGlobalManage={canGlobalManage}
          canManageJudgePolicy={canManageJudgePolicy}
          canPauseProdDeploys={canPauseProdDeploys}
          nativeEngine={nativeEngine}
          workerFleet={workerFleet}
          casPrewarmStatus={casPrewarmStatus}
          nativeOpsProblems={nativeOpsProblems}
          testcasePreviews={testcasePreviews}
          shadowDiff={shadowDiff}
          clusterTopology={clusterTopology}
          contestDayMode={contestDayMode}
          initialDayModeSchedule={initialDayModeSchedule}
          initialScalingSettings={initialScalingSettings}
          prodDeployPaused={prodDeployPaused}
          lockdownOn={lockdownOn}
          protectionMode={protectionMode}
          onDayModeChange={setContestDayMode}
          onLockdownChange={setLockdownOn}
          onProdDeployPausedChange={setProdDeployPaused}
          onProtectionModeChange={setProtectionMode}
          domjudge={domjudge}
          domjudgeOpsOpen={domjudgeOpsOpen}
          onToggleDomjudgeOps={() => setDomjudgeOpsOpen((v) => !v)}
          infraLoaded={Boolean(lazySections.loaded.infra)}
          infraLoading={Boolean(lazySections.loading.infra)}
          infraError={lazySections.errors.infra ?? null}
          onRetryInfra={() => void ensureSection("infra", { force: true })}
          domjudgeLoading={Boolean(lazySections.loading.domjudge)}
          domjudgeError={lazySections.errors.domjudge ?? null}
          onRetryDomjudge={() => void ensureSection("domjudge", { force: true })}
          liveTelemetry={liveTelemetry}
          pending={pending}
          confirmDangerAction={confirmDangerAction}
          onSetConfirmDangerAction={setConfirmDangerAction}
          onRunAction={runAction}
          onNotify={notify}
          onJumpToStudioSection={jumpToStudioSection}
        />
      )}

      {/* TAB: ROLES, POLICY ENGINE ACCESS & NOTIFICATIONS */}
      {tab === "roles" && (
        <RolesAndNotificationsPanel
          contestSlug={contest.slug}
          contestTitle={contest.title}
          contestShortCode={contest.shortCode}
          baseUrl={baseUrl}
          serverNowMs={effectiveNowMs}
          labs={Array.from(
            new Set(teams.map((t) => t.lab?.trim()).filter((x): x is string => Boolean(x))),
          ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))}
          initialRunnerInvite={runnerInvite}
          runnerShareRef={runnerShareRef}
          onRunnerInviteChange={(next, nextNowMs, nextRef) => {
            setRunnerInvite(next);
            if (typeof nextNowMs === "number") setRunnerServerNowMs(nextNowMs);
            if (nextRef !== undefined) setRunnerShareRef(nextRef);
          }}
          isFrozen={Boolean(contest.isFrozen || contest.isEffectivelyFrozen)}
          initialJudgeInvite={judgeInvite}
          onJudgeInviteChange={setJudgeInvite}
          initialJudgeRequests={{
            pending: syncedPendingJudgeRequests,
            activeLabPasses,
            activeDomjudgeGrants,
          }}
          livePendingJudgeRequests={syncedPendingJudgeRequests}
          onJudgeRequestDecided={handleJudgeRequestDecided}
          onJudgePassRevoked={handleJudgePassRevoked}
          onAllLabPassesRevoked={handleAllLabPassesRevoked}
          onJudgeStaffRemoved={handleJudgeStaffRemoved}
          pastJudgeContests={pastJudgeContests}
          canGrantDomjudge={canGrantDomjudge}
          teamCount={teams.length}
          contestantMemberCount={teams.reduce((sum, t) => sum + t.members.length, 0)}
          showSubmissionDetails={contest.showSubmissionDetails}
          initialStaff={studioStaffWithPush}
          onStaffChange={setStudioStaff}
          initialRolePolicy={initialRolePolicy}
          globalPolicyRoles={globalPolicyRoles}
          canManagePolicy={canManageJudgePolicy}
          rolesLoading={Boolean(lazySections.loading.roles)}
          rolesLoaded={Boolean(lazySections.loaded.roles)}
          rolesError={lazySections.errors.roles ?? null}
          onRetryRoles={() => void ensureSection("roles", { force: true })}
          onOpenTeamsTab={() => selectTab("teams")}
        />
      )}

      {/* TAB 1: OVERVIEW & LIVE OPS */}
      {tab === "overview" && (() => {
        const confirmPromptFor = (target: StudioContest["status"], nowMs: number): { title: string; body: string; tone: string } | null => {
          if (target === "running") {
            const early = nowMs < contestStartsAtMs;
            const afterEnd = nowMs >= contestEndsAtMs;
            const origDurMs = Math.max(15 * 60_000, contestEndsAtMs - contestStartsAtMs);
            const nextEndMs = early || afterEnd ? nowMs + origDurMs : contestEndsAtMs;
            const nextFreeze = resolveScheduledFreezeStartMs(
              nextEndMs,
              contest.freezeMinutesBeforeEnd,
              currentScheduledFreezeAtIso,
            );
            const freezeSummary =
              nextFreeze.freezeStartsAtMs !== null
                ? ` Scoreboard auto-freeze: ${describeFreezeSchedule(
                    nextFreeze.freezeMode,
                    nextFreeze.freezeStartsAtMs,
                    computeEffectiveFreezeMinutes(nextEndMs, nextFreeze.freezeStartsAtMs),
                  )}.`
                : " Scoreboard auto-freeze is OFF.";
            return {
              title: early ? "START CONTEST EARLY?" : afterEnd ? "RESTART CONTEST NOW?" : "SET CONTEST TO RUNNING?",
              body:
                (early
                  ? `Scheduled start is in ${formatHubCountdown(contestStartsAtMs - nowMs)}. Confirming will shift Start Time to NOW (preserving duration), unlock problem statements for all teams, and activate Contest Priority Mode${!isPureNative && contest.domjudgeContestId ? " (and sync DOMjudge)" : ""}.`
                  : afterEnd
                    ? `The scheduled window has already passed. Confirming will shift Start Time to NOW (preserving duration) and unlock submissions${!isPureNative && contest.domjudgeContestId ? " (and sync DOMjudge)" : ""}.`
                    : "This unlocks problem statements for all registered teams and activates Contest Priority Mode.") +
                freezeSummary,
              tone: "border-phosphor bg-phosphor/15",
            };
          }
          if (target === "ended") {
            const early = nowMs < contestEndsAtMs && nowMs > contestStartsAtMs;
            const freezeNote = effectiveFrozen
              ? " Scoreboard stays frozen until you approve unfreezing."
              : currentFreezeStartsAtMs !== null
                ? ` Auto-freeze was set for ${describeFreezeSchedule(
                    currentFreezeResolved.freezeMode,
                    currentFreezeStartsAtMs,
                    currentFreezeDurationMin,
                  )}.`
                : "";
            return {
              title: early ? "END CONTEST EARLY?" : "MARK CONTEST AS ENDED?",
              body:
                (early
                  ? "This will immediately close submissions, lift strict IDE lockdown, and set End Time to NOW."
                  : "This will close submissions and lift strict IDE lockdown.") + freezeNote,
              tone: "border-amber bg-amber/15",
            };
          }
          if (target === "archived") {
            return {
              title: "ARCHIVE THIS CONTEST?",
              body: "Archived contests freeze official standings and close contest submissions unless Post-Contest Upsolving is enabled.",
              tone: "border-line bg-surface",
            };
          }
          if (target === "scheduled") {
            const fromRunning = contest.status === "running";
            return {
              title: fromRunning ? "STOP RUNNING CONTEST & RE-SCHEDULE?" : "SET CONTEST TO SCHEDULED?",
              body: fromRunning
                ? `This contest is currently RUNNING. Moving it back to Scheduled will immediately stop live submissions and hide problem statements until ${contest.startsAtLabel}.`
                : `Schedule this contest for ${contest.startsAtLabel} → ${contest.endsAtLabel}? It will appear in the public listing and start automatically at the scheduled time.`,
              tone: fromRunning ? "border-signal bg-signal/10" : "border-sky-500 bg-sky-500/15",
            };
          }
          if (target === "draft") {
            const wasActive = contest.status === "running" || contest.status === "scheduled";
            return {
              title: "REVERT CONTEST TO DRAFT?",
              body: wasActive
                ? "Teams will immediately lose access to problem statements and the contest will be hidden from the public listing."
                : "This will hide the contest, official scoreboard, and upsolving from public listings until re-opened.",
              tone: "border-signal bg-signal/10",
            };
          }
          return null;
        };

        const activeConfirm = pendingStatusChange
          ? confirmPromptFor(pendingStatusChange.target, pendingStatusChange.clickedAtMs)
          : null;

        return (
          <div className={workspace.prefs.compactDensity ? "space-y-3" : "space-y-5"}>
            {/* Hero Live Status & Clock Control Center */}
            <section id="studio-live-controls" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5 shadow-pixel">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-pixel text-sm text-title">LIVE CONTEST CONTROL CENTER</h2>
                    <span className={`border px-2 py-0.5 font-mono text-xs font-bold uppercase ${STATUS_BADGE_STYLE[contest.status]}`}>
                      {contest.status}
                    </span>
                    <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs text-ink/75">
                      {contest.idePolicy === "strict_ide" ? "STRICT IDE" : "OPEN IDE"} · {contest.submissionCooldownSec}s COOLDOWN
                    </span>
                    {contest.status !== "archived" && contest.status !== "ended" && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-haspopup="dialog"
                        onClick={() => setReadinessOpen(true)}
                      >
                        🩺 Check Readiness
                      </Button>
                    )}
                    {contest.status === "ended" && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        aria-haspopup="dialog"
                        onClick={() => setWrapUpOpen(true)}
                      >
                        🏁 Wrap Up Contest
                      </Button>
                    )}
                  </div>
                  <p className="font-term text-base text-ink/70">
                    Status syncs automatically with your schedule ({contest.startsAtLabel} → {contest.endsAtLabel}).
                    {" "}Freeze:{" "}
                    <strong className="text-ink">
                      {describeFreezeSchedule(
                        currentFreezeResolved.freezeMode,
                        currentFreezeStartsAtMs,
                        currentFreezeDurationMin,
                      )}
                    </strong>
                    .
                  </p>
                </div>

                {/* Isolated Live Clock Readout (only ticks on scheduled/running) */}
                <StudioLiveClock
                  status={contest.status}
                  startsAtIso={contest.startsAtIso}
                  endsAtIso={contest.endsAtIso}
                  freezeStartsAtIso={
                    liveTelemetry?.contest.freezeStartsAtIso ??
                    contest.freezeStartsAtIso ??
                    (currentFreezeStartsAtMs !== null ? new Date(currentFreezeStartsAtMs).toISOString() : null)
                  }
                  serverNowMs={serverNowMs}
                  onBoundaryCrossed={() => router.refresh()}
                />
              </div>

              {/* Color-Coded Status Switcher + Scoreboard Freeze Control Side-by-Side */}
              <div className="space-y-3 border-t border-line/25 pt-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <p className="font-mono text-xs font-bold uppercase text-ink/70">Contest Status</p>
                    <div className="flex flex-wrap gap-2">
                      {(["draft", "scheduled", "running", "ended", "archived"] as const).map((s) => {
                        const isCurrent = contest.status === s;
                        return (
                          <button
                            key={s}
                            type="button"
                            disabled={pending || isCurrent}
                            onClick={() => {
                              const nowMs = Date.now() + clockOffsetRef.current;
                              setPendingScheduleConfirm(null);
                              if (s === "scheduled" && nowMs >= contestStartsAtMs) {
                                setPendingStatusChange(null);
                                setLaunchGateOpen(false);
                                setFlash({
                                  kind: "err",
                                  text: "Start time is already in the past — set a future Start Time in Settings first to schedule.",
                                  goToSettings: true,
                                });
                                return;
                              }
                              if (
                                s === "running" &&
                                contest.status !== "running" &&
                                (flowReport.launchBlockers.length > 0 || flowReport.launchWarnings.length > 0)
                              ) {
                                setPendingStatusChange(null);
                                setLaunchGateOpen(true);
                                return;
                              }
                              setLaunchGateOpen(false);
                              const prompt = confirmPromptFor(s, nowMs);
                              if (prompt) {
                                setPendingStatusChange({ target: s, clickedAtMs: nowMs });
                              } else {
                                setPendingStatusChange(null);
                                runAction(() => updateIcpcContestSettingsAction(contest.slug, { status: s }));
                              }
                            }}
                            className={`border-2 px-3.5 py-1.5 font-mono text-xs uppercase transition-colors ${
                              isCurrent ? STATUS_BTN_ACTIVE[s] : STATUS_BTN_INACTIVE[s]
                            } disabled:cursor-default`}
                          >
                            {isCurrent ? `● ${s}` : s}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scoreboard Freeze Schedule & Live Toggle (next to Contest Status) */}
                  <div className="space-y-1.5">
                    <p className="font-mono text-xs font-bold uppercase text-ink/70">Scoreboard Freeze</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={pending}
                        aria-expanded={freezeEditorOpen}
                        onClick={() => setFreezeEditorOpen((v) => !v)}
                        title="Edit automatic freeze duration or set a specific freeze start time"
                        className={`inline-flex items-center gap-1.5 border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
                          freezeEditorOpen
                            ? "border-line bg-acm text-white"
                            : currentFreezeResolved.freezeMode !== "off"
                              ? "border-sky-500/70 bg-sky-500/10 text-ink hover:border-sky-500"
                              : "border-line/50 bg-surface text-ink/80 hover:border-line"
                        }`}
                      >
                        <span>⏱</span>
                        <span>
                          {currentFreezeResolved.freezeMode === "off"
                            ? "Auto-Freeze: Off"
                            : currentFreezeResolved.freezeMode === "at_time" && currentFreezeStartsAtMs !== null
                              ? `At ${formatClockTime(currentFreezeStartsAtMs)} (${currentFreezeDurationMin}m)`
                              : `Last ${currentFreezeDurationMin}m${currentFreezeStartsAtMs !== null ? ` · ${formatClockTime(currentFreezeStartsAtMs)}` : ""}`}
                        </span>
                        <span className="text-[10px] opacity-80">{freezeEditorOpen ? "▴" : "▾"}</span>
                      </button>

                      {confirmDangerAction === "overview_freeze_toggle" ? (
                        <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-sky-500 bg-sky-500/20 px-2.5 py-1 font-mono text-xs">
                          <span className="font-bold text-sky-950 dark:text-sky-100">
                            {effectiveFrozen ? "Unfreeze public scoreboard?" : "Freeze public scoreboard now?"}
                          </span>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                              setConfirmDangerAction(null);
                              runAction(() => updateIcpcContestSettingsAction(contest.slug, { isFrozen: !effectiveFrozen }));
                            }}
                            className={`border border-line px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50 ${
                              effectiveFrozen ? "bg-signal" : "bg-acm"
                            }`}
                          >
                            CONFIRM
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDangerAction(null)}
                            className="border border-line/40 bg-surface px-2 py-0.5 text-ink hover:border-line"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            setPendingScheduleConfirm(null);
                            setConfirmDangerAction("overview_freeze_toggle");
                          }}
                          className={`border-2 px-3 py-1.5 font-mono text-xs font-bold uppercase ${
                            effectiveFrozen
                              ? "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100"
                              : "border-line/50 bg-surface text-ink hover:border-line"
                          }`}
                        >
                          {effectiveFrozen ? "❄ UNFREEZE BOARD" : "❄ FREEZE NOW"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline Freeze Duration / Specific-Time Editor */}
                {freezeEditorOpen && (
                  <div className="border-2 border-sky-500/60 bg-surface p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex border-2 border-line bg-panel" role="group" aria-label="Auto-freeze mode">
                        <button
                          type="button"
                          aria-pressed={editFreezeMode === "duration"}
                          onClick={() => setEditFreezeMode("duration")}
                          className={`px-3 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                            editFreezeMode === "duration" ? "bg-acm text-white" : "text-ink/75 hover:bg-surface"
                          }`}
                        >
                          Duration Before End
                        </button>
                        <button
                          type="button"
                          aria-pressed={editFreezeMode === "at_time"}
                          onClick={() => setEditFreezeMode("at_time")}
                          className={`border-l-2 border-line px-3 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                            editFreezeMode === "at_time" ? "bg-acm text-white" : "text-ink/75 hover:bg-surface"
                          }`}
                        >
                          Specific Time
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFreezeEditorOpen(false)}
                        className="font-mono text-xs text-ink/70 hover:text-ink"
                      >
                        ✕ Close
                      </button>
                    </div>

                    {editFreezeMode === "duration" ? (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="flex items-center gap-2 font-mono text-xs text-ink">
                          <span className="text-ink/75">Freeze last</span>
                          <input
                            type="number"
                            min={0}
                            max={Math.min(300, Math.max(0, currentDurationMin - 1))}
                            step={5}
                            value={editFreezeInput}
                            onChange={(e) => setEditFreezeInput(e.target.value)}
                            aria-label="Freeze duration in minutes before end"
                            className="w-20 border-2 border-line bg-panel px-2 py-1 font-mono text-xs font-bold text-ink"
                          />
                          <span className="text-ink/75">min before end</span>
                        </label>
                        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Freeze duration presets">
                          {([0, 30, 60, 90] as const)
                            .filter((m) => m === 0 || m < currentDurationMin)
                            .map((preset) => {
                              const isSelected = editFreezeInput.trim() !== "" && Number(editFreezeInput) === preset;
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => setEditFreezeInput(String(preset))}
                                  className={`border px-2 py-1 font-mono text-[11px] font-bold ${
                                    isSelected
                                      ? "border-line bg-acm text-white"
                                      : "border-line/40 bg-panel text-ink/80 hover:border-line"
                                  }`}
                                >
                                  {preset === 0 ? "Off" : `${preset}m`}
                                </button>
                              );
                            })}
                        </div>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => openFreezeConfirmation("duration", editFreezeInput, editFreezeAtLocal, Date.now() + clockOffsetRef.current)}
                          className="sm:ml-auto border-2 border-line bg-acm px-3 py-1 font-mono text-xs font-bold uppercase text-white hover:brightness-110 disabled:opacity-50"
                        >
                          Review &amp; Apply
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink">
                          <span className="text-ink/75">Freeze automatically at</span>
                          <input
                            type="datetime-local"
                            value={editFreezeAtLocal}
                            onChange={(e) => setEditFreezeAtLocal(e.target.value)}
                            aria-label="Specific auto-freeze date and time"
                            className="border-2 border-line bg-panel px-2.5 py-1 font-mono text-xs text-ink"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => openFreezeConfirmation("at_time", editFreezeInput, editFreezeAtLocal, Date.now() + clockOffsetRef.current)}
                          className="sm:ml-auto border-2 border-line bg-acm px-3 py-1 font-mono text-xs font-bold uppercase text-white hover:brightness-110 disabled:opacity-50"
                        >
                          Review &amp; Apply
                        </button>
                      </div>
                    )}
                    <p className="font-term text-sm text-ink/70">
                      {editFreezeMode === "duration"
                        ? "Starts automatically when the configured duration remains before contest end. Extending the contest shifts freeze later unless you lock it."
                        : "Starts automatically at the exact time chosen above, even if the contest end time is extended later."}
                    </p>
                  </div>
                )}

                {/* Quick Live Clock Controls: Delay Start + Extend + Walk-in */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(contest.status === "draft" || contest.status === "scheduled") && (
                    <div className="inline-flex items-center gap-1 border-2 border-line/40 bg-surface px-2 py-1">
                      <span className="font-mono text-[10px] uppercase text-ink/75 pr-1">Delay Start:</span>
                      {([15, 30] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          disabled={pending}
                          onClick={() => openDelayStartConfirmation(delta, Date.now() + clockOffsetRef.current)}
                          title={`Preview shifting start and end times forward by +${delta} min (shows freeze impact before applying)`}
                          className="border border-line/40 bg-panel px-2.5 py-1.5 font-mono text-[11px] font-bold hover:border-line"
                        >
                          +{delta}m
                        </button>
                      ))}
                    </div>
                  )}
                  {(contest.status === "running" || contest.status === "scheduled") && (
                    <div className="inline-flex items-center gap-1 border-2 border-line/40 bg-surface px-2 py-1">
                      <span className="font-mono text-[10px] uppercase text-ink/75 pr-1">Extend:</span>
                      {([15, 30, 60] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          disabled={pending}
                          onClick={() => openExtendConfirmation(delta, "overview", Date.now() + clockOffsetRef.current)}
                          title={`Preview extending contest end by +${delta} min (shows freeze impact before applying)`}
                          className="border border-line/40 bg-panel px-2.5 py-1.5 font-mono text-[11px] font-bold hover:border-line hover:bg-acm hover:text-white"
                        >
                          +{delta}m
                        </button>
                      ))}
                    </div>
                  )}
                  {(contest.status === "scheduled" || contest.status === "running") && (
                    <button
                      type="button"
                      onClick={() => {
                        selectTab("teams");
                        setWalkInOpen(true);
                      }}
                      className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
                    >
                      + WALK-IN TEAM
                    </button>
                  )}
                </div>

                {/* Inline Confirmation Banner for Freeze / Extend / Delay Start Changes */}
                {renderScheduleConfirmBanner("overview")}

                {/* Inline Confirmation Banner for Status Changes */}
                {pendingStatusChange && activeConfirm && (
                  <div className={`space-y-3 border-2 p-3.5 ${activeConfirm.tone}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="font-mono text-xs font-bold uppercase text-ink">{activeConfirm.title}</p>
                        <p className="font-term text-sm text-ink/85">{activeConfirm.body}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => setPendingStatusChange(null)}
                          className="btn btn-ghost text-xs"
                        >
                          CANCEL
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            const target = pendingStatusChange.target;
                            setPendingStatusChange(null);
                            runAction(() => updateIcpcContestSettingsAction(contest.slug, { status: target }));
                          }}
                          className={`border-2 px-3 py-1.5 font-mono text-xs font-bold uppercase ${STATUS_BTN_ACTIVE[pendingStatusChange.target]}`}
                        >
                          {pending ? "UPDATING…" : `CONFIRM ${pendingStatusChange.target.toUpperCase()}`}
                        </button>
                      </div>
                    </div>
                    {pendingStatusChange.target === "running" && !prodDeployPaused && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-600 bg-amber-500/20 px-3 py-2 font-mono text-xs text-amber-950 dark:border-amber-400/80 dark:bg-amber-500/15 dark:text-amber-100"
                      >
                        <div className="min-w-48 flex-1">
                          <p className="font-bold uppercase">
                            ⚠ PRODUCTION AUTO-DEPLOYS ARE STILL ON (15:00 AMMAN)
                          </p>
                          <p className="mt-0.5 font-term text-sm text-amber-950/90 dark:text-amber-100/90">
                            {canPauseProdDeploys ? (
                              <>
                                Daily scheduled 15:00 Amman production auto-deploys are still enabled. Pause deploys in{" "}
                                <strong>System &amp; Ops</strong> before kickoff to prevent mid-contest restarts.
                              </>
                            ) : (
                              <>
                                Daily scheduled 15:00 Amman production auto-deploys are still enabled. Ask a site admin to pause
                                auto-deploys before kickoff to prevent mid-contest restarts.
                              </>
                            )}
                          </p>
                        </div>
                        {canPauseProdDeploys && (
                          <button
                            type="button"
                            onClick={() => setSystemToolsOpen(true)}
                            className="shrink-0 border border-amber-700 bg-surface px-2.5 py-1 font-bold uppercase text-ink hover:border-line"
                          >
                            Open System &amp; Ops
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {launchGateOpen &&
                  contest.status !== "running" &&
                  (flowReport.launchBlockers.length > 0 || flowReport.launchWarnings.length > 0) && (
                    <div
                      role="alert"
                      className={`mt-2 space-y-3 border-2 p-4 ${
                        flowReport.launchBlockers.length > 0
                          ? "border-signal bg-signal/10"
                          : "border-amber bg-amber/15"
                      }`}
                    >
                      <div>
                        <p className="font-pixel text-[10px] uppercase text-title">
                          {flowReport.launchBlockers.length > 0
                            ? `⚠ PRE-LAUNCH CHECK · ${flowReport.launchBlockers.length} BLOCKER${flowReport.launchBlockers.length === 1 ? "" : "S"}`
                            : `⚠ PRE-LAUNCH CHECK · ${flowReport.launchWarnings.length} WARNING${flowReport.launchWarnings.length === 1 ? "" : "S"}`}
                        </p>
                        <p className="mt-1 font-term text-sm text-ink/85">
                          Review these items before switching to <strong>RUNNING</strong> so teams don&apos;t hit broken judging or missing problems:
                        </p>
                      </div>
                      {!prodDeployPaused && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-600 bg-amber-500/20 px-3 py-2 font-mono text-xs text-amber-950 dark:border-amber-400/80 dark:bg-amber-500/15 dark:text-amber-100">
                          <div className="min-w-48 flex-1">
                            <p className="font-bold uppercase">
                              ⚠ PRODUCTION AUTO-DEPLOYS ARE STILL ON (15:00 AMMAN)
                            </p>
                            <p className="mt-0.5 font-term text-sm text-amber-950/90 dark:text-amber-100/90">
                              {canPauseProdDeploys ? (
                                <>
                                  Daily scheduled 15:00 Amman production auto-deploys are still enabled. Pause deploys in{" "}
                                  <strong>System &amp; Ops</strong> before kickoff to prevent mid-contest restarts.
                                </>
                              ) : (
                                <>
                                  Daily scheduled 15:00 Amman production auto-deploys are still enabled. Ask a site admin to pause
                                  auto-deploys before kickoff to prevent mid-contest restarts.
                                </>
                              )}
                            </p>
                          </div>
                          {canPauseProdDeploys && (
                            <button
                              type="button"
                              onClick={() => setSystemToolsOpen(true)}
                              className="shrink-0 border border-amber-700 bg-surface px-2.5 py-1 font-bold uppercase text-ink hover:border-line"
                            >
                              Open System &amp; Ops
                            </button>
                          )}
                        </div>
                      )}
                      <ul className="space-y-2">
                        {[...flowReport.launchBlockers, ...flowReport.launchWarnings].map((item) => (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-2"
                          >
                            <div className="min-w-40 flex-1">
                              <span
                                className={`mr-2 inline-block border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                  item.launchBlocker
                                    ? "border-signal bg-signal text-white"
                                    : "border-amber bg-amber/20 text-ink"
                                }`}
                              >
                                {item.launchBlocker ? "BLOCKER" : "WARNING"}
                              </span>
                              <span className="font-term text-sm font-semibold">{item.title}</span>
                              <p className="font-term text-xs text-ink/75">{item.detail}</p>
                            </div>
                            {(() => {
                              const action = item.primaryAction;
                              if (action.kind === "tab") {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setLaunchGateOpen(false);
                                      jumpToStudioSection(action.tab, action.anchorId);
                                    }}
                                    className="border-2 border-line bg-panel px-2.5 py-1 font-mono text-[11px] font-bold uppercase hover:bg-amber hover:text-console"
                                  >
                                    FIX →
                                  </button>
                                );
                              }
                              if (action.kind === "health") {
                                return (
                                  <button
                                    type="button"
                                    disabled={healthChecking}
                                    onClick={() => void runHealthCheck()}
                                    className="border-2 border-line bg-panel px-2.5 py-1 font-mono text-[11px] font-bold uppercase hover:bg-amber hover:text-console disabled:opacity-50"
                                  >
                                    {healthChecking ? "CHECKING…" : action.label}
                                  </button>
                                );
                              }
                              return null;
                            })()}
                          </li>
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => setLaunchGateOpen(false)}
                          className="btn btn-ghost text-xs"
                        >
                          CANCEL
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => {
                            setLaunchGateOpen(false);
                            runAction(() => updateIcpcContestSettingsAction(contest.slug, { status: "running" }));
                          }}
                          className={`border-2 px-3 py-1.5 font-mono text-xs font-bold uppercase ${
                            flowReport.launchBlockers.length > 0
                              ? "border-signal bg-signal text-white"
                              : "border-line bg-acm text-white"
                          }`}
                        >
                          {flowReport.launchBlockers.length > 0 ? "LAUNCH ANYWAY" : "PROCEED & LAUNCH"}
                        </button>
                      </div>
                    </div>
                  )}
              </div>
            </section>

            {/* Unified Live Queues, Lab Attendance & Collapsible Contest Analytics */}
            <LiveOpsTelemetrySection
              contest={contest}
              teams={teams}
              initialBalloonSummary={balloonSummary}
              initialDomjudge={domjudge}
              liveTelemetry={liveTelemetry}
              onOpenAuditLog={() => jumpToStudioSection("settings", "studio-audit-log")}
              showQueues={isStudioWidgetVisible(workspace.prefs, "queues")}
              showAttendance={isStudioWidgetVisible(workspace.prefs, "attendance")}
              showLabTools={contextVis.showLabTools}
              compactDensity={workspace.prefs.compactDensity}
            />

            {/* Compact Infrastructure & Judging Health Strip (full panels live in Infra & Judging tab) */}
            {isStudioWidgetVisible(workspace.prefs, "health") && (
              <HealthSummaryStrip
                health={infraHealth}
                domjudgeConfigured={domjudge.configured}
                contestDayMode={contestDayMode}
                lockdownOn={lockdownOn}
                prodDeployPaused={prodDeployPaused}
                livePollStore={livePollStore}
                onInspectInfra={(sub, anchorId) => {
                  jumpToStudioSection("infra", anchorId, sub);
                }}
              />
            )}

            {/* Optional Pinned Infra / Ops Summary Cards */}
            {(() => {
              const showWorkersCard = isStudioWidgetVisible(workspace.prefs, "workersSummary");
              const showSafeguardsCard = canGlobalManage && isStudioWidgetVisible(workspace.prefs, "safeguards");
              if (!showWorkersCard && !showSafeguardsCard) return null;
              return (
                <div className={`grid ${workspace.prefs.compactDensity ? "gap-3" : "gap-5"} ${showWorkersCard && showSafeguardsCard ? "xl:grid-cols-2" : "grid-cols-1"}`}>
                  {showWorkersCard && (
                    <PinnedWorkersSummaryCard
                      backend={infraHealth.backend}
                      workerFleet={workerFleet}
                      nativeEngine={nativeEngine}
                      onInspectInfra={(sub, anchorId) => jumpToStudioSection("infra", anchorId, sub)}
                    />
                  )}
                  {showSafeguardsCard && (
                    <PinnedSafeguardsCard
                      contestDayMode={contestDayMode}
                      lockdownOn={lockdownOn}
                      prodDeployPaused={prodDeployPaused}
                      protectionMode={protectionMode}
                      onInspectInfra={(sub, anchorId) => jumpToStudioSection("infra", anchorId, sub)}
                    />
                  )}
                </div>
              );
            })()}

            {/* Row 2: Live Announcements + Private Hall Projector */}
            {(isStudioWidgetVisible(workspace.prefs, "announcements") ||
              isStudioWidgetVisible(workspace.prefs, "projector")) && (
            <div
              className={`grid ${workspace.prefs.compactDensity ? "gap-4" : "gap-6"} ${
                isStudioWidgetVisible(workspace.prefs, "announcements") &&
                isStudioWidgetVisible(workspace.prefs, "projector")
                  ? "xl:grid-cols-2"
                  : "grid-cols-1"
              }`}
            >
              {isStudioWidgetVisible(workspace.prefs, "announcements") && (
              <section className="border-2 border-line bg-panel p-6 space-y-4">
                <div>
                  <h2 className="font-pixel text-sm text-title">PINNED PRIVATE ANNOUNCEMENTS</h2>
                  <p className="font-term text-base text-ink/70">
                    Broadcast live banners inside PXL IDE Cockpit and Contest Hub for authenticated teams &amp; staff.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={annSeverity}
                    onChange={(e) => setAnnSeverity(e.target.value as "info" | "warning" | "urgent")}
                    className="border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                  >
                    <option value="info">INFO</option>
                    <option value="warning">WARNING</option>
                    <option value="urgent">URGENT</option>
                  </select>
                  <input
                    value={annText}
                    onChange={(e) => setAnnText(e.target.value)}
                    maxLength={500}
                    placeholder="e.g. Contest extended by 15 minutes · Lunch in Hall B"
                    className="min-w-48 flex-1 border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                  />
                  <button
                    type="button"
                    disabled={pending || !annText.trim()}
                    onClick={() =>
                      start(async () => {
                        const res = await pinIcpcAnnouncementAction(contest.slug, annSeverity, annText.trim());
                        notify(res);
                        if (res.ok) {
                          setAnnText("");
                          if (res.data?.announcements) {
                            setAnnouncements(res.data.announcements);
                          }
                        }
                      })
                    }
                    className="btn text-xs"
                  >
                    PIN
                  </button>
                </div>
                {announcements.length === 0 ? (
                  <p className="border border-dashed border-line/35 bg-surface px-3 py-2.5 font-term text-sm text-ink/60">
                    No active announcements pinned.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {announcements.map((a) => (
                      <div
                        key={a.id}
                        className={`flex items-center justify-between gap-2 border px-3 py-2 text-sm ${
                          a.severity === "urgent"
                            ? "border-signal bg-signal/10"
                            : a.severity === "warning"
                              ? "border-amber bg-amber/15"
                              : "border-line/40 bg-surface"
                        }`}
                      >
                        <span className="font-term">
                          <strong className="mr-1.5 font-mono text-xs uppercase">[{a.severity}]</strong>
                          {a.text}
                        </span>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            start(async () => {
                              const res = await removeIcpcAnnouncementAction(contest.slug, a.id);
                              notify(res);
                              if (res.ok && res.data?.announcements) {
                                setAnnouncements(res.data.announcements);
                              }
                            })
                          }
                          className="font-mono text-xs text-signal underline shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              )}

              {isStudioWidgetVisible(workspace.prefs, "projector") && (
              <section id="studio-projector" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-pixel text-sm text-title">PRIVATE HALL PROJECTOR</h2>
                    <p className="font-term text-base text-ink/70">
                      Generate a secret TV/projector scoreboard URL that stays live without signing into an admin account.
                    </p>
                  </div>
                  <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs">
                    {projectorKey ? "KEY ACTIVE" : "STAFF ONLY"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await setProjectorKeyAction(contest.slug, "rotate");
                        notify(res);
                        if (res.ok && res.data) {
                          setProjectorKey(res.data.projectorKey);
                        }
                      })
                    }
                    className="btn text-xs"
                  >
                    {projectorKey ? "ROTATE PROJECTOR KEY" : "GENERATE PROJECTOR LINK"}
                  </button>
                  {projectorKey && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const url = `${window.location.origin}/icpc/${encodeURIComponent(contest.slug)}/scoreboard?key=${encodeURIComponent(projectorKey)}`;
                          try {
                            if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
                            await navigator.clipboard.writeText(url);
                            setFlash({ kind: "ok", text: "Private projector URL copied to clipboard." });
                          } catch {
                            setFlash({ kind: "err", text: "Could not copy automatically — use OPEN PROJECTOR and copy the address bar." });
                          }
                        }}
                        className="btn btn-ghost text-xs"
                      >
                        COPY LINK
                      </button>
                      <Link
                        href={`/icpc/${encodeURIComponent(contest.slug)}/scoreboard?key=${encodeURIComponent(projectorKey)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost text-xs"
                      >
                        OPEN PROJECTOR ↗
                      </Link>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const res = await setProjectorKeyAction(contest.slug, "revoke");
                            notify(res);
                            if (res.ok && res.data) {
                              setProjectorKey(res.data.projectorKey);
                            }
                          })
                        }
                        className="font-mono text-xs text-signal underline"
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>

                <p className="border-t border-line/20 pt-3 font-term text-sm text-ink/70">
                  Use the <strong>Live Stations</strong> sidebar links (or press <kbd className="rounded-[2px] border border-line-soft bg-surface px-1 py-0 font-mono text-[11px]">⌘K</kbd>) for Contest Hub, Judge Console, and Ceremony Resolver.
                </p>
              </section>
              )}
            </div>
            )}

          </div>
        );
      })()}

      {/* TAB 2: PROBLEMS & EASY MID-CONTEST TWEAKS */}
      {tab === "problems" && (
        <div className="space-y-5">
          <SubTabs
            label="Problems sections"
            activeId={problemsView}
            onChange={selectProblemsSub}
            tabIdPrefix="problems-tab"
            panelIdPrefix="problems-panel"
            tabs={[
              { id: "problemset", icon: "📚", label: "Problemset", count: problems.length },
              { id: "import", icon: "⚡", label: "Import (Polygon / ZIP)" },
            ]}
            trailing={
              <>
                {linkedPolygonId !== null && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={importBusy}
                    onClick={() => {
                      const nextId = String(linkedPolygonId);
                      setPolyContestId(nextId);
                      setProblemDrawer("polygon");
                      selectProblemsSub("import");
                      void handlePolygonFetch(nextId);
                    }}
                    title={`Re-sync changed problems from linked Polygon Contest #${linkedPolygonId}`}
                  >
                    ↻ Re-sync Polygon #{linkedPolygonId}
                  </Button>
                )}
                {!isPureNative &&
                  Boolean(contest.domjudgeContestId) &&
                  domjudge.ok &&
                  topModelsSummary.runnable > 0 &&
                  (topModelsSummary.unranRunnable > 0 || topModelsSummary.mismatchedRunnable > 0) && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={runningAllModels || pending || runningModelProblemId !== null}
                      onClick={() => void handleRunAllModels()}
                    >
                      {runningAllModels ? "Verifying…" : "▶ Verify all models"}
                    </Button>
                  )}
              </>
            }
          />

          {autoPrepStatus && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-acm/50 bg-acm/10 px-3 py-2 font-mono text-xs text-title"
            >
              <span>⚡ {autoPrepStatus}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAutoPrepStatus(null)}
              >
                Dismiss
              </Button>
            </div>
          )}

          {problemsView === "import" && (
          <div id="problems-panel-import" role="tabpanel" aria-labelledby="problems-tab-import" className="space-y-4">
          <Card id="studio-problems-import" padding="sm" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="font-mono text-xs font-bold text-title">Choose Import Source</p>
              <p className="text-xs text-ink/70">
                Pull built Linux packages directly from Codeforces Polygon or upload Polygon/Kattis ZIPs.
              </p>
            </div>
            <div className="inline-flex rounded-[2px] border border-line-soft bg-panel p-0.5" role="group" aria-label="Import source">
              <Button
                type="button"
                size="sm"
                variant={problemDrawer === "polygon" ? "primary" : "ghost"}
                aria-pressed={problemDrawer === "polygon"}
                onClick={() => setProblemDrawer("polygon")}
              >
                ⚡ Pull from Polygon
              </Button>
              <Button
                type="button"
                size="sm"
                variant={problemDrawer === "upload" ? "primary" : "ghost"}
                aria-pressed={problemDrawer === "upload"}
                onClick={() => setProblemDrawer("upload")}
              >
                📦 Upload ZIP
              </Button>
            </div>
          </Card>

          {/* Direct Server-to-Server Codeforces Polygon API Pull & Re-Sync */}
          {problemDrawer === "polygon" && (() => {
            const readyPolyLetters = new Set(
              polyRows.filter((r) => r.latestLinuxPackageId !== null).map((r) => r.letter),
            );
            const failedPolyLetters = new Set(
              uploadLog
                .filter((x) => x.id.startsWith("poly:") && x.status === "err")
                .map((x) => x.id.slice(5))
                .filter((letter) => readyPolyLetters.has(letter)),
            );
            const selectedCount = polyRows.filter((r) => polySelected[r.letter]).length;
            const actionsDisabled = importBusy || runningAllModels;
            return (
          <div className="border-2 border-acm bg-panel p-6 space-y-4">
            <div>
              <h2 className="font-pixel text-sm text-title">⚡ PULL / SYNC DIRECTLY FROM CODEFORCES POLYGON</h2>
              <p className="font-term text-base text-ink/70 mt-1">
                Server streams built <strong>Linux (Full)</strong> packages directly from <code>polygon.codeforces.com</code> — zero browser upload limits. Re-pull any problem anytime after editing &amp; rebuilding its package in Polygon to update{" "}
                {isPureNative ? "Native PXL cache, tests, and PDFs" : "DOMjudge, tests, and PDFs"} in place.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handlePolygonFetch();
              }}
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end"
            >
              <div className="space-y-1">
                <label htmlFor="poly-contest-id" className="block font-term text-sm text-ink/75">
                  Polygon Contest ID
                </label>
                <input
                  id="poly-contest-id"
                  inputMode="numeric"
                  value={polyContestId}
                  onChange={(e) => setPolyContestId(e.target.value.replace(/\D/g, ""))}
                  placeholder="e.g. 42150"
                  className="h-10 w-full border-2 border-line bg-surface px-3 font-mono text-sm"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="poly-api-key" className="block font-term text-sm text-ink/75">
                  API Key (or server env)
                </label>
                <input
                  id="poly-api-key"
                  value={polyKey}
                  autoComplete="off"
                  onChange={(e) => setPolyKey(e.target.value)}
                  placeholder="polygon.codeforces.com → Settings"
                  className="h-10 w-full border-2 border-line bg-surface px-3 font-mono text-sm"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="poly-api-secret" className="block font-term text-sm text-ink/75">
                  API Secret (not stored)
                </label>
                <input
                  id="poly-api-secret"
                  type="password"
                  autoComplete="new-password"
                  value={polySecret}
                  onChange={(e) => setPolySecret(e.target.value)}
                  placeholder="••••••••••••••••"
                  className="h-10 w-full border-2 border-line bg-surface px-3 font-mono text-sm"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="poly-pin" className="block font-term text-sm text-ink/75">
                  PIN (optional)
                </label>
                <input
                  id="poly-pin"
                  type="password"
                  autoComplete="new-password"
                  value={polyPin}
                  onChange={(e) => setPolyPin(e.target.value)}
                  placeholder="If PIN-protected"
                  className="h-10 w-full border-2 border-line bg-surface px-3 font-mono text-sm"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-1">
                <button
                  type="submit"
                  disabled={actionsDisabled || !polyContestId.trim()}
                  className="btn h-10 w-full whitespace-nowrap"
                >
                  {polyBusy && !polyProgress ? "FETCHING…" : "FETCH CONTEST"}
                </button>
              </div>
            </form>

            {polyRows.length > 0 && (
              <div className="space-y-3 border-t-2 border-line/30 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold uppercase text-ink/75">
                    Polygon Problems ({selectedCount}/{polyRows.length} selected)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={actionsDisabled}
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        for (const r of polyRows) next[r.letter] = r.latestLinuxPackageId !== null;
                        setPolySelected(next);
                      }}
                      className="font-mono text-xs underline text-ink/70"
                    >
                      Select ready
                    </button>
                    <button
                      type="button"
                      disabled={actionsDisabled}
                      onClick={() => setPolySelected({})}
                      className="font-mono text-xs underline text-ink/70"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {polyRows.map((r) => {
                    const ready = r.latestLinuxPackageId !== null;
                    return (
                      <label
                        key={r.letter}
                        className={`flex flex-col gap-1 border px-3 py-2 font-mono text-xs ${
                          ready ? "cursor-pointer border-line/50 bg-surface" : "border-signal/40 bg-signal/5"
                        }`}
                      >
                        <div className={`flex items-center justify-between gap-2 ${ready ? "" : "opacity-75"}`}>
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              disabled={!ready || actionsDisabled}
                              checked={Boolean(polySelected[r.letter])}
                              onChange={(e) => setPolySelected((prev) => ({ ...prev, [r.letter]: e.target.checked }))}
                            />
                            <strong className="shrink-0">{r.letter}</strong>
                            <span className="truncate font-term text-sm">{r.name}</span>
                          </span>
                          <span className="shrink-0 text-[11px]">
                            {ready ? (
                              r.outdated ? (
                                <span className="text-amber-800 dark:text-amber font-bold">
                                  pkg rev {r.latestLinuxRevision} (latest {r.revision})
                                </span>
                              ) : (
                                <span className="text-acm-dark">✓ Linux rev {r.latestLinuxRevision}</span>
                              )
                            ) : (
                              <span className="text-signal" title={r.fetchError ?? undefined}>
                                {r.fetchError ? "API error" : "No Linux pkg"}
                              </span>
                            )}
                          </span>
                        </div>
                        {r.fetchError && (
                          <p className="font-term text-sm text-signal break-words">
                            {r.fetchError}
                          </p>
                        )}
                      </label>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionsDisabled || selectedCount === 0}
                    onClick={() => void handlePolygonPullSelected()}
                    className="btn"
                  >
                    {polyBusy && polyProgress
                      ? `PULLING ${polyProgress.current}/${polyProgress.total} FROM POLYGON…`
                      : `PULL & SYNC SELECTED (${selectedCount})`}
                  </button>
                  {failedPolyLetters.size > 0 && !actionsDisabled && (
                    <button
                      type="button"
                      onClick={() => void handlePolygonPullSelected(failedPolyLetters)}
                      className="btn btn-ghost text-xs"
                    >
                      ↻ RETRY FAILED ({failedPolyLetters.size})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
            );
          })()}

          {/* Upload Polygon (Full Contest .zip or Multi-Problem .zips) or ICPC CDP .zip */}
          {problemDrawer === "upload" && (
          <div className="border-2 border-line bg-panel p-6 space-y-5">
            <div>
              <h2 className="font-pixel text-sm text-title">IMPORT POLYGON CONTEST OR PROBLEM PACKAGES</h2>
              <p className="font-term text-base text-ink/70 mt-1">
                Drop a <strong>Full Polygon Contest Linux .zip</strong> (auto-split in browser + automatic 8 MB chunked uploads up to 250 MB), select <strong>multiple problem .zip files</strong> at once, or upload a single <strong>Polygon Linux / DOMjudge CDP .zip</strong>.
              </p>
            </div>

            {/* Drag & Drop Zone */}
            <label
              onDragOver={(e) => {
                e.preventDefault();
                if (!importBusy) setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (importBusy) return;
                const dropped = Array.from(e.dataTransfer.files).filter((f) =>
                  f.name.toLowerCase().endsWith(".zip"),
                );
                if (dropped.length > 0) setUploadFiles((prev) => [...prev, ...dropped]);
              }}
              className={`block border-2 border-dashed p-6 text-center transition ${
                importBusy
                  ? "cursor-not-allowed opacity-60 border-line/40 bg-surface"
                  : dragOver
                    ? "cursor-pointer border-acm bg-acm/10"
                    : "cursor-pointer border-line/60 bg-surface hover:border-line"
              }`}
            >
              <input
                type="file"
                accept=".zip"
                multiple
                disabled={importBusy}
                className="sr-only"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  if (picked.length > 0) setUploadFiles((prev) => [...prev, ...picked]);
                  e.target.value = "";
                }}
              />
              <p className="font-pixel text-xs text-title">
                📦 DROP FULL CONTEST .ZIP OR MULTIPLE PROBLEM .ZIPS HERE
              </p>
              <p className="mt-1 font-term text-sm text-ink/70">
                Click to browse · Use Polygon <strong>Linux (Full)</strong> packages (not Standard)
              </p>
            </label>

            {uploadFiles.length > 0 && (
              <div className="space-y-2 border-2 border-line/40 bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold uppercase text-ink/70">
                    Selected ({uploadFiles.length} file{uploadFiles.length === 1 ? "" : "s"})
                  </span>
                  <button
                    type="button"
                    disabled={importBusy}
                    onClick={() => setUploadFiles([])}
                    className="font-mono text-xs underline text-ink/60 hover:text-ink"
                  >
                    Clear all
                  </button>
                </div>
                <ul className="space-y-1 font-mono text-xs">
                  {uploadFiles.map((f, idx) => (
                    <li key={`${f.name}-${idx}`} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {f.name} <span className="text-ink/55">({(f.size / (1024 * 1024)).toFixed(1)} MB)</span>
                      </span>
                      <button
                        type="button"
                        disabled={importBusy}
                        onClick={() => setUploadFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-signal underline"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Start Letter (for single/multi files)</label>
                <input
                  value={uploadStartLetter}
                  onChange={(e) => setUploadStartLetter(e.target.value.toUpperCase().slice(0, 2))}
                  maxLength={2}
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-base uppercase"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Balloon Color (single upload)</label>
                <input
                  type="color"
                  value={uploadColor}
                  onChange={(e) => setUploadColor(e.target.value)}
                  className="h-10 w-full border-2 border-line bg-surface p-1"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Balloon Name (single upload)</label>
                <input
                  value={uploadLabel}
                  onChange={(e) => setUploadLabel(e.target.value)}
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={importBusy || runningAllModels || uploadFiles.length === 0}
              onClick={() => void handleUploadBatch()}
              className="btn"
            >
              {uploading
                ? runningAllModels
                  ? "VERIFYING MODEL SOLUTIONS ON DOMJUDGE…"
                  : !isPureNative && contest.domjudgeContestId && domjudge.ok
                    ? "UPLOADING & SYNCING TO DOMJUDGE…"
                    : "UPLOADING & INDEXING…"
                : uploadFiles.length > 1
                  ? !isPureNative && contest.domjudgeContestId && domjudge.ok
                    ? `IMPORT ${uploadFiles.length} PACKAGES, SYNC & VERIFY`
                    : `IMPORT ${uploadFiles.length} PACKAGES`
                  : !isPureNative && contest.domjudgeContestId && domjudge.ok
                    ? "IMPORT, SYNC TO DOMJUDGE & VERIFY"
                    : "IMPORT PACKAGE(S)"}
            </button>
          </div>
          )}

          {/* Shared Import / Polygon Sync Progress Log (visible for both Polygon Pull and ZIP Upload) */}
          {uploadLog.length > 0 && (
            <div className="border-2 border-line/60 bg-panel p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span role="status" aria-live="polite" className="font-mono text-xs font-bold uppercase text-ink/75">
                  Import &amp; Sync Log · {uploadLog.filter((x) => x.status === "ok").length} ok
                  {uploadLog.some((x) => x.status === "err")
                    ? ` · ${uploadLog.filter((x) => x.status === "err").length} failed`
                    : ""}
                  {uploadLog.some((x) => x.status === "uploading") ? " · in progress" : ""}
                </span>
                {!importBusy && !runningAllModels && (
                  <button
                    type="button"
                    onClick={() => setUploadLog([])}
                    className="font-mono text-xs underline text-ink/60 hover:text-ink"
                  >
                    Clear log
                  </button>
                )}
              </div>
              <div className="space-y-1.5 font-mono text-xs">
                {uploadLog.map((item) => (
                  <div
                    key={item.id}
                    className={`flex flex-wrap items-center justify-between gap-2 border px-3 py-2 ${
                      item.status === "ok"
                        ? "border-acm bg-acm/10 text-acm-dark"
                        : item.status === "err"
                          ? "border-signal bg-signal/10 text-signal"
                          : item.status === "uploading"
                            ? "border-amber bg-amber/15"
                            : "border-line/30 bg-surface text-ink/70"
                    }`}
                  >
                    <span>
                      {item.status === "ok"
                        ? "✓ "
                        : item.status === "err"
                          ? "✗ "
                          : item.status === "uploading"
                            ? "⟳ "
                            : "• "}
                      {item.label}
                    </span>
                    {item.detail && <span className="font-term text-sm min-w-0 break-words">{item.detail}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
          </div>
          )}

          {problemsView === "problemset" && (
          <div id="problems-panel-problemset" role="tabpanel" aria-labelledby="problems-tab-problemset" className="space-y-5">
          {problems.length === 0 && (
            <Card padding="md" className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-sm font-semibold text-title">No problems imported yet</p>
                <p className="text-xs text-ink/70">Pull directly from Codeforces Polygon or upload ZIP packages to get started.</p>
              </div>
              <Button type="button" variant="primary" size="sm" onClick={() => setProblemsView("import")}>
                ⚡ Go to Import (Polygon / ZIP)
              </Button>
            </Card>
          )}
          <BalloonPaletteBulkEditor
            slug={contest.slug}
            problems={problems}
            onNotify={notify}
          />

          {/* Unindexed Native PXL Problems Banner */}
          {isPureNative && (() => {
            const unindexed = problems.filter((p) => p.casReady === false);
            if (unindexed.length === 0) return null;
            const letters = unindexed.map((p) => p.letter).join(", ");
            return (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 border-2 border-amber bg-amber/10 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <p className="font-pixel text-xs text-title">
                    ⚡ {unindexed.length} PROBLEM{unindexed.length === 1 ? "" : "S"} NEED NATIVE PXL INDEXING ({letters})
                  </p>
                  <p className="font-term text-sm text-ink/75">
                    Index cached problem packages into Native PXL storage so workers can auto-judge submissions.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => jumpToStudioSection("infra", "studio-native-engine")}
                >
                  SYNC PACKAGE CACHE →
                </Button>
              </div>
            );
          })()}

          {/* Unsynced Problems 1-Click DOMjudge Sync Banner (DOMjudge / Shadow backends only) */}
          {!isPureNative && (() => {
            const unsynced = problems.filter((p) => !p.domjudgeProblemId);
            if (unsynced.length === 0) return null;
            const letters = unsynced.map((p) => p.letter).join(", ");
            return (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 border-2 border-amber bg-amber/10 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <p className="font-pixel text-xs text-title">
                    ⚡ {unsynced.length} PROBLEM{unsynced.length === 1 ? "" : "S"} NOT YET SYNCED TO DOMJUDGE ({letters})
                  </p>
                  <p className="font-term text-sm text-ink/75">
                    {contest.domjudgeContestId && domjudge.ok
                      ? "This contest uses DOMjudge. Push cached problem packages in one click, or switch to Native PXL to run without DOMjudge."
                      : !contest.domjudgeContestId && domjudge.configured
                        ? "This contest uses DOMjudge. Link a DOMjudge contest first, or switch to Native PXL in Infra & Judging to run without DOMjudge."
                        : "DOMjudge is currently unreachable — check Settings before syncing, or switch to Native PXL to run without DOMjudge."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => jumpToStudioSection("infra", "studio-native-engine")}
                  >
                    USE NATIVE PXL →
                  </Button>
                  {contest.domjudgeContestId && domjudge.ok ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={pending || runningAllModels}
                      onClick={() => runAction(() => resyncAllUnsyncedProblemsAction(contest.slug))}
                    >
                      {pending ? "SYNCING TO DOMJUDGE…" : `⚡ SYNC ALL UNSYNCED (${unsynced.length})`}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => jumpToStudioSection("settings", "studio-domjudge-link")}
                    >
                      LINK DOMJUDGE CONTEST →
                    </Button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Model Solutions 1-Click Verification Bar */}
          {(() => {
            const summary = topModelsSummary;
            if (summary.total === 0) return null;
            if (isPureNative && summary.ran === 0 && summary.mismatched === 0) return null;
            const allVerified = summary.ran === summary.total && summary.mismatched === 0;
            return (
              <div
                className={`flex flex-wrap items-center justify-between gap-3 border-2 px-4 py-3 ${
                  summary.mismatched > 0
                    ? "border-signal bg-signal/10"
                    : allVerified
                      ? "border-emerald-500/70 bg-emerald-500/15"
                      : "border-amber bg-amber/10"
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-pixel text-xs text-title">
                    {summary.mismatched > 0
                      ? `⚠ ${summary.mismatched} MODEL SOLUTION MISMATCH${summary.mismatched === 1 ? "" : "ES"}`
                      : allVerified
                        ? `✓ ALL ${summary.total} MODEL SOLUTIONS VERIFIED`
                        : isPureNative
                          ? `MODEL SOLUTIONS: ${summary.ran}/${summary.total} VERIFIED`
                          : `MODEL SOLUTIONS: ${summary.ran}/${summary.total} TESTED ON DOMJUDGE`}
                  </p>
                  <p className="font-term text-sm text-ink/75">
                    {summary.mismatched > 0
                      ? "At least one model solution returned an unexpected verdict — expand the flagged problem(s) below or re-run after tweaking limits."
                      : allVerified
                        ? isPureNative
                          ? "Every attached model solution returned its expected verdict."
                          : "Every attached model solution returned its expected verdict on DOMjudge."
                        : isPureNative
                          ? `${summary.ran} of ${summary.total} attached model solution(s) have recorded verdicts.`
                          : summary.runnable === 0
                            ? "Sync problems to DOMjudge above first, then run all model solutions in one click."
                            : "Run every attached model solution across all synced problems at once under the hidden jury team."}
                  </p>
                </div>
                {!isPureNative && contest.domjudgeContestId && domjudge.ok && summary.runnable > 0 && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={runningAllModels || pending || runningModelProblemId !== null}
                    onClick={() => void handleRunAllModels()}
                  >
                    {runningAllModels
                      ? "RUNNING ALL ON DOMJUDGE…"
                      : allVerified
                        ? `↻ RE-RUN ALL (${summary.runnable})`
                        : `▶ RUN ALL MODEL SOLUTIONS (${summary.runnable})`}
                  </Button>
                )}
              </div>
            );
          })()}

          {/* Per-Problem Judging Mode Bulk Bar */}
          {problems.length > 0 && (() => {
            const jSummary = summarizeContestJudgingModes(contest.judgingMode, problems);
            const bulkBusy = pendingJudgingKey === "all";
            const judgingDisabled = pendingJudgingKey !== null;
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-pixel text-[11px] text-title">JUDGING MODE</span>
                    <span
                      className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        jSummary.isMixed
                          ? "border-sky-500/70 bg-sky-500/15 text-sky-900 dark:text-sky-200"
                          : jSummary.allManual
                            ? "border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                            : "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                      }`}
                    >
                      {jSummary.isMixed
                        ? `MIXED · ${jSummary.autoCount} AUTO · ${jSummary.manualCount} MANUAL`
                        : jSummary.allManual
                          ? `ALL MANUAL (${jSummary.manualCount})`
                          : `ALL AUTO (${jSummary.autoCount})`}
                    </span>
                  </div>
                  <p className="font-term text-xs text-ink/70">
                    Switch any problem below between instant Autojudge and Manual Judge Review, or set all at once.
                  </p>
                </div>
                <div
                  className="inline-flex border-2 border-line bg-surface p-0.5"
                  role="group"
                  aria-label="Set judging mode for all problems"
                  aria-busy={bulkBusy}
                >
                  <button
                    type="button"
                    disabled={judgingDisabled || jSummary.allAuto}
                    aria-pressed={jSummary.allAuto}
                    onClick={() => {
                      const copy = confirmIcpcJudgingMode({
                        next: "auto",
                        scope: "all",
                        contestStatus: contest.status,
                      });
                      setPendingStateConfirm({
                        ...copy,
                        onConfirm: () =>
                          runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto")),
                      });
                    }}
                    className={`min-h-8 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                      jSummary.allAuto
                        ? "cursor-default bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                        : "text-ink/75 hover:bg-ink/10 disabled:cursor-not-allowed disabled:opacity-50"
                    }`}
                  >
                    {bulkBusy ? "SAVING…" : "ALL AUTO"}
                  </button>
                  <button
                    type="button"
                    disabled={judgingDisabled || jSummary.allManual}
                    aria-pressed={jSummary.allManual}
                    onClick={() => {
                      const copy = confirmIcpcJudgingMode({
                        next: "auto_manual",
                        scope: "all",
                        contestStatus: contest.status,
                      });
                      setPendingStateConfirm({
                        ...copy,
                        onConfirm: () =>
                          runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto_manual")),
                      });
                    }}
                    className={`min-h-8 border-l border-line/40 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                      jSummary.allManual
                        ? "cursor-default bg-amber-500/25 text-amber-950 dark:text-amber-200"
                        : "text-ink/75 hover:bg-ink/10 disabled:cursor-not-allowed disabled:opacity-50"
                    }`}
                  >
                    {bulkBusy ? "SAVING…" : "ALL MANUAL"}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Problem Cards */}
          <div id="studio-problems-list" className="scroll-mt-24 space-y-4">
            {problems.map((p) => {
              const isOpen = editingProblemId === p.id;
              const effectiveMode = resolveProblemJudgingMode(contest.judgingMode, p.judgingMode);
              const probJudgingBusy = pendingJudgingKey === p.id || pendingJudgingKey === "all";
              const judgingDisabled = pendingJudgingKey !== null;
              const solTotal = p.solutions.length;
              const solRan = p.solutions.filter((s) => s.lastVerdict !== null).length;
              const solMismatch = p.solutions.filter(
                (s) => s.lastVerdict !== null && s.lastVerdict !== s.expectedVerdict,
              ).length;
              const isColorOpen = colorEditProblemId === p.id;
              const isSavingColor = savingColorProblemId === p.id;
              const fallbackHex = /^#[0-9A-F]{6}$/i.test(p.balloonColor)
                ? p.balloonColor.toUpperCase()
                : "#3B82F6";
              const draftColorValid = /^#[0-9A-F]{6}$/i.test(colorDraftHex.trim());
              const previewHex = draftColorValid ? colorDraftHex.trim().toUpperCase() : fallbackHex;
              return (
                <div key={p.id} className="border-2 border-line bg-panel p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openColorEditor(p)}
                        aria-expanded={isColorOpen}
                        aria-label={`Edit color for Problem ${p.letter}`}
                        title="Click to edit problem color & balloon label"
                        className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center border-2 border-line font-pixel text-sm transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acm"
                        style={{
                          backgroundColor: p.balloonColor,
                          color: isLightHex(p.balloonColor) ? "#13162b" : "#ffffff",
                        }}
                      >
                        {p.letter}
                      </button>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-pixel text-sm text-title">{p.title}</h3>
                          {isPureNative ? (
                            <Badge tone={p.casReady !== false ? "success" : "warning"}>
                              {p.casReady !== false ? "NATIVE READY" : "NEEDS INDEX"}
                            </Badge>
                          ) : (
                            <Badge tone={p.domjudgeProblemId ? "success" : "warning"}>
                              {p.domjudgeProblemId ? "DJ SYNCED" : "NOT SYNCED"}
                            </Badge>
                          )}
                          {solTotal > 0 && (!isPureNative || solRan > 0 || solMismatch > 0) && (
                            <Badge
                              tone={
                                solMismatch > 0
                                  ? "danger"
                                  : solRan === solTotal
                                    ? "success"
                                    : "neutral"
                              }
                            >
                              {solMismatch > 0
                                ? `⚠ ${solMismatch} MISMATCH`
                                : solRan === solTotal
                                  ? `✓ ${solRan}/${solTotal} VERIFIED`
                                  : `${solRan}/${solTotal} TESTED`}
                            </Badge>
                          )}
                        </div>
                        <p className="font-term text-sm text-ink/70">
                          {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB ·{" "}
                          <button
                            type="button"
                            onClick={() => openColorEditor(p)}
                            aria-expanded={isColorOpen}
                            className="inline-flex items-center gap-1 underline decoration-line/50 underline-offset-2 hover:text-ink"
                            title="Edit problem color & balloon label"
                          >
                            <span
                              className="inline-block h-2.5 w-2.5 border border-line/60"
                              style={{ backgroundColor: p.balloonColor }}
                            />
                            <span>{p.balloonLabel}</span>
                          </button>{" "}
                          · {p.samples.length} sample(s) · {p.solutions.length} model solution(s) · PDF v{p.statementVersion}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        className={`inline-flex border-2 border-line bg-surface p-0.5 ${probJudgingBusy ? "opacity-75" : ""}`}
                        role="group"
                        aria-label={`Judging mode for Problem ${p.letter}`}
                        aria-busy={probJudgingBusy}
                      >
                        <button
                          type="button"
                          disabled={judgingDisabled}
                          aria-pressed={effectiveMode === "auto"}
                          title="Autojudge: verdicts go straight to contestants and scoreboard"
                          onClick={() => {
                            if (effectiveMode !== "auto") {
                              const copy = confirmIcpcJudgingMode({
                                next: "auto",
                                scope: "problem",
                                problemLetter: p.letter,
                                problemTitle: p.title,
                                contestStatus: contest.status,
                              });
                              setPendingStateConfirm({
                                ...copy,
                                onConfirm: () =>
                                  runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, "auto")),
                              });
                            }
                          }}
                          className={`min-h-8 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                            effectiveMode === "auto"
                              ? "cursor-default bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                              : "text-ink/60 hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                          }`}
                        >
                          AUTO
                        </button>
                        <button
                          type="button"
                          disabled={judgingDisabled}
                          aria-pressed={effectiveMode === "auto_manual"}
                          title="Hybrid Review: autotests run, then judges publish the final verdict"
                          onClick={() => {
                            if (effectiveMode !== "auto_manual") {
                              const copy = confirmIcpcJudgingMode({
                                next: "auto_manual",
                                scope: "problem",
                                problemLetter: p.letter,
                                problemTitle: p.title,
                                contestStatus: contest.status,
                              });
                              setPendingStateConfirm({
                                ...copy,
                                onConfirm: () =>
                                  runJudgingUpdate(p.id, () =>
                                    setIcpcProblemJudgingModeAction(contest.slug, p.id, "auto_manual"),
                                  ),
                              });
                            }
                          }}
                          className={`min-h-8 border-l border-line/40 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                            effectiveMode === "auto_manual"
                              ? "cursor-default bg-amber-500/25 text-amber-950 dark:text-amber-200"
                              : "text-ink/60 hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                          }`}
                        >
                          HYBRID
                        </button>
                        <button
                          type="button"
                          disabled={judgingDisabled}
                          aria-pressed={effectiveMode === "manual"}
                          title="Manual Only: judges grade submissions directly without autotests"
                          onClick={() => {
                            if (effectiveMode !== "manual") {
                              const copy = confirmIcpcJudgingMode({
                                next: "manual",
                                scope: "problem",
                                problemLetter: p.letter,
                                problemTitle: p.title,
                                contestStatus: contest.status,
                              });
                              setPendingStateConfirm({
                                ...copy,
                                onConfirm: () =>
                                  runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, "manual")),
                              });
                            }
                          }}
                          className={`min-h-8 border-l border-line/40 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                            effectiveMode === "manual"
                              ? "cursor-default bg-amber-500/25 text-amber-950 dark:text-amber-200"
                              : "text-ink/60 hover:bg-ink/10 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                          }`}
                        >
                          MANUAL
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => openColorEditor(p)}
                        aria-expanded={isColorOpen}
                        className={isColorOpen ? "btn text-xs" : "btn btn-ghost text-xs"}
                      >
                        <span
                          className="inline-block h-2.5 w-2.5 shrink-0 border border-line/60"
                          style={{ backgroundColor: p.balloonColor }}
                        />
                        {isColorOpen ? "CLOSE COLOR" : "COLOR"}
                      </button>
                      {p.hasStatementPdf && (
                        <a
                          href={`/api/icpc/${contest.slug}/problems/${p.id}/statement`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-ghost text-xs"
                        >
                          VIEW PDF ↗
                        </a>
                      )}
                      {!isPureNative && contest.domjudgeContestId && domjudge.ok && (
                        <button
                          type="button"
                          disabled={pending || runningAllModels}
                          onClick={() => runAction(() => resyncIcpcProblemAction(contest.slug, p.id))}
                          className="btn btn-ghost text-xs"
                        >
                          {p.domjudgeProblemId ? "RE-SYNC DJ" : "SYNC TO DJ"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingProblemId(isOpen ? null : p.id)}
                        className="btn text-xs"
                      >
                        {isOpen ? "CLOSE TWEAKS" : "QUICK TWEAKS & TL CHECK"}
                      </button>
                      {confirmDeleteProblemId === p.id ? (
                        <span className="flex items-center gap-1.5 border border-signal bg-signal/10 px-2 py-1">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              runAction(
                                () => deleteIcpcProblemAction(contest.slug, p.id),
                                () => setConfirmDeleteProblemId(null),
                              )
                            }
                            className="font-mono text-xs font-bold text-signal underline"
                          >
                            CONFIRM DELETE
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProblemId(null)}
                            className="font-mono text-xs text-ink/70"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => setConfirmDeleteProblemId(p.id)}
                          className="border border-signal/50 px-2 py-1 font-mono text-xs text-signal hover:bg-signal hover:text-white"
                        >
                          DELETE
                        </button>
                      )}
                    </div>
                  </div>

                  {isColorOpen && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveProblemColor(p);
                      }}
                      className="space-y-3 border-t-2 border-line/30 bg-surface/60 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="flex h-8 w-8 items-center justify-center border-2 border-line font-pixel text-xs"
                            style={{
                              backgroundColor: previewHex,
                              color: isLightHex(previewHex) ? "#13162b" : "#ffffff",
                            }}
                          >
                            {p.letter}
                          </span>
                          <div>
                            <p className="font-mono text-xs font-bold uppercase text-title">
                              Problem {p.letter} Color &amp; Balloon Label
                            </p>
                            <p className="font-term text-xs text-ink/70">
                              Updates scoreboard, contestant IDE, balloon runner, and print packet instantly.
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preset balloon colors">
                        {BALLOON_COLOR_PRESETS.map(([hex, label]) => {
                          const active = previewHex === hex;
                          return (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => {
                                setColorDraftHex(hex);
                                setColorDraftLabel(label);
                              }}
                              title={`${label} (${hex})`}
                              aria-label={`${label} (${hex})`}
                              aria-pressed={active}
                              className={`inline-flex h-7 items-center gap-1.5 border px-2 font-mono text-[11px] transition ${
                                active
                                  ? "border-line bg-panel font-bold ring-2 ring-acm"
                                  : "border-line/40 bg-panel/70 hover:border-line"
                              }`}
                            >
                              <span
                                className="inline-block h-3.5 w-3.5 border border-line/60"
                                style={{ backgroundColor: hex }}
                              />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3 items-end">
                        <div className="space-y-1">
                          <label htmlFor={`color-hex-${p.id}`} className="block font-term text-sm text-ink/75">
                            Custom Color (Hex)
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              aria-label={`Color picker for Problem ${p.letter}`}
                              value={previewHex}
                              onChange={(e) => setColorDraftHex(e.target.value.toUpperCase())}
                              className="h-10 w-12 shrink-0 cursor-pointer border-2 border-line bg-surface p-0.5"
                            />
                            <input
                              id={`color-hex-${p.id}`}
                              value={colorDraftHex}
                              onChange={(e) => setColorDraftHex(e.target.value.toUpperCase().slice(0, 7))}
                              placeholder="#EF4444"
                              className="h-10 w-full border-2 border-line bg-surface px-2.5 font-mono text-sm uppercase"
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={`color-label-${p.id}`} className="block font-term text-sm text-ink/75">
                            Balloon Name
                          </label>
                          <input
                            id={`color-label-${p.id}`}
                            value={colorDraftLabel}
                            onChange={(e) => setColorDraftLabel(e.target.value.slice(0, 40))}
                            placeholder="e.g. Red"
                            className="h-10 w-full border-2 border-line bg-surface px-3 font-term text-base"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={isSavingColor || !draftColorValid}
                            className="btn h-10 whitespace-nowrap text-xs"
                          >
                            {isSavingColor ? "SAVING…" : "SAVE COLOR"}
                          </button>
                          <button
                            type="button"
                            disabled={isSavingColor}
                            onClick={() => setColorEditProblemId(null)}
                            className="btn btn-ghost h-10 text-xs"
                          >
                            CANCEL
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {isOpen && (
                    <div className="space-y-5 border-t-2 border-line/30 pt-4">
                      <form
                        key={`${p.id}:${p.balloonColor}:${p.balloonLabel}`}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          runAction(() => tweakIcpcProblemAction(contest.slug, fd));
                        }}
                        className="space-y-4"
                      >
                        <input type="hidden" name="problemId" value={p.id} />
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="space-y-1 sm:col-span-2">
                            <label className="block font-term text-sm text-ink/75">Title</label>
                            <input
                              name="title"
                              defaultValue={p.title}
                              className="w-full border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Time Limit (ms)</label>
                            <div className="flex gap-1.5">
                              <input
                                id={`tl-${p.id}`}
                                name="timeLimitMs"
                                type="number"
                                min={100}
                                defaultValue={p.timeLimitMs}
                                className="w-full border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm"
                              />
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  const el = document.getElementById(`tl-${p.id}`) as HTMLInputElement | null;
                                  const proposed = Number(el?.value ?? p.timeLimitMs) || p.timeLimitMs;
                                  start(async () => {
                                    try {
                                      const res = await previewTimeLimitImpactAction(contest.slug, p.id, proposed);
                                      if (!res.ok) notify(res);
                                      else if (res.data) {
                                        setImpactPreview({
                                          problemId: p.id,
                                          proposedMs: proposed,
                                          teamImpact: res.data.teamImpact,
                                          modelCheck: res.data.modelCheck,
                                        });
                                      }
                                    } catch (err) {
                                      notify({
                                        ok: false,
                                        error: err instanceof Error ? err.message : "Could not preview time limit impact.",
                                      });
                                    }
                                  });
                                }}
                                className="btn btn-ghost text-xs whitespace-nowrap"
                              >
                                TEST TL
                              </button>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Memory (MB)</label>
                            <input
                              name="memoryLimitMb"
                              type="number"
                              min={16}
                              defaultValue={p.memoryLimitMb}
                              className="w-full border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Balloon Color</label>
                            <input
                              name="balloonColor"
                              type="color"
                              defaultValue={p.balloonColor}
                              className="h-9 w-full border-2 border-line bg-surface p-1"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Balloon Name</label>
                            <input
                              name="balloonLabel"
                              defaultValue={p.balloonLabel}
                              className="w-full border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-2">
                            <label className="block font-term text-sm text-ink/75">Swap Statement PDF (optional)</label>
                            <input
                              name="statementPdf"
                              type="file"
                              accept="application/pdf"
                              className="w-full border-2 border-line bg-surface px-2 py-1 text-sm"
                            />
                          </div>
                        </div>

                        {/* Optional single test add/update */}
                        <details className="border border-line/40 bg-surface p-3">
                          <summary className="cursor-pointer font-term text-sm font-semibold uppercase text-ink/80">
                            + Add / Replace Individual Test Case (Sample or Secret)
                          </summary>
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <input
                              name="testName"
                              placeholder="Test name (e.g. 03)"
                              className="border border-line bg-panel px-2.5 py-1.5 font-mono text-sm"
                            />
                            <select name="testBucket" className="border border-line bg-panel px-2.5 py-1.5 font-term text-sm">
                              <option value="sample">Sample (visible in IDE)</option>
                              <option value="secret">Secret (judge only)</option>
                            </select>
                            <textarea
                              name="testInput"
                              rows={3}
                              placeholder="Input (.in)"
                              className="border border-line bg-panel p-2 font-mono text-xs"
                            />
                            <textarea
                              name="testOutput"
                              rows={3}
                              placeholder="Expected Output (.ans)"
                              className="border border-line bg-panel p-2 font-mono text-xs"
                            />
                          </div>
                        </details>

                        {/* Impact Preview Box */}
                        {impactPreview && impactPreview.problemId === p.id && (
                          <div className="border-2 border-amber bg-amber/10 p-4 space-y-2 font-term text-sm">
                            <p className="font-bold uppercase">
                              Dry-Run Impact Preview for {(impactPreview.proposedMs / 1000).toFixed(2)}s Time Limit:
                            </p>
                            {impactPreview.teamImpact ? (
                              <ul className="list-disc pl-5 space-y-0.5">
                                <li>Safe ACs: {impactPreview.teamImpact.safeAcCount}</li>
                                <li className={impactPreview.teamImpact.acToTle.length > 0 ? "font-bold text-signal" : ""}>
                                  AC → TLE flips: {impactPreview.teamImpact.acToTle.length}
                                </li>
                                <li>Near-limit ACs (within 10%): {impactPreview.teamImpact.acNearLimit.length}</li>
                                <li>TLEs that may pass: {impactPreview.teamImpact.tleMayPass.length}</li>
                              </ul>
                            ) : (
                              <p className="text-ink/70">
                                {isPureNative
                                  ? "No team submissions judged yet for this problem."
                                  : "No DOMjudge team submissions judged yet for this problem."}
                              </p>
                            )}
                            {impactPreview.modelCheck.results.length > 0 && (
                              <div className="pt-1">
                                <p className="font-semibold">Model Solutions:</p>
                                {impactPreview.modelCheck.results.map((r) => (
                                  <p key={r.id} className="font-mono text-xs">
                                    • {r.name} ({r.expectedVerdict}): {r.message}
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <button type="submit" disabled={pending} className="btn text-xs">
                          SAVE &amp; PUSH TWEAKS
                        </button>
                      </form>

                      {/* Model Solutions Section */}
                      <div className="border-t border-line/30 pt-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="font-term text-sm font-bold uppercase text-ink/80">
                            Model / Jury Solutions ({p.solutions.length})
                          </h4>
                          {!isPureNative && p.solutions.length > 0 && contest.domjudgeContestId && domjudge.ok && (
                            <button
                              type="button"
                              disabled={pending || runningAllModels || runningModelProblemId !== null || !p.domjudgeProblemId}
                              title={!p.domjudgeProblemId ? "Sync problem to DOMjudge first" : undefined}
                              onClick={() => {
                                setRunningModelProblemId(p.id);
                                runAction(async () => {
                                  try {
                                    return await runModelSolutionsAction(contest.slug, p.id);
                                  } finally {
                                    setRunningModelProblemId(null);
                                  }
                                });
                              }}
                              className="btn text-xs"
                            >
                              {runningModelProblemId === p.id
                                ? "RUNNING ON DOMJUDGE…"
                                : "▶ RUN MODEL SOLUTIONS ON DOMJUDGE"}
                            </button>
                          )}
                        </div>
                        {p.solutions.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {p.solutions.map((s) => {
                              const matched = s.lastVerdict !== null && s.lastVerdict === s.expectedVerdict;
                              const mismatched = s.lastVerdict !== null && s.lastVerdict !== s.expectedVerdict;
                              return (
                                <span
                                  key={s.id}
                                  className={`border px-2.5 py-1 font-mono text-xs ${
                                    matched
                                      ? "border-acm/60 bg-acm/10 text-acm-dark"
                                      : mismatched
                                        ? "border-signal/60 bg-signal/10 text-signal"
                                        : "border-line/50 bg-surface"
                                  }`}
                                >
                                  {s.name} · exp {s.expectedVerdict}
                                  {s.lastVerdict ? ` · got ${s.lastVerdict}${matched ? " ✓" : " ✗"}` : " · not run"}
                                  {s.lastMaxRuntimeMs != null ? ` · ${s.lastMaxRuntimeMs}ms` : ""}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        <details className="border border-line/40 bg-surface p-3">
                          <summary className="cursor-pointer font-term text-sm font-semibold">
                            + Add Model Solution
                          </summary>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const form = e.currentTarget;
                              const fd = new FormData(form);
                              runAction(() => saveModelSolutionAction(contest.slug, fd), () => form.reset());
                            }}
                            className="mt-3 space-y-2"
                          >
                            <input type="hidden" name="problemId" value={p.id} />
                            <div className="grid gap-2 sm:grid-cols-3">
                              <input
                                name="name"
                                required
                                placeholder="main_ac.cpp"
                                className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs"
                              />
                              <select name="language" className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs">
                                <option value="cpp">C++</option>
                                <option value="python">Python</option>
                                <option value="java">Java</option>
                              </select>
                              <select name="expectedVerdict" className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs">
                                <option value="AC">Expect AC</option>
                                <option value="TLE">Expect TLE</option>
                                <option value="WA">Expect WA</option>
                                <option value="MLE">Expect MLE</option>
                                <option value="RTE">Expect RTE</option>
                              </select>
                            </div>
                            <textarea
                              name="sourceCode"
                              required
                              rows={4}
                              placeholder="Paste reference solution code..."
                              className="w-full border border-line bg-panel p-2 font-mono text-xs"
                            />
                            <button type="submit" disabled={pending} className="btn btn-ghost text-xs">
                              SAVE MODEL SOLUTION
                            </button>
                          </form>
                        </details>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </div>
          )}
        </div>
      )}

      {/* TAB 3: TEAMS, FORMS & PRINTABLES */}
      {tab === "teams" && (
        <div className="space-y-5">
          {/* Sub-View Bar */}
          <SubTabs
            label="Teams & Seats sections"
            activeId={effectiveTeamsView}
            onChange={selectTeamsSub}
            tabIdPrefix="teams-tab"
            panelIdPrefix="teams-panel"
            tabs={[
              { id: "roster", icon: "📋", label: "Roster", count: teams.length },
              { id: "import", icon: "➕", label: "Add / Import" },
              ...(contextVis.showLabTools
                ? [{ id: "checkin" as const, icon: "🪑", label: "Lab Check-In" }]
                : []),
            ]}
            trailing={
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={walkInOpen ? "selected" : "secondary"}
                  aria-expanded={walkInOpen}
                  onClick={() => setWalkInOpen((v) => !v)}
                >
                  {walkInOpen ? "✕ Close Walk-In" : contextVis.showLabTools ? "+ Walk-In & Print" : "+ Quick Add"}
                </Button>
                {contextVis.showLabTools && teams.length > 0 && (
                  <ButtonLink
                    href={`/icpc/${encodeURIComponent(contest.slug)}/print`}
                    variant="primary"
                    size="sm"
                  >
                    Print packets ↗
                  </ButtonLink>
                )}
              </>
            }
          />

          {/* Quick Walk-In & Print (collapsible) */}
          {walkInOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              start(async () => {
                try {
                  const res = await createWalkInTeamAction(contest.slug, fd);
                  if (res.ok && res.data?.printUrl) {
                    form.reset();
                    setWalkInSeatOverride(null);
                    router.refresh();
                    const popup = window.open(res.data.printUrl, "_blank", "noopener,noreferrer");
                    notify(
                      {
                        ok: true,
                        message: popup
                          ? res.message
                          : `${res.message ?? "Walk-in team created."} (Popup blocked — use the print link.)`,
                      },
                      { href: res.data.printUrl, hrefLabel: "OPEN PRINT PACKET ↗" },
                    );
                  } else {
                    notify(res);
                  }
                } catch (err) {
                  notify({ ok: false, error: err instanceof Error ? err.message : "Could not create walk-in team." });
                }
              });
            }}
            className="border-2 border-acm bg-acm/5 p-5 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-pixel text-sm text-title">1-CLICK WALK-IN TEAM &amp; ON-DEMAND PRINT</h2>
                <p className="font-term text-base text-ink/75">
                  Someone forgot to register? Type a team name and press Enter to create credentials and open their printable desk packet.
                </p>
              </div>
              {suggestedWalkIn && (
                <Badge tone="info">
                  Next open seat: {suggestedWalkIn.lab} · {suggestedWalkIn.seat}
                </Badge>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <input
                name="name"
                required
                placeholder="Team Name"
                className="border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
              <input
                name="lab"
                value={walkInSeatOverride ? walkInSeatOverride.lab : (suggestedWalkIn?.lab ?? "")}
                onChange={(e) =>
                  setWalkInSeatOverride({
                    lab: e.target.value,
                    seat: walkInSeatOverride ? walkInSeatOverride.seat : (suggestedWalkIn?.seat ?? ""),
                  })
                }
                placeholder="Lab (e.g. Lab 302)"
                className="border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
              <input
                name="seat"
                value={walkInSeatOverride ? walkInSeatOverride.seat : (suggestedWalkIn?.seat ?? "")}
                onChange={(e) =>
                  setWalkInSeatOverride({
                    lab: walkInSeatOverride ? walkInSeatOverride.lab : (suggestedWalkIn?.lab ?? ""),
                    seat: e.target.value,
                  })
                }
                placeholder="Seat (e.g. PC-19)"
                className="border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? "Creating…" : "Create & Print ↗"}
              </Button>
              <input
                name="memberEmails"
                placeholder="Member Arena emails (optional, comma-separated — auto-enrolls in IDE Contest Mode)"
                className="sm:col-span-4 border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs"
              />
            </div>
          </form>
          )}

          {/* Forms Importer + CSV Importer */}
          {effectiveTeamsView === "import" && (
          <div id="teams-panel-import" role="tabpanel" aria-labelledby="teams-tab-import">
          <div id="studio-teams-import" className="scroll-mt-24 grid gap-6 xl:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const teamNameFieldId = String(fd.get("teamNameFieldId") ?? "").trim();
                if (!teamNameFieldId) {
                  if (selectedForm) {
                    setFormMappingOverride({ formId: selectedForm.id, open: true });
                  }
                  notify({
                    ok: false,
                    error: "Select the Team Name column from the form before importing.",
                  });
                  return;
                }
                runAction(() => importTeamsFromFormAction(contest.slug, fd));
              }}
              className="border-2 border-line bg-panel p-5 space-y-3"
            >
              <h3 className="font-pixel text-xs text-title">IMPORT TEAMS FROM ARENA FORM</h3>
              {lazySections.errors.forms ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border border-signal/50 bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
                >
                  <span>{lazySections.errors.forms}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void ensureSection("forms", { force: true })}
                  >
                    Retry
                  </Button>
                </div>
              ) : lazySections.loading.forms || (canManageForms && !lazySections.loaded.forms) ? (
                <p role="status" aria-live="polite" className="font-mono text-xs text-ink/65">
                  Loading Arena forms…
                </p>
              ) : availableForms.length === 0 ? (
                <p className="font-term text-base text-ink/70">No Arena forms found yet.</p>
              ) : (
                <>
                  <select
                    name="formId"
                    aria-label="Arena registration form"
                    value={effectiveSelectedFormId}
                    onChange={(e) => setSelectedFormId(e.target.value)}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                  >
                    {availableForms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title} ({f.category})
                      </option>
                    ))}
                  </select>

                  {selectedForm && (() => {
                    const hasAutoMatch = Boolean(selectedForm.suggestedMapping?.teamNameFieldId);
                    const isFormMappingOpen =
                      formMappingOverride?.formId === selectedForm.id
                        ? formMappingOverride.open
                        : !hasAutoMatch;
                    const mappedFieldCount = [
                      selectedForm.suggestedMapping?.teamNameFieldId,
                      selectedForm.suggestedMapping?.affiliationFieldId,
                      selectedForm.suggestedMapping?.categoryFieldId,
                      ...(selectedForm.suggestedMapping?.memberNameFieldIds ?? []),
                      ...(selectedForm.suggestedMapping?.memberStudentIdFieldIds ?? []),
                      ...(selectedForm.suggestedMapping?.memberEmailFieldIds ?? []),
                    ].filter(Boolean).length;
                    return (
                      <div key={selectedForm.id} className="space-y-2.5">
                        <CollapsibleCard
                          title={hasAutoMatch ? "Edit field mapping" : "Map form fields"}
                          subtitle={
                            hasAutoMatch
                              ? `${mappedFieldCount} field${mappedFieldCount === 1 ? "" : "s"} auto-matched — ready for 1-click import (deduplicates existing teams).`
                              : "Select which form question maps to Team Name and optional member fields."
                          }
                          badge={hasAutoMatch ? <Badge tone="success">Auto-matched ✓</Badge> : undefined}
                          open={isFormMappingOpen}
                          onOpenChange={(nextOpen) =>
                            setFormMappingOverride({ formId: selectedForm.id, open: nextOpen })
                          }
                          bodyClassName="space-y-2.5"
                        >
                          <div className="grid gap-2 sm:grid-cols-2">
                            <select
                              name="teamNameFieldId"
                              aria-label="Team Name field"
                              defaultValue={selectedForm.suggestedMapping?.teamNameFieldId ?? ""}
                              className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                            >
                              <option value="">Team Name field…</option>
                              {selectedForm.fields.map((fl) => (
                                <option key={fl.id} value={fl.id}>
                                  {fl.label}
                                </option>
                              ))}
                            </select>
                            <select
                              name="affiliationFieldId"
                              aria-label="Affiliation field"
                              defaultValue={selectedForm.suggestedMapping?.affiliationFieldId ?? ""}
                              className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                            >
                              <option value="">Affiliation field (optional)</option>
                              {selectedForm.fields.map((fl) => (
                                <option key={fl.id} value={fl.id}>
                                  {fl.label}
                                </option>
                              ))}
                            </select>
                            <select
                              name="categoryFieldId"
                              aria-label="Category field"
                              defaultValue={selectedForm.suggestedMapping?.categoryFieldId ?? ""}
                              className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm sm:col-span-2"
                            >
                              <option value="">Category field (optional)</option>
                              {selectedForm.fields.map((fl) => (
                                <option key={fl.id} value={fl.id}>
                                  {fl.label}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2">
                            {([0, 1, 2] as const).map((idx) => (
                              <div key={idx} className="contents">
                                <select
                                  name={`member${idx + 1}NameFieldId`}
                                  aria-label={`Member ${idx + 1} Name field`}
                                  defaultValue={selectedForm.suggestedMapping?.memberNameFieldIds[idx] ?? ""}
                                  className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                                >
                                  <option value="">Member {idx + 1} Name (optional)</option>
                                  {selectedForm.fields.map((fl) => (
                                    <option key={fl.id} value={fl.id}>
                                      {fl.label}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  name={`member${idx + 1}StudentIdFieldId`}
                                  aria-label={`Member ${idx + 1} Student ID field`}
                                  defaultValue={selectedForm.suggestedMapping?.memberStudentIdFieldIds[idx] ?? ""}
                                  className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                                >
                                  <option value="">Member {idx + 1} Student ID (optional)</option>
                                  {selectedForm.fields.map((fl) => (
                                    <option key={fl.id} value={fl.id}>
                                      {fl.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ))}
                          </div>

                          <details
                            open={selectedForm.suggestedMapping?.memberEmailFieldIds.some(Boolean) || undefined}
                            className="border border-line/40 bg-surface/50 px-2.5 py-2"
                          >
                            <summary className="cursor-pointer font-term text-xs uppercase text-ink/75">
                              Member Email fields (optional — only needed if your form collects emails)
                            </summary>
                            <div className="mt-2 grid gap-2 sm:grid-cols-3">
                              {([0, 1, 2] as const).map((idx) => (
                                <select
                                  key={idx}
                                  name={`member${idx + 1}EmailFieldId`}
                                  aria-label={`Member ${idx + 1} Email field`}
                                  defaultValue={selectedForm.suggestedMapping?.memberEmailFieldIds[idx] ?? ""}
                                  className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                                >
                                  <option value="">Member {idx + 1} Email</option>
                                  {selectedForm.fields.map((fl) => (
                                    <option key={fl.id} value={fl.id}>
                                      {fl.label}
                                    </option>
                                  ))}
                                </select>
                              ))}
                            </div>
                          </details>
                        </CollapsibleCard>
                      </div>
                    );
                  })()}
                  <p className="font-term text-xs text-ink/65">
                    The form submitter&apos;s Arena account is linked automatically. Re-running import safely skips already-imported teams.
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <select name="usernameMode" aria-label="Username generation mode" className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm">
                      <option value="slug">Usernames from Team Name (slug)</option>
                      <option value="prefix">Sequential Prefix (team01…)</option>
                    </select>
                    <input
                      name="prefix"
                      defaultValue="team"
                      placeholder="Prefix (if sequential)"
                      className="border border-line bg-surface px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>

                  <textarea
                    name="labSpecText"
                    rows={2}
                    placeholder={"Auto-assign labs (optional):\nLab 301: 20\nLab 302: 25"}
                    className="w-full border border-line bg-surface p-2 font-mono text-xs"
                  />

                  <Button type="submit" variant="primary" size="sm" disabled={pending}>
                    {pending
                      ? "Importing…"
                      : selectedForm?.suggestedMapping?.teamNameFieldId
                        ? "Import Teams (Auto-Matched ✓)"
                        : "Import from Form"}
                  </Button>
                </>
              )}
            </form>

            <div
              onTouchStart={(e) => {
                if ((e.target as HTMLElement | null)?.closest("input,textarea,select")) {
                  teamSwipeStartRef.current = null;
                  return;
                }
                const t = e.touches[0];
                if (t) teamSwipeStartRef.current = { x: t.clientX, y: t.clientY };
              }}
              onTouchEnd={(e) => {
                const startPt = teamSwipeStartRef.current;
                teamSwipeStartRef.current = null;
                const t = e.changedTouches[0];
                if (!startPt || !t) return;
                const dx = t.clientX - startPt.x;
                const dy = t.clientY - startPt.y;
                if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
                  setTeamAddCardMode(dx < 0 ? "single" : "bulk");
                }
              }}
              className="border-2 border-line bg-panel p-5 space-y-4"
            >
              {/* Card Mode Switcher (Click or Swipe) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/30 pb-3">
                <div className="inline-flex border-2 border-line bg-surface p-0.5">
                  <button
                    type="button"
                    onClick={() => setTeamAddCardMode("bulk")}
                    className={`px-2.5 py-1 font-pixel text-[10px] transition-colors ${
                      teamAddCardMode === "bulk" ? "bg-acm text-white" : "text-ink/75 hover:text-ink"
                    }`}
                  >
                    BULK CSV / SHEETS
                  </button>
                  <button
                    type="button"
                    onClick={() => setTeamAddCardMode("single")}
                    className={`px-2.5 py-1 font-pixel text-[10px] transition-colors ${
                      teamAddCardMode === "single" ? "bg-acm text-white" : "text-ink/75 hover:text-ink"
                    }`}
                  >
                    + REGISTER 1 TEAM
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Switch to Bulk CSV / Sheets"
                    onClick={() => setTeamAddCardMode("bulk")}
                    disabled={teamAddCardMode === "bulk"}
                    className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-xs disabled:opacity-35 hover:border-line"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    aria-label="Switch to Register Single Team"
                    onClick={() => setTeamAddCardMode("single")}
                    disabled={teamAddCardMode === "single"}
                    className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-xs disabled:opacity-35 hover:border-line"
                  >
                    ›
                  </button>
                </div>
              </div>

              {teamAddCardMode === "bulk" ? (
                <form
                  key="bulk-team-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fd = new FormData(form);
                    runAction(() => importTeamsCsvAction(contest.slug, fd), () => form.reset());
                  }}
                  className="space-y-3"
                >
                  <h3 className="font-pixel text-xs text-title">BULK PASTE CSV / SHEETS TEAMS</h3>
                  <textarea
                    name="csvText"
                    rows={4}
                    required
                    placeholder={"Paste 1 team per line, CSV, or copy-paste from Excel / Google Sheets:\nTeam Name,Affiliation,Category,Lab,Seat,Member 1,Email 1\nBit Wizards,PSUT,Official,Lab 301,PC-01,Ahmad,ahmad@psut.edu.jo"}
                    className="w-full border-2 border-line bg-surface p-2 font-mono text-xs"
                  />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <select name="usernameMode" className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm">
                      <option value="slug">Usernames from Team Name (slug)</option>
                      <option value="prefix">Sequential Prefix (team01…)</option>
                    </select>
                    <input
                      name="prefix"
                      defaultValue="team"
                      placeholder="Prefix"
                      className="border border-line bg-surface px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                  <textarea
                    name="labSpecText"
                    rows={2}
                    placeholder={"Auto-assign labs if omitted in CSV (optional):\nLab 301: 20\nLab 302: 25"}
                    className="w-full border border-line bg-surface p-2 font-mono text-xs"
                  />
                  <button type="submit" disabled={pending} className="btn text-xs">
                    {pending ? "GENERATING…" : "GENERATE TEAMS & PASSCODES"}
                  </button>
                </form>
              ) : (
                <form
                  key="single-team-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const fd = new FormData(form);
                    runAction(() => registerSingleTeamAction(contest.slug, fd), () => form.reset());
                  }}
                  className="space-y-3"
                >
                  <div>
                    <h3 className="font-pixel text-xs text-title">REGISTER SINGLE TEAM</h3>
                    <p className="font-term text-sm text-ink/70">
                      Add one team with optional members, desk assignment, and automatic passcode generation.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      name="name"
                      required
                      maxLength={80}
                      placeholder="Team Name *"
                      className="sm:col-span-2 border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                    />
                    <input
                      name="affiliation"
                      maxLength={80}
                      placeholder="Affiliation (e.g. PSUT)"
                      className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                    />
                    <select name="category" defaultValue="official" className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm">
                      <option value="official">Official</option>
                      <option value="unofficial">Unofficial</option>
                      <option value="guest">Guest</option>
                    </select>
                    <input
                      name="lab"
                      maxLength={40}
                      placeholder="Lab (optional, e.g. Lab 301)"
                      className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                    />
                    <input
                      name="seat"
                      maxLength={24}
                      placeholder="Seat (optional, e.g. PC-05)"
                      className="border border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                    />
                    <select name="usernameMode" className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm">
                      <option value="slug">Username from Team Name (slug)</option>
                      <option value="prefix">Sequential Prefix (team01…)</option>
                    </select>
                    <input
                      name="prefix"
                      defaultValue="team"
                      placeholder="Prefix (if sequential)"
                      className="border border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>

                  <details className="border border-line/40 bg-surface p-2.5">
                    <summary className="cursor-pointer font-term text-xs font-semibold uppercase text-ink/80">
                      + Team Members (Optional · up to 3)
                    </summary>
                    <div className="mt-2 space-y-1.5">
                      {[1, 2, 3].map((n) => (
                        <div key={n} className="grid gap-1.5 sm:grid-cols-2">
                          <input
                            name={`member${n}Name`}
                            placeholder={`Member ${n} Name`}
                            className="border border-line/60 bg-panel px-2 py-1 font-term text-sm"
                          />
                          <input
                            name={`member${n}Email`}
                            type="email"
                            placeholder={`Member ${n} Email (optional)`}
                            className="border border-line/60 bg-panel px-2 py-1 font-mono text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </details>

                  <button type="submit" disabled={pending} className="btn text-xs">
                    {pending ? "REGISTERING…" : "REGISTER & ADD TEAM"}
                  </button>
                </form>
              )}
            </div>
          </div>
          </div>
          )}

          {/* Live Lab Check-In Desk Grid */}
          {effectiveTeamsView === "checkin" && contextVis.showLabTools && (
            <div id="teams-panel-checkin" role="tabpanel" aria-labelledby="teams-tab-checkin">
            {teams.length > 0 ? (
              <LabCheckInGrid
                teams={teams}
                serverNowMs={serverNowMs}
                onRefresh={() => router.refresh()}
                onSelectTeam={setSelectedTeamId}
              />
            ) : (
              <div className="border-2 border-line bg-panel p-6 font-term text-base text-ink/70">
                No teams registered yet. Import or add teams first to track lab check-ins.
              </div>
            )}
            </div>
          )}

          {/* Roster Table */}
          {effectiveTeamsView === "roster" && (
          <div id="teams-panel-roster" role="tabpanel" aria-labelledby="teams-tab-roster">
          <div id="studio-teams-roster" className="scroll-mt-24 border-2 border-line bg-panel p-5 space-y-4">
            {!isPureNative &&
              !domjudge.skipped &&
              (!domjudge.configured ||
                !domjudge.ok ||
                !contest.domjudgeContestId ||
                domjudge.contestLinkStatus === "not_found") && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 px-3 py-2 font-term text-sm text-ink"
              >
                <span>
                  {!domjudge.configured
                    ? "This contest uses DOMjudge, which is not configured on this server — switch to Native PXL to run without DOMjudge."
                    : !domjudge.ok
                      ? "DOMjudge backend is currently unreachable — check pxl-domjudge in Coolify before syncing teams, or switch to Native PXL."
                      : !contest.domjudgeContestId
                        ? "This contest uses DOMjudge, but no DOMjudge Contest ID is linked yet — link one in Settings or switch to Native PXL to run without DOMjudge."
                        : `Linked DOMjudge contest "${contest.domjudgeContestId}" was not found in DOMjudge — fix the ID in Settings or switch to Native PXL.`}
                </span>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => jumpToStudioSection("infra", "studio-native-engine")}
                  >
                    USE NATIVE PXL →
                  </Button>
                  {domjudge.configured &&
                    domjudge.ok &&
                    (!contest.domjudgeContestId || domjudge.contestLinkStatus === "not_found") && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => jumpToStudioSection("settings", "studio-domjudge-link")}
                      >
                        {!contest.domjudgeContestId ? "LINK IN SETTINGS →" : "FIX IN SETTINGS →"}
                      </Button>
                    )}
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={teamQuery}
                  onChange={(e) => {
                    setTeamQuery(e.target.value);
                    setTeamPage(1);
                  }}
                  placeholder="Search team, member name, email, username, lab, seat…"
                  className="min-w-56 border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                />
                {rosterLabs.length > 0 && (
                  <select
                    aria-label="Filter roster by lab"
                    value={teamLabFilter}
                    onChange={(e) => {
                      setTeamLabFilter(e.target.value);
                      setTeamPage(1);
                    }}
                    className="border-2 border-line/60 bg-surface px-2 py-1.5 font-mono text-xs"
                  >
                    <option value="ALL">All Labs</option>
                    <option value="__UNASSIGNED__">Unassigned Lab</option>
                    {rosterLabs.map((lab) => (
                      <option key={lab} value={lab}>
                        {lab}
                      </option>
                    ))}
                  </select>
                )}
                {rosterCategories.length > 1 && (
                  <select
                    aria-label="Filter roster by category"
                    value={teamCategoryFilter}
                    onChange={(e) => {
                      setTeamCategoryFilter(e.target.value);
                      setTeamPage(1);
                    }}
                    className="border-2 border-line/60 bg-surface px-2 py-1.5 font-mono text-xs"
                  >
                    <option value="ALL">All Categories</option>
                    {rosterCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Filter roster by check-in status"
                  value={teamCheckinFilter}
                  onChange={(e) => {
                    setTeamCheckinFilter(e.target.value as typeof teamCheckinFilter);
                    setTeamPage(1);
                  }}
                  className="border-2 border-line/60 bg-surface px-2 py-1.5 font-mono text-xs"
                >
                  <option value="all">All Check-in</option>
                  <option value="checked_in">Checked In</option>
                  <option value="missing">Not Checked In</option>
                </select>
                <button
                  type="button"
                  onClick={() => setRevealPasscodes((v) => !v)}
                  className="btn btn-ghost text-xs"
                >
                  {revealPasscodes ? "HIDE PASSCODES" : "SHOW PASSCODES"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isPureNative && (
                  <button
                    type="button"
                    disabled={pending}
                    title={
                      !domjudge.configured
                        ? "DOMjudge env vars are not configured on this server"
                        : domjudge.skipped
                          ? "Sync roster to DOMjudge contest"
                          : !domjudge.ok
                            ? "DOMjudge backend is currently unreachable"
                            : !contest.domjudgeContestId
                              ? "Link or create a DOMjudge Contest ID in Settings first"
                              : domjudge.contestLinkStatus === "not_found"
                                ? "Linked DOMjudge Contest ID was not found — fix in Settings first"
                                : undefined
                    }
                    onClick={() =>
                      runAction(
                        () => syncTeamsToDomjudgeAction(contest.slug),
                        undefined,
                        !contest.domjudgeContestId || domjudge.contestLinkStatus === "not_found",
                      )
                    }
                    className="btn btn-ghost text-xs"
                  >
                    {pending ? "SYNCING…" : "SYNC TO DOMJUDGE"}
                  </button>
                )}
                <Link href={`/icpc/${contest.slug}/print`} className="btn text-xs">
                  BULK PRINT / DOWNLOAD ALL
                </Link>
              </div>
            </div>

            {filteredTeams.length > ROSTER_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 border border-line/35 bg-surface px-3 py-1.5 font-mono text-xs text-ink/80">
                <span>
                  Showing {(safeRosterPage - 1) * ROSTER_PAGE_SIZE + 1}–
                  {Math.min(safeRosterPage * ROSTER_PAGE_SIZE, filteredTeams.length)} of {filteredTeams.length} teams
                  {filteredTeams.length !== teams.length ? ` (${teams.length} total)` : ""}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeRosterPage <= 1}
                    onClick={() => setTeamPage((p) => Math.max(1, p - 1))}
                    className="border border-line/50 bg-panel px-2 py-0.5 font-bold disabled:opacity-40"
                  >
                    ◂ Prev
                  </button>
                  <span>
                    Page {safeRosterPage}/{rosterPageCount}
                  </span>
                  <button
                    type="button"
                    disabled={safeRosterPage >= rosterPageCount}
                    onClick={() => setTeamPage((p) => Math.min(rosterPageCount, p + 1))}
                    className="border border-line/50 bg-panel px-2 py-0.5 font-bold disabled:opacity-40"
                  >
                    Next ▸
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left font-term text-base">
                <thead>
                  <tr className="border-b-2 border-line/40 text-xs uppercase text-ink/70">
                    <th className="py-2 pr-3">Team &amp; Members</th>
                    <th className="py-2 pr-3">Username</th>
                    <th className="py-2 pr-3">Passcode</th>
                    <th className="py-2 pr-3">Lab / Seat</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedTeams.map((t) => (
                    <tr key={t.id} className="border-b border-line/20">
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          onClick={() => setSelectedTeamId(t.id)}
                          className="text-left font-semibold text-title hover:text-acm-dark hover:underline"
                        >
                          {t.name}
                        </button>
                        {t.affiliation && <p className="text-xs text-ink/60">{t.affiliation}</p>}
                        {t.members.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {t.members.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setSelectedTeamId(t.id)}
                                title={m.email ?? m.displayName}
                                className="border border-line/30 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink/80 hover:border-acm hover:text-acm-dark"
                              >
                                👤 {m.displayName}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-sm">{t.loginUsername}</td>
                      <td className="py-2.5 pr-3 font-mono text-sm">
                        {revealPasscodes ? t.passcode : "••••-••••"}
                      </td>
                      <td className="py-2.5 pr-3">
                        <form
                          key={`${t.id}:${t.lab ?? ""}:${t.seat ?? ""}`}
                          onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            runAction(() =>
                              updateTeamSeatAction(
                                contest.slug,
                                t.id,
                                String(fd.get("lab") ?? ""),
                                String(fd.get("seat") ?? ""),
                              ),
                            );
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            name="lab"
                            defaultValue={t.lab ?? ""}
                            placeholder="Lab"
                            className="w-24 border border-line/50 bg-surface px-2 py-0.5 text-sm"
                          />
                          <input
                            name="seat"
                            defaultValue={t.seat ?? ""}
                            placeholder="Seat"
                            className="w-20 border border-line/50 bg-surface px-2 py-0.5 font-mono text-xs"
                          />
                          <button type="submit" disabled={pending} className="border border-line/50 px-2 py-0.5 text-xs hover:bg-surface">
                            Save
                          </button>
                        </form>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedTeamId(t.id)}
                            className="border border-acm/60 bg-acm/10 px-2 py-1 font-mono text-[11px] font-bold text-acm-dark hover:bg-acm hover:text-white"
                          >
                            DETAILS
                          </button>
                          <Link
                            href={`/icpc/${contest.slug}/print?team=${t.id}`}
                            target="_blank"
                            className="btn btn-ghost text-xs"
                          >
                            PRINT ↗
                          </Link>
                          {confirmDeleteTeamId === t.id ? (
                            <span className="inline-flex items-center gap-1 border border-signal bg-signal/10 px-1.5 py-0.5">
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() =>
                                  runAction(
                                    () => deleteIcpcTeamAction(contest.slug, t.id),
                                    () => {
                                      setConfirmDeleteTeamId(null);
                                      if (selectedAdjTeam?.id === t.id) {
                                        const next = teams.find((x) => x.id !== t.id) ?? null;
                                        setAdjTeamId(next?.id ?? "");
                                        setAdjPenaltyInput(String(next?.penaltyAdjustmentMin ?? 0));
                                        setAdjCategory(
                                          next?.category === "unofficial" || next?.category === "guest"
                                            ? next.category
                                            : "official",
                                        );
                                        setAdjDisqualified(next?.isDisqualified ?? false);
                                      }
                                    },
                                  )
                                }
                                className="font-mono text-[11px] font-bold text-signal underline"
                              >
                                CONFIRM
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTeamId(null)}
                                className="font-mono text-[11px] text-ink/70"
                              >
                                ✕
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => setConfirmDeleteTeamId(t.id)}
                              className="border border-signal/40 px-2 py-1 font-mono text-[11px] text-signal hover:bg-signal hover:text-white"
                            >
                              DEL
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredTeams.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-ink/60">
                        No teams yet. Import from an Arena Form, paste CSV, or add a Walk-In team above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </div>
          )}
        </div>
      )}

      {/* TAB 4: CEREMONY, AWARDS, BALLOONS & POST-CONTEST */}
      {tab === "ceremony" && (
        <CeremonyTab
          contest={contest}
          problems={problems}
          teams={teams}
          ceremonyConfig={ceremonyConfig}
          initialExportPolicy={initialExportPolicy}
          standingsPolicy={standingsPolicy}
          upsolvingPolicy={upsolvingPolicy}
          codeArchivePolicy={codeArchivePolicy}
          codeArchiveStats={codeArchiveStats}
          ceremonyLoading={Boolean(lazySections.loading.ceremony)}
          ceremonyLoaded={Boolean(lazySections.loaded.ceremony)}
          ceremonyError={lazySections.errors.ceremony ?? null}
          onRetryCeremony={() => void ensureSection("ceremony", { force: true })}
          pending={pending}
          onRunAction={runAction}
          onNotify={notify}
          onSetFlash={setFlash}
          onRefresh={() => router.refresh()}
          onOpenBalloonRules={() => jumpToStudioSection("settings", "studio-balloon-rules")}
          onOpenWrapUp={() => setWrapUpOpen(true)}
        />
      )}

      {/* SETTINGS & RECOVERY */}
      {tab === "settings" && (
        <div className="space-y-5">
          <SubTabs
            label="Settings sections"
            activeId={settingsView}
            onChange={selectSettingsSub}
            tabIdPrefix="settings-tab"
            panelIdPrefix="settings-panel"
            tabs={[
              { id: "general", icon: "🗓", label: "General & Schedule" },
              { id: "registration", icon: "📝", label: "Registration & Format" },
              { id: "policy", icon: "⚖", label: "Penalties & Policy" },
              {
                id: "audit",
                icon: "📜",
                label: "Audit Log & Danger",
                count: lazySections.loaded.audit ? auditLog.length : undefined,
              },
            ]}
          />

          {settingsView === "audit" && (
            <div id="settings-panel-audit" role="tabpanel" aria-labelledby="settings-tab-audit" className="space-y-5">
            <section id="studio-audit-log" className="scroll-mt-24 rounded-[2px] border-[1.5px] border-line-soft bg-panel p-6 space-y-4">
              <div>
                <h2 className="font-pixel text-sm text-title">
                  CONTEST AUDIT LOG{lazySections.loaded.audit ? ` (LATEST ${auditLog.length})` : ""}
                </h2>
                <p className="font-term text-base text-ink/70">
                  Append-only record of manual verdicts, overrides, freeze/unfreeze actions, clock shifts, status changes, and team penalty/DQ adjustments.
                </p>
              </div>
              {lazySections.errors.audit ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border border-signal/50 bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
                >
                  <span>{lazySections.errors.audit}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void ensureSection("audit", { force: true })}
                  >
                    Retry
                  </Button>
                </div>
              ) : lazySections.loading.audit || !lazySections.loaded.audit ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="border border-line/25 bg-surface px-4 py-6 text-center font-mono text-xs text-ink/65"
                >
                  Loading contest audit log…
                </p>
              ) : auditLog.length === 0 ? (
                <p className="border border-line/25 bg-surface px-4 py-6 text-center font-mono text-xs text-ink/65">
                  No critical judge or admin actions recorded yet for this contest.
                </p>
              ) : (
                <div className="overflow-x-auto border border-line/30 bg-surface">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-line/25 bg-panel/70 text-[11px] uppercase text-ink/70">
                      <tr>
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Actor</th>
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/15">
                      {auditLog.map((entry) => (
                        <tr key={entry.id} className="hover:bg-panel/40">
                          <td className="px-3 py-2 whitespace-nowrap text-ink/65">
                            {dateTimeSecFmt.format(new Date(entry.createdAt))}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-bold text-ink">
                            {entry.actorName}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className="border border-line/30 bg-panel px-1.5 py-0.5 text-[10px] uppercase">
                              {entry.action.replace(/_/g, " ")}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-ink/85">{entry.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Danger Zone · Delete Contest */}
            <section className="rounded-[2px] border-2 border-signal bg-panel p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-pixel text-xs text-signal">DANGER ZONE · DELETE CONTEST</p>
                  <p className="font-term text-sm text-ink/70">
                    Permanently removes this contest, its teams, passcodes, balloons, and uploaded problem files from Arena.
                    {contest.domjudgeContestId
                      ? ` (DOMjudge's API does not expose contest deletion, so "${contest.domjudgeContestId}" remains archived in DOMjudge.)`
                      : ""}
                  </p>
                </div>
                {!confirmDeleteOpen && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setDeleteSlugInput("");
                      setConfirmDeleteOpen(true);
                    }}
                    className="border-2 border-signal bg-signal/10 px-3 py-1.5 font-mono text-xs font-bold text-signal hover:bg-signal hover:text-white"
                  >
                    DELETE CONTEST
                  </button>
                )}
              </div>

              {confirmDeleteOpen && (
                <div className="space-y-2 border-2 border-signal bg-signal/10 p-3">
                  <p className="font-term text-sm text-ink">
                    Type <span className="font-mono font-bold text-signal">{contest.slug}</span> to confirm permanent deletion:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={deleteSlugInput}
                      onChange={(e) => setDeleteSlugInput(e.target.value)}
                      placeholder={contest.slug}
                      autoComplete="off"
                      className="min-w-48 flex-1 border-2 border-signal bg-surface px-3 py-1.5 font-mono text-sm"
                    />
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        setConfirmDeleteOpen(false);
                        setDeleteSlugInput("");
                      }}
                      className="btn btn-ghost text-xs"
                    >
                      CANCEL
                    </button>
                    <button
                      type="button"
                      disabled={pending || deleteSlugInput.trim() !== contest.slug}
                      onClick={() =>
                        start(async () => {
                          try {
                            const res = await deleteIcpcContestAction(contest.slug, deleteSlugInput);
                            if (res.ok) {
                              router.push("/icpc");
                              router.refresh();
                            } else {
                              setFlash({ kind: "err", text: res.error });
                            }
                          } catch (err) {
                            setFlash({
                              kind: "err",
                              text: err instanceof Error ? err.message : "Could not delete contest.",
                            });
                          }
                        })
                      }
                      className="border-2 border-signal bg-signal px-3 py-1.5 font-mono text-xs font-bold text-white disabled:opacity-40"
                    >
                      {pending ? "DELETING..." : "CONFIRM PERMANENT DELETE"}
                    </button>
                  </div>
                </div>
              )}
            </section>
            </div>
          )}

          {/* Registration & Format (Simple Team / Solo / Both + Linked Arena Form) */}
          {settingsView === "registration" && (
          <div id="settings-panel-registration" role="tabpanel" aria-labelledby="settings-tab-registration">
          <section id="studio-format-registration" className="scroll-mt-24 rounded-[2px] border-[1.5px] border-line-soft bg-panel p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-pixel text-sm text-title">FORMAT &amp; REGISTRATION</h2>
                <p className="font-term text-base text-ink/70">
                  Switch between Team, Solo, or Mixed (Team + Solo) format, control open registration, and link or sync an Arena Form in 1 click.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="font-term text-sm uppercase text-ink/75">Format</p>
                <div className="grid grid-cols-3 border-2 border-control bg-surface font-mono text-xs" role="group" aria-label="Contest format">
                  {(
                    [
                      ["team", "Team"],
                      ["solo", "Solo"],
                      ["both", "Both"],
                    ] as const
                  ).map(([val, label], idx) => {
                    const active = contest.participantMode === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={pending || active}
                        aria-pressed={active}
                        onClick={() => {
                          if (active) return;
                          const copy = confirmIcpcParticipantMode(val);
                          setPendingStateConfirm({
                            ...copy,
                            onConfirm: () =>
                              runAction(() => updateIcpcContestSettingsAction(contest.slug, { participantMode: val })),
                          });
                        }}
                        className={`px-2.5 py-2 font-bold uppercase transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${idx > 0 ? "border-l-2 border-control" : ""} ${
                          active
                            ? "cursor-default bg-acm text-white"
                            : "cursor-pointer text-ink/80 hover:bg-panel disabled:opacity-60"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="font-mono text-[11px] text-ink/65">
                  {contest.participantMode === "team"
                    ? "Teams of 2–3 members (ICPC standard)."
                    : contest.participantMode === "solo"
                      ? linkedForm
                        ? "Individual contestants registering via the linked Solo form."
                        : "Individual contestants (1-click Arena self-registration)."
                      : "Allows both 1-click solo entries and 2–3 member teams."}
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="font-term text-sm uppercase text-ink/75">Registration</p>
                <div className="grid grid-cols-2 border-2 border-control bg-surface font-mono text-xs" role="group" aria-label="Registration mode">
                  {(
                    [
                      ["self_register", "Open"],
                      ["staff_managed", "Closed (Staff)"],
                    ] as const
                  ).map(([val, label], idx) => {
                    const active = contest.registrationMode === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        disabled={pending || active}
                        aria-pressed={active}
                        onClick={() => {
                          if (active) return;
                          const copy = confirmIcpcRegistrationMode(val);
                          setPendingStateConfirm({
                            ...copy,
                            onConfirm: () =>
                              runAction(() => updateIcpcContestSettingsAction(contest.slug, { registrationMode: val })),
                          });
                        }}
                        className={`px-2.5 py-2 font-bold uppercase transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${idx > 0 ? "border-l-2 border-control" : ""} ${
                          active
                            ? "cursor-default bg-acm text-white"
                            : "cursor-pointer text-ink/80 hover:bg-panel disabled:opacity-60"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="font-mono text-[11px] text-ink/65">
                  {contest.registrationMode === "self_register"
                    ? "Students can register directly from the contest page."
                    : "Staff imports roster / hands out desk passcodes."}
                </p>
              </div>
            </div>

            <div className="border-t border-line-soft pt-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-term text-sm font-semibold uppercase text-ink/75">Linked Arena Form</p>
                    {linkedForm && (
                      <Badge
                        tone={linkedForm.status === "open" ? "success" : "neutral"}
                        className="uppercase"
                      >
                        {linkedForm.status}
                      </Badge>
                    )}
                  </div>
                  <p className="font-mono text-xs text-ink/65">
                    {linkedForm
                      ? `Linked to "${linkedForm.title}" — new form submissions auto-sync into the roster.`
                      : contest.participantMode === "solo"
                        ? "Optional: attach a short Solo Arena Form if you want to collect extra fields instead of 1-click self-registration."
                        : "Attach an Arena Form so students can register teams (with Arena Team prefill & Team Finder) and auto-sync into this contest."}
                  </p>
                  {!canManageForms && (
                    <p className="font-mono text-[11px] text-ink/60">
                      Requires the <code>forms.manage</code> capability to create, link, or sync Arena Forms.
                    </p>
                  )}
                </div>
                {linkedForm && (
                  <div className="flex flex-wrap items-center gap-2">
                    <ButtonLink href={`/forms/${encodeURIComponent(linkedForm.slug)}`} variant="ghost" size="sm">
                      Open form ↗
                    </ButtonLink>
                    {canManageForms && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={pending}
                        onClick={() => runAction(() => syncLinkedFormRosterAction(contest.slug))}
                      >
                        {pending
                          ? "Syncing…"
                          : linkedForm.unimportedCount > 0
                            ? `Sync ${linkedForm.unimportedCount} new`
                            : "Sync form"}
                      </Button>
                    )}
                    {canManageForms && (
                      confirmUnlinkForm ? (
                        <>
                          <Button
                            type="button"
                            variant="danger-outline"
                            size="sm"
                            disabled={pending}
                            onClick={() => {
                              setConfirmUnlinkForm(false);
                              runAction(() => linkIcpcRegistrationFormAction(contest.slug, null));
                            }}
                          >
                            {pending ? "Unlinking…" : "Confirm unlink"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            onClick={() => setConfirmUnlinkForm(false)}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="danger-outline"
                          size="sm"
                          disabled={pending}
                          onClick={() => setConfirmUnlinkForm(true)}
                        >
                          Unlink
                        </Button>
                      )
                    )}
                  </div>
                )}
              </div>

              {!linkedForm && canManageForms && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={pending}
                    onClick={() => runAction(() => createAndLinkIcpcRegistrationFormAction(contest.slug))}
                  >
                    {pending ? "Creating…" : "+ Create & link registration form"}
                  </Button>
                  {lazySections.errors.forms ? (
                    <span
                      role="alert"
                      className="inline-flex items-center gap-2 border border-signal/50 bg-signal/10 px-2.5 py-1.5 font-mono text-xs text-rose-800 dark:text-rose-200"
                    >
                      <span>{lazySections.errors.forms}</span>
                      <button
                        type="button"
                        onClick={() => void ensureSection("forms", { force: true })}
                        className="font-bold underline"
                      >
                        Retry
                      </button>
                    </span>
                  ) : lazySections.loading.forms || !lazySections.loaded.forms ? (
                    <span role="status" aria-live="polite" className="font-mono text-xs text-ink/65">
                      Loading existing forms…
                    </span>
                  ) : availableForms.length > 0 ? (
                    <select
                      aria-label="Link existing Arena Form"
                      defaultValue=""
                      disabled={pending}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        e.currentTarget.value = "";
                        runAction(() => linkIcpcRegistrationFormAction(contest.slug, val));
                      }}
                      className="cursor-pointer rounded-[2px] border-2 border-control bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                    >
                      <option value="">Or link existing form…</option>
                      {availableForms.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.title} ({f.category})
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              )}
            </div>

            <div className="border-t border-line-soft pt-4">
              {canGlobalManage ? (
                <Switch
                  checked={optPromoteBanner}
                  disabled={
                    !optPromoteBanner &&
                    contest.status !== "scheduled" &&
                    contest.status !== "running"
                  }
                  saving={settingsSwitchState.promoteInBanner.status === "saving"}
                  saved={settingsSwitchState.promoteInBanner.status === "saved"}
                  error={settingsSwitchState.promoteInBanner.error}
                  label={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span>Promote in top banner</span>
                      {optPromoteBanner &&
                        (contest.status === "scheduled" || contest.status === "running") && (
                          <Badge tone="success" className="uppercase">
                            Active
                          </Badge>
                        )}
                    </span>
                  }
                  description={
                    contest.status === "scheduled" || contest.status === "running"
                      ? "Shows a slim 1-line heads-up in the single site-wide banner slot. Auto-hides once a student registers, dismisses it, or registration closes."
                      : "Available once the contest is Scheduled or Live (always off for drafts and ended contests so internal tests never leak site-wide)."
                  }
                  onChange={(next) => void toggleContestBoolSetting("promoteInBanner", next)}
                />
              ) : (
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-title">Promote in top banner</p>
                  <p className="font-mono text-[11px] text-ink/60">
                    Requires global <code>icpc.manage</code> permission to toggle the site-wide top banner.
                  </p>
                </div>
              )}
            </div>
          </section>
          </div>
          )}

          {/* Contest Details & Schedule */}
          {settingsView === "general" && (() => {
            const draftStartMs = (() => {
              if (!editStartsAtLocal) return contestStartsAtMs;
              const d = new Date(editStartsAtLocal);
              return Number.isNaN(d.getTime()) ? contestStartsAtMs : d.getTime();
            })();
            const parsedDurDraft = Number(editDurationInput);
            const draftDurationMin =
              editDurationInput.trim() !== "" && Number.isFinite(parsedDurDraft)
                ? Math.max(15, Math.min(1440, Math.round(parsedDurDraft)))
                : currentDurationMin;
            const draftEndMs = draftStartMs + draftDurationMin * 60_000;
            const maxDraftFreezeMin = Math.min(300, Math.max(0, draftDurationMin - 1));
            const parsedFreezeDraft = Number(editFreezeInput);
            const draftFreezeMin =
              editFreezeInput.trim() !== "" && Number.isFinite(parsedFreezeDraft)
                ? Math.max(0, Math.min(maxDraftFreezeMin, Math.round(parsedFreezeDraft)))
                : contest.freezeMinutesBeforeEnd;
            const draftFreezeAtIso =
              editFreezeMode === "at_time" && editFreezeAtLocal
                ? (() => {
                    const d = new Date(editFreezeAtLocal);
                    return Number.isNaN(d.getTime()) ? null : d.toISOString();
                  })()
                : null;
            const draftFreezeResolved = resolveScheduledFreezeStartMs(
              draftEndMs,
              editFreezeMode === "duration" ? draftFreezeMin : 0,
              draftFreezeAtIso,
            );
            const draftFreezeEffMin = computeEffectiveFreezeMinutes(
              draftEndMs,
              draftFreezeResolved.freezeStartsAtMs,
            );

            return (
          <div id="settings-panel-general" role="tabpanel" aria-labelledby="settings-tab-general" className="space-y-5">
          <section id="studio-schedule" className="scroll-mt-24 rounded-[2px] border-[1.5px] border-line-soft bg-panel p-6 space-y-5">
            <div>
              <h2 className="font-pixel text-sm text-title">CONTEST DETAILS &amp; SCHEDULE</h2>
              <p className="font-term text-base text-ink/70">
                Edit contest title, description, lab short code, start time, duration, and scoreboard freeze window.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setEditDurationInput(String(draftDurationMin));
                if (editFreezeMode === "duration") {
                  setEditFreezeInput(String(draftFreezeMin));
                }
                if (editFreezeMode === "at_time" && !draftFreezeAtIso) {
                  setFlash({ kind: "err", text: "Pick a valid freeze date and time." });
                  return;
                }

                const startChanged = editStartsAtLocal !== currentStartsAtLocal;
                const durationChanged = draftDurationMin !== currentDurationMin;
                const parsedStart = startChanged && editStartsAtLocal ? new Date(editStartsAtLocal) : null;
                const freezeModeChanged =
                  (editFreezeMode === "at_time") !== Boolean(currentScheduledFreezeAtIso);
                const freezeChanged =
                  freezeModeChanged ||
                  (editFreezeMode === "at_time"
                    ? draftFreezeAtIso !== currentScheduledFreezeAtIso
                    : draftFreezeMin !== contest.freezeMinutesBeforeEnd);

                const scheduleOrFreezeChanged = startChanged || durationChanged || freezeChanged;
                if (scheduleOrFreezeChanged) {
                  const nowMs = Date.now() + clockOffsetRef.current;
                  const resolvedPreview = resolveNextFreezeSchedule({
                    prevStartsAtMs: contestStartsAtMs,
                    prevEndsAtMs: contestEndsAtMs,
                    prevFreezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
                    prevScheduledFreezeAt: currentScheduledFreezeAtIso,
                    prevIsEffectivelyFrozen: effectiveFrozen,
                    nextStartsAtMs: draftStartMs,
                    nextEndsAtMs: draftEndMs,
                    ...(freezeChanged
                      ? editFreezeMode === "at_time"
                        ? { explicitScheduledFreezeAt: draftFreezeAtIso }
                        : { explicitFreezeMinutesBeforeEnd: draftFreezeMin, explicitScheduledFreezeAt: null }
                      : {}),
                  });
                  setPendingScheduleConfirm({
                    kind: "details_form",
                    title: editTitle.trim(),
                    description: editDescription.trim() || null,
                    shortCode: editShortCode.trim(),
                    ...(parsedStart && !Number.isNaN(parsedStart.getTime())
                      ? { startsAtIso: parsedStart.toISOString() }
                      : {}),
                    ...(durationChanged ? { durationMinutes: draftDurationMin } : {}),
                    ...(freezeChanged
                      ? editFreezeMode === "at_time"
                        ? { scheduledFreezeAt: draftFreezeAtIso }
                        : { freezeMinutesBeforeEnd: draftFreezeMin, scheduledFreezeAt: null }
                      : {}),
                    nextStartsAtMs: draftStartMs,
                    nextEndsAtMs: draftEndMs,
                    nextFreezeMin: resolvedPreview.nextFreezeMinutesBeforeEnd,
                    nextScheduledFreezeAt: resolvedPreview.nextScheduledFreezeAt,
                    clickedAtMs: nowMs,
                  });
                  return;
                }

                runAction(() =>
                  updateIcpcContestSettingsAction(contest.slug, {
                    title: editTitle.trim(),
                    description: editDescription.trim() || null,
                    shortCode: editShortCode.trim(),
                  }),
                );
              }}
              className="space-y-4"
            >
              <div className="space-y-1">
                <label className="block font-term text-sm uppercase text-ink/75">Contest Title</label>
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                  maxLength={120}
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-term text-sm uppercase text-ink/75">Description (optional)</label>
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Shown on Contest Hub & listing"
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block font-term text-sm uppercase text-ink/75">Short Lab Code (/c/CODE)</label>
                  <input
                    value={editShortCode}
                    onChange={(e) => setEditShortCode(e.target.value.toUpperCase())}
                    required
                    maxLength={20}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-term text-sm uppercase text-ink/75">Start Time (local)</label>
                  <input
                    type="datetime-local"
                    value={editStartsAtLocal}
                    onChange={(e) => setEditStartsAtLocal(e.target.value)}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-term text-sm uppercase text-ink/75">Duration (minutes)</label>
                  <input
                    type="number"
                    min={15}
                    max={1440}
                    step={5}
                    value={editDurationInput}
                    onChange={(e) => setEditDurationInput(e.target.value)}
                    onBlur={() => {
                      const parsed = Number(editDurationInput);
                      const clamped = Number.isFinite(parsed) && editDurationInput.trim() !== ""
                        ? Math.max(15, Math.min(1440, Math.round(parsed)))
                        : currentDurationMin;
                      setEditDurationInput(String(clamped));
                    }}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="settings-auto-freeze-input" className="block font-term text-sm uppercase text-ink/75">
                      Scoreboard Auto-Freeze {editFreezeMode === "duration" ? "(min before end, 0 = off)" : "(exact time)"}
                    </label>
                    <div className="inline-flex border border-line/60 bg-surface text-[11px] font-mono" role="group" aria-label="Auto-freeze mode">
                      <button
                        type="button"
                        aria-pressed={editFreezeMode === "duration"}
                        onClick={() => setEditFreezeMode("duration")}
                        className={`px-2 py-0.5 font-bold uppercase ${
                          editFreezeMode === "duration" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                        }`}
                      >
                        Duration
                      </button>
                      <button
                        type="button"
                        aria-pressed={editFreezeMode === "at_time"}
                        onClick={() => setEditFreezeMode("at_time")}
                        className={`border-l border-line/60 px-2 py-0.5 font-bold uppercase ${
                          editFreezeMode === "at_time" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                        }`}
                      >
                        Specific Time
                      </button>
                    </div>
                  </div>
                  {editFreezeMode === "duration" ? (
                    <input
                      id="settings-auto-freeze-input"
                      type="number"
                      min={0}
                      max={maxDraftFreezeMin}
                      step={5}
                      value={editFreezeInput}
                      onChange={(e) => setEditFreezeInput(e.target.value)}
                      onBlur={() => {
                        const parsed = Number(editFreezeInput);
                        const clamped = Number.isFinite(parsed) && editFreezeInput.trim() !== ""
                          ? Math.max(0, Math.min(maxDraftFreezeMin, Math.round(parsed)))
                          : contest.freezeMinutesBeforeEnd;
                        setEditFreezeInput(String(clamped));
                      }}
                      className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                    />
                  ) : (
                    <input
                      id="settings-auto-freeze-input"
                      type="datetime-local"
                      value={editFreezeAtLocal}
                      onChange={(e) => setEditFreezeAtLocal(e.target.value)}
                      className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                    />
                  )}
                </div>
              </div>

              {/* Live computed Window & Freeze preview */}
              <div className="border border-line/40 bg-surface px-3 py-2 font-mono text-xs text-ink/85 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="text-ink/60">Computed Window:</span>{" "}
                  <strong>{formatClockTime(draftStartMs)} → {formatClockTime(draftEndMs)}</strong> ({draftDurationMin}m)
                </span>
                <span>
                  <span className="text-ink/60">Auto-Freeze:</span>{" "}
                  <strong>
                    {describeFreezeSchedule(
                      draftFreezeResolved.freezeMode,
                      draftFreezeResolved.freezeStartsAtMs,
                      draftFreezeEffMin,
                    )}
                  </strong>
                </span>
              </div>

              <button type="submit" disabled={pending} className="btn text-xs">
                {pending ? "SAVING..." : "SAVE CONTEST DETAILS"}
              </button>
            </form>

            {pendingScheduleConfirm?.kind === "details_form" && renderScheduleConfirmBanner("settings")}

            {/* Quick Live Time Extension */}
            <div className="space-y-2.5 border-t border-line/30 pt-4">
              <p className="font-term text-sm font-semibold uppercase text-ink/75">Quick Time Adjustment (Ends At)</p>
              <p className="font-mono text-xs text-ink/70">
                Current window: {contest.startsAtLabel} → {contest.endsAtLabel} · Freeze:{" "}
                <strong className="text-ink">
                  {describeFreezeSchedule(
                    currentFreezeResolved.freezeMode,
                    currentFreezeStartsAtMs,
                    currentFreezeDurationMin,
                  )}
                </strong>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {([-15, 15, 30, 60] as const).map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    disabled={pending}
                    onClick={() => openExtendConfirmation(delta, "settings", Date.now() + clockOffsetRef.current)}
                    className={`btn btn-ghost text-xs font-mono ${delta < 0 ? "text-rose-800 dark:text-rose-200" : ""}`}
                  >
                    {delta > 0 ? `+${delta} MIN` : `${delta} MIN`}
                  </button>
                ))}
              </div>
              {pendingScheduleConfirm?.kind === "extend" &&
                pendingScheduleConfirm.origin === "settings" &&
                renderScheduleConfirmBanner("settings")}
            </div>
          </section>
          </div>
            );
          })()}

          {/* Balloon Delivery Rules, Team Penalty Adjustments & Judge Policy (under Penalties & Policy) */}
          {settingsView === "policy" && (
          <div id="settings-panel-policy" role="tabpanel" aria-labelledby="settings-tab-policy" className="space-y-5">
          {contextVis.showLabTools ? (
            <BalloonRulesCard
              contestSlug={contest.slug}
              initialRules={contest.balloonRules}
              pending={pending}
              onRunAction={runAction}
            />
          ) : (
            <Card id="studio-balloon-rules" padding="sm" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-bold uppercase text-title">🎈 Onsite Balloon Delivery Rules</p>
                <p className="text-xs text-ink/70">
                  Hidden by default for solo/online contests without assigned lab seats.
                </p>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={handleToggleLabTools}>
                Show onsite lab tools
              </Button>
            </Card>
          )}
          <section id="studio-adjustments" className="scroll-mt-24 rounded-[2px] border-[1.5px] border-line-soft bg-panel p-6 space-y-5">
            <div>
              <h2 className="font-pixel text-sm text-title">TEAM PENALTY &amp; STANDINGS ADJUSTMENTS</h2>
              <p className="font-term text-base text-ink/70">
                Add or subtract penalty minutes for a team (e.g. PC crash compensation or rule violation), change
                category, or disqualify a team from the scoreboard &amp; submissions.
              </p>
            </div>

            {teams.length === 0 ? (
              <p className="font-term text-base text-ink/60">No teams registered yet. Add teams in Tab 3 first.</p>
            ) : (() => {
              const parsedAdjPen = Number(adjPenaltyInput);
              const resolvedAdjPenaltyMin =
                adjPenaltyInput.trim() !== "" && adjPenaltyInput.trim() !== "-" && Number.isFinite(parsedAdjPen)
                  ? Math.max(-600, Math.min(600, Math.round(parsedAdjPen)))
                  : 0;
              const submitTeamAdjustment = () => {
                if (!selectedAdjTeam) return;
                setAdjPenaltyInput(String(resolvedAdjPenaltyMin));
                setConfirmDangerAction(null);
                runAction(() =>
                  updateTeamAdjustmentAction(contest.slug, selectedAdjTeam.id, {
                    penaltyAdjustmentMin: resolvedAdjPenaltyMin,
                    category: adjCategory,
                    isDisqualified: adjDisqualified,
                  }),
                );
              };
              return (
              <div className="space-y-4">
                <div className="space-y-1">
                  <label className="block font-term text-sm uppercase text-ink/75">Select Team</label>
                  <select
                    value={selectedAdjTeam?.id ?? ""}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setAdjTeamId(nextId);
                      setConfirmDangerAction(null);
                      const found = teams.find((t) => t.id === nextId);
                      if (found) {
                        setAdjPenaltyInput(String(found.penaltyAdjustmentMin));
                        setAdjCategory(
                          found.category === "unofficial" || found.category === "guest" ? found.category : "official",
                        );
                        setAdjDisqualified(found.isDisqualified);
                      }
                    }}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                  >
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.loginUsername})
                        {t.penaltyAdjustmentMin !== 0
                          ? ` [${t.penaltyAdjustmentMin > 0 ? "+" : ""}${t.penaltyAdjustmentMin}m]`
                          : ""}
                        {t.isDisqualified ? " [DISQ]" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block font-term text-sm uppercase text-ink/75">
                    Penalty Adjustment (minutes, −600 to +600)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={-600}
                      max={600}
                      value={adjPenaltyInput}
                      onChange={(e) => setAdjPenaltyInput(e.target.value)}
                      onBlur={() => setAdjPenaltyInput(String(resolvedAdjPenaltyMin))}
                      className="w-28 border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm"
                    />
                    {([-20, -10, 0, 10, 20, 40] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAdjPenaltyInput(String(preset))}
                        className={`border px-2 py-1 font-mono text-xs ${
                          resolvedAdjPenaltyMin === preset && adjPenaltyInput.trim() !== ""
                            ? "border-line bg-acm text-white"
                            : "border-line/40 bg-surface"
                        }`}
                      >
                        {preset > 0 ? `+${preset}m` : `${preset}m`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block font-term text-sm uppercase text-ink/75">Category</label>
                    <select
                      value={adjCategory}
                      onChange={(e) => setAdjCategory(e.target.value as "official" | "unofficial" | "guest")}
                      className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                    >
                      <option value="official">Official</option>
                      <option value="unofficial">Unofficial</option>
                      <option value="guest">Guest</option>
                    </select>
                  </div>

                  <div className="flex items-end pb-1.5">
                    <label className="flex items-center gap-2 font-term text-base text-signal font-semibold">
                      <input
                        type="checkbox"
                        checked={adjDisqualified}
                        onChange={(e) => {
                          setAdjDisqualified(e.target.checked);
                          if (!e.target.checked) setConfirmDangerAction(null);
                        }}
                        className="h-4 w-4 accent-signal"
                      />
                      <span>Disqualify team (blocks submits &amp; hides from public board)</span>
                    </label>
                  </div>
                </div>

                {confirmDangerAction === `team_dq:${selectedAdjTeam?.id}` &&
                selectedAdjTeam &&
                !selectedAdjTeam.isDisqualified ? (
                  <div className="flex flex-wrap items-center gap-2 border-2 border-signal bg-signal/15 px-3 py-2 font-mono text-xs">
                    <span className="font-bold text-rose-800 dark:text-rose-200">
                      Confirm disqualifying &ldquo;{selectedAdjTeam.name}&rdquo;? They will be blocked from submitting immediately.
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={submitTeamAdjustment}
                      className="border border-line bg-signal px-2.5 py-1 font-bold text-white hover:brightness-110"
                    >
                      CONFIRM DISQUALIFY
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDangerAction(null)}
                      className="border border-line/40 bg-surface px-2.5 py-1 text-ink"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={pending || !selectedAdjTeam}
                    onClick={() => {
                      if (!selectedAdjTeam) return;
                      if (adjDisqualified && !selectedAdjTeam.isDisqualified) {
                        setConfirmDangerAction(`team_dq:${selectedAdjTeam.id}`);
                        return;
                      }
                      submitTeamAdjustment();
                    }}
                    className="btn text-xs"
                  >
                    {pending ? "SAVING..." : "SAVE TEAM ADJUSTMENT"}
                  </button>
                )}
              </div>
              );
            })()}

            {/* Active Adjustments Summary */}
            {teams.some((t) => t.penaltyAdjustmentMin !== 0 || t.isDisqualified) && (
              <div className="space-y-2 border-t border-line/30 pt-4">
                <p className="font-term text-sm font-semibold uppercase text-ink/75">Active Team Adjustments</p>
                <div className="space-y-1.5">
                  {teams
                    .filter((t) => t.penaltyAdjustmentMin !== 0 || t.isDisqualified)
                    .map((t) => (
                      <div
                        key={t.id}
                        className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-2"
                      >
                        <div className="flex items-center gap-2 font-term text-sm">
                          <span className="font-semibold">{t.name}</span>
                          {t.penaltyAdjustmentMin !== 0 && (
                            <span className="border border-amber bg-amber/15 px-1.5 py-0.5 font-mono text-xs font-bold text-ink">
                              {t.penaltyAdjustmentMin > 0 ? `+${t.penaltyAdjustmentMin}` : t.penaltyAdjustmentMin} min
                            </span>
                          )}
                          {t.isDisqualified && (
                            <span className="border border-signal bg-signal/15 px-1.5 py-0.5 font-mono text-xs font-bold text-signal">
                              DISQUALIFIED
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            runAction(() =>
                              updateTeamAdjustmentAction(contest.slug, t.id, {
                                penaltyAdjustmentMin: 0,
                                isDisqualified: false,
                              }),
                            )
                          }
                          className="font-mono text-xs text-ink/70 underline hover:text-ink"
                        >
                          Reset
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </section>

          {/* Judge & Contest Policy */}
          <section className="rounded-[2px] border-[1.5px] border-line-soft bg-panel p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-pixel text-sm text-title">
                  {isPureNative ? "Contest Policy & Optional Backup Judge" : "Judge Link & Contest Policy"}
                </h2>
                <p className="font-term text-base text-ink/70">
                  {isPureNative
                    ? "Choose IDE proctoring mode, judging mode, and submission cooldown (DOMjudge backup link is optional)."
                    : "Link this contest to DOMjudge, choose IDE proctoring mode, and tune submission cooldown."}
                </p>
              </div>
              {canOpenDomjudge && (
                <ButtonLink href="/api/judge-auth/login?next=/jury" external variant="secondary" size="sm">
                  🏛️ DOMjudge Jury UI ↗
                </ButtonLink>
              )}
            </div>

            <div id="studio-domjudge-link" className="scroll-mt-24 space-y-2">
              <label className="block font-term text-sm uppercase text-ink/70">
                {isPureNative ? "Optional Backup DOMjudge Contest ID" : "DOMjudge Contest ID"}
              </label>
              {lazySections.errors.domjudge ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border border-signal/50 bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
                >
                  <span>{lazySections.errors.domjudge}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void ensureSection("domjudge", { force: true })}
                  >
                    Retry
                  </Button>
                </div>
              ) : lazySections.loading.domjudge ? (
                <p role="status" aria-live="polite" className="font-mono text-xs text-ink/70">
                  Checking DOMjudge status &amp; contests…
                </p>
              ) : domjudge.configured && domjudge.skipped && canGlobalManage ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border border-line/35 bg-surface px-3 py-2 font-mono text-xs text-ink/75">
                  <span>Native PXL is active — DOMjudge backup is on standby.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void ensureSection("domjudge", { force: true })}
                  >
                    Check DOMjudge &amp; list contests
                  </Button>
                </div>
              ) : null}
              {!canGlobalManage ? (
                <p className="font-mono text-sm text-ink/80">
                  {contest.domjudgeContestId ?? "Not linked (requires global ICPC manager)"}
                </p>
              ) : (
                <>
                  {domjudge.contests.length > 0 && (
                    <select
                      value={domjudge.contests.some((c) => c.id === djContestId) ? djContestId : ""}
                      onChange={(e) => {
                        if (e.target.value) setDjContestId(e.target.value);
                      }}
                      className="w-full border-2 border-line bg-surface px-3 py-1.5 font-mono text-xs"
                    >
                      <option value="">— Pick existing DOMjudge contest —</option>
                      {domjudge.contests.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} · {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={djContestId}
                      onChange={(e) => setDjContestId(e.target.value)}
                      placeholder="Existing DOMjudge ID (or leave blank & click + Create)"
                      className="min-w-48 flex-1 border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm"
                    />
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        const trimmed = djContestId.trim();
                        runAction(async () => {
                          const res = await updateIcpcContestSettingsAction(contest.slug, {
                            domjudgeContestId: trimmed || null,
                          });
                          if (res.ok) setDjContestId(trimmed);
                          return res;
                        });
                      }}
                      className="btn text-xs"
                    >
                      SAVE ID
                    </button>
                    {!contest.domjudgeContestId && !confirmCreateDj && (
                      <button
                        type="button"
                        disabled={pending || !domjudge.ok}
                        title={
                          lazySections.loading.domjudge
                            ? "Checking DOMjudge status…"
                            : domjudge.skipped
                              ? "Click 'Check DOMjudge & list contests' above first"
                              : !domjudge.ok
                                ? "DOMjudge backend must be online first"
                                : undefined
                        }
                        onClick={() => setConfirmCreateDj(true)}
                        className="btn btn-ghost text-xs"
                      >
                        + CREATE IN DOMJUDGE
                      </button>
                    )}
                  </div>
                </>
              )}
              {domjudge.ok && contest.domjudgeContestId && domjudge.contestLinkStatus === "not_found" && (
                <div className="border-2 border-signal bg-signal/10 px-3 py-2 font-term text-sm text-signal">
                  <strong>Contest &ldquo;{contest.domjudgeContestId}&rdquo; does not exist in DOMjudge (or is invalid).</strong>{" "}
                  Clear the ID and click <strong>SAVE ID</strong>, then click <strong>+ CREATE IN DOMJUDGE</strong> — or enter an existing DOMjudge Contest ID.
                </div>
              )}
              {domjudge.ok && contest.domjudgeContestId && domjudge.contestLinkStatus === "ok" && (
                <p className="font-term text-xs text-acm-dark">
                  ✓ Verified in DOMjudge (<span className="font-mono">{contest.domjudgeContestId}</span>).
                </p>
              )}
              {domjudge.ok && contest.domjudgeContestId && domjudge.contestLinkStatus === "error" && (
                <p className="font-term text-xs text-amber">
                  Could not verify contest <span className="font-mono">{contest.domjudgeContestId}</span> in DOMjudge right now.
                </p>
              )}
              {!contest.domjudgeContestId && (
                <p className="font-term text-xs text-ink/70">
                  {isPureNative
                    ? "Not required for Native PXL contests. Only link a DOMjudge contest if you want an optional backup."
                    : (
                      <>
                        Not linked to DOMjudge yet. Click <strong>+ CREATE IN DOMJUDGE</strong> to create one automatically, or paste an existing DOMjudge Contest ID.
                      </>
                    )}
                </p>
              )}
              {!contest.domjudgeContestId && confirmCreateDj && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-acm bg-acm/10 px-3 py-2">
                  <p className="font-term text-sm text-ink">
                    Create contest <span className="font-mono font-bold">{contest.slug}</span> in DOMjudge using this contest&apos;s title &amp; schedule and link it automatically?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => setConfirmCreateDj(false)}
                      className="btn btn-ghost text-xs"
                    >
                      CANCEL
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        setConfirmCreateDj(false);
                        runAction(async () => {
                          const res = await createDomjudgeContestAction(contest.slug);
                          if (res.ok && res.data?.domjudgeContestId) {
                            setDjContestId(res.data.domjudgeContestId);
                          }
                          return res;
                        });
                      }}
                      className="btn text-xs"
                    >
                      {pending ? "CREATING..." : "CONFIRM CREATE IN DOMJUDGE"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">IDE &amp; Proctoring Policy</p>
                <p className="font-term text-sm text-ink/70">
                  {contest.idePolicy === "strict_ide"
                    ? "Strict PXL IDE Only: participating teams are locked to contest + IDE."
                    : "Open IDE: teams can submit from PXL IDE or upload from local editors."}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const next = contest.idePolicy === "strict_ide" ? "open_ide" : "strict_ide";
                  const copy = confirmIcpcIdePolicy(next, contest.status);
                  setPendingStateConfirm({
                    ...copy,
                    onConfirm: () => runAction(() => updateIcpcContestSettingsAction(contest.slug, { idePolicy: next })),
                  });
                }}
                className="btn btn-ghost text-xs"
              >
                SWITCH TO {contest.idePolicy === "strict_ide" ? "OPEN IDE" : "STRICT IDE"}
              </button>
            </div>

            {(() => {
              const jSummary = summarizeContestJudgingModes(contest.judgingMode, problems);
              const bulkBusy = pendingJudgingKey === "all";
              const judgingDisabled = pendingJudgingKey !== null;
              const engineName = isPureNative ? "Native PXL" : "DOMjudge";
              return (
                <div className="space-y-3 border-t border-line/30 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-term text-base font-semibold">Judging Mode</p>
                        <span
                          className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            jSummary.isMixed
                              ? "border-sky-500/70 bg-sky-500/15 text-sky-900 dark:text-sky-200"
                              : jSummary.allManual
                                ? "border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                                : "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                          }`}
                        >
                          {jSummary.isMixed
                            ? `MIXED · ${jSummary.autoCount} AUTO · ${jSummary.manualCount} MANUAL`
                            : jSummary.allManual
                              ? problems.length > 0
                                ? `ALL MANUAL (${jSummary.manualCount})`
                                : "MANUAL REVIEW"
                              : problems.length > 0
                                ? `ALL AUTO (${jSummary.autoCount})`
                                : "AUTOJUDGE"}
                        </span>
                      </div>
                      <p className="font-term text-sm text-ink/70">
                        {jSummary.isMixed
                          ? `Mixed per problem: Auto problems grade instantly on ${engineName}, while Manual problems wait for judge review.`
                          : jSummary.allManual
                            ? `Autojudge + Manual Verdict: ${engineName} runs autotests, then judges inspect code & testcase I/O to issue the final verdict.`
                            : `Autojudge: ${engineName} verdicts go straight to contestants and scoreboard.`}
                      </p>
                    </div>
                    <div
                      className="inline-flex border-2 border-line bg-surface p-0.5"
                      role="group"
                      aria-label="Set contest judging mode"
                      aria-busy={bulkBusy}
                    >
                      <button
                        type="button"
                        disabled={judgingDisabled || jSummary.allAuto}
                        aria-pressed={jSummary.allAuto}
                        onClick={() => {
                          const copy = confirmIcpcJudgingMode({
                            next: "auto",
                            scope: "all",
                            contestStatus: contest.status,
                          });
                          setPendingStateConfirm({
                            ...copy,
                            onConfirm: () =>
                              runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto")),
                          });
                        }}
                        className={`min-h-8 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                          jSummary.allAuto
                            ? "cursor-default bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                            : "text-ink/75 hover:bg-ink/10 disabled:cursor-not-allowed disabled:opacity-50"
                        }`}
                      >
                        {bulkBusy ? "SAVING…" : "ALL AUTO"}
                      </button>
                      <button
                        type="button"
                        disabled={judgingDisabled || jSummary.allManual}
                        aria-pressed={jSummary.allManual}
                        onClick={() => {
                          const copy = confirmIcpcJudgingMode({
                            next: "auto_manual",
                            scope: "all",
                            contestStatus: contest.status,
                          });
                          setPendingStateConfirm({
                            ...copy,
                            onConfirm: () =>
                              runJudgingUpdate("all", () =>
                                setAllIcpcProblemsJudgingModeAction(contest.slug, "auto_manual"),
                              ),
                          });
                        }}
                        className={`min-h-8 border-l border-line/40 px-2.5 py-1 font-mono text-[11px] font-bold uppercase transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber ${
                          jSummary.allManual
                            ? "cursor-default bg-amber-500/25 text-amber-950 dark:text-amber-200"
                            : "text-ink/75 hover:bg-ink/10 disabled:cursor-not-allowed disabled:opacity-50"
                        }`}
                      >
                        {bulkBusy ? "SAVING…" : "ALL MANUAL"}
                      </button>
                    </div>
                  </div>

                  {problems.length > 0 && (
                    <div className="space-y-1.5 border border-line/30 bg-surface/60 p-3">
                      <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
                        Per-Problem Judging (click any problem to toggle)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {problems.map((p) => {
                          const eff = resolveProblemJudgingMode(contest.judgingMode, p.judgingMode);
                          const isManual = eff === "auto_manual" || eff === "manual";
                          const next: IcpcJudgingMode =
                            eff === "auto" ? "auto_manual" : eff === "auto_manual" ? "manual" : "auto";
                          const modeLabel = eff === "manual" ? "MANUAL ONLY" : eff === "auto_manual" ? "HYBRID" : "AUTO";
                          const nextLabel = next === "manual" ? "Manual Only" : next === "auto_manual" ? "Hybrid Review" : "Autojudge";
                          const pillBusy = pendingJudgingKey === p.id || bulkBusy;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={judgingDisabled}
                              aria-pressed={isManual}
                              aria-busy={pillBusy}
                              title={`Problem ${p.letter}: ${p.title} (${modeLabel}) — click to switch to ${nextLabel}`}
                              onClick={() => {
                                const copy = confirmIcpcJudgingMode({
                                  next,
                                  scope: "problem",
                                  problemLetter: p.letter,
                                  problemTitle: p.title,
                                  contestStatus: contest.status,
                                });
                                setPendingStateConfirm({
                                  ...copy,
                                  onConfirm: () =>
                                    runJudgingUpdate(p.id, () =>
                                      setIcpcProblemJudgingModeAction(contest.slug, p.id, next),
                                    ),
                                });
                              }}
                              className={`inline-flex min-h-8 items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-50 ${
                                isManual
                                  ? "border-amber-500/70 bg-amber-500/15 text-amber-950 hover:bg-amber-500/25 dark:text-amber-200"
                                  : "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 hover:bg-emerald-500/25 dark:text-emerald-200"
                              }`}
                            >
                              <span
                                className="inline-block h-2.5 w-2.5 shrink-0 border border-line/50"
                                style={{ backgroundColor: p.balloonColor }}
                              />
                              <span>{p.letter}</span>
                              <span className="text-[10px] opacity-80">
                                {pillBusy ? "…" : modeLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="border-t border-line-soft pt-4">
              <Switch
                checked={optBlockPostAc}
                saving={settingsSwitchState.blockPostAcSubmissions.status === "saving"}
                saved={settingsSwitchState.blockPostAcSubmissions.status === "saved"}
                error={settingsSwitchState.blockPostAcSubmissions.error}
                label="Block Post-AC Re-Submissions"
                description={
                  optBlockPostAc
                    ? "Blocked: once a team has an Accepted verdict on a problem, further submissions on that problem are rejected."
                    : "Allowed with warning (ICPC default): teams get a confirmation warning, and later WA/TLE runs never revoke AC or add penalty."
                }
                onChange={(next) => void toggleContestBoolSetting("blockPostAcSubmissions", next)}
              />
            </div>

            <div className="border-t border-line-soft pt-4">
              <Switch
                checked={optShowSubDetails}
                saving={settingsSwitchState.showSubmissionDetails.status === "saving"}
                saved={settingsSwitchState.showSubmissionDetails.status === "saved"}
                error={settingsSwitchState.showSubmissionDetails.error}
                label="Show Contestant Submission Details"
                description={
                  optShowSubDetails
                    ? "Enabled: teams can open their own submissions (code, verdict, time/memory, per-testcase status & sample I/O only — subject to the Policy Engine). Judges & admins always have full access."
                    : "Disabled for teams: contestants only see verdict rows. Judges & admins still have full submission inspection access."
                }
                onChange={(next) => void toggleContestBoolSetting("showSubmissionDetails", next)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">
                  IDE Contest Mode (Auto-Starts With Contest)
                </p>
                <p className="font-term text-sm text-ink/70">
                  {contest.contestModeSession ? (
                    <>
                      Status:{" "}
                      <strong className="uppercase">{contest.contestModeSession.status}</strong> · Join Code:{" "}
                      <strong className="font-mono">{contest.contestModeSession.joinCode}</strong> · Teams &amp; Arena users
                      are added automatically.
                    </>
                  ) : (
                    "Starts automatically when the contest becomes Running and enrolls all participating teams/users."
                  )}
                </p>
              </div>
              {contest.contestModeSession && (
                <Link href={`/contest-mode/${contest.contestModeSession.id}`} className="btn btn-ghost text-xs">
                  OPEN AUDIT ↗
                </Link>
              )}
            </div>

            <div className="space-y-2.5 border-t border-line/30 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-term text-base font-semibold">Disabled IDE Features in Contest Mode</p>
                  <p className="font-term text-sm text-ink/70">
                    Choose which PXL IDE actions are locked for contestants (admins &amp; judges can update these live).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    runAction(() => updateIcpcContestSettingsAction(contest.slug, { ideRestrictions }))
                  }
                  className="btn text-xs"
                >
                  {pending ? "SAVING…" : "SAVE RESTRICTIONS"}
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {IDE_RESTRICTION_OPTIONS.map((opt) => (
                  <label
                    key={opt.key}
                    className="flex items-start gap-2 border border-line/30 bg-surface/70 p-2 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={ideRestrictions[opt.key]}
                      onChange={(e) =>
                        setIdeRestrictions((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                      }
                      className="mt-0.5 h-4 w-4 accent-signal"
                    />
                    <span>
                      <strong className="font-mono text-title">{opt.label}</strong>
                      <span className="block text-ink/70">{opt.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-line/30 pt-4">
              <label className="block font-term text-sm uppercase text-ink/70">Submission Cooldown (seconds)</label>
              <p className="font-term text-sm text-ink/65">
                Minimum wait time between submissions per team (0s disables cooldown; helps prevent judgehost spam).
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(Math.max(0, Math.min(300, Math.round(Number(e.target.value) || 0))))}
                  className="w-28 border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm"
                />
                {[0, 10, 30, 60].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setCooldownSec(preset)}
                    className={`border px-2.5 py-1 font-mono text-xs ${
                      cooldownSec === preset ? "border-line bg-acm text-white" : "border-line/40 bg-surface"
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    runAction(() =>
                      updateIcpcContestSettingsAction(contest.slug, {
                        submissionCooldownSec: cooldownSec,
                      }),
                    )
                  }
                  className="btn text-xs"
                >
                  SAVE COOLDOWN
                </button>
              </div>
            </div>
          </section>
          </div>
          )}
        </div>
      )}
        </div>
      </div>

      {selectedTeamId && (
        <IcpcTeamDetailsModal
          key={selectedTeamId}
          slug={contest.slug}
          teamId={selectedTeamId}
          onClose={() => setSelectedTeamId(null)}
          onTeamUpdated={() => router.refresh()}
        />
      )}

      <StudioCustomizeModal
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        prefs={workspace.prefs}
        isSoloOnlineDefault={contextVis.isSoloOnlineDefault}
        showLabTools={contextVis.showLabTools}
        canGlobalManage={canGlobalManage}
        availableStationIds={availableStationIds}
        onApplyPreset={workspace.applyPreset}
        onResetToPreset={() => {
          workspace.resetToPreset();
          if (contextVis.isSoloOnlineDefault && tab === "teams" && teamsView === "checkin") {
            selectTeamsSub("roster");
          }
        }}
        onToggleWidget={workspace.toggleWidget}
        onToggleStation={workspace.toggleStation}
        onSetCompactDensity={workspace.setCompactDensity}
        onSetShowLabToolsOverride={(override) => {
          workspace.setShowLabToolsOverride(override);
          const nextShow = override ?? !contextVis.isSoloOnlineDefault;
          if (!nextShow && tab === "teams" && teamsView === "checkin") {
            selectTeamsSub("roster");
          }
        }}
      />

      <StudioQuickJump
        open={quickJumpOpen}
        onClose={() => setQuickJumpOpen(false)}
        items={quickJumpItems}
        onSelect={handleQuickJumpSelect}
      />

      <ReadinessCheckModal
        open={readinessOpen}
        onClose={() => setReadinessOpen(false)}
        slug={contest.slug}
        flowReport={flowReport}
        canGlobalManage={canGlobalManage}
        onJumpToSection={(t, anchor, sub) => jumpToStudioSection(t, anchor, sub)}
        onRunPrewarm={async () => {
          const res = await prewarmContestAllAction(contest.slug);
          notify(res);
          if (res.ok) router.refresh();
        }}
      />

      {wrapUpOpen && (
        <PostContestWrapUpModal
          open
          onClose={() => setWrapUpOpen(false)}
          slug={contest.slug}
          contestTitle={contest.title}
          canGlobalManage={canGlobalManage}
          dayModeEnabled={contestDayMode.enabled}
          isFrozen={effectiveFrozen}
          upsolvingEnabled={upsolvingPolicy.enabled}
          allowOwnTeamCode={codeArchivePolicy.allowOwnTeamCode}
          allowPublicAccepted={codeArchivePolicy.allowPublicAccepted}
          onCompleted={(res) => {
            notify(res);
            if (res.ok) router.refresh();
          }}
        />
      )}
      <PendingConfirmModal
        pending={pendingStateConfirm}
        onClear={() => setPendingStateConfirm(null)}
        confirmDisabled={pending || Boolean(pendingJudgingKey)}
      />
    </div>
  );
}
