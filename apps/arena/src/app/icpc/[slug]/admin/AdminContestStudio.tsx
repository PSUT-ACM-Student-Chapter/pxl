"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { IcpcAnnouncement, IcpcBalloonRules, IcpcProblemSample } from "@/db/schema";
import type { evaluateModelSolutions, TimeLimitImpactReport } from "@/lib/icpc-client";
import { splitPolygonContestZipInBrowser } from "@/lib/icpc-client-zip";
import { formatHubCountdown } from "@/lib/icpc-hub-alerts";
import { dateTimeFmt, dateTimeSecFmt } from "@/components/format";
import { Badge, Button, ButtonLink } from "@/components/ui";
import {
  computeEffectiveFreezeMinutes,
  evaluateFreezeChangeImpact,
  resolveNextFreezeSchedule,
  resolveScheduledFreezeStartMs,
  type IcpcFreezeMode,
} from "@/lib/icpc-blind-hour";
import { IcpcTeamDetailsModal } from "@/components/IcpcTeamDetailsModal";
import { IDE_RESTRICTION_OPTIONS, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import { LiveOpsTelemetrySection } from "./AdminControlRoom";
import { AdminLiveBar, type AdminLiveTelemetry } from "./AdminLiveBar";
import { ClusterTopologyPanel } from "./ClusterTopologyPanel";
import { NativeEnginePanel, type NativeEngineSummaryData } from "./NativeEnginePanel";
import { NativeOpsPanel } from "./NativeOpsPanel";
import { WorkersPanel } from "./WorkersPanel";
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
  registerSingleTeamAction,
  removeIcpcAnnouncementAction,
  resyncAllUnsyncedProblemsAction,
  resyncIcpcProblemAction,
  runAllModelSolutionsAction,
  runModelSolutionsAction,
  saveModelSolutionAction,
  setAllIcpcProblemsJudgingModeAction,
  setIcpcProblemJudgingModeAction,
  setJudgehostEnabledAction,
  setProjectorKeyAction,
  syncLinkedFormRosterAction,
  syncTeamsToDomjudgeAction,
  tweakIcpcProblemAction,
  updateIcpcCodeArchivePolicyAction,
  updateIcpcContestSettingsAction,
  updateIcpcExportPolicyAction,
  updateIcpcProblemBalloonAction,
  updateIcpcStandingsPolicyAction,
  updateIcpcUpsolvingPolicyAction,
  updateTeamAdjustmentAction,
  updateTeamSeatAction,
} from "../../actions";
import type { LinkedFormSummary } from "@/lib/icpc-form-sync";
import type { IcpcParticipantMode, IcpcRegistrationMode } from "@/lib/icpc-registration";
import {
  resolveProblemJudgingMode,
  summarizeContestJudgingModes,
  type IcpcJudgingMode,
} from "@/lib/icpc-rules";
import {
  DEFAULT_ICPC_EXPORT_POLICY,
  type IcpcExportFormat,
  type IcpcExportPolicy,
} from "@/lib/icpc-export-formats";
import { DEFAULT_UPSOLVING_POLICY, type IcpcUpsolvingPolicy } from "@/lib/icpc-upsolving";
import { DEFAULT_CODE_ARCHIVE_POLICY, type IcpcCodeArchivePolicy } from "@/lib/icpc-code-policy";
import { DEFAULT_STANDINGS_POLICY, type IcpcStandingsPolicy } from "@/lib/icpc-standings-policy";
import { DEFAULT_CEREMONY_CONFIG, type IcpcCeremonyConfig } from "@/lib/icpc-ceremony";
import { evaluateStudioFlow, parseStudioTab, summarizeModelSolutions, type StudioTab } from "@/lib/icpc-studio-flow";
import { DEFAULT_ICPC_ROLE_POLICY, type IcpcContestRolePolicy } from "@/lib/icpc-roles";
import type { IcpcJudgeInviteAdminView, JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import type { IcpcRunnerInviteConfig } from "@/lib/icpc-runner-utils";
import { CeremonyAwardsPanel } from "./CeremonyAwardsPanel";
import {
  RolesAndNotificationsPanel,
  type ContestStaffEntry,
  type GlobalIcpcPolicyRoleSummary,
  type PastJudgeContestOption,
} from "./RolesAndNotificationsPanel";
import { useStudioFlowPrefs } from "./use-studio-flow-prefs";
import { StudioSidebar } from "./StudioSidebar";
import { TopologyCanvasPanel } from "./TopologyCanvasPanel";
import { ScalingLimitsPanel } from "./ScalingLimitsPanel";
import { ContestDayModePanel } from "./ContestDayModePanel";
import {
  DEFAULT_CONTEST_DAY_MODE,
  type ContestDayModeConfig,
} from "@/lib/contest-day-mode-core";
import {
  DEFAULT_ICPC_SCALING_SETTINGS,
  type IcpcScalingSettings,
} from "@/lib/icpc-scaling-settings-core";

const BALLOON_COLOR_PRESETS: ReadonlyArray<readonly [string, string]> = [
  ["#EF4444", "Red"],
  ["#3B82F6", "Blue"],
  ["#10B981", "Green"],
  ["#F59E0B", "Amber"],
  ["#FACC15", "Yellow"],
  ["#8B5CF6", "Purple"],
  ["#EC4899", "Pink"],
  ["#06B6D4", "Cyan"],
  ["#F97316", "Orange"],
  ["#84CC16", "Lime"],
  ["#6366F1", "Indigo"],
  ["#14B8A6", "Teal"],
  ["#E11D48", "Rose"],
  ["#92400E", "Brown"],
  ["#FFFFFF", "White"],
  ["#111827", "Black"],
];

function isLightHex(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = Number.parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 >= 165;
}

const STATUS_BADGE_STYLE: Record<StudioContest["status"], string> = {
  draft: "border-line/50 bg-ink/10 text-ink/75",
  scheduled: "border-sky-500/70 bg-sky-500/15 text-sky-950 dark:text-sky-100",
  running: "border-line bg-phosphor text-console",
  ended: "border-amber-500 bg-amber-500/20 text-ink",
  archived: "border-line/60 bg-console text-paper/85",
};

const STATUS_BTN_ACTIVE: Record<StudioContest["status"], string> = {
  draft: "border-line bg-ink/25 text-ink font-bold shadow-pixel-sm",
  scheduled: "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100 font-bold shadow-pixel-sm",
  running: "border-line bg-phosphor text-console font-bold shadow-pixel-sm",
  ended: "border-line bg-amber-400 text-slate-950 font-bold shadow-pixel-sm",
  archived: "border-line bg-console text-paper font-bold shadow-pixel-sm",
};

const STATUS_BTN_INACTIVE: Record<StudioContest["status"], string> = {
  draft: "border-line/40 bg-surface text-ink/75 hover:border-line hover:bg-ink/10",
  scheduled: "border-sky/60 bg-sky/10 text-ink hover:border-sky hover:bg-sky/20",
  running: "border-phosphor/70 bg-phosphor/10 text-ink hover:border-line hover:bg-phosphor/25",
  ended: "border-amber/70 bg-amber/10 text-ink hover:border-amber hover:bg-amber/25",
  archived: "border-line/40 bg-surface text-ink/70 hover:border-line hover:bg-console/10",
};

type StudioContest = {
  id: string;
  slug: string;
  shortCode: string;
  title: string;
  description: string;
  status: "draft" | "scheduled" | "running" | "ended" | "archived";
  participantMode: IcpcParticipantMode;
  registrationMode: IcpcRegistrationMode;
  promoteInBanner: boolean;
  sourceFormId: string | null;
  isFrozen: boolean;
  isEffectivelyFrozen?: boolean;
  idePolicy: "strict_ide" | "open_ide";
  ideRestrictions: IdeContestRestrictions;
  judgingMode: IcpcJudgingMode;
  blockPostAcSubmissions: boolean;
  showSubmissionDetails: boolean;
  contestModeSession: {
    id: string;
    status: "active" | "ended" | "archived";
    joinCode: string;
    strictMode: boolean;
  } | null;
  submissionCooldownSec: number;
  freezeMinutesBeforeEnd: number;
  freezeMode?: IcpcFreezeMode;
  scheduledFreezeAtIso?: string | null;
  freezeStartsAtIso?: string | null;
  announcements: IcpcAnnouncement[];
  projectorKey: string | null;
  domjudgeContestId: string | null;
  balloonRules: IcpcBalloonRules;
  startsAtIso: string;
  endsAtIso: string;
  startsAtLabel: string;
  endsAtLabel: string;
};

type StudioProblem = {
  id: string;
  letter: string;
  title: string;
  domjudgeProblemId: string | null;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  judgingMode: IcpcJudgingMode | null;
  statementVersion: number;
  hasStatementPdf: boolean;
  samples: IcpcProblemSample[];
  solutions: Array<{
    id: string;
    name: string;
    language: string;
    expectedVerdict: string;
    lastVerdict: string | null;
    lastMaxRuntimeMs: number | null;
  }>;
};

type StudioTeam = {
  id: string;
  name: string;
  affiliation: string | null;
  category: string;
  lab: string | null;
  seat: string | null;
  loginUsername: string;
  passcode: string;
  domjudgeTeamId: string | null;
  penaltyAdjustmentMin: number;
  isDisqualified: boolean;
  lastSeenAt: string | null;
  members: Array<{ id: string; displayName: string; email: string | null; userId: string | null }>;
};

type FormOption = {
  id: string;
  title: string;
  category: string;
  fields: Array<{ id: string; label: string }>;
  suggestedMapping?: {
    teamNameFieldId: string;
    affiliationFieldId: string;
    categoryFieldId: string;
    memberNameFieldIds: [string, string, string];
    memberStudentIdFieldIds: [string, string, string];
    memberEmailFieldIds: [string, string, string];
  };
};

type DomjudgeStatus = {
  configured: boolean;
  ok: boolean;
  version?: string;
  activeJudgehosts: number;
  totalJudgehosts: number;
  pendingSubmissions: number;
  oldestPendingSec: number;
  queueTracked: boolean;
  telemetryError: boolean;
  pressure: "ok" | "tight" | "critical";
  contestLinkStatus: "unlinked" | "ok" | "not_found" | "error";
  judgehosts: Array<{
    hostname: string;
    enabled: boolean;
    polltime: number | null;
    online: boolean;
  }>;
  contests: Array<{ id: string; name: string }>;
  languages: Array<{ id: string; name: string }>;
  state: {
    started: string | null;
    ended: string | null;
    frozen: string | null;
    thawed: string | null;
  } | null;
};

export function AdminContestStudio({
  initialTab = "overview",
  initialAnchor = null,
  arrivedFromFlow = false,
  ceremonyConfig = DEFAULT_CEREMONY_CONFIG,
  contest,
  problems,
  teams,
  serverNowMs,
  balloonSummary,
  availableForms,
  linkedForm = null,
  canManageForms = false,
  domjudge,
  initialExportPolicy = DEFAULT_ICPC_EXPORT_POLICY,
  initialStaff = [],
  initialRolePolicy = DEFAULT_ICPC_ROLE_POLICY,
  initialRunnerInvite = null,
  initialRunnerShareRef = null,
  initialJudgeInvite = null,
  initialJudgeRequests = { pending: [], activeLabPasses: [], activeDomjudgeGrants: [] },
  pastJudgeContests = [],
  canGrantDomjudge = false,
  baseUrl = "https://arena.psutacm.com",
  globalPolicyRoles = [],
  upsolvingPolicy = DEFAULT_UPSOLVING_POLICY,
  codeArchivePolicy = DEFAULT_CODE_ARCHIVE_POLICY,
  codeArchiveStats = { teamsWithFiles: 0, totalWorkspaceFiles: 0, archivedSubmissions: 0 },
  standingsPolicy = DEFAULT_STANDINGS_POLICY,
  nativeEngine = null,
  workerFleet = null,
  casPrewarmStatus = null,
  testcasePreviews = [],
  shadowDiff = null,
  clusterTopology = null,
  initialProtectionMode = false,
  auditLog = [],
  canGlobalManage,
  canOpenDomjudge = false,
  canManageJudgePolicy = false,
  pushPublicKey = null,
  initialContestLockdown = false,
  initialProdDeployPaused = false,
  canPauseProdDeploys = false,
  initialScalingSettings = DEFAULT_ICPC_SCALING_SETTINGS,
  initialContestDayMode = DEFAULT_CONTEST_DAY_MODE,
}: {
  initialTab?: StudioTab;
  initialAnchor?: string | null;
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
  auditLog?: Array<{
    id: string;
    actorName: string;
    action: string;
    targetType: string;
    targetId: string;
    summary: string;
    createdAt: string;
  }>;
  canGlobalManage: boolean;
  canOpenDomjudge?: boolean;
  canManageJudgePolicy?: boolean;
  pushPublicKey?: string | null;
  initialContestLockdown?: boolean;
  initialProdDeployPaused?: boolean;
  canPauseProdDeploys?: boolean;
  initialScalingSettings?: IcpcScalingSettings;
  initialContestDayMode?: ContestDayModeConfig;
}) {
  const [liveTelemetry, setLiveTelemetry] = useState<AdminLiveTelemetry | null>(null);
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
  const [problemDrawer, setProblemDrawer] = useState<"none" | "polygon" | "upload">(
    initialAnchor === "studio-problems-import" || problems.length === 0 ? "polygon" : "none",
  );
  const [teamsView, setTeamsView] = useState<"roster" | "import" | "checkin">(
    initialAnchor === "studio-checkin"
      ? "checkin"
      : initialAnchor === "studio-teams-import"
        ? "import"
        : initialAnchor === "studio-teams-roster"
          ? "roster"
          : teams.length === 0
            ? "import"
            : "roster",
  );
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<"schedule" | "policy" | "adjustments" | "audit">(
    initialAnchor === "studio-domjudge-link"
      ? "policy"
      : initialAnchor === "studio-adjustments"
        ? "adjustments"
        : initialAnchor === "studio-audit-log"
          ? "audit"
          : "schedule",
  );
  const [domjudgeOpsOpen, setDomjudgeOpsOpen] = useState(
    initialAnchor === "studio-domjudge-ops" ||
      !domjudge.ok ||
      !contest.domjudgeContestId ||
      domjudge.contestLinkStatus === "not_found" ||
      domjudge.pressure !== "ok",
  );
  const [exportFormat, setExportFormat] = useState<IcpcExportFormat>("ghost");
  const [expIncludeUnofficial, setExpIncludeUnofficial] = useState(
    initialExportPolicy.defaultIncludeUnofficial,
  );
  const [expIncludeGuests, setExpIncludeGuests] = useState(initialExportPolicy.defaultIncludeGuests);
  const [expIncludeDisqualified, setExpIncludeDisqualified] = useState(
    initialExportPolicy.defaultIncludeDisqualified,
  );
  const [exportPermOpen, setExportPermOpen] = useState(false);
  const [expAllowJudges, setExpAllowJudges] = useState(initialExportPolicy.allowJudges);
  const [expAllowRunners, setExpAllowRunners] = useState(initialExportPolicy.allowBalloonRunners);
  const [expAllowParticipants, setExpAllowParticipants] = useState(
    initialExportPolicy.allowParticipantsAfterEnd,
  );
  const [expAllowPublic, setExpAllowPublic] = useState(initialExportPolicy.allowPublicAfterEnd);
  const [expGrantedEmails, setExpGrantedEmails] = useState(
    initialExportPolicy.grantedUserEmails.join(", "),
  );
  const [expDefUnofficial, setExpDefUnofficial] = useState(
    initialExportPolicy.defaultIncludeUnofficial,
  );
  const [expDefGuests, setExpDefGuests] = useState(initialExportPolicy.defaultIncludeGuests);
  const [expDefDq, setExpDefDq] = useState(initialExportPolicy.defaultIncludeDisqualified);
  const { manualChecks } = useStudioFlowPrefs(contest.id);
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

  const flowReport = useMemo(
    () =>
      evaluateStudioFlow({
        contest,
        problems,
        teams,
        balloonSummary,
        domjudge,
        serverNowMs: effectiveNowMs,
        manualChecks,
      }),
    [contest, problems, teams, balloonSummary, domjudge, effectiveNowMs, manualChecks],
  );

  const [pendingJump, setPendingJump] = useState<{ anchorId: string; nonce: number } | null>(
    initialAnchor ? { anchorId: initialAnchor, nonce: 1 } : null,
  );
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
    if (!pendingJump || handledJumpNonceRef.current === pendingJump.nonce) return;
    handledJumpNonceRef.current = pendingJump.nonce;
    const el = document.getElementById(pendingJump.anchorId);
    if (!el) return;
    clearHighlight();
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.add("ring-2", "ring-acm", "ring-offset-2");
    highlightRef.current.el = el;
    highlightRef.current.timer = setTimeout(() => {
      clearHighlight();
    }, 1800);
  }, [tab, problemDrawer, teamsView, settingsView, domjudgeOpsOpen, pendingJump]);

  useEffect(() => {
    const onPopState = () => {
      try {
        const next = parseStudioTab(new URL(window.location.href).searchParams.get("tab"));
        if (next) setTab(next);
      } catch {
        // Ignore URL parsing errors
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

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

  function selectTab(nextTab: StudioTab) {
    setPendingJump(null);
    setTab(nextTab);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      url.searchParams.delete("anchor");
      if (!showBackToFlow) url.searchParams.delete("from");
      window.history.replaceState(window.history.state, "", `${url.pathname}?${url.searchParams.toString()}`);
    } catch {
      // Ignore history errors in restricted environments
    }
  }

  function jumpToStudioSection(targetTab: StudioTab, anchorId?: string) {
    selectTab(targetTab);
    if (anchorId === "studio-problems-import") setProblemDrawer("polygon");
    if (anchorId === "studio-teams-import") setTeamsView("import");
    if (anchorId === "studio-teams-roster") setTeamsView("roster");
    if (anchorId === "studio-checkin") setTeamsView("checkin");
    if (anchorId === "studio-domjudge-ops") setDomjudgeOpsOpen(true);
    if (anchorId === "studio-schedule") setSettingsView("schedule");
    if (anchorId === "studio-domjudge-link") setSettingsView("policy");
    if (anchorId === "studio-adjustments") setSettingsView("adjustments");
    if (anchorId === "studio-audit-log") setSettingsView("audit");
    if (anchorId) {
      setPendingJump((prev) => ({ anchorId, nonce: (prev?.nonce ?? 0) + 1 }));
    }
  }

  const [flash, setFlash] = useState<{
    kind: "ok" | "err";
    text: string;
    href?: string;
    hrefLabel?: string;
    goToSettings?: boolean;
  } | null>(null);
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
  const [confirmDangerAction, setConfirmDangerAction] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmDangerAction && !pendingStatusChange && !launchGateOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pending) return;
      if (confirmDangerAction) setConfirmDangerAction(null);
      if (pendingStatusChange) setPendingStatusChange(null);
      if (launchGateOpen) setLaunchGateOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDangerAction, pendingStatusChange, launchGateOpen, pending]);
  const [djContestId, setDjContestId] = useState(contest.domjudgeContestId ?? "");
  const [confirmCreateDj, setConfirmCreateDj] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteSlugInput, setDeleteSlugInput] = useState("");
  const [cooldownSec, setCooldownSec] = useState(contest.submissionCooldownSec);
  const [annSeverity, setAnnSeverity] = useState<"info" | "warning" | "urgent">("info");
  const [annText, setAnnText] = useState("");
  const [rules, setRules] = useState<IcpcBalloonRules>(contest.balloonRules);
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
      setRules(contest.balloonRules);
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
    contest.balloonRules,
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
  const [polyContestId, setPolyContestId] = useState("");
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

  async function handlePolygonFetch() {
    if (!polyContestId.trim() || importBusy || runningAllModels) return;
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
            polygonContestId: Number(polyContestId.trim()),
            apiKey: polyKey.trim() || undefined,
            apiSecret: polySecret.trim() || undefined,
            pin: polyPin.trim() || undefined,
          }),
          signal: controller.signal,
        },
      );
      if (!polyMountedRef.current) return;
      const data = (await res.json().catch(() => null)) as
        | { ok: true; problems: PolygonRow[] }
        | { ok: false; error?: string }
        | null;
      if (res.ok && data?.ok) {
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
          message: `Found ${data.problems.length} problem(s) in Polygon contest ${polyContestId} (${readyCount} ready with Linux packages).`,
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
            onStageDetail("Converting Polygon package to DOMjudge CDP…");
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
  const [teamQuery, setTeamQuery] = useState("");
  const [revealPasscodes, setRevealPasscodes] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);

  const selectedForm = availableForms.find((f) => f.id === selectedFormId);
  const filteredTeams = teamQuery.trim()
    ? teams.filter((t) => {
        const q = teamQuery.toLowerCase();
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
      })
    : teams;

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
    if (!contest.domjudgeContestId || !domjudge.ok) return null;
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
        return { ok: true, detail };
      }
      if (res.error === "No model solutions attached to any problem yet.") {
        setUploadLog((prev) =>
          prev.map((x) =>
            x.id === logId ? { ...x, status: "ok", detail: "No model solutions attached to verify." } : x,
          ),
        );
        return { ok: true, detail: "" };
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
              router.refresh();
            } else {
              errCount++;
              failedSourceFiles.add(job.sourceFile);
              setUploadLog((prev) =>
                prev.map((x) =>
                  x.id === job.id ? { ...x, status: "err", detail: data?.error ?? `HTTP ${res.status}` } : x,
                ),
              );
              if (res.status === 502 || res.status === 504) router.refresh();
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
            router.refresh();
          }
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
                      ? `Uploading final chunk (${ci + 1}/${totalChunks}) & syncing to DOMjudge…`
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
                  router.refresh();
                }
                break;
              }
              lastErr = data?.error ?? `HTTP ${res.status}`;
              if (isFinalChunk && (res.status === 502 || res.status === 504)) {
                router.refresh();
              }
              // Do not retry 4xx validation errors
              if (res.status >= 400 && res.status < 500) break;
            } catch {
              lastErr = isFinalChunk
                ? "Final sync timed out — check if problem already appeared below."
                : "Network error while sending chunk.";
              if (isFinalChunk) router.refresh();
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

      if (okCount > 0) router.refresh();
      // Keep only files that failed so retrying does not duplicate already-imported problems.
      setUploadFiles((prev) => prev.filter((f) => failedSourceFiles.has(f)));

      const verifyOutcome = okCount > 0 ? await autoVerifyModelsAfterImport() : null;
      if (errCount === 0 && (!verifyOutcome || verifyOutcome.ok)) {
        notify({
          ok: true,
          message: verifyOutcome?.detail
            ? `Imported ${okCount} problem(s) & synced to DOMjudge · ${verifyOutcome.detail}`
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

  const topModelsSummary = useMemo(() => summarizeModelSolutions(problems), [problems]);
  const syncedProblemsCount = problems.filter((p) => Boolean(p.domjudgeProblemId)).length;
  const syncedTeamsCount = teams.filter((t) => Boolean(t.domjudgeTeamId)).length;
  const problemsStageReady =
    problems.length > 0 &&
    syncedProblemsCount === problems.length &&
    topModelsSummary.mismatched === 0 &&
    topModelsSummary.unranRunnable === 0;
  const teamsStageReady = teams.length > 0 && syncedTeamsCount === teams.length;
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
    }, 0);
    return () => clearTimeout(t);
  }, [tab, settingsView, contest.status, effectiveFrozen]);

  useEffect(() => {
    if (!pendingScheduleConfirm && !freezeEditorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pendingScheduleConfirm) {
        setPendingScheduleConfirm(null);
      } else if (freezeEditorOpen) {
        setFreezeEditorOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingScheduleConfirm, freezeEditorOpen]);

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

  const liveDjPressure = liveTelemetry?.domjudge.pressure ?? domjudge.pressure;
  const liveDjDown = liveTelemetry ? !liveTelemetry.domjudge.ok : domjudge.configured && !domjudge.ok;
  const showFlowPreLaunch = flowReport.stage === "setup" || flowReport.stage === "scheduled";
  const flowHref = `/icpc/${encodeURIComponent(contest.slug)}/admin/flow`;
  const uniqueStaffCount = new Set(studioStaff.map((s) => s.userId)).size;

  return (
    <div data-wide-workspace="true" className="space-y-4 pb-8">
      {/* Slim Command Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3 shadow-hard">
        <div className="min-w-48 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/icpc" className="font-mono text-xs text-ink/65 hover:text-ink">
              ← ICPC
            </Link>
            <span className="text-ink/30">/</span>
            <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[11px] uppercase">
              /c/{contest.shortCode}
            </span>
            <span
              className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${STATUS_BADGE_STYLE[contest.status]}`}
            >
              {contest.status}
            </span>
            {effectiveFrozen && (
              <span className="border border-sky-500 bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-950 dark:text-sky-100">
                ❄ FROZEN
              </span>
            )}
            {contest.status === "running" && (
              <span
                title="Contest Priority Mode active — background Arena crons are deferred"
                className="border border-emerald-700/70 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-900 dark:border-emerald-400/70 dark:text-emerald-200"
              >
                ⚡ PRIORITY
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h1 className="max-w-full break-words font-pixel text-base leading-snug text-title sm:text-lg">
              {contest.title}
            </h1>
            <span className="font-mono text-xs text-ink/65">
              {contest.startsAtLabel} → {contest.endsAtLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dedicated Contest Flow & Runbook Link */}
          <Link
            href={flowHref}
            className="inline-flex items-center gap-2 border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink transition-colors hover:border-line hover:bg-panel"
            title="Open the dedicated step-by-step Contest Flow & Readiness Runbook"
          >
            <span>🧭 Flow</span>
            <span className="text-ink/75">
              {flowReport.completedCount}/{flowReport.totalCount}
            </span>
            {showFlowPreLaunch && (
              <span
                className={`border px-1.5 py-0 text-[10px] uppercase ${
                  flowReport.launchBlockers.length > 0
                    ? "border-signal bg-signal text-white"
                    : flowReport.launchWarnings.length > 0
                      ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                      : "border-emerald-700 bg-emerald-700 text-white"
                }`}
              >
                {flowReport.launchBlockers.length > 0
                  ? `${flowReport.launchBlockers.length} left`
                  : flowReport.launchWarnings.length > 0
                    ? `${flowReport.launchWarnings.length} warn`
                    : "Ready"}
              </span>
            )}
          </Link>

          {/* System Health, Safeguards & Push Drawer Toggle */}
          <button
            type="button"
            aria-expanded={systemToolsOpen}
            aria-controls="studio-system-ops-panel"
            onClick={() => setSystemToolsOpen((v) => !v)}
            className={`inline-flex items-center gap-2 border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
              systemToolsOpen
                ? "border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                : liveDjDown || liveDjPressure === "critical"
                  ? "border-signal bg-signal/15 text-rose-900 dark:text-rose-200 hover:bg-signal/25"
                  : lockdownOn || liveDjPressure === "tight"
                    ? "border-amber-600 bg-amber-500/15 text-amber-950 dark:text-amber-100 hover:bg-amber-500/25"
                    : "border-line/50 bg-surface text-ink hover:border-line"
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${
                liveDjDown || liveDjPressure === "critical"
                  ? "bg-signal animate-pulse motion-reduce:animate-none"
                  : lockdownOn || liveDjPressure === "tight"
                    ? "bg-amber-500"
                    : systemToolsOpen
                      ? "bg-white"
                      : "bg-emerald-500"
              }`}
            />
            <span>System &amp; Ops</span>
            <span className="text-[10px] opacity-80">{systemToolsOpen ? "▴" : "▾"}</span>
          </button>

          {contest.status !== "archived" &&
            (confirmDangerAction === "header_freeze" && contest.status === "running" && !effectiveFrozen ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-sky-500 bg-sky-500/20 px-2.5 py-1 font-mono text-xs">
                <span className="font-bold text-sky-950 dark:text-sky-100">Freeze public scoreboard now?</span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setConfirmDangerAction(null);
                    runAction(() => updateIcpcContestSettingsAction(contest.slug, { isFrozen: true }));
                  }}
                  className="border border-line bg-acm px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50"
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
            ) : confirmDangerAction === "header_unfreeze_resolver" && contest.status === "ended" && effectiveFrozen ? (
              <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-amber-500 bg-amber-500/20 px-2.5 py-1 font-mono text-xs">
                <span className="font-bold text-amber-950 dark:text-amber-100">
                  Unfreeze final standings publicly &amp; open Resolver?
                </span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={executeHeaderUnfreezeResolver}
                  className="border border-line bg-signal px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50"
                >
                  UNFREEZE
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
                onClick={triggerPrimaryLifecycleCta}
                className={`border-2 px-3.5 py-1.5 font-mono text-xs font-bold uppercase shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-50 ${
                  contest.status === "running" && effectiveFrozen
                    ? "border-line bg-signal text-white hover:brightness-110"
                    : contest.status === "running"
                      ? "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100 hover:bg-sky-500/30"
                      : "border-line bg-acm text-white hover:brightness-110"
                }`}
              >
                {pending
                  ? "WORKING…"
                  : contest.status === "draft" || contest.status === "scheduled"
                    ? "PRE-FLIGHT & GO LIVE ▶"
                    : contest.status === "running" && !effectiveFrozen
                      ? "❄ FREEZE BOARD"
                      : contest.status === "running"
                        ? "END CONTEST"
                        : effectiveFrozen
                          ? "UNFREEZE & RESOLVER ▶"
                          : "OPEN RESOLVER ▶"}
              </button>
            ))}
        </div>
      </header>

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
        onToolsOpenChange={setSystemToolsOpen}
        onLockdownChange={setLockdownOn}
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
        onJudgeRequestDecided={handleJudgeRequestDecided}
        onProdDeployPausedChange={setProdDeployPaused}
      />

      {/* Initial SSR Resource & Judgehost Pressure Banner (superseded once liveTelemetry arrives) */}
      {!liveTelemetry && domjudge.configured && domjudge.pressure !== "ok" && (
        <div
          className={`border-2 px-4 py-3 font-term text-base ${
            domjudge.pressure === "critical"
              ? "border-signal bg-signal/10 text-signal"
              : "border-amber bg-amber/15 text-ink"
          }`}
        >
          <p className="font-mono text-xs font-bold uppercase">
            {domjudge.pressure === "critical" ? "⚠ JUDGE RESOURCES CRITICAL" : "⚠ JUDGING QUEUE TIGHT"}
          </p>
          <p className="mt-0.5">
            {!domjudge.ok
              ? "DOMjudge API is unreachable from Arena. Check pxl-domjudge in Coolify."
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
                : "border-signal bg-signal/10 text-signal"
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
          judgeBackend={nativeEngine?.judgeBackend}
          activeTab={tab}
          onSelectTab={selectTab}
          flowReport={flowReport}
          problemsCount={problems.length}
          unsyncedProblemsCount={problems.length - syncedProblemsCount}
          problemsReady={problemsStageReady}
          teamsCount={teams.length}
          unsyncedTeamsCount={teams.length - syncedTeamsCount}
          teamsReady={teamsStageReady}
          staffCount={uniqueStaffCount}
          pendingJudgeRequestsCount={syncedPendingJudgeRequests.length}
          liveTelemetry={liveTelemetry}
          initialBalloonUnclaimed={balloonSummary.unclaimed}
          contestModeSessionId={contest.contestModeSession?.id ?? null}
          canOpenDomjudge={canOpenDomjudge}
        />

        <div className="min-w-0 flex-1 space-y-6">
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
          initialStaff={studioStaff}
          onStaffChange={setStudioStaff}
          initialRolePolicy={initialRolePolicy}
          globalPolicyRoles={globalPolicyRoles}
          canManagePolicy={canManageJudgePolicy}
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
                  ? `Scheduled start is in ${formatHubCountdown(contestStartsAtMs - nowMs)}. Confirming will shift Start Time to NOW (preserving duration), unlock problem statements for all teams, activate Contest Priority Mode, and sync DOMjudge.`
                  : afterEnd
                    ? "The scheduled window has already passed. Confirming will shift Start Time to NOW (preserving duration), unlock submissions, and sync DOMjudge."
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
          if (target === "draft" && (contest.status === "running" || contest.status === "scheduled")) {
            return {
              title: "REVERT CONTEST TO DRAFT?",
              body: "Teams will immediately lose access to problem statements and the contest will be hidden from the public listing.",
              tone: "border-signal bg-signal/10",
            };
          }
          return null;
        };

        const activeConfirm = pendingStatusChange
          ? confirmPromptFor(pendingStatusChange.target, pendingStatusChange.clickedAtMs)
          : null;

        return (
          <div className="space-y-6">
            {/* Hero Live Status & Clock Control Center */}
            <section id="studio-live-controls" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5 shadow-hard">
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
            />

            {nativeEngine ? (
              <NativeEnginePanel slug={contest.slug} summary={nativeEngine} onNotify={notify} />
            ) : (
              <div
                role="alert"
                className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-signal"
              >
                Could not load Judging Engine &amp; Native Operations telemetry. Refresh the page to retry.
              </div>
            )}

            <TopologyCanvasPanel
              slug={contest.slug}
              origin={baseUrl}
              canManageGlobal={canGlobalManage}
              onNotify={notify}
              onJumpToWorkers={() => {
                document
                  .getElementById("studio-workers-section")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />

            <div id="studio-workers-section">
              {workerFleet ? (
                <WorkersPanel
                  slug={contest.slug}
                  origin={baseUrl}
                  fleet={workerFleet}
                  prewarmStatus={casPrewarmStatus}
                  serverNowMs={effectiveNowMs}
                  canManageGlobal={canGlobalManage}
                  onNotify={notify}
                />
              ) : (
                nativeEngine &&
                nativeEngine.judgeBackend !== "domjudge" && (
                  <div
                    role="alert"
                    className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-signal"
                  >
                    Could not load Judge Workers &amp; Queue telemetry. Refresh the page to retry.
                  </div>
                )
              )}
            </div>

            {nativeEngine && (
              <NativeOpsPanel
                slug={contest.slug}
                judgeBackend={nativeEngine.judgeBackend}
                problems={nativeOpsProblems}
                previews={testcasePreviews}
                shadowDiff={shadowDiff}
                initialReadiness={null}
                onNotify={notify}
              />
            )}

            {clusterTopology ? (
              <ClusterTopologyPanel
                slug={contest.slug}
                origin={baseUrl}
                topology={clusterTopology}
                serverNowMs={effectiveNowMs}
                canManageGlobal={canGlobalManage}
                initialProtectionMode={protectionMode}
                onProtectionModeChange={setProtectionMode}
                onNotify={notify}
              />
            ) : (
              <div
                role="alert"
                className="border-2 border-signal bg-signal/10 px-4 py-3 font-mono text-xs text-signal"
              >
                Could not load Cluster Topology &amp; LAN Sync telemetry. Refresh the page to retry.
              </div>
            )}

            <ContestDayModePanel
              slug={contest.slug}
              canManageGlobal={canGlobalManage}
              canPauseProdDeploys={canPauseProdDeploys}
              initialDayMode={initialContestDayMode}
              initialProdDeployPaused={prodDeployPaused}
              initialContestLockdown={lockdownOn}
              initialProtectionMode={protectionMode}
              onLockdownChange={setLockdownOn}
              onProdDeployPausedChange={setProdDeployPaused}
              onProtectionModeChange={setProtectionMode}
              onNotify={notify}
            />

            <ScalingLimitsPanel
              slug={contest.slug}
              initialSettings={initialScalingSettings}
              canManageGlobal={canGlobalManage}
              onNotify={notify}
            />

            {/* Row 2: Live Announcements + Private Hall Projector */}
            <div className="grid gap-6 xl:grid-cols-2">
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
                          router.refresh();
                        }
                      })
                    }
                    className="btn btn-primary text-xs"
                  >
                    PIN
                  </button>
                </div>
                {contest.announcements.length === 0 ? (
                  <p className="border border-dashed border-line/35 bg-surface px-3 py-2.5 font-term text-sm text-ink/60">
                    No active announcements pinned.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {contest.announcements.map((a) => (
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
                              if (res.ok) router.refresh();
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

              <section id="studio-projector" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-pixel text-sm text-title">PRIVATE HALL PROJECTOR</h2>
                    <p className="font-term text-base text-ink/70">
                      Generate a secret TV/projector scoreboard URL that stays live without signing into an admin account.
                    </p>
                  </div>
                  <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs">
                    {contest.projectorKey ? "KEY ACTIVE" : "STAFF ONLY"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      runAction(() => setProjectorKeyAction(contest.slug, "rotate"))
                    }
                    className="btn btn-primary text-xs"
                  >
                    {contest.projectorKey ? "ROTATE PROJECTOR KEY" : "GENERATE PROJECTOR LINK"}
                  </button>
                  {contest.projectorKey && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const url = `${window.location.origin}/icpc/${encodeURIComponent(contest.slug)}/scoreboard?key=${encodeURIComponent(contest.projectorKey!)}`;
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
                        href={`/icpc/${encodeURIComponent(contest.slug)}/scoreboard?key=${encodeURIComponent(contest.projectorKey)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost text-xs"
                      >
                        OPEN PROJECTOR ↗
                      </Link>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => runAction(() => setProjectorKeyAction(contest.slug, "revoke"))}
                        className="font-mono text-xs text-signal underline"
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>

                <p className="border-t border-line/20 pt-3 font-term text-sm text-ink/70">
                  Use the <strong>Stations &amp; Tools</strong> sidebar links for Contest Hub, Judge Console, Balloon Runner, Print Queue, Seat Map, and Ceremony Resolver.
                </p>
              </section>
            </div>

            {/* Row 3: DOMjudge Live Operations Panel (collapsible when healthy) */}
            {domjudge.configured && (() => {
              const liveDjOk = liveTelemetry ? liveTelemetry.domjudge.ok : domjudge.ok;
              const liveActiveHosts = liveTelemetry?.domjudge.activeJudgehosts ?? domjudge.activeJudgehosts;
              const liveTotalHosts = liveTelemetry?.domjudge.totalJudgehosts ?? domjudge.totalJudgehosts;
              return (
              <section id="studio-domjudge-ops" className="scroll-mt-24 border-2 border-line bg-panel p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-pixel text-sm text-title">DOMJUDGE LIVE OPERATIONS</h2>
                    <span className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-xs text-ink/75">
                      {liveDjOk
                        ? `${liveActiveHosts}/${liveTotalHosts} hosts · ${domjudge.languages.length} langs`
                        : "UNREACHABLE"}
                    </span>
                    {domjudge.version && (
                      <span className="font-mono text-xs text-ink/75">v{domjudge.version}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canManageJudgePolicy && (
                      <Link href="/icpc?tab=domjudge" className="btn btn-ghost text-xs">
                        ACCESS &amp; SYNC
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => setDomjudgeOpsOpen((v) => !v)}
                      className="btn btn-ghost text-xs"
                    >
                      {domjudgeOpsOpen ? "HIDE DETAILS ▴" : "SHOW DETAILS ▾"}
                    </button>
                  </div>
                </div>

                {domjudgeOpsOpen && (
                  <div className="space-y-4 border-t border-line/20 pt-4">
                    {(!contest.domjudgeContestId || domjudge.contestLinkStatus === "not_found") && domjudge.ok && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 px-3.5 py-2.5 font-term text-sm text-ink">
                        <span>
                          {!contest.domjudgeContestId
                            ? "This contest is not linked to a DOMjudge contest yet."
                            : `Linked DOMjudge contest "${contest.domjudgeContestId}" was not found in DOMjudge.`}
                        </span>
                        <button
                          type="button"
                          onClick={() => jumpToStudioSection("settings", "studio-domjudge-link")}
                          className="border-2 border-line bg-surface px-2.5 py-1 font-mono text-xs font-bold uppercase text-ink hover:bg-amber hover:text-console"
                        >
                          LINK IN SETTINGS →
                        </button>
                      </div>
                    )}

                    {!domjudge.ok ? (
                      <p className="font-term text-base text-signal">
                        DOMjudge API is currently unreachable. Check <code>pxl-domjudge</code> in Coolify.
                      </p>
                    ) : (
                      <div className="grid gap-5 lg:grid-cols-3">
                    {/* Judgehosts */}
                    <div className="space-y-2.5 lg:col-span-2">
                      <p className="font-mono text-xs font-bold uppercase text-ink/70">
                        Judgehosts ({domjudge.activeJudgehosts}/{domjudge.totalJudgehosts} active)
                      </p>
                      {domjudge.judgehosts.length === 0 ? (
                        <p className="border border-line/30 bg-surface px-3 py-2 font-term text-sm text-ink/60">
                          No judgehosts registered yet.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {domjudge.judgehosts.map((h) => {
                            const ageSec =
                              h.polltime != null ? Math.max(0, Math.round(serverNowMs / 1000 - h.polltime)) : null;
                            return (
                              <div
                                key={h.hostname}
                                className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-2"
                              >
                                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                                  <span className="font-bold">{h.hostname}</span>
                                  <span
                                    className={`border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                      !h.enabled
                                        ? "border-signal/60 bg-signal/10 text-signal"
                                        : h.online
                                          ? "border-acm/60 bg-acm/10 text-acm-dark"
                                          : "border-amber bg-amber/15 text-ink"
                                    }`}
                                  >
                                    {!h.enabled ? "DISABLED" : h.online ? "ONLINE" : "OFFLINE"}
                                  </span>
                                  <span className="text-ink/60">
                                    {ageSec != null ? `polled ${ageSec}s ago` : "never polled"}
                                  </span>
                                </div>
                                {canGlobalManage &&
                                  (h.enabled && confirmDangerAction === `dj_disable:${h.hostname}` ? (
                                    <div className="inline-flex items-center gap-1 font-mono text-[11px]">
                                      <button
                                        type="button"
                                        disabled={pending}
                                        onClick={() => {
                                          setConfirmDangerAction(null);
                                          runAction(() => setJudgehostEnabledAction(contest.slug, h.hostname, false));
                                        }}
                                        className="border border-line bg-signal px-2 py-1 font-bold text-white hover:brightness-110"
                                      >
                                        CONFIRM DISABLE
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDangerAction(null)}
                                        className="border border-line/40 bg-surface px-2 py-1 text-ink"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={pending}
                                      onClick={() => {
                                        if (h.enabled) {
                                          setConfirmDangerAction(`dj_disable:${h.hostname}`);
                                        } else {
                                          runAction(() => setJudgehostEnabledAction(contest.slug, h.hostname, true));
                                        }
                                      }}
                                      className={`border px-2.5 py-1 font-mono text-[11px] font-bold ${
                                        h.enabled
                                          ? "border-signal/50 bg-signal/10 text-rose-800 dark:text-rose-200 hover:bg-signal hover:text-white"
                                          : "border-acm bg-acm/10 text-acm-dark hover:bg-acm hover:text-white"
                                      }`}
                                    >
                                      {h.enabled ? "DISABLE" : "ENABLE"}
                                    </button>
                                  ))}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Contest State & Languages */}
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <p className="font-mono text-xs font-bold uppercase text-ink/70">DOMjudge Contest State</p>
                        {!contest.domjudgeContestId ? (
                          <p className="font-term text-sm text-ink/60">Not linked to a DOMjudge contest yet.</p>
                        ) : !domjudge.state ? (
                          <p className="font-term text-sm text-ink/60">State unavailable.</p>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                              <span className="border border-line/40 bg-surface px-2 py-0.5">
                                Started: {domjudge.state.started ? "YES" : "NO"}
                              </span>
                              <span className="border border-line/40 bg-surface px-2 py-0.5">
                                Frozen: {domjudge.state.frozen ? "YES" : "NO"}
                              </span>
                              <span className="border border-line/40 bg-surface px-2 py-0.5">
                                Thawed: {domjudge.state.thawed ? "YES" : "NO"}
                              </span>
                              <span className="border border-line/40 bg-surface px-2 py-0.5">
                                Ended: {domjudge.state.ended ? "YES" : "NO"}
                              </span>
                            </div>
                            {domjudge.state.frozen && !domjudge.state.thawed &&
                              (confirmDangerAction === "dj_unfreeze" ? (
                                <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-amber-500 bg-amber-500/20 px-2.5 py-1 font-mono text-xs">
                                  <span className="font-bold text-amber-950 dark:text-amber-100">
                                    Unfreeze in DOMjudge &amp; Arena?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={pending}
                                    onClick={() => {
                                      setConfirmDangerAction(null);
                                      runAction(() => updateIcpcContestSettingsAction(contest.slug, { isFrozen: false }));
                                    }}
                                    className="border border-line bg-signal px-2 py-0.5 font-bold text-white hover:brightness-110"
                                  >
                                    CONFIRM UNFREEZE
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDangerAction(null)}
                                    className="border border-line/40 bg-surface px-2 py-0.5 text-ink"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={pending}
                                  onClick={() => setConfirmDangerAction("dj_unfreeze")}
                                  className="btn btn-primary text-xs"
                                >
                                  UNFREEZE IN DOMJUDGE
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <p className="font-mono text-xs font-bold uppercase text-ink/70">
                          Enabled Languages ({domjudge.languages.length})
                        </p>
                        {domjudge.languages.length === 0 ? (
                          <p className="font-term text-sm text-ink/60">
                            {contest.domjudgeContestId ? "No languages returned." : "Link contest in Settings to inspect languages."}
                          </p>
                        ) : (
                          <>
                            <div className="flex flex-wrap gap-1.5">
                              {domjudge.languages.map((l) => (
                                <span
                                  key={l.id}
                                  className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[11px]"
                                >
                                  {l.id}
                                </span>
                              ))}
                            </div>
                            {(() => {
                              const ids = new Set(domjudge.languages.map((l) => l.id));
                              const missing = ["cpp", "java", "python3"].filter((id) => !ids.has(id));
                              if (missing.length === 0) return null;
                              return (
                                <p className="font-term text-xs text-signal">
                                  Missing Arena submit language(s): <strong>{missing.join(", ")}</strong>
                                </p>
                              );
                            })()}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                  </div>
                )}
              </section>
              );
            })()}
          </div>
        );
      })()}

      {/* TAB 2: PROBLEMS & EASY MID-CONTEST TWEAKS */}
      {tab === "problems" && (
        <div className="space-y-5">
          {/* Compact Import & Verify Bar */}
          <div id="studio-problems-import" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-3">
            <div>
              <p className="font-pixel text-xs text-title">PROBLEMSET ({problems.length})</p>
              <p className="font-term text-sm text-ink/70">
                Pull from Polygon or upload ZIPs — packages auto-sync to DOMjudge and verify model solutions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setProblemDrawer((v) => (v === "polygon" ? "none" : "polygon"))
                }
                className={problemDrawer === "polygon" ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
              >
                {problemDrawer === "polygon" ? "✕ CLOSE POLYGON" : "⚡ PULL FROM POLYGON"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setProblemDrawer((v) => (v === "upload" ? "none" : "upload"))
                }
                className={problemDrawer === "upload" ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
              >
                {problemDrawer === "upload" ? "✕ CLOSE UPLOAD" : "📦 UPLOAD ZIP"}
              </button>
              {Boolean(contest.domjudgeContestId) &&
                domjudge.ok &&
                topModelsSummary.runnable > 0 &&
                (topModelsSummary.unranRunnable > 0 || topModelsSummary.mismatchedRunnable > 0) && (
                  <button
                    type="button"
                    disabled={runningAllModels || pending || runningModelProblemId !== null}
                    onClick={() => void handleRunAllModels()}
                    className="btn btn-primary text-xs"
                  >
                    {runningAllModels ? "VERIFYING…" : "▶ VERIFY ALL MODELS"}
                  </button>
                )}
            </div>
          </div>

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
                Server streams built <strong>Linux (Full)</strong> packages directly from <code>polygon.codeforces.com</code> — zero browser upload limits. Re-pull any problem anytime after editing &amp; rebuilding its package in Polygon to update DOMjudge, tests, and PDFs in place.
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
                  className="btn btn-primary h-10 w-full whitespace-nowrap"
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
                    className="btn btn-primary"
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
              className="btn btn-primary"
            >
              {uploading
                ? runningAllModels
                  ? "VERIFYING MODEL SOLUTIONS ON DOMJUDGE…"
                  : "UPLOADING & SYNCING TO DOMJUDGE…"
                : uploadFiles.length > 1
                  ? contest.domjudgeContestId && domjudge.ok
                    ? `IMPORT ${uploadFiles.length} PACKAGES, SYNC & VERIFY`
                    : `IMPORT ${uploadFiles.length} PACKAGES`
                  : contest.domjudgeContestId && domjudge.ok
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

          {/* Unsynced Problems 1-Click DOMjudge Sync Banner */}
          {(() => {
            const unsynced = problems.filter((p) => !p.domjudgeProblemId);
            if (unsynced.length === 0) return null;
            const letters = unsynced.map((p) => p.letter).join(", ");
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-amber bg-amber/10 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="font-pixel text-xs text-title">
                    ⚡ {unsynced.length} PROBLEM{unsynced.length === 1 ? "" : "S"} NOT YET SYNCED TO DOMJUDGE ({letters})
                  </p>
                  <p className="font-term text-sm text-ink/75">
                    {contest.domjudgeContestId && domjudge.ok
                      ? "Push all cached problem packages to DOMjudge in one click so submissions and model solutions can be judged."
                      : !contest.domjudgeContestId && domjudge.configured
                        ? "Link or auto-create a DOMjudge contest first, then push all cached problems in one click."
                        : "DOMjudge is currently unreachable — check DOMjudge connection in Settings before syncing."}
                  </p>
                </div>
                {contest.domjudgeContestId && domjudge.ok ? (
                  <button
                    type="button"
                    disabled={pending || runningAllModels}
                    onClick={() => runAction(() => resyncAllUnsyncedProblemsAction(contest.slug))}
                    className="btn btn-primary text-xs"
                  >
                    {pending ? "SYNCING TO DOMJUDGE…" : `⚡ SYNC ALL UNSYNCED (${unsynced.length})`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => jumpToStudioSection("settings", "studio-domjudge-link")}
                    className="btn btn-primary text-xs"
                  >
                    LINK DOMJUDGE CONTEST →
                  </button>
                )}
              </div>
            );
          })()}

          {/* Model Solutions 1-Click Verification Bar */}
          {(() => {
            const summary = summarizeModelSolutions(problems);
            if (summary.total === 0) return null;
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
                        : `MODEL SOLUTIONS: ${summary.ran}/${summary.total} TESTED ON DOMJUDGE`}
                  </p>
                  <p className="font-term text-sm text-ink/75">
                    {summary.mismatched > 0
                      ? "At least one model solution returned an unexpected verdict — expand the flagged problem(s) below or re-run after tweaking limits."
                      : allVerified
                        ? "Every attached model solution returned its expected verdict on DOMjudge."
                        : summary.runnable === 0
                          ? "Sync problems to DOMjudge above first, then run all model solutions in one click."
                          : "Run every attached model solution across all synced problems at once under the hidden jury team."}
                  </p>
                </div>
                {contest.domjudgeContestId && domjudge.ok && summary.runnable > 0 && (
                  <button
                    type="button"
                    disabled={runningAllModels || pending || runningModelProblemId !== null}
                    onClick={() => void handleRunAllModels()}
                    className="btn btn-primary text-xs"
                  >
                    {runningAllModels
                      ? "RUNNING ALL ON DOMJUDGE…"
                      : allVerified
                        ? `↻ RE-RUN ALL (${summary.runnable})`
                        : `▶ RUN ALL MODEL SOLUTIONS (${summary.runnable})`}
                  </button>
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
                    onClick={() => runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto"))}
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
                    onClick={() => runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto_manual"))}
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
                          <span
                            className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              p.domjudgeProblemId
                                ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "border-amber bg-amber/15 text-ink"
                            }`}
                          >
                            {p.domjudgeProblemId ? "DJ SYNCED" : "NOT SYNCED"}
                          </span>
                          {solTotal > 0 && (
                            <span
                              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                solMismatch > 0
                                  ? "border-signal bg-signal text-white"
                                  : solRan === solTotal
                                    ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                    : "border-line/40 bg-surface text-ink/70"
                              }`}
                            >
                              {solMismatch > 0
                                ? `⚠ ${solMismatch} MISMATCH`
                                : solRan === solTotal
                                  ? `✓ ${solRan}/${solTotal} VERIFIED`
                                  : `${solRan}/${solTotal} TESTED`}
                            </span>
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
                              runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, "auto"));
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
                              runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, "auto_manual"));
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
                              runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, "manual"));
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
                        className={isColorOpen ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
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
                      {contest.domjudgeContestId && domjudge.ok && (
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
                        className="btn btn-primary text-xs"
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
                            className="btn btn-primary h-10 whitespace-nowrap text-xs"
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
                              <p className="text-ink/70">No DOMjudge team submissions judged yet for this problem.</p>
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

                        <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                          SAVE &amp; PUSH TWEAKS
                        </button>
                      </form>

                      {/* Model Solutions Section */}
                      <div className="border-t border-line/30 pt-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="font-term text-sm font-bold uppercase text-ink/80">
                            Model / Jury Solutions ({p.solutions.length})
                          </h4>
                          {p.solutions.length > 0 && contest.domjudgeContestId && domjudge.ok && (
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
                              className="btn btn-primary text-xs"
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

      {/* TAB 3: TEAMS, FORMS & PRINTABLES */}
      {tab === "teams" && (
        <div className="space-y-5">
          {/* Sub-View Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-panel px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["roster", `Roster (${teams.length})`],
                  ["import", "Import & Register"],
                  ["checkin", "Lab Check-in"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTeamsView(id)}
                  className={`border px-3 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                    teamsView === id
                      ? "border-line bg-acm text-white"
                      : "border-line/40 bg-surface text-ink hover:border-line"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setWalkInOpen((v) => !v)}
                className={walkInOpen ? "btn btn-primary text-xs" : "btn btn-ghost text-xs"}
              >
                {walkInOpen ? "✕ CLOSE WALK-IN" : "+ 1-CLICK WALK-IN"}
              </button>
              {teams.length > 0 && (
                <Link href={`/icpc/${encodeURIComponent(contest.slug)}/print`} className="btn btn-primary text-xs">
                  PRINT ALL PACKETS ↗
                </Link>
              )}
            </div>
          </div>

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
            <div>
              <h2 className="font-pixel text-sm text-title">1-CLICK WALK-IN TEAM &amp; ON-DEMAND PRINT</h2>
              <p className="font-term text-base text-ink/75">
                Someone forgot to register? Create credentials, sync to DOMjudge, and pop open their printable desk packet immediately.
              </p>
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
                placeholder="Lab (e.g. Lab 302)"
                className="border-2 border-line bg-surface px-3 py-2 font-term text-base"
              />
              <input
                name="seat"
                placeholder="Seat (e.g. PC-19)"
                className="border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
              />
              <button type="submit" disabled={pending} className="btn btn-primary">
                {pending ? "CREATING…" : "CREATE & PRINT ↗"}
              </button>
              <input
                name="memberEmails"
                placeholder="Member Arena emails (optional, comma-separated — auto-enrolls in IDE Contest Mode)"
                className="sm:col-span-4 border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs"
              />
            </div>
          </form>
          )}

          {/* Forms Importer + CSV Importer */}
          {teamsView === "import" && (
          <div id="studio-teams-import" className="scroll-mt-24 grid gap-6 xl:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                runAction(() => importTeamsFromFormAction(contest.slug, fd));
              }}
              className="border-2 border-line bg-panel p-5 space-y-3"
            >
              <h3 className="font-pixel text-xs text-title">IMPORT TEAMS FROM ARENA FORM</h3>
              {availableForms.length === 0 ? (
                <p className="font-term text-base text-ink/70">No Arena forms found yet.</p>
              ) : (
                <>
                  <select
                    name="formId"
                    value={selectedFormId}
                    onChange={(e) => setSelectedFormId(e.target.value)}
                    className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                  >
                    {availableForms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title} ({f.category})
                      </option>
                    ))}
                  </select>

                  {selectedForm && (
                    <div key={selectedForm.id} className="space-y-2.5">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <select
                          name="teamNameFieldId"
                          required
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
                    </div>
                  )}
                  <p className="font-term text-xs text-ink/65">
                    The form submitter&apos;s Arena account is linked automatically. Map Student IDs (or Emails) for teammates so all 3 members can use 1-click Arena Lab Login — even if a teammate signs into Arena for the first time on contest day. Every team also gets a desk username &amp; passcode.
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <select name="usernameMode" className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm">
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

                  <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                    {pending ? "IMPORTING…" : "IMPORT FROM FORM"}
                  </button>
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
                  <button type="submit" disabled={pending} className="btn btn-primary text-xs">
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

                  <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                    {pending ? "REGISTERING…" : "REGISTER & ADD TEAM"}
                  </button>
                </form>
              )}
            </div>
          </div>
          )}

          {/* Live Lab Check-In Desk Grid */}
          {teamsView === "checkin" && (
            teams.length > 0 ? (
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
            )
          )}

          {/* Roster Table */}
          {teamsView === "roster" && (
          <div id="studio-teams-roster" className="scroll-mt-24 border-2 border-line bg-panel p-5 space-y-4">
            {(!domjudge.configured ||
              !domjudge.ok ||
              !contest.domjudgeContestId ||
              domjudge.contestLinkStatus === "not_found") && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 px-3 py-2 font-term text-sm text-ink"
              >
                <span>
                  {!domjudge.configured
                    ? "DOMjudge is not configured on this server (missing DOMJUDGE_API_URL / USER / PASS in Coolify). Set them as runtime env vars and redeploy Arena."
                    : !domjudge.ok
                      ? "DOMjudge backend is currently unreachable — check pxl-domjudge in Coolify before syncing teams."
                      : !contest.domjudgeContestId
                        ? "No DOMjudge Contest ID is linked to this contest yet — teams cannot sync to DOMjudge until you link or create one."
                        : `Linked DOMjudge contest "${contest.domjudgeContestId}" was not found in DOMjudge — clear & recreate or update the ID in Settings before syncing.`}
                </span>
                {domjudge.configured &&
                  domjudge.ok &&
                  (!contest.domjudgeContestId || domjudge.contestLinkStatus === "not_found") && (
                    <button
                      type="button"
                      onClick={() => jumpToStudioSection("settings", "studio-domjudge-link")}
                      className="shrink-0 border-2 border-line bg-surface px-2.5 py-1 font-mono text-xs font-bold uppercase text-ink hover:bg-amber hover:text-console"
                    >
                      {!contest.domjudgeContestId ? "LINK IN SETTINGS →" : "FIX IN SETTINGS →"}
                    </button>
                  )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={teamQuery}
                  onChange={(e) => setTeamQuery(e.target.value)}
                  placeholder="Search team, member name, email, username, lab, seat…"
                  className="min-w-56 border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                />
                <button
                  type="button"
                  onClick={() => setRevealPasscodes((v) => !v)}
                  className="btn btn-ghost text-xs"
                >
                  {revealPasscodes ? "HIDE PASSCODES" : "SHOW PASSCODES"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pending}
                  title={
                    !domjudge.configured
                      ? "DOMjudge env vars are not configured on this server"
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
                <Link href={`/icpc/${contest.slug}/print`} className="btn btn-primary text-xs">
                  BULK PRINT / DOWNLOAD ALL
                </Link>
              </div>
            </div>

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
                  {filteredTeams.map((t) => (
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
          )}
        </div>
      )}

      {/* TAB 4: CEREMONY, AWARDS, BALLOONS & POST-CONTEST */}
      {tab === "ceremony" && (
        <div className="space-y-6">
          {contest.contestModeSession && (
            <section className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-panel p-5 shadow-hard">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-pixel text-xs text-title uppercase">
                    📊 CONTEST MODE INTEGRITY &amp; AUDIT REPORT
                  </h2>
                  <span
                    className={`border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                      contest.contestModeSession.status === "active"
                        ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                        : "border-line/40 bg-surface text-ink/75"
                    }`}
                  >
                    {contest.contestModeSession.status}
                  </span>
                  {contest.contestModeSession.strictMode && (
                    <span className="border border-acm/60 bg-acm/15 px-2 py-0.5 font-mono text-[10px] font-bold text-acm">
                      STRICT IDE
                    </span>
                  )}
                </div>
                <p className="font-term text-base text-ink/80">
                  Review proctored IDE telemetry, paste/tab-switch flags, code similarity, and participant timelines
                  (Session code <strong className="font-mono">{contest.contestModeSession.joinCode}</strong>).
                </p>
              </div>
              <Link
                href={`/contest-mode/${contest.contestModeSession.id}`}
                className="btn btn-primary text-xs shrink-0"
              >
                OPEN CONTEST MODE REPORT ↗
              </Link>
            </section>
          )}
          <CeremonyAwardsPanel
            slug={contest.slug}
            initialConfig={ceremonyConfig}
            problems={problems.map((p) => ({
              id: p.id,
              letter: p.letter,
              title: p.title,
              balloonColor: p.balloonColor,
            }))}
            teams={teams
              .filter((t) => !t.isDisqualified)
              .map((t) => ({
                id: t.id,
                name: t.name,
                affiliation: t.affiliation,
              }))}
            onNotify={(res) => {
              notify(res);
              if (res.ok) router.refresh();
            }}
          />

          {/* Balloon Delivery Rules (moved from Settings) */}
          <section id="studio-balloon-rules" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-pixel text-sm text-title">BALLOON DELIVERY RULES</h2>
                <p className="font-term text-base text-ink/70">
                  Configure automatic balloon counts &amp; runner badges for regular solves, First-to-Solve, and First Blood.
                </p>
              </div>
              <Link href={`/icpc/${contest.slug}/balloons`} className="btn btn-ghost text-xs">
                🎈 OPEN BALLOON RUNNER →
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block space-y-1">
                <span className="block font-term text-sm text-ink/75">Regular AC Balloons</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.regularCount || ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setRules({
                      ...rules,
                      regularCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                    });
                  }}
                  onBlur={() => setRules((r) => ({ ...r, regularCount: Math.max(1, Math.min(10, r.regularCount || 1)) }))}
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block font-term text-sm text-ink/75">First-to-Solve Balloons</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.firstProblemSolveCount || ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setRules({
                      ...rules,
                      firstProblemSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                    });
                  }}
                  onBlur={() =>
                    setRules((r) => ({
                      ...r,
                      firstProblemSolveCount: Math.max(1, Math.min(10, r.firstProblemSolveCount || 2)),
                    }))
                  }
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block font-term text-sm text-ink/75">First Blood Balloons</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.firstEverSolveCount || ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setRules({
                      ...rules,
                      firstEverSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                    });
                  }}
                  onBlur={() =>
                    setRules((r) => ({
                      ...r,
                      firstEverSolveCount: Math.max(1, Math.min(10, r.firstEverSolveCount || 3)),
                    }))
                  }
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="block font-term text-sm text-ink/75">First-to-Solve Badge</span>
                <input
                  value={rules.firstProblemBadge ?? ""}
                  onChange={(e) => setRules({ ...rules, firstProblemBadge: e.target.value })}
                  placeholder="First to Solve"
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="block font-term text-sm text-ink/75">First Blood Badge</span>
                <input
                  value={rules.firstEverBadge ?? ""}
                  onChange={(e) => setRules({ ...rules, firstEverBadge: e.target.value })}
                  placeholder="First Blood"
                  className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={pending}
              onClick={() => {
                const normalizedRules: IcpcBalloonRules = {
                  ...rules,
                  regularCount: Math.max(1, Math.min(10, rules.regularCount || 1)),
                  firstProblemSolveCount: Math.max(1, Math.min(10, rules.firstProblemSolveCount || 2)),
                  firstEverSolveCount: Math.max(1, Math.min(10, rules.firstEverSolveCount || 3)),
                };
                setRules(normalizedRules);
                runAction(() => updateIcpcContestSettingsAction(contest.slug, { balloonRules: normalizedRules }));
              }}
              className="btn btn-primary text-xs"
            >
              SAVE BALLOON RULES
            </button>
          </section>

          {/* Post-Contest Exports & Upsolving (moved from Overview) */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Customizable Data Exports */}
            <section className="border-2 border-line bg-panel p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-pixel text-sm text-title">STANDINGS &amp; RESOLVER EXPORTS</h2>
                  <p className="font-term text-sm text-ink/70">
                    Export for Codeforces Gym ghosts, S4RIS / PC² / ICPC Tools Resolvers, or external scripts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExportPermOpen((v) => !v)}
                  className="font-mono text-xs text-acm underline"
                >
                  {exportPermOpen ? "Hide Permissions" : "⚙ Permissions"}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Export format"
                  value={exportFormat}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "xml" || v === "json" || v === "event-feed" || v === "ghost") {
                      setExportFormat(v);
                    }
                  }}
                  className="border border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
                >
                  <option value="ghost">Ghost .dat (Codeforces / S4RIS / PC²)</option>
                  <option value="xml">ICPC XML (.xml)</option>
                  <option value="json">Structured JSON (.json)</option>
                  <option value="event-feed">CLICS Event Feed (.ndjson)</option>
                </select>
                <a
                  href={`/api/icpc/${encodeURIComponent(contest.slug)}/export?format=${encodeURIComponent(exportFormat)}&includeUnofficial=${expIncludeUnofficial ? "1" : "0"}&includeGuests=${expIncludeGuests ? "1" : "0"}&includeDisqualified=${expIncludeDisqualified ? "1" : "0"}`}
                  download
                  className="btn btn-primary text-xs"
                >
                  ⬇ DOWNLOAD
                </a>
                <button
                  type="button"
                  onClick={async () => {
                    const url = `/api/icpc/${encodeURIComponent(contest.slug)}/export?format=${encodeURIComponent(exportFormat)}&includeUnofficial=${expIncludeUnofficial ? "1" : "0"}&includeGuests=${expIncludeGuests ? "1" : "0"}&includeDisqualified=${expIncludeDisqualified ? "1" : "0"}`;
                    try {
                      const res = await fetch(url, { cache: "no-store" });
                      if (!res.ok) {
                        setFlash({ kind: "err", text: `Export failed (HTTP ${res.status}).` });
                        return;
                      }
                      const text = await res.text();
                      if (!navigator.clipboard?.writeText) {
                        throw new Error("Clipboard unavailable");
                      }
                      await navigator.clipboard.writeText(text);
                      setFlash({
                        kind: "ok",
                        text:
                          exportFormat === "ghost"
                            ? "Copied Ghost .dat to clipboard — ready to paste into Codeforces Ghosts."
                            : `Copied ${exportFormat.toUpperCase()} export to clipboard.`,
                      });
                    } catch {
                      setFlash({
                        kind: "err",
                        text: "Could not copy automatically — use DOWNLOAD instead.",
                      });
                    }
                  }}
                  className="btn btn-ghost text-xs"
                  title="Copy raw export text to clipboard"
                >
                  📋 COPY RAW
                </button>
              </div>

              {exportFormat !== "event-feed" && (
                <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-ink/80">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expIncludeUnofficial}
                      onChange={(e) => setExpIncludeUnofficial(e.target.checked)}
                    />
                    Unofficials
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expIncludeGuests}
                      onChange={(e) => setExpIncludeGuests(e.target.checked)}
                    />
                    Guests
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expIncludeDisqualified}
                      onChange={(e) => setExpIncludeDisqualified(e.target.checked)}
                    />
                    Disqualified
                  </label>
                </div>
              )}

              {exportPermOpen && (
                <div className="space-y-3 border border-line/40 bg-surface p-4 font-mono text-xs">
                  <p className="font-bold text-title">WHO CAN DOWNLOAD CONTEST EXPORTS</p>
                  <p className="text-[11px] text-ink/70">
                    Contest admins always have access. Participant and public access unlocks after the contest ends and is unfrozen.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={expAllowJudges}
                        onChange={(e) => setExpAllowJudges(e.target.checked)}
                      />
                      Judges (anytime)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={expAllowRunners}
                        onChange={(e) => setExpAllowRunners(e.target.checked)}
                      />
                      Balloon Runners (anytime)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={expAllowParticipants}
                        onChange={(e) => setExpAllowParticipants(e.target.checked)}
                      />
                      Participants (after end)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={expAllowPublic}
                        onChange={(e) => setExpAllowPublic(e.target.checked)}
                      />
                      Public (after end)
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="block font-bold text-ink/80">Granted User Emails</span>
                    <input
                      type="text"
                      value={expGrantedEmails}
                      onChange={(e) => setExpGrantedEmails(e.target.value)}
                      placeholder="coach@psut.edu.jo, mc@acm.org"
                      className="w-full border border-line/50 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink"
                    />
                  </label>

                  <div className="space-y-1.5 border-t border-line/20 pt-2">
                    <p className="font-bold text-ink/80">DEFAULT EXPORT FILTERS</p>
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={expDefUnofficial}
                          onChange={(e) => setExpDefUnofficial(e.target.checked)}
                        />
                        Unofficials
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={expDefGuests}
                          onChange={(e) => setExpDefGuests(e.target.checked)}
                        />
                        Guests
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={expDefDq}
                          onChange={(e) => setExpDefDq(e.target.checked)}
                        />
                        Disqualified
                      </label>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      runAction(async () => {
                        const res = await updateIcpcExportPolicyAction(contest.slug, {
                          allowJudges: expAllowJudges,
                          allowBalloonRunners: expAllowRunners,
                          allowParticipantsAfterEnd: expAllowParticipants,
                          allowPublicAfterEnd: expAllowPublic,
                          grantedUserEmails: expGrantedEmails,
                          defaultIncludeUnofficial: expDefUnofficial,
                          defaultIncludeGuests: expDefGuests,
                          defaultIncludeDisqualified: expDefDq,
                        });
                        if (res.ok && res.data) {
                          setExpGrantedEmails(res.data.policy.grantedUserEmails.join(", "));
                        }
                        return res;
                      })
                    }
                    className="btn btn-primary text-xs"
                  >
                    SAVE EXPORT PERMISSIONS
                  </button>
                </div>
              )}
            </section>

            {/* Standings & Unofficial Teams Display Policy */}
            <section className="border-2 border-line bg-panel p-6 space-y-4">
              <div>
                <h2 className="font-pixel text-sm text-title">🏷️ STANDINGS &amp; UNOFFICIAL TEAMS</h2>
                <p className="font-term text-sm text-ink/75">
                  Configure how unofficial and guest teams appear across the Contest Hub, Hall Projector, and Closing-Ceremony Resolver. Unofficial/guest teams show <code className="font-mono">*</code> for rank and <code className="font-mono">(unofficial)</code> / <code className="font-mono">(guest)</code> next to their name, never shift official ranks or First-to-Solve, and still receive regular balloons.
                </p>
              </div>
              {(() => {
                const officialCount = teams.filter((t) => t.category === "official").length;
                const unofficialCount = teams.filter((t) => t.category === "unofficial").length;
                const guestCount = teams.filter((t) => t.category === "guest").length;
                return (
                  <p className="font-mono text-[11px] text-ink/70">
                    Roster breakdown: <strong>{officialCount}</strong> official ·{" "}
                    <strong>{unofficialCount}</strong> unofficial · <strong>{guestCount}</strong> guest
                  </p>
                );
              })()}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  runAction(() => updateIcpcStandingsPolicyAction(contest.slug, fd));
                }}
                className="space-y-3 font-mono text-xs"
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-ink/80">Contest Hub Default</span>
                    <select
                      name="hubDefaultScope"
                      defaultValue={standingsPolicy.hubDefaultScope}
                      className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <option value="all">Unofficial (All teams)</option>
                      <option value="official">Official teams only</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-ink/80">Hall Projector Default</span>
                    <select
                      name="projectorDefaultScope"
                      defaultValue={standingsPolicy.projectorDefaultScope}
                      className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <option value="all">Unofficial (All teams)</option>
                      <option value="official">Official teams only</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-ink/80">Resolver Default</span>
                    <select
                      name="resolverDefaultScope"
                      defaultValue={standingsPolicy.resolverDefaultScope}
                      className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                    >
                      <option value="official">Official teams only</option>
                      <option value="all">Unofficial (All teams)</option>
                    </select>
                  </label>
                </div>
                <label className="flex items-center gap-2 font-bold">
                  <input
                    type="checkbox"
                    name="hubAllowToggle"
                    defaultChecked={standingsPolicy.hubAllowToggle}
                  />
                  Allow contestants/viewers to switch between Official and Unofficial (All) standings on the Contest Hub
                </label>
                <p className="text-[11px] text-ink/65">
                  Tip: You can also override the Hall Projector link directly with <code className="font-mono">?scope=official</code> or <code className="font-mono">?scope=all</code>.
                </p>
                <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                  SAVE STANDINGS POLICY
                </button>
              </form>
            </section>

            {/* Post-Contest Practice / Upsolving Mode */}
            <section className="border-2 border-line bg-panel p-6 space-y-4">
              <div>
                <h2 className="font-pixel text-sm text-title">🎓 POST-CONTEST UPSOLVING</h2>
                <p className="font-term text-sm text-ink/75">
                  Keep contest problems open for practice submissions after the contest ends (official standings stay locked) and/or link a Codeforces Gym mirror.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  runAction(() => updateIcpcUpsolvingPolicyAction(contest.slug, fd));
                }}
                className="space-y-3 font-mono text-xs"
              >
                <label className="flex items-center gap-2 font-bold">
                  <input
                    type="checkbox"
                    name="upsolvingEnabled"
                    defaultChecked={upsolvingPolicy.enabled}
                  />
                  Keep problems open for post-contest upsolving
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-ink/75">
                    Codeforces Gym / Polygon URL (optional)
                  </span>
                  <input
                    type="url"
                    name="upsolvingCodeforcesUrl"
                    defaultValue={upsolvingPolicy.codeforcesUrl ?? ""}
                    placeholder="https://codeforces.com/gym/..."
                    maxLength={300}
                    className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-ink/75">
                    Upsolving Banner Note (optional)
                  </span>
                  <input
                    type="text"
                    name="upsolvingNote"
                    defaultValue={upsolvingPolicy.note ?? ""}
                    placeholder="Solutions & editorial posted on Discord!"
                    maxLength={300}
                    className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                  />
                </label>
                <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                  SAVE UPSOLVING SETTINGS
                </button>
              </form>
            </section>

            {/* Post-Contest Team Code & Public Accepted Solutions */}
            <section className="border-2 border-line bg-panel p-6 sm:p-7 space-y-5 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div className="space-y-1">
                  <h2 className="font-pixel text-sm text-title">📦 POST-CONTEST CODE &amp; SOLUTIONS</h2>
                  <p className="font-term text-base text-ink/75 max-w-2xl">
                    Control whether teams can view, download (.zip), and import their own IDE workspace files &amp; submissions after the contest ends, and optionally publish Accepted (AC) solutions for learning.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 font-mono text-xs shrink-0">
                  <span className="border border-control/75 bg-surface px-3 py-1 text-ink/85">
                    <strong>{codeArchiveStats.teamsWithFiles}</strong> teams ·{" "}
                    <strong>{codeArchiveStats.totalWorkspaceFiles}</strong> IDE files
                  </span>
                  <span className="border border-control/75 bg-surface px-3 py-1 text-ink/85">
                    <strong>{codeArchiveStats.archivedSubmissions}</strong> archived submissions
                  </span>
                </div>
              </div>
              <form
                key={`${codeArchivePolicy.allowOwnTeamCode}-${codeArchivePolicy.allowPublicAccepted}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  runAction(() => updateIcpcCodeArchivePolicyAction(contest.slug, fd));
                }}
                className="space-y-4 font-mono text-xs"
              >
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="flex items-start gap-3 border border-control bg-surface p-4 cursor-pointer hover:border-line transition">
                    <input
                      type="checkbox"
                      name="allowOwnTeamCode"
                      defaultChecked={codeArchivePolicy.allowOwnTeamCode}
                      className="mt-1 shrink-0"
                    />
                    <span className="space-y-1.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="text-xs text-title">
                          Release each team&apos;s own contest code
                        </strong>
                        <span className="border border-control/75 bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink/80">
                          {codeArchivePolicy.allowOwnTeamCode
                            ? contest.status === "ended" || contest.status === "archived"
                              ? "LIVE NOW"
                              : "AFTER CONTEST END"
                            : "OFF"}
                        </span>
                      </span>
                      <span className="block text-[11px] leading-relaxed text-ink/70">
                        Unlocks the &ldquo;Our Code&rdquo; tab in Contest Hub with their IDE workspace files (including unsubmitted drafts and past snapshots), all submitted solutions, .zip download, and 1-click import to PXL IDE.
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-3 border border-control bg-surface p-4 cursor-pointer hover:border-line transition">
                    <input
                      type="checkbox"
                      name="allowPublicAccepted"
                      defaultChecked={codeArchivePolicy.allowPublicAccepted}
                      className="mt-1 shrink-0"
                    />
                    <span className="space-y-1.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="text-xs text-title">
                          Publish Accepted (AC) solutions publicly
                        </strong>
                        <span
                          className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                            codeArchivePolicy.allowPublicAccepted
                              ? contest.status === "ended" || contest.status === "archived"
                                ? "border-emerald-600/80 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                : "border-amber bg-amber/20 text-ink"
                              : "border-control/75 bg-panel text-ink/75"
                          }`}
                        >
                          {codeArchivePolicy.allowPublicAccepted
                            ? contest.status === "ended" || contest.status === "archived"
                              ? "PUBLIC LIVE"
                              : "PUBLIC AFTER END"
                            : "PRIVATE"}
                        </span>
                      </span>
                      <span className="block text-[11px] leading-relaxed text-ink/70">
                        Lets anyone browse Accepted submissions from non-disqualified teams for post-contest learning. Unsubmitted IDE drafts and non-AC attempts remain strictly private to each team.
                      </span>
                    </span>
                  </label>
                </div>
                <div className="pt-1">
                  <button type="submit" disabled={pending} className="btn btn-primary text-xs px-4 py-2 min-h-9">
                    SAVE CODE ACCESS SETTINGS
                  </button>
                </div>
              </form>
            </section>
          </div>
        </div>
      )}

      {/* SETTINGS & RECOVERY */}
      {tab === "settings" && (
        <div className="space-y-5">
          <div className="border border-line/30 bg-panel/70 px-4 py-2.5">
            <p className="font-mono text-xs text-ink/75">
              <strong>Settings &amp; Recovery</strong> — Schedule &amp; details, DOMjudge link &amp; IDE policy, penalty/DQ adjustments, and the contest audit log.
            </p>
          </div>
          {/* Sub-View Bar (full-width spacious sections instead of cramped 2-col wall) */}
          <div className="flex flex-wrap items-center gap-1.5 border-2 border-line bg-panel px-4 py-2.5">
            {(
              [
                ["schedule", "Schedule & Details"],
                ["policy", "Judge & IDE Policy"],
                ["adjustments", "Penalty Adjustments"],
                ["audit", `Audit Log (${auditLog.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSettingsView(id)}
                className={`border px-3 py-1 font-mono text-xs font-bold uppercase transition-colors ${
                  settingsView === id
                    ? "border-line bg-acm text-white"
                    : "border-line/40 bg-surface text-ink hover:border-line"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {settingsView === "audit" && (
            <section id="studio-audit-log" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-4">
              <div>
                <h2 className="font-pixel text-sm text-title">CONTEST AUDIT LOG (LATEST {auditLog.length})</h2>
                <p className="font-term text-base text-ink/70">
                  Append-only record of manual verdicts, overrides, freeze/unfreeze actions, clock shifts, status changes, and team penalty/DQ adjustments.
                </p>
              </div>
              {auditLog.length === 0 ? (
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
          )}

          {/* Contest Details & Schedule */}
          {settingsView === "schedule" && (() => {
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
          <div className="space-y-5">
          {/* Format & Registration (Simple Team / Solo / Both + Linked Arena Form) */}
          <section id="studio-format-registration" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-4">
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
                        disabled={pending}
                        aria-pressed={active}
                        onClick={() => {
                          if (active) return;
                          runAction(() =>
                            updateIcpcContestSettingsAction(contest.slug, { participantMode: val }),
                          );
                        }}
                        className={`cursor-pointer px-2.5 py-2 font-bold uppercase transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${idx > 0 ? "border-l-2 border-control" : ""} ${
                          active
                            ? "bg-acm text-white"
                            : "text-ink/80 hover:bg-panel disabled:opacity-60"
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
                        disabled={pending}
                        aria-pressed={active}
                        onClick={() => {
                          if (active) return;
                          runAction(() =>
                            updateIcpcContestSettingsAction(contest.slug, { registrationMode: val }),
                          );
                        }}
                        className={`cursor-pointer px-2.5 py-2 font-bold uppercase transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${idx > 0 ? "border-l-2 border-control" : ""} ${
                          active
                            ? "bg-acm text-white"
                            : "text-ink/80 hover:bg-panel disabled:opacity-60"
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
                  {availableForms.length > 0 && (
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
                  )}
                </div>
              )}
            </div>

            <div className="border-t border-line-soft pt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-term text-sm font-semibold uppercase text-ink/75">
                    Promote in top banner
                  </p>
                  {contest.promoteInBanner &&
                    (contest.status === "scheduled" || contest.status === "running") && (
                      <Badge tone="success" className="uppercase">
                        Active
                      </Badge>
                    )}
                </div>
                <p className="font-mono text-xs text-ink/65">
                  {contest.status === "scheduled" || contest.status === "running"
                    ? "Shows a slim 1-line heads-up in the single site-wide banner slot. Auto-hides once a student registers, dismisses it, or registration closes."
                    : "Available once the contest is Scheduled or Live (always off for drafts and ended contests so internal tests never leak site-wide)."}
                </p>
                {!canGlobalManage && (
                  <p className="font-mono text-[11px] text-ink/60">
                    Requires global <code>icpc.manage</code> permission to toggle the site-wide top banner.
                  </p>
                )}
              </div>
              {canGlobalManage && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={
                    pending ||
                    (!contest.promoteInBanner &&
                      contest.status !== "scheduled" &&
                      contest.status !== "running")
                  }
                  aria-pressed={contest.promoteInBanner}
                  onClick={() =>
                    runAction(() =>
                      updateIcpcContestSettingsAction(contest.slug, {
                        promoteInBanner: !contest.promoteInBanner,
                      }),
                    )
                  }
                >
                  {pending
                    ? "Saving…"
                    : contest.promoteInBanner
                      ? "Remove from banner"
                      : "Promote in top banner"}
                </Button>
              )}
            </div>
          </section>

          <section id="studio-schedule" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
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

              <button type="submit" disabled={pending} className="btn btn-primary text-xs">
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

          {/* Team Penalty, Category & Disqualification Adjustments */}
          {settingsView === "adjustments" && (
          <section id="studio-adjustments" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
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
                    className="btn btn-primary text-xs"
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
          )}

          {/* Judge & Contest Policy */}
          {settingsView === "policy" && (
          <section className="rounded-[2px] border-2 border-line-soft bg-panel p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-pixel text-sm text-title">Judge Link &amp; Contest Policy</h2>
                <p className="font-term text-base text-ink/70">
                  Link this contest to DOMjudge, choose IDE proctoring mode, and tune submission cooldown.
                </p>
              </div>
              {canOpenDomjudge && (
                <ButtonLink href="/api/judge-auth/login?next=/jury" external variant="secondary" size="sm">
                  🏛️ DOMjudge Jury UI ↗
                </ButtonLink>
              )}
            </div>

            <div id="studio-domjudge-link" className="scroll-mt-24 space-y-2">
              <label className="block font-term text-sm uppercase text-ink/70">DOMjudge Contest ID</label>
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
                      className="btn btn-primary text-xs"
                    >
                      SAVE ID
                    </button>
                    {!contest.domjudgeContestId && !confirmCreateDj && (
                      <button
                        type="button"
                        disabled={pending || !domjudge.ok}
                        title={!domjudge.ok ? "DOMjudge backend must be online first" : undefined}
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
                  Not linked to DOMjudge yet. Click <strong>+ CREATE IN DOMJUDGE</strong> to create one automatically, or paste an existing DOMjudge Contest ID.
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
                      className="btn btn-primary text-xs"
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
                  runAction(() => updateIcpcContestSettingsAction(contest.slug, { idePolicy: next }));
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
                          ? "Mixed per problem: Auto problems grade instantly on DOMjudge, while Manual problems wait for judge review."
                          : jSummary.allManual
                            ? "Autojudge + Manual Verdict: DOMjudge runs autotests, then judges inspect code & testcase I/O to issue the final verdict."
                            : "Autojudge: DOMjudge verdicts go straight to contestants and scoreboard."}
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
                        onClick={() => runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto"))}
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
                        onClick={() => runJudgingUpdate("all", () => setAllIcpcProblemsJudgingModeAction(contest.slug, "auto_manual"))}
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
                              onClick={() => runJudgingUpdate(p.id, () => setIcpcProblemJudgingModeAction(contest.slug, p.id, next))}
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

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">Post-AC Re-Submissions</p>
                <p className="font-term text-sm text-ink/70">
                  {contest.blockPostAcSubmissions
                    ? "Blocked: once a team has an Accepted verdict on a problem, further submissions on that problem are rejected."
                    : "Allowed with warning (ICPC default): teams get a confirmation warning, and later WA/TLE runs never revoke AC or add penalty."}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  runAction(() =>
                    updateIcpcContestSettingsAction(contest.slug, {
                      blockPostAcSubmissions: !contest.blockPostAcSubmissions,
                    }),
                  )
                }
                className={`btn text-xs ${contest.blockPostAcSubmissions ? "btn-primary" : "btn-ghost"}`}
              >
                {contest.blockPostAcSubmissions ? "ALLOW WITH WARNING" : "BLOCK AFTER ACCEPTED"}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">Contestant Submission Details</p>
                <p className="font-term text-sm text-ink/70">
                  {contest.showSubmissionDetails
                    ? "Enabled: teams can open their own submissions (code, verdict, time/memory, per-testcase status & sample I/O only — subject to the Policy Engine). Judges & admins always have full access."
                    : "Disabled for teams: contestants only see verdict rows. Judges & admins still have full submission inspection access."}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  runAction(() =>
                    updateIcpcContestSettingsAction(contest.slug, {
                      showSubmissionDetails: !contest.showSubmissionDetails,
                    }),
                  )
                }
                className={`btn text-xs ${contest.showSubmissionDetails ? "btn-primary" : "btn-ghost"}`}
              >
                {contest.showSubmissionDetails ? "HIDE FROM CONTESTANTS" : "SHOW TO CONTESTANTS"}
              </button>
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
                  className="btn btn-primary text-xs"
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
                  className="btn btn-primary text-xs"
                >
                  SAVE COOLDOWN
                </button>
              </div>
            </div>
          </section>
          )}

          {/* Danger Zone · Delete Contest */}
          {settingsView === "schedule" && (
          <section className="border-2 border-signal bg-panel p-6 space-y-3">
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
    </div>
  );
}

function StudioLiveClock({
  status,
  startsAtIso,
  endsAtIso,
  freezeStartsAtIso,
  serverNowMs,
  onBoundaryCrossed,
}: {
  status: StudioContest["status"];
  startsAtIso: string;
  endsAtIso: string;
  freezeStartsAtIso?: string | null;
  serverNowMs: number;
  onBoundaryCrossed: () => void;
}) {
  const [nowMs, setNowMs] = useState(serverNowMs);
  const offsetRef = useRef(0);
  const refreshedKeyRef = useRef("");
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);
  const freezeMs = freezeStartsAtIso ? Date.parse(freezeStartsAtIso) : Number.NaN;

  useEffect(() => {
    offsetRef.current = serverNowMs - Date.now();
    const t = setTimeout(() => setNowMs(serverNowMs), 0);
    return () => clearTimeout(t);
  }, [serverNowMs]);

  const onBoundaryCrossedRef = useRef(onBoundaryCrossed);
  useEffect(() => {
    onBoundaryCrossedRef.current = onBoundaryCrossed;
  }, [onBoundaryCrossed]);

  useEffect(() => {
    if (status !== "scheduled" && status !== "running") return;
    const freezeArmedFromBefore = Number.isFinite(freezeMs) && serverNowMs < freezeMs;
    const id = setInterval(() => {
      if (document.hidden) return;
      const now = Date.now() + offsetRef.current;
      setNowMs(now);
      if (status === "scheduled" && now >= startMs) {
        const key = `start:${startsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      } else if (status === "running" && now >= endMs) {
        const key = `end:${endsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      } else if (status === "running" && freezeArmedFromBefore && now >= freezeMs) {
        const key = `freeze:${freezeStartsAtIso}`;
        if (refreshedKeyRef.current !== key) {
          refreshedKeyRef.current = key;
          onBoundaryCrossedRef.current();
        }
      }
    }, 1_000);
    return () => clearInterval(id);
  }, [status, startsAtIso, endsAtIso, freezeStartsAtIso, startMs, endMs, freezeMs, serverNowMs]);

  const label =
    status === "draft"
      ? "DRAFT · NOT SCHEDULED"
      : status === "ended"
        ? "CONTEST ENDED"
        : status === "archived"
          ? "ARCHIVED"
          : status === "running"
            ? nowMs < endMs
              ? `REMAINING ${formatHubCountdown(endMs - nowMs)}`
              : "CONTEST ENDED"
            : nowMs < startMs
              ? `STARTS IN ${formatHubCountdown(startMs - nowMs)}`
              : nowMs < endMs
                ? `REMAINING ${formatHubCountdown(endMs - nowMs)}`
                : "CONTEST ENDED";

  return (
    <div
      className={`border-2 border-line px-4 py-2.5 text-right font-mono ${
        status === "running"
          ? "bg-console text-phosphor"
          : status === "scheduled"
            ? "bg-sky/20 text-ink"
            : status === "ended"
              ? "bg-amber/20 text-ink"
              : "bg-surface text-ink/75"
      }`}
    >
      <p className="text-[10px] uppercase tracking-wider opacity-75">Contest Clock</p>
      <p className="text-base font-bold tracking-tight">⏱ {label}</p>
    </div>
  );
}

const UNASSIGNED_LAB = "Unassigned Lab";
const CHECKIN_ONLINE_MS = 5 * 60 * 1000;

function LabCheckInGrid({
  teams,
  serverNowMs,
  onRefresh,
  onSelectTeam,
}: {
  teams: StudioTeam[];
  serverNowMs: number;
  onRefresh: () => void;
  onSelectTeam: (teamId: string) => void;
}) {
  const [presenceFilter, setPresenceFilter] = useState<"all" | "missing" | "online" | "seen">("all");
  const [labFilter, setLabFilter] = useState<string>("ALL");

  let onlineCount = 0;
  let seenEarlierCount = 0;
  const allLabsSet = new Set<string>();
  const statesByTeamId = new Map<string, { state: "online" | "seen" | "missing"; labName: string }>();

  for (const t of teams) {
    const seenMs = t.lastSeenAt ? Date.parse(t.lastSeenAt) : Number.NaN;
    const state: "online" | "seen" | "missing" = !Number.isFinite(seenMs)
      ? "missing"
      : serverNowMs - seenMs <= CHECKIN_ONLINE_MS
        ? "online"
        : "seen";
    if (state === "online") onlineCount++;
    else if (state === "seen") seenEarlierCount++;

    const labName = t.lab?.trim() || UNASSIGNED_LAB;
    allLabsSet.add(labName);
    statesByTeamId.set(t.id, { state, labName });
  }

  const effectiveLabFilter = labFilter !== "ALL" && allLabsSet.has(labFilter) ? labFilter : "ALL";
  const byLab = new Map<string, StudioTeam[]>();
  for (const t of teams) {
    const meta = statesByTeamId.get(t.id)!;
    if (presenceFilter !== "all" && meta.state !== presenceFilter) continue;
    if (effectiveLabFilter !== "ALL" && meta.labName !== effectiveLabFilter) continue;
    const list = byLab.get(meta.labName) ?? [];
    list.push(t);
    byLab.set(meta.labName, list);
  }

  const notCheckedInCount = teams.length - onlineCount - seenEarlierCount;
  const allLabs = Array.from(allLabsSet).sort((a, b) => {
    if (a === UNASSIGNED_LAB) return 1;
    if (b === UNASSIGNED_LAB) return -1;
    return a.localeCompare(b, undefined, { numeric: true });
  });

  const labEntries = Array.from(byLab.entries())
    .sort(([a], [b]) => {
      if (a === UNASSIGNED_LAB) return 1;
      if (b === UNASSIGNED_LAB) return -1;
      return a.localeCompare(b, undefined, { numeric: true });
    })
    .map(([labName, labTeams]) => [
      labName,
      [...labTeams].sort((a, b) => {
        const sa = a.seat?.trim() || "";
        const sb = b.seat?.trim() || "";
        if (!sa && !sb) return a.name.localeCompare(b.name);
        if (!sa) return 1;
        if (!sb) return -1;
        return sa.localeCompare(sb, undefined, { numeric: true });
      }),
    ] as const);

  return (
    <div id="studio-checkin" className="scroll-mt-24 border-2 border-line bg-panel p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-pixel text-sm text-title">LIVE LAB CHECK-IN DESK</h3>
          <p className="font-term text-sm text-ink/70">
            Teams light up automatically on sign-in. Click any desk to inspect team details, submissions, and questions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <button
            type="button"
            onClick={() => setPresenceFilter("all")}
            className={`border px-2 py-1 ${
              presenceFilter === "all" ? "border-line bg-acm text-white font-bold" : "border-line/40 bg-surface text-ink"
            }`}
          >
            ALL ({teams.length})
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("online")}
            className={`border px-2 py-1 ${
              presenceFilter === "online"
                ? "border-line bg-acm text-white font-bold"
                : "border-phosphor/60 bg-phosphor/15 text-ink"
            }`}
          >
            ● {onlineCount} ONLINE
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("seen")}
            className={`border px-2 py-1 ${
              presenceFilter === "seen"
                ? "border-line bg-acm text-white font-bold"
                : "border-amber/60 bg-amber/15 text-ink"
            }`}
          >
            ● {seenEarlierCount} SEEN
          </button>
          <button
            type="button"
            onClick={() => setPresenceFilter("missing")}
            className={`border px-2 py-1 ${
              presenceFilter === "missing"
                ? "border-signal bg-signal text-white font-bold"
                : "border-line/40 bg-surface text-ink/80"
            }`}
          >
            ○ {notCheckedInCount} NOT CHECKED IN
          </button>
          {allLabs.length > 1 && (
            <select
              value={effectiveLabFilter}
              onChange={(e) => setLabFilter(e.target.value)}
              className="border border-line/50 bg-surface px-2 py-1 font-mono text-xs"
            >
              <option value="ALL">All Labs</option>
              {allLabs.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          )}
          <button type="button" onClick={onRefresh} className="btn btn-ghost text-xs">
            REFRESH
          </button>
        </div>
      </div>

      {labEntries.length === 0 ? (
        <p className="py-4 text-center font-term text-sm text-ink/65">
          No teams match this check-in filter.
        </p>
      ) : (
        <div className="space-y-4">
          {labEntries.map(([labName, labTeams]) => (
            <div key={labName} className="space-y-2">
              <p className="font-mono text-xs font-bold uppercase text-ink/75">
                {labName} ({labTeams.length})
              </p>
              <div className="grid gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {labTeams.map((t) => {
                  const seenMs = t.lastSeenAt ? Date.parse(t.lastSeenAt) : Number.NaN;
                  const state = !Number.isFinite(seenMs)
                    ? "missing"
                    : serverNowMs - seenMs <= CHECKIN_ONLINE_MS
                      ? "online"
                      : "seen";
                  const cardCls =
                    state === "online"
                      ? "border-phosphor/60 bg-phosphor/15 hover:border-line"
                      : state === "seen"
                        ? "border-amber/60 bg-amber/15 hover:border-line"
                        : "border-line/30 bg-surface/60 opacity-85 hover:border-line hover:opacity-100";
                  const dotCls =
                    state === "online"
                      ? "bg-phosphor"
                      : state === "seen"
                        ? "bg-amber"
                        : "bg-ink/30";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTeam(t.id)}
                      className={`border-2 px-2.5 py-2 text-left transition-colors ${cardCls}`}
                      title={
                        Number.isFinite(seenMs)
                          ? `${t.name} · Last seen ${new Date(seenMs).toLocaleTimeString()} · Click for details`
                          : `${t.name} · Not checked in yet · Click for details`
                      }
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-bold">
                          {t.seat || "No seat"}
                        </span>
                        <span className={`inline-block h-2 w-2 rounded-full ${dotCls}`} />
                      </div>
                      <p className="truncate font-term text-sm font-semibold">{t.name}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
