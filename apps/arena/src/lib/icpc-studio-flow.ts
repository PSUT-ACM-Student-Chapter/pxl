export type StudioTab =
  | "overview"
  | "infra"
  | "problems"
  | "teams"
  | "roles"
  | "ceremony"
  | "settings";

export const VALID_STUDIO_TABS = new Set<StudioTab>([
  "overview",
  "infra",
  "problems",
  "teams",
  "roles",
  "ceremony",
  "settings",
]);

export type InfraSubTab = "engine" | "topology" | "ops" | "safeguards";
export type ProblemsSubTab = "problemset" | "import";
export type TeamsSubTab = "roster" | "import" | "checkin";
export type RolesSubTab = "staff" | "permissions" | "notifications";
export type SettingsSubTab = "general" | "registration" | "policy" | "audit";

export const VALID_INFRA_SUB_TABS = new Set<InfraSubTab>([
  "engine",
  "topology",
  "ops",
  "safeguards",
]);

export const VALID_PROBLEMS_SUB_TABS = new Set<ProblemsSubTab>(["problemset", "import"]);
export const VALID_TEAMS_SUB_TABS = new Set<TeamsSubTab>(["roster", "import", "checkin"]);
export const VALID_ROLES_SUB_TABS = new Set<RolesSubTab>(["staff", "permissions", "notifications"]);
export const VALID_SETTINGS_SUB_TABS = new Set<SettingsSubTab>([
  "general",
  "registration",
  "policy",
  "audit",
]);

const VALID_STUDIO_ANCHOR_RE = /^studio-[a-z0-9-]+$/;

/** Parse an arbitrary query string tab value into a validated StudioTab or null. */
export function parseStudioTab(raw: string | null | undefined): StudioTab | null {
  if (!raw) return null;
  return VALID_STUDIO_TABS.has(raw as StudioTab) ? (raw as StudioTab) : null;
}

/** Parse an arbitrary query string sub-tab value for the Infrastructure tab. */
export function parseInfraSubTab(raw: string | null | undefined): InfraSubTab | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return VALID_INFRA_SUB_TABS.has(trimmed as InfraSubTab) ? (trimmed as InfraSubTab) : null;
}

/** Parse an arbitrary query string sub-tab value for the Settings tab (including legacy names). */
export function parseSettingsSubTab(raw: string | null | undefined): SettingsSubTab | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === "schedule") return "general";
  if (trimmed === "adjustments") return "policy";
  return VALID_SETTINGS_SUB_TABS.has(trimmed as SettingsSubTab) ? (trimmed as SettingsSubTab) : null;
}

/** Parse an arbitrary query string sub-tab value for the Problems tab. */
export function parseProblemsSubTab(raw: string | null | undefined): ProblemsSubTab | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return VALID_PROBLEMS_SUB_TABS.has(trimmed as ProblemsSubTab) ? (trimmed as ProblemsSubTab) : null;
}

/** Parse an arbitrary query string sub-tab value for the Teams tab. */
export function parseTeamsSubTab(raw: string | null | undefined): TeamsSubTab | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return VALID_TEAMS_SUB_TABS.has(trimmed as TeamsSubTab) ? (trimmed as TeamsSubTab) : null;
}

/** Validate a deep-link anchor id (e.g. "studio-teams-import") so untrusted query values are ignored. */
export function parseStudioAnchor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return VALID_STUDIO_ANCHOR_RE.test(trimmed) ? trimmed : null;
}

const LEGACY_INFRA_ANCHOR_SUB: Record<string, InfraSubTab> = {
  "studio-native-engine": "engine",
  "studio-workers-section": "engine",
  "studio-topology": "topology",
  "studio-cluster-topology": "topology",
  "studio-native-ops": "ops",
  "studio-safeguards": "safeguards",
  "studio-contest-day-mode": "safeguards",
  "studio-scaling-limits": "safeguards",
  "studio-domjudge-ops": "safeguards",
};

const SETTINGS_ANCHOR_SUB: Record<string, SettingsSubTab> = {
  "studio-schedule": "general",
  "studio-format-registration": "registration",
  "studio-domjudge-link": "policy",
  "studio-adjustments": "policy",
  "studio-balloon-rules": "policy",
  "studio-audit-log": "audit",
};

/**
 * Resolve legacy `?tab=overview&anchor=studio-*` and `?tab=ceremony&anchor=studio-balloon-rules`
 * links that moved into dedicated tabs & sub-tabs.
 */
export function resolveLegacyStudioTarget(
  tab: StudioTab,
  anchorId?: string | null,
  explicitSub?: string | null,
): {
  tab: StudioTab;
  infraSub: InfraSubTab | null;
  settingsSub?: SettingsSubTab | null;
  anchorId: string | null;
} {
  const safeAnchor = parseStudioAnchor(anchorId);
  const mappedInfraSub = safeAnchor ? (LEGACY_INFRA_ANCHOR_SUB[safeAnchor] ?? null) : null;
  if (mappedInfraSub && (tab === "overview" || tab === "infra")) {
    return {
      tab: "infra",
      infraSub: mappedInfraSub,
      anchorId: safeAnchor,
    };
  }
  // Legacy Balloon Delivery Rules moved from Ceremony -> Settings -> Penalties & Policy.
  if (safeAnchor === "studio-balloon-rules" && (tab === "ceremony" || tab === "settings" || tab === "overview")) {
    return {
      tab: "settings",
      infraSub: null,
      settingsSub: "policy",
      anchorId: safeAnchor,
    };
  }
  if (tab === "settings") {
    const mappedSettingsSub = safeAnchor ? (SETTINGS_ANCHOR_SUB[safeAnchor] ?? null) : null;
    const resolvedSettingsSub = mappedSettingsSub ?? parseSettingsSubTab(explicitSub);
    return {
      tab: "settings",
      infraSub: null,
      ...(resolvedSettingsSub ? { settingsSub: resolvedSettingsSub } : {}),
      anchorId: safeAnchor,
    };
  }
  return {
    tab,
    infraSub: tab === "infra" ? parseInfraSubTab(explicitSub) : null,
    anchorId: safeAnchor,
  };
}

/** Build a deep link into a specific Admin Studio tab/section (optionally marking arrival from Contest Flow). */
export function buildStudioDeepLink(
  slug: string,
  tab: StudioTab,
  anchorId?: string,
  options?: { fromFlow?: boolean; sub?: string },
): string {
  const resolved = resolveLegacyStudioTarget(tab, anchorId, options?.sub);
  const qs = new URLSearchParams();
  qs.set("tab", resolved.tab);
  const subParam =
    resolved.infraSub ??
    resolved.settingsSub ??
    (resolved.tab === "problems"
      ? parseProblemsSubTab(options?.sub)
      : resolved.tab === "teams"
        ? parseTeamsSubTab(options?.sub)
        : null);
  if (subParam) qs.set("sub", subParam);
  if (resolved.anchorId) qs.set("anchor", resolved.anchorId);
  if (options?.fromFlow) qs.set("from", "flow");
  return `/icpc/${encodeURIComponent(slug)}/admin?${qs.toString()}`;
}

export type FlowPhaseId = "setup" | "problems" | "teams" | "live";

export type FlowStepStatus = "done" | "blocker" | "warning" | "todo";

export type FlowStepTarget =
  | { kind: "tab"; tab: StudioTab; anchorId?: string; label: string }
  | { kind: "link"; href: string; label: string; external?: boolean }
  | { kind: "health"; label: string }
  | { kind: "run-models"; label: string };

export type FlowManualStepKey = "packets_printed" | "venue_ready";

export type FlowStep = {
  id: string;
  phase: FlowPhaseId;
  order: number;
  title: string;
  why: string;
  status: FlowStepStatus;
  detail: string;
  /** True when this step is a hard pre-launch blocker if incomplete. */
  launchBlocker: boolean;
  /** True when this step is only relevant after/during launch or is optional. */
  optional?: boolean;
  /** Optional manual acknowledgement key for offline/physical venue tasks. */
  manualKey?: FlowManualStepKey;
  manualLabel?: string;
  primaryAction: FlowStepTarget;
  secondaryAction?: FlowStepTarget;
};

export type FlowPhaseSummary = {
  id: FlowPhaseId;
  number: number;
  title: string;
  shortTitle: string;
  steps: FlowStep[];
  doneCount: number;
  totalCount: number;
  blockerCount: number;
  warningCount: number;
};

export type ContestFlowStage = "setup" | "scheduled" | "live" | "wrapup" | "archived";

export type StudioFlowInput = {
  contest: {
    slug: string;
    shortCode: string;
    title: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    isFrozen: boolean;
    idePolicy: "strict_ide" | "open_ide";
    submissionCooldownSec: number;
    freezeMinutesBeforeEnd: number;
    projectorKey: string | null;
    domjudgeContestId: string | null;
    judgeBackend?: "native" | "domjudge" | "shadow";
    startsAtIso: string;
    endsAtIso: string;
  };
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    domjudgeProblemId: string | null;
    casReady?: boolean;
    hasStatementPdf: boolean;
    solutions: Array<{
      id: string;
      name: string;
      expectedVerdict: string;
      lastVerdict: string | null;
    }>;
  }>;
  teams: Array<{
    id: string;
    name: string;
    lab: string | null;
    seat: string | null;
    domjudgeTeamId: string | null;
    lastSeenAt: string | null;
  }>;
  balloonSummary: {
    unclaimed: number;
    claimed: number;
    delivered: number;
  };
  domjudge: {
    configured: boolean;
    ok: boolean;
    skipped?: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
    oldestPendingSec: number;
    telemetryError: boolean;
    pressure: "ok" | "tight" | "critical";
    contestLinkStatus: "unlinked" | "ok" | "not_found" | "error";
    languages: Array<{ id: string; name: string }>;
    state: {
      started: string | null;
      ended: string | null;
      frozen: string | null;
      thawed: string | null;
    } | null;
  };
  serverNowMs: number;
  manualChecks?: Partial<Record<FlowManualStepKey, boolean>>;
};

export type StudioFlowReport = {
  stage: ContestFlowStage;
  stageLabel: string;
  phases: FlowPhaseSummary[];
  steps: FlowStep[];
  completedCount: number;
  totalCount: number;
  percent: number;
  launchBlockers: FlowStep[];
  launchWarnings: FlowStep[];
  readyToLaunch: boolean;
  nextStep: FlowStep | null;
};

const REQUIRED_ARENA_LANGUAGES = ["cpp", "java", "python3"] as const;

function formatLetterList(letters: string[], max = 6): string {
  if (letters.length <= max) return letters.join(", ");
  return `${letters.slice(0, max).join(", ")} +${letters.length - max} more`;
}

/**
 * Computes the complete live workflow state for the ICPC Admin Contest Studio.
 * Pure function — safe for SSR, client render, and unit tests.
 */
export type ModelSolutionsSummary = {
  total: number;
  ran: number;
  mismatched: number;
  mismatchedLetters: string[];
  runnable: number;
  unranRunnable: number;
  mismatchedRunnable: number;
};

/** Summarize model solution verification status across all problems in a contest. */
export function summarizeModelSolutions(
  problems: ReadonlyArray<{
    letter: string;
    domjudgeProblemId: string | null;
    solutions: ReadonlyArray<{ expectedVerdict: string; lastVerdict: string | null }>;
  }>,
  options?: { isPureNative?: boolean },
): ModelSolutionsSummary {
  const isPureNative = Boolean(options?.isPureNative);
  let total = 0;
  let ran = 0;
  let mismatched = 0;
  let runnable = 0;
  let unranRunnable = 0;
  let mismatchedRunnable = 0;
  const mismatchedLettersSet = new Set<string>();

  for (const p of problems) {
    const synced = !isPureNative && Boolean(p.domjudgeProblemId);
    for (const s of p.solutions) {
      total++;
      if (synced) runnable++;
      if (s.lastVerdict !== null) {
        ran++;
        if (s.lastVerdict !== s.expectedVerdict) {
          mismatched++;
          mismatchedLettersSet.add(p.letter);
          if (synced) mismatchedRunnable++;
        }
      } else if (synced) {
        unranRunnable++;
      }
    }
  }

  return {
    total,
    ran,
    mismatched,
    mismatchedLetters: Array.from(mismatchedLettersSet),
    runnable,
    unranRunnable,
    mismatchedRunnable,
  };
}

export function evaluateStudioFlow(input: StudioFlowInput): StudioFlowReport {
  const { contest, problems, teams, balloonSummary, domjudge, serverNowMs } = input;
  const manual = input.manualChecks ?? {};

  const startsMs = Date.parse(contest.startsAtIso);
  const endsMs = Date.parse(contest.endsAtIso);
  const scheduleValid = Number.isFinite(startsMs) && Number.isFinite(endsMs) && endsMs > startsMs;
  const contestEndedByClock = Number.isFinite(endsMs) && serverNowMs >= endsMs;
  const freezeAtMs =
    Number.isFinite(endsMs) && contest.freezeMinutesBeforeEnd > 0
      ? endsMs - contest.freezeMinutesBeforeEnd * 60_000
      : Number.POSITIVE_INFINITY;
  const inFreezeWindow =
    contest.status === "running" &&
    Number.isFinite(freezeAtMs) &&
    serverNowMs >= freezeAtMs &&
    !contestEndedByClock;

  const isPostContest = contest.status === "ended" || contest.status === "archived";
  const isLiveOrAfter = contest.status === "running" || isPostContest;

  // ── Phase 1: Judge & Schedule Setup ────────────────────────────────────────
  const enabledLangIds = new Set(domjudge.languages.map((l) => l.id));
  const missingLangs =
    domjudge.languages.length > 0
      ? REQUIRED_ARENA_LANGUAGES.filter((id) => !enabledLangIds.has(id))
      : [];

  const isPureNative = contest.judgeBackend === "native";
  const djNotLoaded = !isPureNative && Boolean(domjudge.skipped);

  let djHealthStatus: FlowStepStatus = "done";
  let djHealthDetail = isPureNative
    ? "Native PXL judge engine active — optional DOMjudge backup is on standby."
    : djNotLoaded
      ? "DOMjudge health not checked yet — run a fresh check or inspect DOMjudge operations."
      : `${domjudge.activeJudgehosts}/${domjudge.totalJudgehosts} judgehost(s) online & polling.`;
  if (djNotLoaded) {
    djHealthStatus = "todo";
  } else if (!isPureNative) {
    if (!domjudge.configured) {
      djHealthStatus = "blocker";
      djHealthDetail = "DOMjudge API credentials are not configured on this server (Coolify env vars).";
    } else if (!domjudge.ok) {
      djHealthStatus = "blocker";
      djHealthDetail = "DOMjudge API is unreachable right now. Check pxl-domjudge in Coolify.";
    } else if (domjudge.telemetryError) {
      djHealthStatus = "warning";
      djHealthDetail = "DOMjudge responded, but queue/judgehost telemetry timed out. Run a fresh health check.";
    } else if (domjudge.activeJudgehosts === 0) {
      djHealthStatus = "blocker";
      djHealthDetail =
        domjudge.totalJudgehosts === 0
          ? "0 judgehosts registered — submissions will stay PENDING until a judgehost connects."
          : `0/${domjudge.totalJudgehosts} judgehosts online — enable or start a judgehost before launch.`;
    } else if (missingLangs.length > 0) {
      djHealthStatus = "warning";
      djHealthDetail = `${domjudge.activeJudgehosts}/${domjudge.totalJudgehosts} judgehosts online, but missing Arena submit language(s): ${missingLangs.join(", ")}.`;
    }
  }

  const stepDjHealth: FlowStep = {
    id: "domjudge-health",
    phase: "setup",
    order: 1,
    title: isPureNative ? "Verify judge engine & workers" : "Verify DOMjudge & active judgehosts",
    why: isPureNative
      ? "Native PXL workers grade submissions directly without needing DOMjudge."
      : "Submissions stay stuck on PENDING if DOMjudge is unreachable or has 0 active judgehosts.",
    status: djHealthStatus,
    detail: djHealthDetail,
    launchBlocker: djHealthStatus === "blocker",
    primaryAction: isPureNative
      ? { kind: "tab", tab: "infra", anchorId: "studio-native-engine", label: "INSPECT ENGINE →" }
      : djNotLoaded
        ? { kind: "health", label: "CHECK HEALTH" }
        : djHealthStatus === "done"
          ? { kind: "health", label: "RE-CHECK HEALTH" }
          : !domjudge.configured
            ? { kind: "health", label: "CHECK HEALTH" }
            : { kind: "tab", tab: "infra", anchorId: "studio-domjudge-ops", label: "INSPECT JUDGEHOSTS →" },
    secondaryAction:
      !isPureNative && !djNotLoaded && djHealthStatus !== "done" && domjudge.configured
        ? { kind: "health", label: "CHECK HEALTH" }
        : undefined,
  };

  let djLinkStatus: FlowStepStatus = "done";
  let djLinkDetail = isPureNative
    ? contest.domjudgeContestId
      ? `Native PXL primary · optional backup DOMjudge ID "${contest.domjudgeContestId}" saved.`
      : "Not required on pure Native PXL contests."
    : `Linked & verified in DOMjudge (${contest.domjudgeContestId}).`;
  if (!isPureNative) {
    if (!contest.domjudgeContestId) {
      djLinkStatus = "blocker";
      djLinkDetail = "No DOMjudge Contest ID linked yet. Click + CREATE IN DOMJUDGE or link an existing one.";
    } else if (djNotLoaded) {
      djLinkStatus = "todo";
      djLinkDetail = `DOMjudge Contest ID "${contest.domjudgeContestId}" saved — verify link once DOMjudge status loads.`;
    } else if (domjudge.ok && domjudge.contestLinkStatus === "not_found") {
      djLinkStatus = "blocker";
      djLinkDetail = `DOMjudge contest "${contest.domjudgeContestId}" was not found. Clear & recreate or fix the ID.`;
    } else if (domjudge.ok && domjudge.contestLinkStatus === "error") {
      djLinkStatus = "warning";
      djLinkDetail = `Could not verify DOMjudge contest "${contest.domjudgeContestId}" right now.`;
    } else if (!domjudge.ok) {
      djLinkStatus = "warning";
      djLinkDetail = `Contest ID "${contest.domjudgeContestId}" is saved, but DOMjudge is offline so it could not be verified.`;
    }
  }

  const stepDjLink: FlowStep = {
    id: "domjudge-link",
    phase: "setup",
    order: 2,
    title: isPureNative ? "Optional backup judge link" : "Link or create DOMjudge contest",
    why: isPureNative
      ? "Native PXL grades submissions directly without DOMjudge; linking a backup DOMjudge contest is optional."
      : "Problems, teams, and live submissions all sync against this DOMjudge contest ID.",
    status: djLinkStatus,
    detail: djLinkDetail,
    launchBlocker: djLinkStatus === "blocker",
    optional: isPureNative,
    primaryAction: isPureNative
      ? {
          kind: "tab",
          tab: "infra",
          anchorId: "studio-native-engine",
          label: "INSPECT ENGINE →",
        }
      : {
          kind: "tab",
          tab: "settings",
          anchorId: "studio-domjudge-link",
          label: !contest.domjudgeContestId ? "LINK / CREATE CONTEST →" : "REVIEW LINK →",
        },
  };

  let scheduleStatus: FlowStepStatus = "done";
  let scheduleDetail = `Lab code /c/${contest.shortCode} · ${Math.max(0, Math.round((endsMs - startsMs) / 60_000))}m duration · ${contest.freezeMinutesBeforeEnd}m freeze · ${contest.idePolicy === "strict_ide" ? "Strict IDE" : "Open IDE"}.`;
  if (!scheduleValid) {
    scheduleStatus = "blocker";
    scheduleDetail = "Contest end time must be after start time. Fix the schedule in Settings.";
  } else if (!contest.shortCode.trim()) {
    scheduleStatus = "blocker";
    scheduleDetail = "Short lab code (/c/CODE) is empty. Set a short code for lab PCs to log in.";
  } else if ((contest.status === "draft" || contest.status === "scheduled") && contestEndedByClock) {
    scheduleStatus = "warning";
    scheduleDetail = "The scheduled end time is already in the past. Update start time or duration before launching.";
  }

  const stepSchedule: FlowStep = {
    id: "schedule-policy",
    phase: "setup",
    order: 3,
    title: "Confirm schedule, lab code & IDE policy",
    why: "Lab PCs sign in via /c/CODE, and start/end times control the contest clock and freeze window.",
    status: scheduleStatus,
    detail: scheduleDetail,
    launchBlocker: scheduleStatus === "blocker",
    primaryAction: {
      kind: "tab",
      tab: "settings",
      anchorId: "studio-schedule",
      label: scheduleStatus === "done" ? "EDIT SCHEDULE" : "FIX SCHEDULE →",
    },
  };

  // ── Phase 2: Problems & Verification ───────────────────────────────────────
  const unsyncedProblems = isPureNative ? [] : problems.filter((p) => !p.domjudgeProblemId);
  const unindexedNativeProblems = isPureNative
    ? problems.filter((p) => p.casReady === false)
    : [];
  let problemsSyncStatus: FlowStepStatus = "done";
  let problemsSyncDetail = isPureNative
    ? `${problems.length} problem${problems.length === 1 ? "" : "s"} imported & ready on Native PXL.`
    : `${problems.length} problem${problems.length === 1 ? "" : "s"} imported & synced to DOMjudge.`;
  if (problems.length === 0) {
    problemsSyncStatus = "blocker";
    problemsSyncDetail = "No problems imported yet. Pull from Codeforces Polygon or upload ZIP packages.";
  } else if (isPureNative && unindexedNativeProblems.length > 0) {
    problemsSyncStatus = "warning";
    problemsSyncDetail = `${unindexedNativeProblems.length} of ${problems.length} problem(s) not indexed for Native PXL yet (${formatLetterList(unindexedNativeProblems.map((p) => p.letter))}) — sync package cache in Infra & Judging.`;
  } else if (!isPureNative && unsyncedProblems.length > 0) {
    problemsSyncStatus = "blocker";
    problemsSyncDetail = `${unsyncedProblems.length} of ${problems.length} problem(s) not synced to DOMjudge yet (${formatLetterList(unsyncedProblems.map((p) => p.letter))}).`;
  }

  const stepProblemsSync: FlowStep = {
    id: "problems-sync",
    phase: "problems",
    order: 4,
    title: isPureNative ? "Import problemset" : "Import & sync problemset to DOMjudge",
    why: isPureNative
      ? "Teams submit directly to imported problems on Native PXL workers — no DOMjudge sync needed."
      : "Teams can only submit to problems that are imported and synced to the linked DOMjudge contest.",
    status: problemsSyncStatus,
    detail: problemsSyncDetail,
    launchBlocker: problemsSyncStatus === "blocker",
    primaryAction:
      isPureNative && unindexedNativeProblems.length > 0
        ? {
            kind: "tab",
            tab: "infra",
            anchorId: "studio-native-engine",
            label: "SYNC PACKAGES →",
          }
        : {
            kind: "tab",
            tab: "problems",
            anchorId: problems.length === 0 ? "studio-problems-import" : "studio-problems-list",
            label:
              problems.length === 0
                ? "IMPORT PROBLEMS →"
                : unsyncedProblems.length > 0
                  ? "SYNC PROBLEMS →"
                  : "VIEW PROBLEMS",
          },
  };

  const missingPdfProblems = problems.filter((p) => !p.hasStatementPdf);
  const solSummary = summarizeModelSolutions(problems, { isPureNative });

  let verifyStatus: FlowStepStatus = "done";
  let verifyDetail = isPureNative
    ? solSummary.ran > 0
      ? `All ${problems.length} PDFs ready · ${solSummary.ran}/${solSummary.total} model solution(s) verified.`
      : solSummary.total > 0
        ? `All ${problems.length} statement PDFs ready · ${solSummary.total} model solution(s) attached.`
        : `All ${problems.length} statement PDFs ready.`
    : `All ${problems.length} PDFs ready · ${solSummary.ran}/${solSummary.total} model solution(s) verified with matching verdicts.`;

  if (problems.length === 0) {
    verifyStatus = "todo";
    verifyDetail = "Import problems first, then verify PDF statements and model solutions.";
  } else if (solSummary.mismatched > 0) {
    verifyStatus = "warning";
    verifyDetail = `${solSummary.mismatched} model solution(s) returned unexpected verdicts on ${formatLetterList(solSummary.mismatchedLetters)} — check time limits or test data!`;
  } else if (missingPdfProblems.length > 0) {
    verifyStatus = "warning";
    verifyDetail = `${missingPdfProblems.length} problem(s) missing a statement PDF (${formatLetterList(missingPdfProblems.map((p) => p.letter))}).`;
  } else if (!isPureNative && solSummary.total === 0) {
    verifyStatus = "todo";
    verifyDetail = `All ${problems.length} PDFs ready, but 0 model solutions tested on DOMjudge yet.`;
  } else if (!isPureNative && solSummary.ran < solSummary.total) {
    verifyStatus = "todo";
    verifyDetail =
      solSummary.ran === 0
        ? `${solSummary.total} model solution(s) attached but none have been run on DOMjudge yet.`
        : `${solSummary.ran}/${solSummary.total} model solution(s) tested on DOMjudge — run remaining solutions to verify.`;
  }

  const canRunModelsNow =
    !isPureNative && Boolean(contest.domjudgeContestId) && domjudge.ok && solSummary.runnable > 0;
  const shouldPromoteRunModels =
    canRunModelsNow && (solSummary.unranRunnable > 0 || solSummary.mismatchedRunnable > 0);

  const stepProblemsVerify: FlowStep = {
    id: "problems-verify",
    phase: "problems",
    order: 5,
    title: isPureNative ? "Verify problem statements" : "Verify PDFs & run model solutions",
    why: "Catching broken statements, wrong time limits, or judge mismatches before launch saves mid-contest rejudges.",
    status: verifyStatus,
    detail: verifyDetail,
    launchBlocker: false,
    optional: problems.length > 0 && solSummary.mismatched === 0 && missingPdfProblems.length === 0,
    primaryAction: shouldPromoteRunModels
      ? {
          kind: "run-models",
          label:
            solSummary.mismatchedRunnable > 0
              ? `▶ RE-RUN ALL (${solSummary.runnable})`
              : `▶ RUN ALL MODEL SOLUTIONS (${solSummary.runnable})`,
        }
      : {
          kind: "tab",
          tab: "problems",
          anchorId: "studio-problems-list",
          label: solSummary.mismatched > 0 ? "FIX MISMATCHES →" : "VERIFY PROBLEMS →",
        },
    secondaryAction: shouldPromoteRunModels
      ? {
          kind: "tab",
          tab: "problems",
          anchorId: "studio-problems-list",
          label: "INSPECT PROBLEMS →",
        }
      : canRunModelsNow
        ? {
            kind: "run-models",
            label: `↻ RE-RUN ALL (${solSummary.runnable})`,
          }
        : undefined,
  };

  // ── Phase 3: Teams, Credentials & Venue Prep ───────────────────────────────
  const unsyncedTeams = isPureNative ? [] : teams.filter((t) => !t.domjudgeTeamId);
  let teamsSyncStatus: FlowStepStatus = "done";
  let teamsSyncDetail = isPureNative
    ? `${teams.length} team${teams.length === 1 ? "" : "s"} registered & ready on Native PXL.`
    : `${teams.length} team${teams.length === 1 ? "" : "s"} registered & synced to DOMjudge.`;
  if (teams.length === 0) {
    teamsSyncStatus = "blocker";
    teamsSyncDetail = "No teams registered yet. Import from an Arena Form, paste CSV, or add a Walk-In team.";
  } else if (!isPureNative && unsyncedTeams.length > 0) {
    teamsSyncStatus = "blocker";
    teamsSyncDetail = `${unsyncedTeams.length} of ${teams.length} team(s) not synced to DOMjudge yet — click SYNC TO DOMJUDGE.`;
  }

  const stepTeamsSync: FlowStep = {
    id: "teams-sync",
    phase: "teams",
    order: 6,
    title: isPureNative ? "Register contest teams" : "Register teams & sync to DOMjudge",
    why: isPureNative
      ? "Registered teams sign in and submit directly on Native PXL — no DOMjudge sync needed."
      : "Unsynced teams cannot submit code to DOMjudge once the contest starts.",
    status: teamsSyncStatus,
    detail: teamsSyncDetail,
    launchBlocker: teamsSyncStatus === "blocker",
    primaryAction: {
      kind: "tab",
      tab: "teams",
      anchorId: teams.length === 0 ? "studio-teams-import" : "studio-teams-roster",
      label: teams.length === 0 ? "IMPORT TEAMS →" : unsyncedTeams.length > 0 ? "SYNC TEAMS →" : "VIEW ROSTER",
    },
  };

  const seatedCount = teams.filter((t) => Boolean(t.lab?.trim() && t.seat?.trim())).length;
  const packetsAck = Boolean(manual.packets_printed);
  let seatsStatus: FlowStepStatus = "done";
  let seatsDetail = `${seatedCount}/${teams.length} teams assigned lab/seat${packetsAck ? " · credential packets marked printed" : ""}.`;
  if (teams.length === 0) {
    seatsStatus = "todo";
    seatsDetail = "Register teams first, then assign lab seats and print login credential packets.";
  } else if (seatedCount < teams.length && !packetsAck) {
    seatsStatus = "todo";
    seatsDetail = `${seatedCount}/${teams.length} teams have lab & seat assigned (needed for balloon delivery & printed desk packets).`;
  } else if (!packetsAck) {
    seatsStatus = "todo";
    seatsDetail = `All ${teams.length} teams seated — print desk credential packets or check off if running online.`;
  }

  const stepSeatsPackets: FlowStep = {
    id: "seats-packets",
    phase: "teams",
    order: 7,
    title: "Assign lab seats & print credential packets",
    why: "Balloon runners use lab/seat numbers, and printed packets give each desk their /c/CODE login & passcode.",
    status: seatsStatus,
    detail: seatsDetail,
    launchBlocker: false,
    optional: true,
    manualKey: "packets_printed",
    manualLabel: "Packets printed (or online contest)",
    primaryAction: {
      kind: "link",
      href: `/icpc/${contest.slug}/print`,
      label: "PRINT PACKETS →",
    },
    secondaryAction: {
      kind: "tab",
      tab: "teams",
      anchorId: "studio-teams-roster",
      label: "ASSIGN SEATS",
    },
  };

  const venueAck = Boolean(manual.venue_ready);
  const hasProjector = Boolean(contest.projectorKey);
  let venueStatus: FlowStepStatus = "done";
  let venueDetail = `Projector secret link active · cooldown ${contest.submissionCooldownSec}s.`;
  if (!hasProjector && !venueAck) {
    venueStatus = "todo";
    venueDetail = `Projector scoreboard link not generated yet · cooldown ${contest.submissionCooldownSec}s. Generate a secret link for hall TVs or check off if unused.`;
  } else if (!hasProjector && venueAck) {
    venueDetail = `Venue setup confirmed · cooldown ${contest.submissionCooldownSec}s (no projector link needed).`;
  }

  const stepVenueOps: FlowStep = {
    id: "venue-ops",
    phase: "teams",
    order: 8,
    title: "Prep projector scoreboard, balloons & cooldown",
    why: "Generate the private TV scoreboard link and confirm balloon counts & submission cooldown before doors open.",
    status: venueStatus,
    detail: venueDetail,
    launchBlocker: false,
    optional: true,
    manualKey: "venue_ready",
    manualLabel: "Hall display & balloon rules ready",
    primaryAction: {
      kind: "tab",
      tab: "overview",
      anchorId: "studio-projector",
      label: hasProjector ? "OPEN PROJECTOR CONTROLS" : "SETUP PROJECTOR →",
    },
    secondaryAction: {
      kind: "tab",
      tab: "settings",
      anchorId: "studio-balloon-rules",
      label: "BALLOON RULES",
    },
  };

  // ── Phase 4: Launch, Live Operations & Wrap-Up ─────────────────────────────
  const preLaunchSteps = [
    stepDjHealth,
    stepDjLink,
    stepSchedule,
    stepProblemsSync,
    stepProblemsVerify,
    stepTeamsSync,
    stepSeatsPackets,
    stepVenueOps,
  ];
  const launchBlockers = preLaunchSteps.filter((s) => s.launchBlocker);
  const launchWarnings = preLaunchSteps.filter((s) => s.status === "warning");

  const checkedInCount = teams.filter((t) => Boolean(t.lastSeenAt)).length;

  let launchStatus: FlowStepStatus = "done";
  let launchDetail = `Contest is ${contest.status.toUpperCase()}.`;
  if (contest.status === "draft") {
    launchStatus = "todo";
    launchDetail =
      launchBlockers.length > 0
        ? `Resolve ${launchBlockers.length} blocker${launchBlockers.length === 1 ? "" : "s"} above, then set status to SCHEDULED (for lab check-in) or RUNNING.`
        : "All pre-launch checks passed! Set status to SCHEDULED for lab check-in or RUNNING to start.";
  } else if (contest.status === "scheduled") {
    launchStatus = launchBlockers.length > 0 ? "warning" : "todo";
    launchDetail =
      launchBlockers.length > 0
        ? `Contest is SCHEDULED, but ${launchBlockers.length} blocker(s) remain before switching to RUNNING.`
        : `Contest is SCHEDULED (${checkedInCount}/${teams.length} teams checked in). Switch to RUNNING when ready to start!`;
  }

  const stepLaunch: FlowStep = {
    id: "launch-contest",
    phase: "live",
    order: 9,
    title: contest.status === "scheduled" ? "Check in labs & switch to RUNNING" : "Schedule or launch contest",
    why: "Setting status to RUNNING activates Contest Priority Mode, starts submissions, and enables Strict IDE lockdown.",
    status: launchStatus,
    detail: launchDetail,
    launchBlocker: false,
    primaryAction: {
      kind: "tab",
      tab: "overview",
      anchorId: "studio-live-controls",
      label: isLiveOrAfter ? "VIEW LIVE CONTROLS" : "GO TO LAUNCH CONTROLS →",
    },
    secondaryAction:
      contest.status === "scheduled" && teams.length > 0
        ? { kind: "tab", tab: "teams", anchorId: "studio-checkin", label: `CHECK-IN (${checkedInCount}/${teams.length})` }
        : undefined,
  };

  let liveOpsStatus: FlowStepStatus = isPostContest ? "done" : "todo";
  let liveOpsDetail = "During the contest: monitor judge queue, answer clarifications, dispatch balloons, and freeze the scoreboard.";
  if (contest.status === "running") {
    if (!isPureNative && domjudge.pressure === "critical") {
      liveOpsStatus = "blocker";
      liveOpsDetail = `Judge pressure CRITICAL (${domjudge.activeJudgehosts} hosts, ${domjudge.pendingSubmissions} pending). Check DOMjudge Operations immediately!`;
    } else if (inFreezeWindow && !contest.isFrozen) {
      liveOpsStatus = "warning";
      liveOpsDetail = `Inside the last ${contest.freezeMinutesBeforeEnd}m freeze window — freeze the scoreboard if not auto-frozen!`;
    } else if (balloonSummary.unclaimed > 0) {
      liveOpsStatus = "warning";
      liveOpsDetail = isPureNative
        ? `${balloonSummary.unclaimed} balloon${balloonSummary.unclaimed === 1 ? "" : "s"} waiting for pickup · ${checkedInCount}/${teams.length} teams seen · Native PXL.`
        : `${balloonSummary.unclaimed} balloon${balloonSummary.unclaimed === 1 ? "" : "s"} waiting for pickup · ${checkedInCount}/${teams.length} teams seen · queue ${domjudge.pressure.toUpperCase()}.`;
    } else {
      liveOpsStatus = "done";
      liveOpsDetail = isPureNative
        ? `Live & healthy · ${checkedInCount}/${teams.length} teams seen · ${balloonSummary.delivered} balloon(s) delivered · Native PXL.`
        : `Live & healthy · ${checkedInCount}/${teams.length} teams seen · ${balloonSummary.delivered} balloon(s) delivered · queue ${domjudge.pressure.toUpperCase()}.`;
    }
  } else if (isPostContest) {
    liveOpsDetail = `Contest live phase completed (${balloonSummary.delivered} balloons delivered).`;
  }

  const stepLiveOps: FlowStep = {
    id: "live-ops",
    phase: "live",
    order: 10,
    title: "Monitor live judging, check-in & balloons",
    why: "Keep the judge queue healthy, answer clarifications quickly, deliver balloons, and freeze the scoreboard on time.",
    status: liveOpsStatus,
    detail: liveOpsDetail,
    launchBlocker: false,
    primaryAction:
      !isPureNative && domjudge.pressure === "critical"
        ? { kind: "tab", tab: "infra", anchorId: "studio-domjudge-ops", label: "CHECK JUDGE QUEUE →" }
        : inFreezeWindow && !contest.isFrozen
          ? { kind: "tab", tab: "overview", anchorId: "studio-live-controls", label: "FREEZE SCOREBOARD →" }
          : balloonSummary.unclaimed > 0
            ? { kind: "link", href: `/icpc/${contest.slug}/balloons`, label: `OPEN BALLOONS (${balloonSummary.unclaimed}) →` }
            : { kind: "link", href: `/icpc/${contest.slug}/judge`, label: "OPEN JUDGE CONSOLE →" },
    secondaryAction:
      contest.status === "running" && teams.length > 0
        ? { kind: "tab", tab: "teams", anchorId: "studio-checkin", label: "CHECK-IN DESK" }
        : undefined,
  };

  const djStillFrozen = !isPureNative && Boolean(domjudge.state?.frozen && !domjudge.state?.thawed);
  const scoreboardStillFrozen = contest.isFrozen || djStillFrozen;
  const pendingBalloons = balloonSummary.unclaimed + balloonSummary.claimed;

  let wrapStatus: FlowStepStatus = "todo";
  let wrapDetail = "After the contest ends: unfreeze the scoreboard, review any penalty adjustments, and archive the contest.";
  if (contest.status === "archived") {
    if (scoreboardStillFrozen) {
      wrapStatus = "warning";
      wrapDetail = "Contest is ARCHIVED, but the scoreboard is still frozen. Unfreeze it so final standings are visible.";
    } else {
      wrapStatus = "done";
      wrapDetail = "Contest archived & final standings unfrozen. Wrap-up complete!";
    }
  } else if (contest.status === "ended") {
    if (scoreboardStillFrozen) {
      wrapStatus = "warning";
      wrapDetail = "Contest has ENDED, but the scoreboard is still FROZEN! Unfreeze to reveal final standings.";
    } else if (pendingBalloons > 0) {
      wrapStatus = "warning";
      wrapDetail = `Scoreboard unfrozen, but ${pendingBalloons} balloon(s) are still undelivered. Finish up, then set status to ARCHIVED.`;
    } else {
      wrapStatus = "todo";
      wrapDetail = "Scoreboard unfrozen & balloons clear. Review any final standings adjustments, then mark ARCHIVED.";
    }
  } else if (contest.status === "running" && contestEndedByClock) {
    wrapStatus = "warning";
    wrapDetail = "Contest end time has passed. Switch status to ENDED (or extend time in Settings).";
  }

  const stepWrapUp: FlowStep = {
    id: "wrap-up",
    phase: "live",
    order: 11,
    title: "End contest, unfreeze standings & archive",
    why: "Forgetting to unfreeze leaves final results hidden; archiving locks the contest cleanly for history.",
    status: wrapStatus,
    detail: wrapDetail,
    launchBlocker: false,
    primaryAction:
      scoreboardStillFrozen && isPostContest
        ? { kind: "tab", tab: "overview", anchorId: "studio-live-controls", label: "UNFREEZE SCOREBOARD →" }
        : contest.status === "ended" && pendingBalloons > 0
          ? { kind: "link", href: `/icpc/${contest.slug}/balloons`, label: `OPEN BALLOONS (${pendingBalloons}) →` }
          : { kind: "tab", tab: "overview", anchorId: "studio-live-controls", label: isPostContest ? "ARCHIVE CONTEST →" : "END / WRAP UP →" },
    secondaryAction:
      contest.status === "ended"
        ? { kind: "tab", tab: "settings", anchorId: "studio-adjustments", label: "ADJUSTMENTS" }
        : undefined,
  };

  const allSteps: FlowStep[] = [...preLaunchSteps, stepLaunch, stepLiveOps, stepWrapUp];

  const phaseDefs: Array<{ id: FlowPhaseId; number: number; title: string; shortTitle: string }> = [
    { id: "setup", number: 1, title: "Judge & Schedule Setup", shortTitle: "1. Setup" },
    { id: "problems", number: 2, title: "Problems & Verification", shortTitle: "2. Problems" },
    { id: "teams", number: 3, title: "Teams & Venue Prep", shortTitle: "3. Teams & Venue" },
    { id: "live", number: 4, title: "Launch, Live Ops & Wrap-Up", shortTitle: "4. Live & Wrap-Up" },
  ];

  const phases: FlowPhaseSummary[] = phaseDefs.map((p) => {
    const steps = allSteps.filter((s) => s.phase === p.id);
    return {
      ...p,
      steps,
      doneCount: steps.filter((s) => s.status === "done").length,
      totalCount: steps.length,
      blockerCount: steps.filter((s) => s.status === "blocker").length,
      warningCount: steps.filter((s) => s.status === "warning").length,
    };
  });

  const completedCount = allSteps.filter((s) => s.status === "done").length;
  const totalCount = allSteps.length;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  // Stage label
  let stage: ContestFlowStage = "setup";
  let stageLabel = "PRE-CONTEST SETUP";
  if (contest.status === "archived") {
    stage = "archived";
    stageLabel = "ARCHIVED";
  } else if (contest.status === "ended") {
    stage = "wrapup";
    stageLabel = "POST-CONTEST WRAP-UP";
  } else if (contest.status === "running") {
    stage = "live";
    stageLabel = "LIVE CONTEST";
  } else if (contest.status === "scheduled") {
    stage = "scheduled";
    stageLabel = "SCHEDULED · CHECK-IN";
  }

  // Pick the single most important next step based on stage
  let nextStep: FlowStep | null = null;
  if (contest.status === "draft" || contest.status === "scheduled") {
    nextStep =
      launchBlockers[0] ??
      preLaunchSteps.find((s) => s.status === "warning") ??
      preLaunchSteps.find((s) => s.status === "todo") ??
      stepLaunch;
  } else if (contest.status === "running") {
    nextStep =
      (stepLiveOps.status !== "done" ? stepLiveOps : null) ??
      (stepWrapUp.status === "warning" ? stepWrapUp : null) ??
      launchBlockers[0] ??
      stepLiveOps;
  } else if (contest.status === "ended") {
    nextStep = stepWrapUp;
  } else if (contest.status === "archived") {
    nextStep = stepWrapUp.status !== "done" ? stepWrapUp : null;
  }

  return {
    stage,
    stageLabel,
    phases,
    steps: allSteps,
    completedCount,
    totalCount,
    percent,
    launchBlockers,
    launchWarnings,
    readyToLaunch: launchBlockers.length === 0,
    nextStep,
  };
}
