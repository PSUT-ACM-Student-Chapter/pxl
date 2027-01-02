"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ShareModal, type CreateRoomOptions } from "@/components/CollabModals";
import {
  CompareOptionsBar,
  describeCompareOptions,
  readCompareOptions,
  saveCompareOptions,
} from "@/components/CompareOptionsBar";
import { ContestModeBadge } from "@/components/ContestModeBadge";
import type { Jump, SearchSignal } from "@/components/Editor";
import { type ExplorerTab, FileExplorer } from "@/components/FileExplorer";
import { FileHistoryModal } from "@/components/FileHistoryModal";
import { ContestMoreMenu, FileMenu, PrefsMenu, ThemeMenu } from "@/components/FileMenu";
import { AUTO_TIMER_KEY, IdeTimer } from "@/components/IdeTimer";
import { SampleTests } from "@/components/SampleTests";
import { loadSamples, saveSamples } from "@/lib/problem-samples";
import { IcpcCockpit, type IcpcHeaderBridge, type IcpcSampleQuickAction } from "@/components/IcpcCockpit";
import { IdeCatWalker, IdeDisableCatsModal, IdeWaitingCats, useIdeCatController } from "@/components/IdeCatCompanions";
import { IdeRubberDuckPanel, IdeRunReactionToast, type IdeRubberDuckSeed } from "@/components/IdeRubberDuck";
import { pickRunFinishedReaction, type RunFinishedReaction } from "@/lib/rubber-duck";
import { matchesBoRunTrigger } from "@/lib/panda";
import { PetToyOverlay } from "@pxl/ui/pets/PetToyOverlay";
import { OutputDiff } from "@/components/OutputDiff";
import {
  parseArenaTargetParam,
  readSessionArenaTarget,
  resolveArenaEndpoints,
  resolveInitialArenaTarget,
  storageKeysForTarget,
  stripArenaSearchParam,
  writeSessionArenaTarget,
  type ArenaEndpoints,
  type ArenaTarget,
  type WorkspaceStorageKeys,
} from "@/lib/arena-target";
import {
  ARENA_REDIRECT_TOKEN_TTL_MS,
  classifyAuthStorageEvent,
  isAutoSignInPaused,
  readArenaAuthMeta,
  readLastSyncedFp,
  readLastUserId,
  readSharedLastProbeAt,
  requestArenaIdeSession,
  resolveArenaProbeTokenDecision,
  setAutoSignInPaused,
  shouldAutoProbeArenaSession,
  shouldRefreshArenaToken,
  writeArenaAuthMeta,
  writeLastSyncedFp,
  writeLastUserId,
  writeSharedLastProbeAt,
  type ArenaAuthMeta,
} from "@/lib/arena-session";
import { loadSavedIcpcSession, parseIcpcHash, saveIcpcSession, type IcpcSessionCreds } from "@/lib/icpc-cockpit";
import { icpcContestRootFolder, icpcProblemFolderPath } from "@/lib/icpc-drafts";
import { matchIdeGlobalShortcut, useVimMode } from "@/lib/vim-mode";
import { captureIdeEvent, identifyIdeUser, registerIdeSuperProperties } from "@/components/PostHogAnalytics";
import {
  analyticsProblemKey,
  IDE_PROBLEM_SOURCE_LABELS,
  ideProblemFilename,
  ideRunAttributionFromContext,
  parseIdeProblemHashParams,
  parseIdeProblemSamples,
  type IdeProblemContext,
  type IdeProblemSample,
} from "@pxl/ide-protocol/problem";
import {
  codeLinesBucket,
  createIdeSessionTracker,
  fileCountBucket,
  findMatchingProblemFile,
  isSubstantialCodeCopy,
  type IdeEntrySource,
  type IdeMode,
  type IdeSessionTracker,
} from "@/lib/ide-telemetry";
import {
  classifyCompareMode,
  classifyIdeOutputMatched,
  classifyIdeRunOutcome,
  type IdeRunnerKind,
} from "@/lib/posthog";
import { getSavedDisplayName, roomTokenKey, saveDisplayName } from "@/lib/collab-doc";
import {
  buildEncodedJsonBody,
  clearMatchingTombstones,
  computeWorkspacePatch,
  detectAccountSwitch,
  indexSyncedWorkspace,
  isDefaultBlankWorkspace,
  MAX_CLOUD_FILES,
  mergeWorkspaces,
  normalizeDeletedTombstones,
  parseStoredTombstones,
  pruneWorkspaceToBudget,
  tombstoneFromTrashItem,
  workspaceEndpointUrl,
  workspaceFingerprint,
  type CloudSyncStatus,
  type CloudWorkspaceData,
  type DeletedTombstone,
  type IdeWorkspaceGetResponse,
  type IdeWorkspacePatchPayload,
  type IdeWorkspacePayload,
  type IdeWorkspaceWriteResponse,
  type SyncedWorkspaceIndex,
} from "@/lib/cloud-sync";
import {
  arenaLaunchUrl,
  classifyPasteSource,
  getOrCreateClientInstanceId,
  hashClipboardText,
  mergeIdeRestrictions,
  parseArenaAuthHash,
  randomId,
  readCrossTabCopyRecords,
  recordCrossTabCopy,
  type ActiveContestSession,
  type ArenaUser,
  type ContestEventPayload,
  type ContestEventsBatchRequest,
  type ContestEventsBatchResponse,
  type ContestPollResult,
  type ContestSnapshotPayload,
  type IdeContestRestrictions,
} from "@/lib/contest-mode";
import {
  downloadName,
  firstDiff,
  isLanguage,
  LANGUAGES,
  LIMITS,
  parseFileName,
  sameOutput,
  TEMPLATES,
  type CompareOptions,
  type Language,
  type PublicRunRequest,
  type RunOutput,
  type RunResult,
} from "@/lib/ide";
import { parseDiagnostics, type Diagnostic } from "@/lib/ide-diagnostics";
import {
  baselineIdePolicyForAuth,
  DEFAULT_IDE_POLICY_STATE,
  evaluateIdePublicSnapshot,
  fetchIdePolicySnapshot,
  ideFeatureMessage,
  mergeUserIdePolicy,
  readCachedIdePolicy,
  writeCachedIdePolicy,
  type IdePolicyState,
} from "@/lib/policy";
import {
  isOfflineCppCached,
  readPreferLocalCpp,
  runCppInBrowser,
  warmOfflineCppCompiler,
  writePreferLocalCpp,
  type CppWarmProgress,
} from "@/lib/cpp-wasm-runner";
import {
  configuredFallbackRunUrls,
  executeRemoteRun,
  resetRunnerFailover,
} from "@/lib/runner-client";
import { decodeShare, encodeShare } from "@/lib/share";
import {
  MAX_TRASH,
  TRASH_TTL_DAYS,
  defaultStarterFor,
  exportWorkspaceBackup,
  moveFileInList,
  normalizeFolder,
  parseStoredTemplates,
  parseStoredTrash,
  parseWorkspaceBackup,
  recordRevision,
  renameFolderPath,
  sanitizeFileHistory,
  sanitizeFileTimer,
  shouldAutoSnapshot,
  type IdeFile,
  type IdeFileRevision,
  type IdeRevisionReason,
  type IdeTemplate,
  type TrashItem,
  type TrashedFileItem,
  type TrashedFolderItem,
  type TrashedRoomItem,
  type TrashedTemplateItem,
} from "@/lib/workspace";

const Editor = dynamic(() => import("@/components/Editor").then((m) => m.Editor), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-72 w-full items-center justify-center bg-[var(--code-bg)] font-mono text-xs text-ink/50">
      Loading editor…
    </div>
  ),
});
const MAX_UPLOAD_BYTES = 512_000;

const DEFAULT_RUN_URL = process.env.NEXT_PUBLIC_RUN_URL ?? "https://arena.psutacm.com/api/ide/public-run";
const MAX_FILES = MAX_CLOUD_FILES;
const PANEL = "pxl-ide:panel";
const IO_DOCK = "pxl-ide:io-dock";
const CONTEST_IO_DOCK = "pxl-ide:contest-io-dock";
const IO_HEIGHT = "pxl-ide:io-height";
const EXPLORER_WIDTH = "pxl-ide:explorer-width";
const EXPLORER_OPEN = "pxl-ide:explorer-open";
const PRESENT_SIZE = "pxl-ide:present-size";
const DEFAULT_PRESENT_SIZE = 24;

type IoDock = "right" | "bottom";

const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, 280), (typeof window === "undefined" ? 1600 : window.innerWidth) * 0.6));
const clampIoHeight = (h: number) => {
  const vh = typeof window === "undefined" ? 900 : window.innerHeight;
  const maxH = Math.max(150, Math.min(Math.round(vh * 0.55), vh - 260));
  return Math.round(Math.min(Math.max(h, 150), maxH));
};
const clampExplorer = (w: number) => Math.round(Math.min(Math.max(w, 190), 380));
const clampFont = (n: number) => Math.min(Math.max(Math.round(n), 16), 36);

const newId = () => randomId();
const blank = (language: Language = "cpp", name = "main", starter?: string, folder?: string): IdeFile => ({
  id: newId(),
  name,
  language,
  code: starter ?? TEMPLATES[language],
  input: "",
  expected: "",
  ...(folder ? { folder } : {}),
});

function loadWorkspace(keys: WorkspaceStorageKeys): { files: IdeFile[]; folders: string[]; openTabs: string[]; active: string | null } | null {
  try {
    const files = (JSON.parse(localStorage.getItem(keys.files) ?? "null") as IdeFile[] | null)?.filter(
      (f) => f && typeof f.id === "string" && isLanguage(f.language),
    );
    if (!files?.length) return null;
    const normalizedFiles = files.map((f) => {
      const updatedAt = typeof f.updatedAt === "number" && Number.isFinite(f.updatedAt) && f.updatedAt > 0 ? Math.floor(f.updatedAt) : undefined;
      const history = sanitizeFileHistory(f.history, f.language);
      const timer = sanitizeFileTimer(f.timer);
      return {
        ...f,
        input: f.input ?? "",
        expected: f.expected ?? "",
        folder: normalizeFolder(f.folder),
        ...(updatedAt !== undefined ? { updatedAt } : { updatedAt: undefined }),
        ...(history ? { history } : { history: undefined }),
        ...(timer ? { timer } : { timer: undefined }),
      };
    });
    const rawFolders = JSON.parse(localStorage.getItem(keys.folders) ?? "[]") as unknown;
    const folders = Array.isArray(rawFolders)
      ? Array.from(new Set(rawFolders.map((p) => normalizeFolder(typeof p === "string" ? p : "")).filter((x): x is string => Boolean(x))))
      : [];
    const fileIdSet = new Set(normalizedFiles.map((f) => f.id));
    const rawTabs = JSON.parse(localStorage.getItem(keys.openTabs) ?? "null") as unknown;
    const openTabs = Array.isArray(rawTabs)
      ? rawTabs.filter((id): id is string => typeof id === "string" && fileIdSet.has(id))
      : normalizedFiles.map((f) => f.id);
    const savedActive = localStorage.getItem(keys.active);
    const active = savedActive && openTabs.includes(savedActive) ? savedActive : openTabs[0] ?? null;
    return { files: normalizedFiles, folders, openTabs, active };
  } catch {
    return null;
  }
}

function loadTrash(keys: WorkspaceStorageKeys, now = Date.now()): TrashItem[] {
  try {
    return parseStoredTrash(localStorage.getItem(keys.trash), now);
  } catch {
    return [];
  }
}

const VERDICT: Record<string, { label: string; tone: string }> = {
  ok: { label: "RAN OK", tone: "bg-phosphor" },
  accepted: { label: "MATCHES EXPECTED", tone: "bg-phosphor" },
  "wrong-answer": { label: "DIFFERENT FROM EXPECTED", tone: "bg-signal text-white" },
  "runtime-error": { label: "RUNTIME ERROR", tone: "bg-signal text-white" },
  "time-limit": { label: "TIME LIMIT (5 s)", tone: "bg-amber" },
  "compile-error": { label: "COMPILE ERROR", tone: "bg-signal text-white" },
};

export function Compiler({ logo }: { logo?: React.ReactNode }) {
  const router = useRouter();
  const [vimMode, , toggleVim] = useVimMode();
  const [showShareModal, setShowShareModal] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [createRoomError, setCreateRoomError] = useState<string | null>(null);
  const [files, setFiles] = useState<IdeFile[]>(() => [blank()]);
  const [folders, setFolders] = useState<string[]>([]);
  const [openTabs, setOpenTabs] = useState<string[]>(() => [files[0].id]);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [templates, setTemplates] = useState<IdeTemplate[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => files[0].id);
  const [ready, setReady] = useState(false);

  // Central IDE policy state (hydrated from localStorage cache, refreshed via ETag 304 + Arena /api/ide/contest/active)
  const [idePolicy, setIdePolicy] = useState<IdePolicyState>(DEFAULT_IDE_POLICY_STATE);
  const idePolicyRef = useRef<IdePolicyState>(DEFAULT_IDE_POLICY_STATE);
  const policyEtagRef = useRef<string | null>(null);
  const policyVersionRef = useRef<number>(0);

  const updateIdePolicy = useCallback((next: IdePolicyState) => {
    idePolicyRef.current = next;
    setIdePolicy(next);
  }, []);

  // Run state
  const [running, setRunning] = useState(false);
  const [runCooldownSec, setRunCooldownSec] = useState(0);
  const runCooldownRef = useRef(0);
  useEffect(() => {
    runCooldownRef.current = runCooldownSec;
  }, [runCooldownSec]);
  const isRunCoolingDown = runCooldownSec > 0;
  useEffect(() => {
    if (!isRunCoolingDown) return;
    const id = setInterval(() => {
      setRunCooldownSec((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [isRunCoolingDown]);
  const [result, setResult] = useState<{ language: Language; data: RunResult } | null>(null);

  // UI state
  const [jump, setJump] = useState<Jump | null>(null);
  const [searchSignal, setSearchSignal] = useState<SearchSignal | null>(null);
  const [searchFocusSignal, setSearchFocusSignal] = useState(0);
  const [compareOpts, setCompareOpts] = useState<CompareOptions>({});
  const [note, setNote] = useState<{ text: string; undoId?: string; onUndo?: () => void } | null>(null);
  const [pendingReset, setPendingReset] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<IdeFile | null>(null);
  const [trashFilter, setTrashFilter] = useState<"all" | TrashItem["kind"]>("all");
  const [restoringRoomId, setRestoringRoomId] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [autoTimer, setAutoTimer] = useState(false);
  const [offlineCppCached, setOfflineCppCached] = useState(false);
  const [offlineCppWarmingLabel, setOfflineCppWarmingLabel] = useState<string | null>(null);
  const [preferLocalCpp, setPreferLocalCpp] = useState(false);
  const preferLocalCppRef = useRef(false);
  const warmingOfflineCppRef = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => {
      const pref = readPreferLocalCpp();
      preferLocalCppRef.current = pref;
      setPreferLocalCpp(pref);
      void isOfflineCppCached().then((cached) => {
        if (cached) setOfflineCppCached(true);
      });
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const formatCppWarmProgress = useCallback((p: CppWarmProgress) => {
    if (p.stage === "pch") return "Preparing C++ headers…";
    if (p.stage === "ready") return "Offline C++ ready";
    return `Caching C++ (${Math.max(1, Math.min(99, Math.round(p.fraction * 100)))}%)…`;
  }, []);

  const reportCppWarmProgress = useCallback(
    (p: CppWarmProgress) => {
      const label = formatCppWarmProgress(p);
      setOfflineCppWarmingLabel(label);
      if (p.stage !== "ready") {
        setNote({ text: label });
      }
    },
    [formatCppWarmProgress],
  );

  const warmOfflineCpp = useCallback(async () => {
    if (warmingOfflineCppRef.current) return;
    warmingOfflineCppRef.current = true;
    setOfflineCppWarmingLabel("Caching C++…");
    setNote({ text: "Downloading offline C++ compiler (~28 MB) and preparing headers…" });
    try {
      const res = await warmOfflineCppCompiler(reportCppWarmProgress);
      if (res.ok) {
        setOfflineCppCached(true);
        captureIdeEvent("ide_feature_used", { feature: "offline_cpp_cached" });
        setNote({
          text: res.hasPch
            ? "Offline C++ ready — Clang 22 and <bits/stdc++.h> cached in this browser."
            : "Offline C++ ready — Clang 22 cached in this browser.",
        });
      } else {
        setNote({ text: res.error || "Could not cache offline C++ — check your connection and try again." });
      }
    } finally {
      warmingOfflineCppRef.current = false;
      setOfflineCppWarmingLabel(null);
    }
  }, [reportCppWarmProgress]);

  const togglePreferLocalCpp = useCallback(() => {
    const next = !preferLocalCppRef.current;
    preferLocalCppRef.current = next;
    setPreferLocalCpp(next);
    writePreferLocalCpp(next);
    setNote({
      text: next
        ? "Browser C++ enabled — C++ now compiles and runs directly in your browser."
        : "Switched C++ back to Arena g++ (browser C++ still kicks in offline).",
    });
  }, []);
  const [timerStart, setTimerStart] = useState(0);
  const [timerPrompt, setTimerPrompt] = useState<string | null>(null);
  const [showExpected, setShowExpected] = useState(false);
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showTrash, setShowTrash] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [draggingOsFile, setDraggingOsFile] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const backupImportRef = useRef<HTMLInputElement>(null);
  const storageWarnedRef = useRef(false);
  const [presenting, setPresenting] = useState(false);
  const [presentSize, setPresentSize] = useState(DEFAULT_PRESENT_SIZE);
  const [showIo, setShowIo] = useState(true);
  const [ioDock, setIoDock] = useState<IoDock>("right");
  const [ioHeight, setIoHeight] = useState(240);
  const [showExplorer, setShowExplorer] = useState(true);
  const [mobileExplorerOpen, setMobileExplorerOpen] = useState(false);
  const mobileExplorerBtnRef = useRef<HTMLButtonElement>(null);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const openMobileExplorerIfNarrow = useCallback(() => {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) {
      setMobileExplorerOpen(true);
    }
  }, []);
  const [explorerTab, setExplorerTab] = useState<ExplorerTab>("files");
  const [explorerWidth, setExplorerWidth] = useState(240);
  const [panel, setPanel] = useState(420);
  const [icpcCloseSideSignal, setIcpcCloseSideSignal] = useState(0);
  const prevSeriousContestRef = useRef(false);
  const preContestExplorerRef = useRef<boolean | null>(null);
  const preContestIoDockRef = useRef<IoDock | null>(null);
  const showExplorerRef = useRef(showExplorer);
  const ioDockRef = useRef(ioDock);

  const closeMobileExplorer = useCallback((restoreFocus = false) => {
    setMobileExplorerOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (mobileExplorerBtnRef.current && mobileExplorerBtnRef.current.offsetParent !== null) {
          mobileExplorerBtnRef.current.focus();
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!mobileExplorerOpen) return;
    const focusTimer = requestAnimationFrame(() => {
      const target = mobileDrawerRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (target ?? mobileDrawerRef.current)?.focus();
    });
    const mq = window.matchMedia("(min-width: 768px)");
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileExplorerOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMobileExplorer(true);
      }
    };
    mq.addEventListener("change", onMqChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      mq.removeEventListener("change", onMqChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileExplorerOpen, closeMobileExplorer]);

  useEffect(() => {
    const t = setTimeout(() => setCompareOpts(readCompareOptions()), 0);
    return () => clearTimeout(t);
  }, []);

  const updateCompareOpts = useCallback((next: CompareOptions) => {
    setCompareOpts(next);
    saveCompareOptions(next);
    captureIdeEvent("ide_feature_used", { feature: "compare_options_changed" });
  }, []);

  useEffect(() => {
    if (showHistory) {
      captureIdeEvent("ide_feature_used", { feature: "file_history_opened" });
    }
  }, [showHistory]);

  // Arena problem-context handoff & IDE session telemetry state
  const [problemContext, setProblemContext] = useState<IdeProblemContext | null>(null);
  const problemContextRef = useRef<IdeProblemContext | null>(null);
  const problemContextByFileRef = useRef<Map<string, IdeProblemContext>>(new Map());
  const [samplesByFile, setSamplesByFile] = useState<Record<string, IdeProblemSample[]>>({});
  const activeIdRef = useRef<string | null>(activeId);
  const sessionTrackerRef = useRef<IdeSessionTracker | null>(null);
  const sessionStartedSentRef = useRef(false);
  const sessionSummarySentRef = useRef(false);
  const entrySourceRef = useRef<IdeEntrySource>("blank");
  const lastEditWasPasteRef = useRef(false);
  const prevAuthUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // Contest Mode & Arena identity state
  const [arenaTarget, setArenaTarget] = useState<ArenaTarget>("default");
  const { arenaOrigin, isDevArena } = resolveArenaEndpoints(arenaTarget, DEFAULT_RUN_URL);
  const [arenaToken, setArenaToken] = useState<string | null>(null);
  const [icpcSession, setIcpcSession] = useState<IcpcSessionCreds | null>(null);
  const [icpcProblemPaneHost, setIcpcProblemPaneHost] = useState<HTMLDivElement | null>(null);
  const [icpcSampleAction, setIcpcSampleAction] = useState<IcpcSampleQuickAction | null>(null);
  const [arenaUser, setArenaUser] = useState<ArenaUser | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [netOffline, setNetOffline] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [lastLocalSavedAt, setLastLocalSavedAt] = useState<number | null>(null);
  const lastLocalSavedAtRef = useRef<number | null>(null);
  const showOfflinePillRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeContest, setActiveContest] = useState<ActiveContestSession | null>(null);
  const [icpcRestrictions, setIcpcRestrictions] = useState<Partial<IdeContestRestrictions> | null>(null);
  const [icpcLockdown, setIcpcLockdown] = useState(false);
  const [globalContestOpen, setGlobalContestOpen] = useState(false);
  const [returnOrigin, setReturnOrigin] = useState<string | null>(null);

  // Clear solo practice problem context whenever Contest Mode or ICPC Cockpit activates.
  useEffect(() => {
    if (!icpcSession && !activeContest) return;
    problemContextRef.current = null;
    const t = setTimeout(() => setProblemContext(null), 0);
    return () => clearTimeout(t);
  }, [icpcSession, activeContest]);

  useEffect(() => {
    if (!ready) return;
    const prevUid = prevAuthUserIdRef.current;
    if (arenaUser?.id) {
      identifyIdeUser(arenaUser.id);
      if (prevUid !== undefined && prevUid !== arenaUser.id) {
        captureIdeEvent("ide_auth_changed", { action: prevUid ? "account_switched" : "signed_in" });
      }
      prevAuthUserIdRef.current = arenaUser.id;
    } else if (authResolved && !arenaToken) {
      identifyIdeUser(null);
      if (prevUid) {
        captureIdeEvent("ide_auth_changed", { action: "signed_out" });
      }
      prevAuthUserIdRef.current = null;
    }
  }, [ready, authResolved, arenaToken, arenaUser?.id]);

  useEffect(() => {
    const visible = netOffline || reconnecting || syncStatus === "offline";
    showOfflinePillRef.current = visible;
    if (visible && lastLocalSavedAtRef.current !== null) {
      setLastLocalSavedAt(lastLocalSavedAtRef.current);
    }
  }, [netOffline, reconnecting, syncStatus]);

  const markConnectivityLost = useCallback(() => {
    if (lastLocalSavedAtRef.current !== null) {
      setLastLocalSavedAt(lastLocalSavedAtRef.current);
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setNetOffline(true);
      setReconnecting(false);
    } else {
      setReconnecting(true);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          setReconnecting(false);
        }
      }, 12_000);
    }
  }, []);

  const markConnectivityOk = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setNetOffline(false);
    setReconnecting(false);
  }, []);

  const endpointsRef = useRef<ArenaEndpoints>(resolveArenaEndpoints("default", DEFAULT_RUN_URL));
  const storageKeysRef = useRef<WorkspaceStorageKeys>(storageKeysForTarget("default"));

  const ideRestrictions = useMemo(
    () =>
      mergeIdeRestrictions(
        activeContest
          ? (activeContest.restrictions ?? { disableUpload: activeContest.disableUpload, disableShare: true })
          : null,
        icpcSession ? icpcRestrictions : null,
      ),
    [activeContest, icpcSession, icpcRestrictions],
  );
  const ideRestrictionsRef = useRef<IdeContestRestrictions>(ideRestrictions);
  const tabIdRef = useRef("");
  const clientInstanceRef = useRef("");
  const ownCopyHashesRef = useRef<Set<string>>(new Set());
  const eventQueueRef = useRef<ContestEventPayload[]>([]);
  const snapshotQueueRef = useRef<ContestSnapshotPayload[]>([]);
  const lastSnapshotHashRef = useRef<Map<string, string>>(new Map());
  const activeFileRef = useRef<IdeFile | null>(null);
  const lastReturnAtRef = useRef<number>(0);
  const awayStartedAtRef = useRef<number | null>(null);
  const joinedSessionRef = useRef<string | null>(null);
  const activeContestRef = useRef<ActiveContestSession | null>(null);
  const arenaTokenRef = useRef<string | null>(null);
  const arenaUserIdRef = useRef<string | null>(null);
  const arenaAuthMetaRef = useRef<ArenaAuthMeta | null>(null);
  const lastSessionProbeAtRef = useRef<number>(0);
  const sessionProbeInFlightRef = useRef<boolean>(false);
  const deletedTombstonesRef = useRef<DeletedTombstone[]>([]);
  const autoSpawnedStarterIdRef = useRef<string | null>(null);
  const [pendingAccountSwitch, setPendingAccountSwitch] = useState<{
    incomingUser: ArenaUser;
    cloud: CloudWorkspaceData | null;
    token: string;
    expiresAtMs?: number;
    deferredCloudFetch?: boolean;
    legacyImported?: number;
  } | null>(null);
  const [accountSwitchBackupExported, setAccountSwitchBackupExported] = useState(false);
  const pendingAccountSwitchRef = useRef<boolean>(false);
  const icpcTokenRef = useRef<string | null>(null);
  const icpcSlugRef = useRef<string | null>(null);
  const icpcSyncedFileHashRef = useRef<Map<string, string>>(new Map());
  const icpcFileSyncClosedRef = useRef<boolean>(false);
  const pendingJoinCodeRef = useRef<string | null>(null);
  const pollSeqRef = useRef(0);
  const cloudHydratedForRef = useRef<string | null>(null);
  const cloudVersionRef = useRef<number | undefined>(undefined);
  const lastSyncedFpRef = useRef<string>("");
  const lastSyncedIndexRef = useRef<SyncedWorkspaceIndex | null>(null);
  const lastSyncAtRef = useRef<number>(0);
  const lastCloudSyncTrackedAtRef = useRef<number>(0);
  const cloudSyncHadErrorRef = useRef<boolean>(false);
  const syncInFlightRef = useRef<boolean>(false);
  const pushInFlightRef = useRef<boolean>(false);
  const pendingPushRef = useRef<boolean>(false);
  const latestWorkspaceRef = useRef<{ files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash: TrashItem[] }>({
    files,
    folders,
    templates,
    trash,
  });

  useEffect(() => {
    activeContestRef.current = activeContest;
    arenaTokenRef.current = arenaToken;
    arenaUserIdRef.current = arenaUser?.id ?? null;
    pendingAccountSwitchRef.current = Boolean(pendingAccountSwitch);
    icpcTokenRef.current = icpcSession?.token ?? null;
    if (icpcSlugRef.current !== (icpcSession?.slug ?? null)) {
      icpcSlugRef.current = icpcSession?.slug ?? null;
      icpcSyncedFileHashRef.current.clear();
      icpcFileSyncClosedRef.current = false;
    }
    ideRestrictionsRef.current = ideRestrictions;
  }, [activeContest, arenaToken, arenaUser?.id, pendingAccountSwitch, icpcSession, ideRestrictions]);

  useEffect(() => {
    latestWorkspaceRef.current = { files, folders, templates, trash };
  }, [files, folders, templates, trash]);

  const getIdeMode = useCallback((): IdeMode => {
    if (icpcTokenRef.current) return "icpc_cockpit";
    if (activeContestRef.current) return "contest_mode";
    return "solo";
  }, []);

  /**
   * Focus an existing file matching `problemHash` or create a new one without overwriting
   * existing code or clobbering concurrent cloud/user edits. Samples from the browser extension
   * are attached to that file, with the first one loaded into its I/O when that is empty.
   */
  const applyProblemContextToWorkspace = useCallback(
    (problemHash: IdeProblemContext, samples: IdeProblemSample[], templatesOverride?: IdeTemplate[]) => {
      const targetBase = ideProblemFilename(problemHash);
      const currentFiles = latestWorkspaceRef.current.files;
      const existing = findMatchingProblemFile(currentFiles, targetBase);
      if (samples.length > 0) {
        captureIdeEvent("ide_samples_imported", {
          sample_count: samples.length,
          problem_key: analyticsProblemKey(problemHash),
          problem_source: problemHash.source,
        });
        setShowExpected(true);
        setShowIo(true);
      }
      if (existing) {
        if (samples.length > 0) {
          setSamplesByFile(saveSamples(existing.id, samples));
          // Keep a test the user typed; the samples are one click away.
          setFiles((prev) => prev.map((f) => (f.id === existing.id && !f.input.trim() && !f.expected.trim() ? { ...f, ...samples[0] } : f)));
          setResult(null);
        }
        problemContextByFileRef.current.set(existing.id, problemHash);
        setOpenTabs((prevTabs) => (prevTabs.includes(existing.id) ? prevTabs : [...prevTabs, existing.id]));
        setActiveId(existing.id);
        activeIdRef.current = existing.id;
        sessionTrackerRef.current?.recordFileOpened(existing.id);
      } else if (currentFiles.length >= MAX_FILES) {
        if (activeIdRef.current) problemContextByFileRef.current.set(activeIdRef.current, problemHash);
        setNote({ text: `Workspace is full (${MAX_FILES} files) — delete a file to auto-create "${targetBase}".` });
      } else {
        const preferredLang = currentFiles.find((item) => item.id === activeIdRef.current)?.language ?? "cpp";
        const activeTemplates = templatesOverride ?? latestWorkspaceRef.current.templates;
        const starterCode = ideRestrictionsRef.current.disableTemplates
          ? TEMPLATES[preferredLang]
          : defaultStarterFor(activeTemplates, preferredLang);
        const created = { ...blank(preferredLang, targetBase, starterCode), ...samples[0] };
        if (samples.length > 0) setSamplesByFile(saveSamples(created.id, samples));
        problemContextByFileRef.current.set(created.id, problemHash);
        setFiles((prev) => {
          if (findMatchingProblemFile(prev, targetBase) || prev.length >= MAX_FILES) return prev;
          const next = [...prev, created];
          latestWorkspaceRef.current = { ...latestWorkspaceRef.current, files: next };
          return next;
        });
        setOpenTabs((prevTabs) => [...prevTabs.filter((id) => id !== created.id), created.id]);
        setActiveId(created.id);
        activeIdRef.current = created.id;
        sessionTrackerRef.current?.recordFileOpened(created.id);
      }
      problemContextRef.current = problemHash;
      setProblemContext(problemHash);
    },
    [],
  );

  const saveDeletedTombstones = useCallback((next: DeletedTombstone[]) => {
    const normalized = normalizeDeletedTombstones(next);
    deletedTombstonesRef.current = normalized;
    try {
      if (normalized.length > 0) {
        localStorage.setItem(storageKeysRef.current.deletedTombstones, JSON.stringify(normalized));
      } else {
        localStorage.removeItem(storageKeysRef.current.deletedTombstones);
      }
    } catch {}
  }, []);

  const resetCloudState = useCallback(() => {
    cloudHydratedForRef.current = null;
    cloudVersionRef.current = undefined;
    lastSyncedFpRef.current = "";
    lastSyncedIndexRef.current = null;
    lastSyncAtRef.current = 0;
    lastCloudSyncTrackedAtRef.current = 0;
    cloudSyncHadErrorRef.current = false;
    syncInFlightRef.current = false;
    pushInFlightRef.current = false;
    pendingPushRef.current = false;
    setSyncStatus("idle");
    setLastSyncedAt(null);
  }, []);

  const applySignedOutState = useCallback(
    (opts?: { pauseAutoSignIn?: boolean }) => {
      pollSeqRef.current += 1;
      const keys = storageKeysRef.current;
      try {
        localStorage.removeItem(keys.arenaToken);
      } catch {}
      writeArenaAuthMeta(keys, null);
      if (opts?.pauseAutoSignIn) {
        setAutoSignInPaused(keys, true);
      }
      arenaTokenRef.current = null;
      arenaUserIdRef.current = null;
      arenaAuthMetaRef.current = null;
      activeContestRef.current = null;
      joinedSessionRef.current = null;
      pendingJoinCodeRef.current = null;
      pendingAccountSwitchRef.current = false;
      resetCloudState();
      setPendingAccountSwitch(null);
      setArenaToken(null);
      setArenaUser(null);
      setAuthResolved(true);
      setActiveContest(null);
      updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), false));
    },
    [resetCloudState, updateIdePolicy],
  );

  const exitDevArena = useCallback(() => {
    writeSessionArenaTarget("default");
    const cleanSearch = stripArenaSearchParam(window.location.search);
    if (cleanSearch !== window.location.search || parseArenaTargetParam("", window.location.hash) !== null) {
      history.replaceState(null, "", window.location.pathname + cleanSearch);
    }
    window.location.reload();
  }, []);

  const pushCloudWorkspace = useCallback(
    async (
      token: string,
      snapshot: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash: TrashItem[] },
      keepalive = false,
    ): Promise<boolean> => {
      const wsPolicy = idePolicyRef.current.features["ide.workspaces"];
      if (!wsPolicy.canWrite) {
        return false;
      }
      if (!keepalive && pushInFlightRef.current) {
        pendingPushRef.current = true;
        return true;
      }
      const startUserId = arenaUserIdRef.current;
      const isSameAccount = (expectedToken?: string) =>
        !pendingAccountSwitchRef.current &&
        startUserId !== null &&
        arenaUserIdRef.current === startUserId &&
        cloudHydratedForRef.current === startUserId &&
        (expectedToken === undefined || arenaTokenRef.current === expectedToken);

      const pushOnce = async (
        curToken: string,
        curSnapshot: { files: IdeFile[]; folders: string[]; templates: IdeTemplate[]; trash: TrashItem[] },
      ): Promise<boolean> => {
        if (!isSameAccount(curToken)) return false;
        const bounded = pruneWorkspaceToBudget(curSnapshot);
        const fp = workspaceFingerprint(bounded.files, bounded.folders, bounded.templates, bounded.trash);
        if (fp === lastSyncedFpRef.current) return true;
        if (!keepalive) setSyncStatus("saving");

        const sendEncoded = async (method: "PUT" | "PATCH", payload: unknown, useKeepalive: boolean) => {
          // Avoid async CompressionStream on pagehide/beforeunload keepalive requests so the browser never aborts the send.
          const encoded = useKeepalive
            ? (() => {
                const json = JSON.stringify(payload);
                return { body: json, contentEncoding: undefined, byteLength: json.length };
              })()
            : await buildEncodedJsonBody(payload);
          return fetch(workspaceEndpointUrl(endpointsRef.current.arenaOrigin), {
            method,
            ...(useKeepalive && encoded.byteLength <= 60_000 ? { keepalive: true } : {}),
            headers: {
              "content-type": "application/json",
              ...(encoded.contentEncoding ? { "content-encoding": encoded.contentEncoding } : {}),
              authorization: `Bearer ${curToken}`,
            },
            body: encoded.body,
          });
        };

        const markSynced = async (
          res: Response,
          syncedFp: string,
          syncedIdx: SyncedWorkspaceIndex,
          clearedUpToDeletedAt?: number,
        ) => {
          const data = (await res.json().catch(() => null)) as IdeWorkspaceWriteResponse | null;
          if (!isSameAccount()) return;
          if (data?.ok && typeof data.version === "number") cloudVersionRef.current = data.version;
          lastSyncedFpRef.current = syncedFp;
          lastSyncedIndexRef.current = syncedIdx;
          const keys = storageKeysRef.current;
          if (startUserId) writeLastUserId(keys, startUserId);
          writeLastSyncedFp(keys, syncedFp);
          if (clearedUpToDeletedAt !== undefined && deletedTombstonesRef.current.length > 0) {
            saveDeletedTombstones(deletedTombstonesRef.current.filter((t) => t.deletedAt > clearedUpToDeletedAt));
          }
          const now = Date.now();
          lastSyncAtRef.current = now;
          if (!keepalive) {
            setLastSyncedAt(now);
            setSyncStatus("synced");
            markConnectivityOk();
            if (cloudSyncHadErrorRef.current || now - lastCloudSyncTrackedAtRef.current >= 60_000) {
              cloudSyncHadErrorRef.current = false;
              lastCloudSyncTrackedAtRef.current = now;
              captureIdeEvent("ide_cloud_sync_ok", {
                file_count: bounded.files.length,
              });
            }
          }
        };

        const trackSyncFailed = (reason: string) => {
          if (keepalive || cloudSyncHadErrorRef.current) return;
          cloudSyncHadErrorRef.current = true;
          captureIdeEvent("ide_cloud_sync_failed", { reason });
        };

        try {
          const tombstonesAtStart = deletedTombstonesRef.current;
          const maxTombstoneAtStart = tombstonesAtStart.reduce((m, t) => Math.max(m, t.deletedAt), 0);
          const nextIndex = indexSyncedWorkspace(bounded);
          const patchFiles =
            cloudVersionRef.current !== undefined && tombstonesAtStart.length === 0
              ? computeWorkspacePatch(lastSyncedIndexRef.current, bounded, nextIndex)
              : null;
          const method: "PATCH" | "PUT" = patchFiles ? "PATCH" : "PUT";
          const requestPayload: IdeWorkspacePatchPayload | IdeWorkspacePayload =
            patchFiles && cloudVersionRef.current !== undefined
              ? { upsertFiles: patchFiles, expectedVersion: cloudVersionRef.current }
              : {
                  files: bounded.files,
                  folders: bounded.folders,
                  templates: bounded.templates,
                  trash: bounded.trash,
                  ...(cloudVersionRef.current !== undefined ? { expectedVersion: cloudVersionRef.current } : {}),
                };

          const res = await sendEncoded(method, requestPayload, keepalive);
          if (!isSameAccount()) return false;
          if (res.status === 409) {
            const conflictBody = (await res.json().catch(() => null)) as IdeWorkspaceWriteResponse | null;
            if (!isSameAccount()) return false;
            if (conflictBody && !conflictBody.ok && conflictBody.conflict && conflictBody.workspace) {
              cloudVersionRef.current = conflictBody.workspace.version;
              const merged = mergeWorkspaces(latestWorkspaceRef.current, conflictBody.workspace, Date.now(), {
                tombstones: deletedTombstonesRef.current,
                applyLocalDeletions: true,
                autoSpawnedStarterId: autoSpawnedStarterIdRef.current,
              });
              setFiles(merged.files);
              setFolders(merged.folders);
              setTemplates(merged.templates);
              setTrash(merged.trash);
              const validIds = new Set(merged.files.map((f) => f.id));
              setOpenTabs((tabs) => {
                const filtered = tabs.filter((id) => validIds.has(id));
                return filtered.length > 0 ? filtered : merged.files[0] ? [merged.files[0].id] : [];
              });
              setActiveId((curr) => (curr && validIds.has(curr) ? curr : (merged.files[0]?.id ?? null)));
              if (!keepalive && merged.conflictCount > 0) {
                setNote({
                  text: `Synced with ${merged.conflictCount} conflict${merged.conflictCount === 1 ? "" : "s"} — older version saved in File History.`,
                });
              }
              lastSyncedFpRef.current = "";
              lastSyncedIndexRef.current = null;
              if (!keepalive) {
                const retryTombstonesMax = deletedTombstonesRef.current.reduce((m, t) => Math.max(m, t.deletedAt), 0);
                const retryBounded = pruneWorkspaceToBudget({
                  files: merged.files,
                  folders: merged.folders,
                  templates: merged.templates,
                  trash: merged.trash,
                });
                const retryRes = await sendEncoded(
                  "PUT",
                  {
                    files: retryBounded.files,
                    folders: retryBounded.folders,
                    templates: retryBounded.templates,
                    trash: retryBounded.trash,
                    expectedVersion: cloudVersionRef.current,
                  } satisfies IdeWorkspacePayload,
                  false,
                );
                if (!isSameAccount()) return false;
                if (retryRes.ok) {
                  await markSynced(
                    retryRes,
                    workspaceFingerprint(retryBounded.files, retryBounded.folders, retryBounded.templates, retryBounded.trash),
                    indexSyncedWorkspace(retryBounded),
                    retryTombstonesMax > 0 ? retryTombstonesMax : undefined,
                  );
                  return true;
                }
                setSyncStatus("offline");
                markConnectivityLost();
                trackSyncFailed(`http_${retryRes.status}`);
                return false;
              }
              return false;
            }
            // PATCH returned 409 with workspace: null (cloud row missing) — fall back to full PUT.
            if (method === "PATCH" && !keepalive) {
              cloudVersionRef.current = undefined;
              lastSyncedFpRef.current = "";
              lastSyncedIndexRef.current = null;
              const fallbackRes = await sendEncoded(
                "PUT",
                {
                  files: bounded.files,
                  folders: bounded.folders,
                  templates: bounded.templates,
                  trash: bounded.trash,
                } satisfies IdeWorkspacePayload,
                false,
              );
              if (!isSameAccount()) return false;
              if (fallbackRes.ok) {
                await markSynced(fallbackRes, fp, nextIndex, maxTombstoneAtStart > 0 ? maxTombstoneAtStart : undefined);
                return true;
              }
              setSyncStatus("offline");
              markConnectivityLost();
              trackSyncFailed(`http_${fallbackRes.status}`);
              return false;
            }
          }
          if (res.ok) {
            await markSynced(
              res,
              fp,
              nextIndex,
              method === "PUT" && maxTombstoneAtStart > 0 ? maxTombstoneAtStart : undefined,
            );
            return true;
          }
          if (res.status === 403) {
            if (!keepalive) setSyncStatus("idle");
            return false;
          }
          if (!keepalive) {
            setSyncStatus("offline");
            markConnectivityLost();
            trackSyncFailed(`http_${res.status}`);
          }
          return false;
        } catch {
          if (!keepalive) {
            setSyncStatus("offline");
            markConnectivityLost();
            trackSyncFailed("network_error");
          }
          return false;
        }
      };

      if (keepalive) {
        return pushOnce(token, snapshot);
      }

      pushInFlightRef.current = true;
      try {
        let ok = await pushOnce(token, snapshot);
        while (pendingPushRef.current) {
          pendingPushRef.current = false;
          if (!isSameAccount()) break;
          const latestToken = arenaTokenRef.current;
          if (!latestToken) break;
          ok = await pushOnce(latestToken, latestWorkspaceRef.current);
        }
        return ok;
      } finally {
        pushInFlightRef.current = false;
      }
    },
    [markConnectivityLost, markConnectivityOk, saveDeletedTombstones],
  );

  // Adopt an incoming account's cloud workspace cleanly without uploading a previous account's local files or tombstones.
  const adoptCloudWorkspaceCleanly = useCallback(
    (incomingUser: ArenaUser, cloud: CloudWorkspaceData | null, legacyImported?: number) => {
      const nextFiles = cloud && cloud.files.length > 0 ? cloud.files : [blank("cpp", "main", TEMPLATES.cpp)];
      const nextFolders = cloud?.folders ?? [];
      const nextTemplates = cloud?.templates ?? [];
      const nextTrash = cloud?.trash ?? [];
      autoSpawnedStarterIdRef.current = cloud && cloud.files.length > 0 ? null : nextFiles[0]?.id ?? null;
      saveDeletedTombstones([]);
      setFiles(nextFiles);
      setFolders(nextFolders);
      setTemplates(nextTemplates);
      setTrash(nextTrash);
      setOpenTabs(nextFiles[0] ? [nextFiles[0].id] : []);
      setActiveId(nextFiles[0]?.id ?? null);
      latestWorkspaceRef.current = {
        files: nextFiles,
        folders: nextFolders,
        templates: nextTemplates,
        trash: nextTrash,
      };
      cloudVersionRef.current = cloud?.version;
      cloudHydratedForRef.current = incomingUser.id;
      const adoptedFp = workspaceFingerprint(nextFiles, nextFolders, nextTemplates, nextTrash);
      lastSyncedFpRef.current = adoptedFp;
      lastSyncedIndexRef.current = indexSyncedWorkspace({
        files: nextFiles,
        folders: nextFolders,
        templates: nextTemplates,
        trash: nextTrash,
      });
      const keys = storageKeysRef.current;
      writeLastUserId(keys, incomingUser.id);
      writeLastSyncedFp(keys, adoptedFp);
      const doneAt = Date.now();
      lastSyncAtRef.current = doneAt;
      setLastSyncedAt(doneAt);
      setSyncStatus("synced");
      markConnectivityOk();
      if (legacyImported && legacyImported > 0) {
        setNote({
          text: `Imported ${legacyImported} old file${legacyImported === 1 ? "" : "s"} from Arena IDE into "Arena Archive".`,
        });
      }
    },
    [markConnectivityOk, saveDeletedTombstones],
  );

  // Unified pull/merge/push for initial hydration, manual Sync now (Ctrl/⌘+S), periodic poll, focus, and reconnect.
  const syncNow = useCallback(
    async ({
      announce = false,
      skipIfRecentMs = 0,
      initialHydration = false,
    }: { announce?: boolean; skipIfRecentMs?: number; initialHydration?: boolean } = {}): Promise<void> => {
      const token = arenaTokenRef.current;
      if (!token || !arenaUser) return;
      if (pendingAccountSwitchRef.current) return;
      if (syncInFlightRef.current) return;

      const wsPolicy = idePolicyRef.current.features["ide.workspaces"];
      if (!wsPolicy.visible) {
        if (announce) {
          setNote({
            text: ideFeatureMessage(wsPolicy, "Cloud sync is paused — your files stay safely saved in this browser."),
          });
        }
        return;
      }

      const cur = latestWorkspaceRef.current;
      const curFp = workspaceFingerprint(cur.files, cur.folders, cur.templates, cur.trash);
      const isInitial = initialHydration || cloudHydratedForRef.current !== arenaUser.id;
      const hasLocalEdits = !isInitial && lastSyncedFpRef.current !== "" && curFp !== lastSyncedFpRef.current;
      const elapsed = Date.now() - lastSyncAtRef.current;

      if (announce) {
        if (wsPolicy.canWrite && !hasLocalEdits && elapsed < 10_000) {
          setNote({ text: "Already synced." });
          return;
        }
        if (elapsed < 3_000) return;
      } else if (!isInitial && skipIfRecentMs > 0 && elapsed < skipIfRecentMs) {
        return;
      }

      syncInFlightRef.current = true;
      if (announce || isInitial) setSyncStatus("loading");
      try {
        const baseUrl = workspaceEndpointUrl(endpointsRef.current.arenaOrigin);
        const url =
          !isInitial && cloudVersionRef.current !== undefined
            ? `${baseUrl}?sinceVersion=${cloudVersionRef.current}`
            : baseUrl;
        const res = await fetch(url, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (res.status === 403) {
          const errData = (await res.json().catch(() => null)) as { error?: string } | null;
          setSyncStatus("idle");
          if (announce) {
            setNote({ text: errData?.error || "Cloud workspaces are currently disabled — files stay saved locally." });
          }
          return;
        }
        if (res.status === 429) {
          if (announce) setNote({ text: "Synced recently — please wait a few seconds before syncing again." });
          setSyncStatus(hasLocalEdits ? "offline" : "synced");
          return;
        }
        if (!res.ok) {
          setSyncStatus("offline");
          markConnectivityLost();
          if (announce) setNote({ text: "Cloud sync failed — changes are still saved locally." });
          return;
        }
        const data = (await res.json()) as IdeWorkspaceGetResponse;
        if (!data.ok) {
          setSyncStatus("offline");
          markConnectivityLost();
          if (announce) setNote({ text: data.error || "Cloud sync failed — changes are still saved locally." });
          return;
        }

        if (data.unchanged) {
          if (hasLocalEdits && !data.readOnly && idePolicyRef.current.features["ide.workspaces"].canWrite) {
            const ok = await pushCloudWorkspace(token, latestWorkspaceRef.current);
            if (announce && ok) setNote({ text: "Workspace synced with your Arena account." });
          } else {
            const doneAt = Date.now();
            lastSyncAtRef.current = doneAt;
            setLastSyncedAt(doneAt);
            setSyncStatus("synced");
            markConnectivityOk();
            if (announce) {
              setNote({
                text: data.readOnly
                  ? data.policyMessage || "Cloud workspaces are read-only — local edits stay saved in this browser."
                  : "Workspace synced with your Arena account.",
              });
            }
          }
          return;
        }

        const cloud = data.workspace ?? null;
        const keys = storageKeysRef.current;
        const latest = latestWorkspaceRef.current;
        const latestFp = workspaceFingerprint(latest.files, latest.folders, latest.templates, latest.trash);

        // Multi-account switch guard on initial hydration: never mix Account A's edits or tombstones into Account B,
        // even when a sibling tab already updated localStorage `lastUserId` to Account B.
        if (isInitial) {
          const prevHydratedUserId = cloudHydratedForRef.current;
          const prevUserId = prevHydratedUserId ?? readLastUserId(keys);
          const prevSyncedFp =
            prevHydratedUserId && prevHydratedUserId !== arenaUser.id ? lastSyncedFpRef.current : readLastSyncedFp(keys);
          const switchDecision = detectAccountSwitch({
            incomingUserId: arenaUser.id,
            lastUserId: prevUserId,
            localFp: latestFp,
            lastSyncedFp: prevSyncedFp,
            localIsBlank: isDefaultBlankWorkspace(
              latest.files,
              latest.folders,
              latest.templates,
              latest.trash,
              deletedTombstonesRef.current,
            ),
          });
          if (switchDecision === "clean_switch") {
            adoptCloudWorkspaceCleanly(arenaUser, cloud, data.legacyImported);
            if (announce && !(data.legacyImported && data.legacyImported > 0)) {
              setNote({ text: `Switched workspace cleanly to ${arenaUser.handle ? `@${arenaUser.handle}` : arenaUser.name}.` });
            }
            return;
          }
          if (switchDecision === "conflict_prompt") {
            pendingAccountSwitchRef.current = true;
            setAccountSwitchBackupExported(false);
            setPendingAccountSwitch({
              incomingUser: arenaUser,
              cloud,
              token,
              legacyImported: data.legacyImported,
            });
            setSyncStatus("idle");
            return;
          }
        }

        cloudVersionRef.current = cloud?.version;
        cloudHydratedForRef.current = arenaUser.id;

        const latestHasLocalEdits = !isInitial && lastSyncedFpRef.current !== "" && latestFp !== lastSyncedFpRef.current;

        // Clean pull (no local edits since last sync): adopt cloud directly so deletions on another device aren't resurrected.
        if (!isInitial && lastSyncedFpRef.current !== "" && !latestHasLocalEdits && deletedTombstonesRef.current.length === 0 && cloud) {
          const cloudTrash = cloud.trash ?? [];
          const cloudFp = workspaceFingerprint(cloud.files, cloud.folders, cloud.templates, cloudTrash);
          if (cloudFp !== latestFp) {
            setFiles(cloud.files);
            setFolders(cloud.folders);
            setTemplates(cloud.templates);
            setTrash(cloudTrash);
            const validIds = new Set(cloud.files.map((f) => f.id));
            setOpenTabs((prev) => {
              const valid = prev.filter((id) => validIds.has(id));
              return valid.length ? valid : cloud.files[0] ? [cloud.files[0].id] : [];
            });
            setActiveId((prev) => (prev && validIds.has(prev) ? prev : (cloud.files[0]?.id ?? null)));
          }
          lastSyncedFpRef.current = cloudFp;
          lastSyncedIndexRef.current = indexSyncedWorkspace({
            files: cloud.files,
            folders: cloud.folders,
            templates: cloud.templates,
            trash: cloudTrash,
          });
          writeLastUserId(keys, arenaUser.id);
          writeLastSyncedFp(keys, cloudFp);
          const doneAt = Date.now();
          lastSyncAtRef.current = doneAt;
          setLastSyncedAt(doneAt);
          setSyncStatus("synced");
          markConnectivityOk();
          if (data.legacyImported && data.legacyImported > 0) {
            setNote({
              text: `Imported ${data.legacyImported} old file${data.legacyImported === 1 ? "" : "s"} from Arena IDE into "Arena Archive".`,
            });
          } else if (announce) {
            setNote({ text: "Workspace synced with your Arena account." });
          }
          return;
        }

        const merged = mergeWorkspaces(latest, cloud, Date.now(), {
          tombstones: deletedTombstonesRef.current,
          applyLocalDeletions: true,
          autoSpawnedStarterId: autoSpawnedStarterIdRef.current,
        });
        const mergedFp = workspaceFingerprint(merged.files, merged.folders, merged.templates, merged.trash);

        if (mergedFp !== latestFp) {
          setFiles(merged.files);
          setFolders(merged.folders);
          setTemplates(merged.templates);
          setTrash(merged.trash);
          const validIds = new Set(merged.files.map((f) => f.id));
          setOpenTabs((prev) => {
            const valid = prev.filter((id) => validIds.has(id));
            return valid.length ? valid : merged.files[0] ? [merged.files[0].id] : [];
          });
          setActiveId((prev) => (prev && validIds.has(prev) ? prev : (merged.files[0]?.id ?? null)));
        }

        if (data.legacyImported && data.legacyImported > 0) {
          setNote({
            text: `Imported ${data.legacyImported} old file${data.legacyImported === 1 ? "" : "s"} from Arena IDE into "Arena Archive".`,
          });
        } else if (merged.conflictCount > 0) {
          setNote({
            text: `Synced with ${merged.conflictCount} conflict${merged.conflictCount === 1 ? "" : "s"} — older version saved in File History.`,
          });
        }

        let pushOk = true;
        const cloudReadOnly = Boolean(data.readOnly) || !idePolicyRef.current.features["ide.workspaces"].canWrite;
        if (merged.needsUpload && !cloudReadOnly) {
          lastSyncedFpRef.current = "";
          lastSyncedIndexRef.current = null;
          pushOk = await pushCloudWorkspace(token, {
            files: merged.files,
            folders: merged.folders,
            templates: merged.templates,
            trash: merged.trash,
          });
        } else {
          lastSyncedFpRef.current = mergedFp;
          lastSyncedIndexRef.current = indexSyncedWorkspace({
            files: merged.files,
            folders: merged.folders,
            templates: merged.templates,
            trash: merged.trash,
          });
          writeLastUserId(keys, arenaUser.id);
          writeLastSyncedFp(keys, mergedFp);
          if (!cloudReadOnly && deletedTombstonesRef.current.length > 0) {
            saveDeletedTombstones([]);
          }
          const doneAt = Date.now();
          lastSyncAtRef.current = doneAt;
          setLastSyncedAt(doneAt);
          setSyncStatus("synced");
          markConnectivityOk();
        }

        if (announce && cloudReadOnly && !merged.conflictCount) {
          setNote({
            text:
              data.policyMessage ||
              ideFeatureMessage(
                idePolicyRef.current.features["ide.workspaces"],
                "Cloud workspaces are read-only — local edits stay saved in this browser.",
              ),
          });
        } else if (announce && pushOk && !merged.conflictCount && !(data.legacyImported && data.legacyImported > 0)) {
          setNote({ text: "Workspace synced with your Arena account." });
        }
      } catch {
        setSyncStatus("offline");
        markConnectivityLost();
        if (announce) setNote({ text: "Cloud sync offline — changes are still saved locally." });
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [adoptCloudWorkspaceCleanly, arenaUser, pushCloudWorkspace, markConnectivityLost, markConnectivityOk, saveDeletedTombstones],
  );

  const workspaceSyncVisible = idePolicy.features["ide.workspaces"].visible;

  // Pull & merge cloud workspace once per Arena sign-in. Anonymous visitors skip this completely.
  useEffect(() => {
    if (!ready || !arenaUser || !arenaToken || !workspaceSyncVisible) return;
    if (cloudHydratedForRef.current === arenaUser.id) return;
    const timer = setTimeout(() => {
      void syncNow({ initialHydration: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [ready, arenaUser, arenaToken, workspaceSyncVisible, syncNow]);

  // Periodic background sync (every 2 min when visible), plus sync on tab focus.
  // Network reconnect sync is handled by the global online/offline listener below.
  useEffect(() => {
    if (!ready || !arenaUser || !arenaToken) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void syncNow({ skipIfRecentMs: 30_000 });
      }
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncNow({ skipIfRecentMs: 90_000 });
      }
    }, 120_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, arenaUser, arenaToken, syncNow]);

  // Debounced auto-save to Arena cloud whenever files, folders, templates, or trash change while signed in.
  // Defers JSON.stringify fingerprinting until the 1.5s debounce fires so typing stays zero-jank.
  useEffect(() => {
    if (!ready || !arenaUser || !arenaToken) return;
    if (cloudHydratedForRef.current !== arenaUser.id) return;

    const token = arenaToken;
    const timer = setTimeout(() => {
      if (syncInFlightRef.current) return;
      void pushCloudWorkspace(token, latestWorkspaceRef.current);
    }, 1500);

    const flush = () => {
      clearTimeout(timer);
      if (!syncInFlightRef.current) {
        void pushCloudWorkspace(token, latestWorkspaceRef.current, true);
      }
    };
    const warnUnload = (e: BeforeUnloadEvent) => {
      if (!idePolicyRef.current.features["ide.workspaces"].canWrite) return;
      const latest = latestWorkspaceRef.current;
      const latestFp = workspaceFingerprint(latest.files, latest.folders, latest.templates, latest.trash);
      if (latestFp !== lastSyncedFpRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", warnUnload);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", warnUnload);
    };
  }, [ready, arenaUser, arenaToken, files, folders, templates, trash, pushCloudWorkspace]);

  const file = useMemo(() => (activeId ? files.find((f) => f.id === activeId) ?? null : null), [files, activeId]);
  useEffect(() => {
    activeFileRef.current = file;
  }, [file]);

  const openTabFiles = useMemo(
    () => openTabs.map((id) => files.find((f) => f.id === id)).filter((f): f is IdeFile => Boolean(f)),
    [openTabs, files],
  );

  const enqueueContestEvent = useCallback((type: ContestEventPayload["type"], meta?: ContestEventPayload["meta"]) => {
    if (!activeContestRef.current || !(icpcTokenRef.current || arenaTokenRef.current)) return;
    eventQueueRef.current.push({ type, at: new Date().toISOString(), ...(meta ? { meta } : {}) });
    if (eventQueueRef.current.length > 100) eventQueueRef.current.splice(0, eventQueueRef.current.length - 100);
  }, []);

  const enqueueContestSnapshot = useCallback(
    (reason: ContestSnapshotPayload["reason"], overrideFile?: IdeFile | null) => {
      if (!activeContestRef.current || !(icpcTokenRef.current || arenaTokenRef.current)) return;
      const target = overrideFile ?? activeFileRef.current;
      if (!target) return;
      const trimmed = target.code.slice(0, 32_768);
      if (!trimmed.trim()) return;
      const slug = icpcSlugRef.current;
      const rootPrefix = slug ? `${icpcContestRootFolder(slug)}/` : "";
      const relFolder =
        target.folder && rootPrefix && target.folder.startsWith(rootPrefix)
          ? target.folder.slice(rootPrefix.length)
          : target.folder;
      const snapshotName = (relFolder ? `${relFolder}/${target.name}` : target.name || "main.cpp").slice(0, 80);
      const fileKey = `${target.id}:${snapshotName}`;
      const hash = hashClipboardText(trimmed);
      if (lastSnapshotHashRef.current.get(fileKey) === hash && (reason === "periodic" || reason === "run")) return;
      lastSnapshotHashRef.current.set(fileKey, hash);
      snapshotQueueRef.current.push({
        fileName: snapshotName,
        language: target.language,
        code: trimmed,
        reason,
        at: new Date().toISOString(),
      });
      if (snapshotQueueRef.current.length > 5) {
        snapshotQueueRef.current.splice(0, snapshotQueueRef.current.length - 5);
      }
    },
    [],
  );

  const flushContestEvents = useCallback(async (keepalive = false) => {
    const session = activeContestRef.current;
    const token = arenaTokenRef.current || icpcTokenRef.current;
    if (!session || !token) return;
    if (!eventQueueRef.current.length && !snapshotQueueRef.current.length) return;
    if (!keepalive && typeof navigator !== "undefined" && navigator.onLine === false) return;
    const batch = eventQueueRef.current.splice(0, 50);
    const snapBatch = snapshotQueueRef.current.splice(0, 5);
    if (!batch.length && !snapBatch.length) return;
    try {
      const res = await fetch(`${endpointsRef.current.arenaOrigin}/api/ide/contest/events`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({
          sessionId: session.id,
          clientInstanceId: clientInstanceRef.current || "default",
          events: batch,
          ...(snapBatch.length ? { snapshots: snapBatch } : {}),
        } satisfies ContestEventsBatchRequest),
        keepalive,
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as ContestEventsBatchResponse | null;
        if (data && data.active === false) {
          setActiveContest(null);
          setNote({ text: `Contest Mode "${session.title}" has ended.` });
        }
      }
    } catch {
      // Put back a small batch if offline so it flushes next tick.
      if (!keepalive) {
        if (batch.length) eventQueueRef.current.unshift(...batch.slice(0, 20));
        if (snapBatch.length) snapshotQueueRef.current.unshift(...snapBatch.slice(0, 2));
      }
    }
  }, []);

  const notifyArenaSignIn = useCallback((poll: ContestPollResult | null) => {
    const isAuthed = poll ? (typeof poll.authenticated === "boolean" ? poll.authenticated : Boolean(poll.user)) : false;
    if (!poll || !isAuthed) {
      setNote({ text: "Could not complete Arena sign-in. Please try again." });
    } else if (!poll.activeSession && poll.user) {
      setNote({ text: `Signed in to Arena as ${poll.user.handle ? `@${poll.user.handle}` : poll.user.name}.` });
    }
  }, []);

  const refreshPublicIdePolicy = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const target = endpointsRef.current.target;
    const res = await fetchIdePolicySnapshot(endpointsRef.current.arenaOrigin, {
      etag: policyEtagRef.current,
      minVersion: policyVersionRef.current,
    });
    if (res.status === "updated") {
      policyEtagRef.current = res.entry.etag;
      policyVersionRef.current = res.entry.version;
      writeCachedIdePolicy(target, res.entry);
      const nextPublic = evaluateIdePublicSnapshot(res.entry.snapshot, {
        version: res.entry.version,
        source: "snapshot",
        signedIn: Boolean(arenaTokenRef.current),
      });
      // Only overwrite user-evaluated overlay if no signed-in overlay is active (pollContestMode keeps user overlay fresh)
      if (idePolicyRef.current.source !== "user") {
        updateIdePolicy(nextPublic);
      }
    }
  }, [updateIdePolicy]);

  const pollContestMode = useCallback(
    async (tokenOverride?: string | null, codeOverride?: string | null): Promise<ContestPollResult | null> => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
      const seq = ++pollSeqRef.current;
      const initialTok = tokenOverride !== undefined ? tokenOverride : (arenaTokenRef.current || icpcTokenRef.current);
      const code = codeOverride !== undefined ? codeOverride : pendingJoinCodeRef.current;

      const run = async (tok: string | null): Promise<ContestPollResult | null> => {
        const isIcpcLabToken = Boolean(icpcTokenRef.current && tok === icpcTokenRef.current && tok !== arenaTokenRef.current);
        try {
          const url = new URL(`${endpointsRef.current.arenaOrigin}/api/ide/contest/active`);
          if (code) url.searchParams.set("code", code);
          const res = await fetch(url.toString(), {
            headers: tok ? { authorization: `Bearer ${tok}` } : {},
            cache: "no-store",
          });
          if (!res.ok || seq !== pollSeqRef.current) return null;
          markConnectivityOk();
          const data = (await res.json()) as ContestPollResult;
          if (!data.ok || seq !== pollSeqRef.current) return null;
          const isAuthed = typeof data.authenticated === "boolean" ? data.authenticated : Boolean(data.user);
          if (data.idePolicy) {
            updateIdePolicy(mergeUserIdePolicy(idePolicyRef.current, data.idePolicy, { authenticated: isAuthed }));
          }
          if (tok && !isAuthed) {
            if (!isIcpcLabToken) {
              const keys = storageKeysRef.current;
              try {
                localStorage.removeItem(keys.arenaToken);
              } catch {}
              writeArenaAuthMeta(keys, null);
              arenaTokenRef.current = null;
              arenaAuthMetaRef.current = null;
              arenaUserIdRef.current = null;
              setArenaToken(null);
              setArenaUser(null);
              resetCloudState();
              if (!data.idePolicy) {
                updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), false));
              }
              if (icpcTokenRef.current) {
                return run(icpcTokenRef.current);
              }
            }
            activeContestRef.current = null;
            joinedSessionRef.current = null;
            setActiveContest(null);
            setGlobalContestOpen(Boolean(data.globalContestOpen));
            return data;
          }
          if (!isIcpcLabToken) {
            const nextUser = data.user;
            setArenaUser((prev) =>
              prev &&
              nextUser &&
              prev.id === nextUser.id &&
              prev.handle === nextUser.handle &&
              prev.name === nextUser.name
                ? prev
                : nextUser,
            );
          }
          setGlobalContestOpen(Boolean(data.globalContestOpen));
          setActiveContest((prev) => {
            const next = data.activeSession;
            if (!prev && !next) return prev;
            if (prev && next && prev.id === next.id && prev.endsAt === next.endsAt) return prev;
            return next;
          });
          if (data.activeSession && joinedSessionRef.current !== data.activeSession.id) {
            joinedSessionRef.current = data.activeSession.id;
            activeContestRef.current = data.activeSession;
            if (!isIcpcLabToken) arenaTokenRef.current = tok ?? null;
            enqueueContestEvent("session_join", { reason: code ? `code:${code}` : `scope:${data.activeSession.scope}` });
            void flushContestEvents();
            setNote({ text: `Contest Mode active: "${data.activeSession.title}". File uploads are locked.` });
          }
          if (code) pendingJoinCodeRef.current = null;
          return data;
        } catch {
          return null;
        }
      };

      return run(initialTok ?? null);
    },
    [enqueueContestEvent, flushContestEvents, markConnectivityOk, resetCloudState, updateIdePolicy],
  );

  const probeArenaSession = useCallback(
    async (
      trigger: "mount" | "focus" | "interval",
      opts?: { skipContestPoll?: boolean },
    ): Promise<{ token: string | null; user: ArenaUser | null; changed: boolean }> => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return { token: arenaTokenRef.current, user: null, changed: false };
      }
      if (sessionProbeInFlightRef.current) {
        return { token: arenaTokenRef.current, user: null, changed: false };
      }
      const keys = storageKeysRef.current;
      const curToken = arenaTokenRef.current;
      const curMeta = arenaAuthMetaRef.current ?? readArenaAuthMeta(keys);
      arenaAuthMetaRef.current = curMeta;
      const now = Date.now();
      const sharedLastProbe = Math.max(lastSessionProbeAtRef.current, readSharedLastProbeAt(keys));
      const shouldProbe = shouldAutoProbeArenaSession({
        hasToken: Boolean(curToken),
        meta: curMeta,
        paused: isAutoSignInPaused(keys),
        hasStandaloneIcpc: Boolean(icpcTokenRef.current),
        now,
        lastProbeAt: sharedLastProbe,
        trigger,
      });
      if (!shouldProbe) {
        return { token: curToken, user: null, changed: false };
      }

      sessionProbeInFlightRef.current = true;
      lastSessionProbeAtRef.current = now;
      writeSharedLastProbeAt(keys, now);
      try {
        const probe = await requestArenaIdeSession(endpointsRef.current.arenaOrigin);
        if (!probe.ok) {
          return { token: arenaTokenRef.current, user: null, changed: false };
        }
        // Re-check live pause / ICPC / auth-method state after await to prevent async races.
        if (isAutoSignInPaused(keys) || icpcTokenRef.current) {
          return { token: arenaTokenRef.current, user: null, changed: false };
        }
        const liveToken = arenaTokenRef.current;
        const liveMeta = arenaAuthMetaRef.current ?? readArenaAuthMeta(keys);
        const liveUserId = arenaUserIdRef.current;

        if (probe.authenticated) {
          // Check multi-account conflict BEFORE writing the incoming user's token to localStorage
          // or starting Contest Mode polling, so Account A's unsynced code can never leak into Account B.
          const prevUserId = cloudHydratedForRef.current ?? readLastUserId(keys);
          if (prevUserId && prevUserId !== probe.user.id) {
            const latest = latestWorkspaceRef.current;
            const latestFp = workspaceFingerprint(latest.files, latest.folders, latest.templates, latest.trash);
            const prevSyncedFp =
              cloudHydratedForRef.current && cloudHydratedForRef.current !== probe.user.id
                ? lastSyncedFpRef.current
                : readLastSyncedFp(keys);
            const decision = detectAccountSwitch({
              incomingUserId: probe.user.id,
              lastUserId: prevUserId,
              localFp: latestFp,
              lastSyncedFp: prevSyncedFp,
              localIsBlank: isDefaultBlankWorkspace(
                latest.files,
                latest.folders,
                latest.templates,
                latest.trash,
                deletedTombstonesRef.current,
              ),
            });
            if (decision === "conflict_prompt") {
              pendingAccountSwitchRef.current = true;
              setAccountSwitchBackupExported(false);
              setPendingAccountSwitch({
                incomingUser: probe.user,
                cloud: null,
                token: probe.token,
                expiresAtMs: probe.expiresAtMs,
                deferredCloudFetch: true,
              });
              return { token: liveToken, user: null, changed: false };
            }
          }

          const { accountSwitched, tokenOwnerUnknown, identityChanged, needsTokenWrite } =
            resolveArenaProbeTokenDecision({
              liveToken,
              liveUserId,
              lastUserId: readLastUserId(keys),
              probeUserId: probe.user.id,
              liveMeta,
              now: Date.now(),
            });
          const nextToken = needsTokenWrite ? probe.token : liveToken!;
          if (identityChanged) {
            cloudHydratedForRef.current = null;
          }
          // Upgrade public/default policy baseline to signedIn: true (and clear any stale previous-user
          // overlay on account switch / unknown token owner) BEFORE setting arenaUser so `ide.workspaces`
          // never flashes a false "CLOUD PAUSED" banner or leaks Account A's per-user caps while
          // `/api/ide/contest/active` is in flight.
          if (accountSwitched || tokenOwnerUnknown || idePolicyRef.current.source !== "user") {
            updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), true));
          }
          if (needsTokenWrite) {
            try {
              localStorage.setItem(keys.arenaToken, nextToken);
            } catch {}
            const nextMeta: ArenaAuthMeta = { method: "cookie", expiresAt: probe.expiresAtMs };
            writeArenaAuthMeta(keys, nextMeta);
            setAutoSignInPaused(keys, false);
            arenaAuthMetaRef.current = nextMeta;
            arenaTokenRef.current = nextToken;
            setArenaToken(nextToken);
          }
          arenaUserIdRef.current = probe.user.id;
          setArenaUser((prev) =>
            prev &&
            prev.id === probe.user.id &&
            prev.handle === probe.user.handle &&
            prev.name === probe.user.name
              ? prev
              : probe.user,
          );
          setAuthResolved(true);
          if ((identityChanged && !opts?.skipContestPoll) || accountSwitched || tokenOwnerUnknown) {
            void pollContestMode(nextToken);
          }
          return { token: nextToken, user: probe.user, changed: identityChanged };
        }

        // Arena reports no active session cookie:
        // - If we signed in via cookie, reflect Arena logout automatically.
        // - If we signed in via explicit redirect (`#arena-auth=`), keep the redirect token
        //   (verified by `pollContestMode`) so strict cookie-blocking browsers stay signed in.
        if (liveToken && liveMeta?.method === "cookie") {
          applySignedOutState({ pauseAutoSignIn: false });
          return { token: null, user: null, changed: true };
        }
        return { token: arenaTokenRef.current, user: null, changed: false };
      } finally {
        sessionProbeInFlightRef.current = false;
      }
    },
    [applySignedOutState, pollContestMode, updateIdePolicy],
  );

  // Allow Escape to dismiss the account-switch modal safely (Stay disconnected) even if focus leaves the dialog.
  useEffect(() => {
    if (!pendingAccountSwitch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        applySignedOutState({ pauseAutoSignIn: true });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingAccountSwitch, applySignedOutState]);

  // Initial mount: resolve Arena target, load workspace/templates, Arena auth token, silent auto sign-in, check Contest Mode FIRST, then optional share link.
  useEffect(() => {
    let authFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const markAuthResolved = () => {
      if (authFallbackTimer) {
        clearTimeout(authFallbackTimer);
        authFallbackTimer = null;
      }
      setAuthResolved(true);
    };

    const t = setTimeout(async () => {
      tabIdRef.current = `tab-${randomId()}`;
      clientInstanceRef.current = getOrCreateClientInstanceId();

      const initialSearch = window.location.search;
      const initialHash = window.location.hash;
      const initialTarget = resolveInitialArenaTarget(initialSearch, initialHash, readSessionArenaTarget());
      writeSessionArenaTarget(initialTarget);
      const keys = storageKeysForTarget(initialTarget);
      const endpoints = resolveArenaEndpoints(initialTarget, DEFAULT_RUN_URL);
      endpointsRef.current = endpoints;
      storageKeysRef.current = keys;
      setArenaTarget(initialTarget);

      const saved = loadWorkspace(keys);
      const savedTemplates = parseStoredTemplates(localStorage.getItem(keys.templates));
      const list = saved?.files ?? [blank("cpp", "main", defaultStarterFor(savedTemplates, "cpp"))];
      const savedFolders = saved?.folders ?? [];
      const tabs = saved?.openTabs ?? [list[0].id];
      const active = saved?.active ?? tabs[0] ?? null;

      try {
        deletedTombstonesRef.current = parseStoredTombstones(localStorage.getItem(keys.deletedTombstones));
      } catch {
        deletedTombstonesRef.current = [];
      }

      let token: string | null = null;
      let joinCode: string | null = null;
      try {
        token = localStorage.getItem(keys.arenaToken);
      } catch {}
      let authMeta = readArenaAuthMeta(keys);
      sessionTrackerRef.current = createIdeSessionTracker();
      if (active) sessionTrackerRef.current.recordFileOpened(active);

      const cleanSearch = stripArenaSearchParam(initialSearch);
      const authHash = parseArenaAuthHash(initialHash);
      const problemHash = parseIdeProblemHashParams(initialHash);
      const hashOnlyArenaParam = !authHash && !problemHash && parseArenaTargetParam("", initialHash) !== null;
      const icpcHash = parseIcpcHash(initialHash);
      let icpcCreds = loadSavedIcpcSession();
      if (icpcHash) {
        icpcCreds = icpcHash;
        saveIcpcSession(icpcHash);
      }
      if (authHash) {
        token = authHash.token;
        joinCode = authHash.joinCode ?? null;
        authMeta = { method: "redirect", expiresAt: Date.now() + ARENA_REDIRECT_TOKEN_TTL_MS };
        try {
          localStorage.setItem(keys.arenaToken, token);
        } catch {}
        writeArenaAuthMeta(keys, authMeta);
        setAutoSignInPaused(keys, false);
      }
      if (authHash || icpcHash || hashOnlyArenaParam || problemHash) {
        history.replaceState(null, "", window.location.pathname + cleanSearch);
      } else if (cleanSearch !== initialSearch) {
        history.replaceState(null, "", window.location.pathname + cleanSearch + initialHash);
      }

      // Hydrate cached/default IDE policy with the visitor's initial auth state so offline boot,
      // cached restrictions, and signed-in cloud workspaces work with 0ms delay and zero banner flash.
      const cachedPolicy = readCachedIdePolicy(initialTarget);
      if (cachedPolicy) {
        policyEtagRef.current = cachedPolicy.etag;
        policyVersionRef.current = cachedPolicy.version;
      }
      updateIdePolicy(baselineIdePolicyForAuth(cachedPolicy, Boolean(token)));

      const willCheckAuth =
        Boolean(token) ||
        (!authHash &&
          (typeof navigator === "undefined" || navigator.onLine !== false) &&
          shouldAutoProbeArenaSession({
            hasToken: false,
            meta: authMeta,
            paused: isAutoSignInPaused(keys),
            hasStandaloneIcpc: Boolean(icpcCreds),
            trigger: "mount",
          }));
      if (!willCheckAuth) {
        markAuthResolved();
      } else {
        authFallbackTimer = setTimeout(markAuthResolved, 1500);
      }

      setFiles(list);
      setFolders(savedFolders);
      setOpenTabs(tabs);
      setTrash(loadTrash(keys));
      setTemplates(savedTemplates);
      setActiveId(active);
      setArenaToken(token);
      setIcpcSession(icpcCreds);
      arenaTokenRef.current = token;
      arenaAuthMetaRef.current = authMeta;
      icpcTokenRef.current = icpcCreds?.token ?? null;
      setReturnOrigin(window.location.origin);
      if (joinCode) pendingJoinCodeRef.current = joinCode;

      try {
        const w = Number(localStorage.getItem(PANEL));
        if (w) setPanel(clampPanel(w));
        const ih = Number(localStorage.getItem(IO_HEIGHT));
        if (ih) setIoHeight(clampIoHeight(ih));
        const savedNormalDock = localStorage.getItem(IO_DOCK);
        const normalDock: IoDock = savedNormalDock === "bottom" || savedNormalDock === "right" ? savedNormalDock : "right";
        const eo = localStorage.getItem(EXPLORER_OPEN);
        const normalExplorerOpen = eo !== "0";
        preContestIoDockRef.current = normalDock;
        preContestExplorerRef.current = normalExplorerOpen;
        if (icpcCreds) {
          prevSeriousContestRef.current = true;
          const savedContestDock = localStorage.getItem(CONTEST_IO_DOCK);
          setIoDock(savedContestDock === "right" || savedContestDock === "bottom" ? savedContestDock : "bottom");
          setShowExplorer(false);
        } else {
          setIoDock(normalDock);
          if (!normalExplorerOpen) setShowExplorer(false);
        }
        const ew = Number(localStorage.getItem(EXPLORER_WIDTH));
        if (ew) setExplorerWidth(clampExplorer(ew));
        const fs = Number(localStorage.getItem(PRESENT_SIZE));
        if (fs) setPresentSize(clampFont(fs));
        if (localStorage.getItem(AUTO_TIMER_KEY) === "1") setAutoTimer(true);
      } catch {}
      setSamplesByFile(loadSamples());
      setReady(true);

      // Refresh public IDE policy snapshot in background (ETag 304) alongside silent session check.
      void refreshPublicIdePolicy();

      // Silently bootstrap/refresh Arena session via same-site cookie before Contest Mode check
      // (skipped on explicit #arena-auth= launch, Disconnect pause, or standalone ICPC lab-PC session).
      if (!authHash) {
        if (token && !shouldRefreshArenaToken(authMeta, true)) {
          // Existing token is fresh: verify/refresh cookie session in background without adding mount RTT
          // or competing with the mount pollContestMode call right below.
          void probeArenaSession("mount", { skipContestPoll: true });
        } else {
          const probed = await probeArenaSession("mount", { skipContestPoll: true });
          token = probed.token;
          if (!token) {
            markAuthResolved();
          }
        }
      }

      // Check Contest Mode BEFORE importing any #share hash or Arena practice problem context.
      const poll = await pollContestMode(token || icpcCreds?.token, joinCode);
      markAuthResolved();
      const inContestLock = Boolean(poll?.activeSession || poll?.globalContestOpen || icpcCreds);
      let openedShare = false;
      if (authHash) {
        notifyArenaSignIn(poll);
      }
      if (problemHash && !inContestLock) {
        applyProblemContextToWorkspace(problemHash, parseIdeProblemSamples(initialHash), savedTemplates);
      } else if (!authHash && initialHash && !icpcHash && !problemHash) {
        const shared = await decodeShare(initialHash);
        if (shared) {
          history.replaceState(null, "", window.location.pathname + cleanSearch);
          const shareLinksGate = idePolicyRef.current.features["ide.share_links"];
          if (inContestLock) {
            enqueueContestEvent("share_import", { reason: "hash-on-load", fileName: shared.name });
            void flushContestEvents();
            setNote({ text: "Importing shared links is blocked during Contest Mode." });
          } else if (!shareLinksGate.visible) {
            setNote({
              text: ideFeatureMessage(shareLinksGate, "URL share links are currently paused by admins."),
            });
          } else {
            const f: IdeFile = { id: newId(), name: shared.name, language: shared.language, code: shared.code, input: shared.input, expected: "" };
            setFiles((prev) => {
              const next = [...prev, f].slice(-MAX_FILES);
              latestWorkspaceRef.current = { ...latestWorkspaceRef.current, files: next };
              return next;
            });
            setOpenTabs((prevTabs) => [...prevTabs.filter((id) => id !== f.id), f.id]);
            setActiveId(f.id);
            activeIdRef.current = f.id;
            openedShare = true;
            sessionTrackerRef.current?.recordFileOpened(f.id);
            captureIdeEvent("ide_share_opened", {
              language: shared.language,
              has_input: Boolean(shared.input?.trim()),
            });
            setNote({ text: `Opened the shared file "${shared.name}". It's saved in this browser now.` });
          }
        }
      }

      if (!sessionStartedSentRef.current) {
        sessionStartedSentRef.current = true;
        const ideMode: IdeMode = icpcCreds
          ? "icpc_cockpit"
          : poll?.activeSession || joinCode
            ? "contest_mode"
            : "solo";
        const liveFiles = latestWorkspaceRef.current.files.length > 0 ? latestWorkspaceRef.current.files : list;
        const liveActiveId = activeIdRef.current ?? active;
        const hasReturningCode =
          liveFiles.length > 1 ||
          Boolean(liveFiles[0]?.code && liveFiles[0].code !== defaultStarterFor(savedTemplates, liveFiles[0].language));
        const entrySource: IdeEntrySource = icpcCreds
          ? "icpc_cockpit"
          : poll?.activeSession || joinCode
            ? "contest_mode"
            : problemHash && !inContestLock
              ? problemHash.source === "codeforces"
                ? "from_extension"
                : "from_arena"
              : openedShare
                ? "share_hash"
                : hasReturningCode
                  ? "returning_local"
                  : "blank";
        entrySourceRef.current = entrySource;
        const activeFileObj = liveFiles.find((f) => f.id === liveActiveId) ?? liveFiles[0];
        const cachedCpp = await isOfflineCppCached().catch(() => false);
        captureIdeEvent("ide_session_started", {
          entry_source: entrySource,
          ide_mode: ideMode,
          signed_in: Boolean(token),
          has_cloud_sync: Boolean(token && idePolicyRef.current.features["ide.workspaces"].canWrite),
          cached_offline_cpp: cachedCpp,
          file_count_bucket: fileCountBucket(liveFiles.length),
          default_language: activeFileObj?.language ?? "cpp",
          ...(problemHash && !inContestLock ? { problem_source: problemHash.source } : {}),
        });
      }
    }, 0);
    return () => {
      clearTimeout(t);
      if (authFallbackTimer) clearTimeout(authFallbackTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track active visibility and emit `ide_session_summary` strictly on pagehide or true unmount.
  useEffect(() => {
    const emitIdeSessionSummary = () => {
      if (sessionSummarySentRef.current) return;
      const tracker = sessionTrackerRef.current;
      if (!tracker) return;
      const summary = tracker.getSummary();
      if (summary.total_duration_sec < 10 && summary.runs_count === 0) return;
      sessionSummarySentRef.current = true;
      const ctx = problemContextRef.current;
      const pKey = analyticsProblemKey(ctx);
      captureIdeEvent("ide_session_summary", {
        ...summary,
        ide_mode: getIdeMode(),
        entry_source: entrySourceRef.current,
        ...(pKey ? { problem_key: pKey } : {}),
        ...(ctx ? { problem_source: ctx.source } : {}),
      });
    };
    const onTelemetryVisibility = () => {
      sessionTrackerRef.current?.setVisible(document.visibilityState === "visible");
    };
    const onTelemetryPageHide = () => {
      emitIdeSessionSummary();
    };
    window.addEventListener("pagehide", onTelemetryPageHide);
    document.addEventListener("visibilitychange", onTelemetryVisibility);
    return () => {
      emitIdeSessionSummary();
      window.removeEventListener("pagehide", onTelemetryPageHide);
      document.removeEventListener("visibilitychange", onTelemetryVisibility);
    };
  }, [getIdeMode]);

  // Poll Arena every 30s when visible for active Contest Mode sessions & IDE policy updates; flush queued telemetry every 15s;
  // silently refresh cookie-backed tokens before expiry, detect Arena logout on tab focus, and sync auth across IDE tabs.
  useEffect(() => {
    if (!ready) return;
    const pollId = setInterval(() => {
      if (!document.hidden) {
        void pollContestMode().then((res) => {
          if (!res) void refreshPublicIdePolicy();
        });
      }
    }, 30_000);
    const sessionRefreshId = setInterval(() => {
      if (!document.hidden) {
        void probeArenaSession("interval");
      }
    }, 5 * 60_000);
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void probeArenaSession("focus");
      }
    };
    const onStorageSync = (e: StorageEvent) => {
      const keys = storageKeysRef.current;
      const kind = classifyAuthStorageEvent(e.key, keys);
      if (!kind) return;
      if (kind === "meta") {
        arenaAuthMetaRef.current = readArenaAuthMeta(keys);
        return;
      }
      if (kind === "paused") {
        if (isAutoSignInPaused(keys) && arenaTokenRef.current) {
          applySignedOutState({ pauseAutoSignIn: false });
        }
        return;
      }
      // Token added, refreshed, or removed in another tab.
      let nextToken: string | null = null;
      try {
        nextToken = localStorage.getItem(keys.arenaToken);
      } catch {}
      arenaAuthMetaRef.current = readArenaAuthMeta(keys);
      if (!nextToken) {
        if (arenaTokenRef.current) applySignedOutState({ pauseAutoSignIn: false });
      } else if (nextToken !== arenaTokenRef.current) {
        // Never attach a personal Arena account via cross-tab storage while a standalone ICPC lab session is active.
        if (icpcTokenRef.current && !arenaTokenRef.current) return;
        // Disarm autosave immediately so Account A's unsynced workspace can never push under Account B's token
        // while pollContestMode resolves who owns `nextToken`.
        cloudHydratedForRef.current = null;
        arenaUserIdRef.current = null;
        arenaTokenRef.current = nextToken;
        updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), true));
        setArenaToken(nextToken);
        void pollContestMode(nextToken);
      }
    };
    const flushId = setInterval(() => void flushContestEvents(), 15_000);
    const onPageHide = () => {
      void flushContestEvents(true);
    };
    const onAuthHashChange = () => {
      const hashTarget = parseArenaTargetParam("", window.location.hash);
      if (hashTarget && hashTarget !== endpointsRef.current.target) {
        writeSessionArenaTarget(hashTarget);
        window.location.reload();
        return;
      }
      const authHash = parseArenaAuthHash(window.location.hash);
      const icpcHash = parseIcpcHash(window.location.hash);
      const problemHash = parseIdeProblemHashParams(window.location.hash);
      if (!authHash && !icpcHash && !problemHash) {
        if (hashTarget) {
          history.replaceState(null, "", window.location.pathname + stripArenaSearchParam(window.location.search));
        }
        return;
      }
      if (icpcHash) {
        saveIcpcSession(icpcHash);
        setIcpcSession(icpcHash);
        icpcTokenRef.current = icpcHash.token;
        problemContextRef.current = null;
        setProblemContext(null);
      }
      if (authHash) {
        const keys = storageKeysRef.current;
        const nextMeta: ArenaAuthMeta = { method: "redirect", expiresAt: Date.now() + ARENA_REDIRECT_TOKEN_TTL_MS };
        try {
          localStorage.setItem(keys.arenaToken, authHash.token);
        } catch {}
        writeArenaAuthMeta(keys, nextMeta);
        setAutoSignInPaused(keys, false);
        arenaAuthMetaRef.current = nextMeta;
        if (authHash.token !== arenaTokenRef.current) {
          cloudHydratedForRef.current = null;
          arenaUserIdRef.current = null;
        }
        updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), true));
        setArenaToken(authHash.token);
        arenaTokenRef.current = authHash.token;
        if (authHash.joinCode) pendingJoinCodeRef.current = authHash.joinCode;
        void pollContestMode(authHash.token, authHash.joinCode ?? null).then(notifyArenaSignIn);
      } else if (icpcHash) {
        void pollContestMode(icpcHash.token, null);
      }
      if (problemHash && !icpcHash && !icpcTokenRef.current && !activeContestRef.current) {
        const prevCtx = problemContextRef.current;
        if (prevCtx && (prevCtx.key !== problemHash.key || prevCtx.source !== problemHash.source)) {
          const tracker = sessionTrackerRef.current;
          captureIdeEvent("ide_problem_switched", {
            from_source: prevCtx.source,
            to_source: problemHash.source,
            had_runs: (tracker?.getRunCount() ?? 0) > 0,
            ...(tracker?.getLastOutcome() ? { last_outcome: tracker.getLastOutcome()! } : {}),
          });
        }
        applyProblemContextToWorkspace(problemHash, parseIdeProblemSamples(window.location.hash));
      }
      history.replaceState(null, "", window.location.pathname + stripArenaSearchParam(window.location.search));
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("hashchange", onAuthHashChange);
    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("storage", onStorageSync);
    return () => {
      clearInterval(pollId);
      clearInterval(sessionRefreshId);
      clearInterval(flushId);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("hashchange", onAuthHashChange);
      window.removeEventListener("focus", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("storage", onStorageSync);
    };
  }, [ready, applySignedOutState, applyProblemContextToWorkspace, pollContestMode, probeArenaSession, flushContestEvents, notifyArenaSignIn, refreshPublicIdePolicy, updateIdePolicy]);

  // Anti-cheat listeners while Contest Mode is active: tab switches, window blur/focus, DevTools shortcuts.
  useEffect(() => {
    if (!activeContest) return;

    const markAway = () => {
      if (awayStartedAtRef.current === null) awayStartedAtRef.current = Date.now();
    };
    const markReturn = (kind: "tab_switch" | "window_blur") => {
      if (awayStartedAtRef.current === null) return;
      const now = Date.now();
      const awayMs = Math.max(0, now - awayStartedAtRef.current);
      awayStartedAtRef.current = null;
      lastReturnAtRef.current = now;
      enqueueContestEvent(kind, { awayMs, fileName: file?.name });
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        markAway();
      } else {
        markReturn("tab_switch");
      }
    };
    const onBlur = () => markAway();
    const onFocus = () => markReturn("window_blur");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F12" || ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "I" || e.key === "J" || e.key === "C"))) {
        enqueueContestEvent("devtools_open", { reason: e.key, fileName: file?.name });
      }
    };

    const onHashChange = () => {
      if (window.location.hash && !parseArenaAuthHash(window.location.hash) && !parseArenaTargetParam("", window.location.hash)) {
        enqueueContestEvent("share_import", { reason: "hash-during-contest", fileName: file?.name });
        void flushContestEvents();
        history.replaceState(null, "", window.location.pathname);
        setNote({ text: "Importing shared links is blocked during Contest Mode." });
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [activeContest, enqueueContestEvent, flushContestEvents, file?.name]);

  // Global online/offline resilience for EVERY PXL IDE user (signed in or anonymous, inside or outside contests).
  useEffect(() => {
    if (!ready) return;
    const initTimer = setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setNetOffline(true);
      }
    }, 0);

    const onOffline = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setNetOffline(true);
      setReconnecting(false);
    };

    const onOnline = () => {
      resetRunnerFailover();
      setNetOffline(false);
      setReconnecting(true);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        setReconnecting(false);
      }, 5_000);

      const tasks: Promise<unknown>[] = [];
      if (arenaUser && arenaToken) {
        tasks.push(syncNow({ skipIfRecentMs: 0 }));
      }
      tasks.push(flushContestEvents());
      tasks.push(pollContestMode());
      void Promise.allSettled(tasks).then(() => {
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          if (reconnectTimerRef.current) {
            clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          setReconnecting(false);
        }
      });
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      clearTimeout(initTimer);
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [ready, arenaUser, arenaToken, syncNow, flushContestEvents, pollContestMode]);

  // Capture periodic code snapshots (every 105s ± 15s jitter if changed) and a final snapshot on pagehide during Contest Mode.
  useEffect(() => {
    if (!activeContest) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const scheduleNext = () => {
      if (cancelled) return;
      const delayMs = 105_000 + Math.round((Math.random() * 2 - 1) * 15_000);
      timerId = setTimeout(() => {
        if (cancelled) return;
        if (document.visibilityState !== "hidden") {
          enqueueContestSnapshot("periodic");
          void flushContestEvents();
        }
        scheduleNext();
      }, delayMs);
    };

    const onPageHide = () => {
      enqueueContestSnapshot("final");
      void flushContestEvents(true);
    };

    scheduleNext();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      cancelled = true;
      if (timerId !== undefined) clearTimeout(timerId);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [activeContest, enqueueContestSnapshot, flushContestEvents]);

  // Sync modified ICPC contest files to Arena (periodic + on hide/exit) without starving during typing
  // and without ever uploading private personal files outside the contest folder.
  useEffect(() => {
    if (!ready || !icpcSession) return;
    const slug = icpcSession.slug;
    const token = icpcSession.token;
    const rootFolder = icpcContestRootFolder(slug);
    const rootPrefix = `${rootFolder}/`;
    let cancelled = false;

    const encoder = new TextEncoder();

    const collectDirtyFiles = () => {
      const hasPersonalWorkspace = Boolean(arenaTokenRef.current);
      const activeIdNow = activeFileRef.current?.id ?? null;
      const dirty: Array<{ filePath: string; language: string; code: string; hash: string; isActive: boolean }> = [];
      for (const f of latestWorkspaceRef.current.files) {
        const inContestFolder = f.folder === rootFolder || Boolean(f.folder?.startsWith(rootPrefix));
        // Never upload personal non-contest files; allow root scratch files only on standalone lab-PC sessions.
        if (!inContestFolder && (hasPersonalWorkspace || Boolean(f.folder))) continue;
        const trimmed = f.code.trim();
        if (!trimmed || trimmed === TEMPLATES[f.language].trim()) continue;
        const relFolder =
          f.folder === rootFolder
            ? undefined
            : f.folder?.startsWith(rootPrefix)
              ? f.folder.slice(rootPrefix.length)
              : f.folder;
        const filePath = (relFolder ? `${relFolder}/${f.name}` : f.name).slice(0, 120);
        const code = f.code.slice(0, 64_000);
        const hash = `${f.language}:${hashClipboardText(code)}`;
        if (icpcSyncedFileHashRef.current.get(filePath.toLowerCase()) === hash) continue;
        dirty.push({ filePath, language: f.language, code, hash, isActive: f.id === activeIdNow });
      }
      // Prioritize the currently active file BEFORE capping to 25 so it is never dropped.
      dirty.sort((a, b) => Number(b.isActive) - Number(a.isActive));
      return dirty.slice(0, 25);
    };

    const syncDirtyFiles = async (keepalive = false) => {
      if (cancelled || icpcFileSyncClosedRef.current) return;
      if (!keepalive && typeof navigator !== "undefined" && navigator.onLine === false) return;
      const dirty = collectDirtyFiles();
      if (dirty.length === 0) return;

      let batch = dirty;
      let body = JSON.stringify({
        files: batch.map(({ filePath, language, code }) => ({ filePath, language, code })),
      });
      if (keepalive && encoder.encode(body).byteLength > 55_000) {
        // Greedily pack as many dirty files (active file first) as fit within the ~55 KB UTF-8 keepalive budget.
        const packed: typeof dirty = [];
        let approxBytes = 16;
        for (const item of dirty) {
          const itemBytes = encoder.encode(
            JSON.stringify({
              filePath: item.filePath,
              language: item.language,
              code: item.code,
            }),
          ).byteLength + 2;
          if (approxBytes + itemBytes > 55_000) continue;
          approxBytes += itemBytes;
          packed.push(item);
        }
        if (packed.length === 0) return;
        batch = packed;
        body = JSON.stringify({
          files: batch.map(({ filePath, language, code }) => ({ filePath, language, code })),
        });
      }

      try {
        const res = await fetch(
          `${endpointsRef.current.arenaOrigin}/api/icpc/${encodeURIComponent(slug)}/team-files`,
          {
            method: "PUT",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body,
            keepalive,
          },
        );
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            active?: boolean;
            ended?: boolean;
          } | null;
          if (data?.ended === true) {
            icpcFileSyncClosedRef.current = true;
            return;
          }
          if (data?.active === false) {
            // Contest is upcoming or paused — keep polling cleanly until kickoff/resume without marking files synced.
            return;
          }
          for (const item of batch) {
            icpcSyncedFileHashRef.current.set(item.filePath.toLowerCase(), item.hash);
          }
        }
      } catch {
        // Retry automatically on the next interval or visibility flush.
      }
    };

    const initialTimer = setTimeout(() => {
      void syncDirtyFiles(false);
    }, 15_000);
    const intervalId = setInterval(() => {
      if (document.visibilityState !== "hidden") void syncDirtyFiles(false);
    }, 30_000);
    const onHidden = () => {
      if (document.visibilityState === "hidden") void syncDirtyFiles(true);
    };
    const onExit = () => {
      void syncDirtyFiles(true);
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onExit);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onExit);
    };
  }, [ready, icpcSession]);

  // Persist workspace to localStorage.
  useEffect(() => {
    if (!ready) return;
    const save = () => {
      try {
        const keys = storageKeysRef.current;
        localStorage.setItem(keys.files, JSON.stringify(files));
        const savedNow = Date.now();
        lastLocalSavedAtRef.current = savedNow;
        if (showOfflinePillRef.current) setLastLocalSavedAt(savedNow);
        localStorage.setItem(keys.folders, JSON.stringify(folders));
        localStorage.setItem(keys.openTabs, JSON.stringify(openTabs));
        localStorage.setItem(keys.trash, JSON.stringify(trash));
        localStorage.setItem(keys.templates, JSON.stringify(templates));
        if (activeId) localStorage.setItem(keys.active, activeId);
        else localStorage.removeItem(keys.active);
        localStorage.setItem(PANEL, String(Math.round(panel)));
        localStorage.setItem(IO_HEIGHT, String(Math.round(ioHeight)));
        localStorage.setItem(EXPLORER_WIDTH, String(Math.round(explorerWidth)));
        if (!icpcSession && !activeContest) {
          localStorage.setItem(EXPLORER_OPEN, showExplorer ? "1" : "0");
        }
        localStorage.setItem(AUTO_TIMER_KEY, autoTimer ? "1" : "0");
      } catch {
        if (!storageWarnedRef.current) {
          storageWarnedRef.current = true;
          setNote({ text: "Browser storage is full — export a backup (.json) or sign in with Arena to avoid losing edits." });
        }
      }
    };
    const hidden = () => document.visibilityState === "hidden" && save();
    const t = setTimeout(save, 300);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [files, folders, openTabs, trash, templates, activeId, panel, ioHeight, explorerWidth, showExplorer, autoTimer, ready, icpcSession, activeContest]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), note.undoId || note.onUndo ? 10000 : 4500);
    return () => clearTimeout(t);
  }, [note]);

  // Copy/Paste/Burst handlers hooked directly into CodeMirror!
  const handleEditorCopy = useCallback((text: string) => {
    if (!text.trim()) return;
    const h = hashClipboardText(text);
    ownCopyHashesRef.current.add(h);
    if (ownCopyHashesRef.current.size > 40) {
      const first = ownCopyHashesRef.current.values().next().value;
      if (first) ownCopyHashesRef.current.delete(first);
    }
    recordCrossTabCopy(h, tabIdRef.current);
    const activeFile = latestWorkspaceRef.current.files.find((item) => item.id === activeIdRef.current);
    if (activeFile && isSubstantialCodeCopy(text, activeFile.code.length)) {
      const tracker = sessionTrackerRef.current;
      tracker?.markCopied();
      const ctx = problemContextRef.current;
      const pKey = analyticsProblemKey(ctx);
      captureIdeEvent("ide_code_copied", {
        language: activeFile.language,
        trigger: "shortcut",
        ...(tracker?.getLastOutcome() ? { last_outcome: tracker.getLastOutcome()! } : {}),
        run_count: tracker?.getRunCount() ?? 0,
        ...(pKey ? { problem_key: pKey } : {}),
        ...(ctx ? { problem_source: ctx.source } : {}),
        ide_mode: getIdeMode(),
      });
    }
  }, [getIdeMode]);

  const handleEditorPaste = useCallback(
    (text: string): boolean | void => {
      if (!text) return;
      lastEditWasPasteRef.current = true;
      const shouldBlockExternal = ideRestrictionsRef.current.disableExternalPaste;
      if (!activeContestRef.current && !shouldBlockExternal) return;
      const now = Date.now();
      const source = classifyPasteSource(text, {
        tabId: tabIdRef.current,
        ownHashes: ownCopyHashesRef.current,
        crossTabRecords: readCrossTabCopyRecords(),
        now,
      });
      if (activeContestRef.current) {
        const lines = text.split("\n").length;
        const blurGapMs = lastReturnAtRef.current > 0 ? Math.max(0, now - lastReturnAtRef.current) : undefined;
        enqueueContestEvent(source, {
          chars: text.length,
          lines,
          snippet: source === "internal_paste" ? undefined : text.slice(0, 220),
          ...(blurGapMs !== undefined && blurGapMs <= 120_000 ? { blurGapMs } : {}),
          fileName: file?.name,
          language: file?.language,
        });
        if (source !== "internal_paste") {
          window.setTimeout(() => {
            enqueueContestSnapshot("paste");
            void flushContestEvents();
          }, 250);
        }
      }
      if (shouldBlockExternal && source === "external_paste") {
        lastEditWasPasteRef.current = false;
        captureIdeEvent("ide_restriction_blocked", { kind: "paste" });
        setNote({ text: "External paste is disabled during Contest Mode." });
        return false;
      }
    },
    [enqueueContestEvent, enqueueContestSnapshot, flushContestEvents, file?.name, file?.language],
  );

  const handleEditorBurst = useCallback(
    (text: string) => {
      if (!activeContestRef.current) return;
      const now = Date.now();
      const blurGapMs = lastReturnAtRef.current > 0 ? Math.max(0, now - lastReturnAtRef.current) : undefined;
      enqueueContestEvent("code_burst", {
        chars: text.length,
        lines: text.split("\n").length,
        snippet: text.slice(0, 220),
        ...(blurGapMs !== undefined && blurGapMs <= 120_000 ? { blurGapMs } : {}),
        fileName: file?.name,
        language: file?.language,
      });
      window.setTimeout(() => {
        enqueueContestSnapshot("paste");
        void flushContestEvents();
      }, 250);
    },
    [enqueueContestEvent, enqueueContestSnapshot, flushContestEvents, file?.name, file?.language],
  );

  // Panel resizers
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const w = window.innerWidth - ev.clientX;
      if (w < 160) {
        setShowIo(false);
        up();
        return;
      }
      setPanel(clampPanel(w));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const startIoHeightResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = ioHeight;
    const move = (ev: PointerEvent) => {
      const h = startH + (startY - ev.clientY);
      if (h < 95) {
        setShowIo(false);
        up();
        return;
      }
      setIoHeight(clampIoHeight(h));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "row-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  useEffect(() => {
    const onResize = () => setIoHeight((h) => clampIoHeight(h));
    const raf = requestAnimationFrame(onResize);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const startExplorerResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = explorerWidth;
    const move = (ev: PointerEvent) => {
      const w = startW + (ev.clientX - startX);
      if (w < 110) {
        setShowExplorer(false);
        up();
        return;
      }
      setExplorerWidth(clampExplorer(w));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const starterFor = useCallback(
    (lang: Language) => (ideRestrictions.disableTemplates ? TEMPLATES[lang] : defaultStarterFor(templates, lang)),
    [templates, ideRestrictions.disableTemplates],
  );

  const update = useCallback(
    (patch: Partial<IdeFile>) => {
      if (!activeId) return;
      if (autoSpawnedStarterIdRef.current === activeId) {
        autoSpawnedStarterIdRef.current = null;
      }
      const now = Date.now();
      if (patch.code !== undefined) {
        const wasPaste = lastEditWasPasteRef.current;
        lastEditWasPasteRef.current = false;
        const first = sessionTrackerRef.current?.markFirstEdit(now);
        if (first?.isFirst) {
          const activeLang = latestWorkspaceRef.current.files.find((item) => item.id === activeId)?.language ?? "cpp";
          captureIdeEvent("ide_first_edit", {
            time_to_first_edit_sec: first.timeToFirstEditSec,
            was_paste: wasPaste,
            language: activeLang,
            ide_mode: getIdeMode(),
          });
        }
      }
      setFiles((fs) =>
        fs.map((f) => {
          if (f.id !== activeId) return f;
          const base = patch.code !== undefined && patch.code !== f.code && shouldAutoSnapshot(f, now) ? recordRevision(f, "auto", now) : f;
          return { ...base, ...patch, updatedAt: now };
        }),
      );
    },
    [activeId, getIdeMode],
  );

  const snapshotActiveFile = useCallback(
    (reason: IdeRevisionReason, announce = false) => {
      if (!activeId) return;
      const now = Date.now();
      setFiles((fs) => {
        const next = fs.map((f) => (f.id === activeId ? recordRevision(f, reason, now) : f));
        latestWorkspaceRef.current = { ...latestWorkspaceRef.current, files: next };
        return next;
      });
      if (announce) setNote({ text: "Saved snapshot to File History." });
    },
    [activeId],
  );

  const restoreRevision = useCallback(
    (rev: IdeFileRevision) => {
      if (!activeId) return;
      const now = Date.now();
      setFiles((fs) =>
        fs.map((f) => {
          if (f.id !== activeId) return f;
          const saved = recordRevision(f, "restore", now);
          return { ...saved, code: rev.code, language: rev.language, updatedAt: now };
        }),
      );
      setResult(null);
      setShowHistory(false);
      captureIdeEvent("ide_history_restored", { language: rev.language, reason: rev.reason });
      setNote({ text: "Restored previous version (your prior code was saved to File History)." });
    },
    [activeId],
  );

  const openAndSelect = useCallback((id: string) => {
    const tracker = sessionTrackerRef.current;
    tracker?.recordActivity();
    tracker?.recordFileOpened(id);
    const targetFile = latestWorkspaceRef.current.files.find((item) => item.id === id);
    const inContestLock = Boolean(icpcTokenRef.current || activeContestRef.current);
    const nextCtx = inContestLock ? null : (problemContextByFileRef.current.get(id) ?? null);
    const prevCtx = problemContextRef.current;
    if (!inContestLock && nextCtx && prevCtx && (nextCtx.key !== prevCtx.key || nextCtx.source !== prevCtx.source)) {
      captureIdeEvent("ide_problem_switched", {
        from_source: prevCtx.source,
        to_source: nextCtx.source,
        had_runs: (tracker?.getRunCount() ?? 0) > 0,
        ...(tracker?.getLastOutcome() ? { last_outcome: tracker.getLastOutcome()! } : {}),
      });
    }
    problemContextRef.current = nextCtx;
    setProblemContext(nextCtx);
    const prevActiveId = activeIdRef.current;
    if (targetFile && prevActiveId && id !== prevActiveId) {
      captureIdeEvent("ide_file_switched", {
        language: targetFile.language,
        has_problem_context: Boolean(nextCtx),
        ide_mode: getIdeMode(),
      });
    }
    setOpenTabs((tabs) => (tabs.includes(id) ? tabs : [...tabs, id]));
    setActiveId(id);
    setResult(null);
    setPendingReset(false);
    setTimerPrompt(null);
    setRenamingFileId(null);
  }, [getIdeMode]);

  /** Close an open tab ONLY — does NOT move the file to Trash! */
  const closeTab = (id: string) => {
    const idx = openTabs.indexOf(id);
    const next = openTabs.filter((t) => t !== id);
    setOpenTabs(next);
    if (activeId === id) {
      const nextActiveId = next[Math.max(0, idx - 1)] ?? next[0] ?? null;
      setActiveId(nextActiveId);
      const nextCtx =
        icpcTokenRef.current || activeContestRef.current || !nextActiveId
          ? null
          : (problemContextByFileRef.current.get(nextActiveId) ?? null);
      problemContextRef.current = nextCtx;
      setProblemContext(nextCtx);
      setResult(null);
    }
  };

  const startRename = (target: IdeFile) => {
    setRenameDraft(target.name);
    setRenamingFileId(target.id);
  };

  const commitRename = () => {
    const target = files.find((f) => f.id === renamingFileId);
    setRenamingFileId(null);
    if (!target) return;
    const parsed = parseFileName(renameDraft);
    if (!parsed.ok) {
      setNote({ text: `Unsupported extension ".${parsed.ext}". Use .cpp, .java, or .py (or no extension).` });
      return;
    }
    const now = Date.now();
    const nextName = parsed.base.slice(0, 40) || "untitled";
    if (parsed.language && parsed.language !== target.language) {
      const untouched = !target.code.trim() || target.code === starterFor(target.language) || Object.values(TEMPLATES).includes(target.code);
      setFiles((fs) =>
        fs.map((f) =>
          f.id === target.id
            ? { ...f, name: nextName, language: parsed.language!, updatedAt: now, ...(untouched ? { code: starterFor(parsed.language!) } : {}) }
            : f,
        ),
      );
      if (target.id === activeId) setResult(null);
      setNote({ text: `Switched "${nextName}" to ${LANGUAGES[parsed.language].label}.` });
    } else {
      setFiles((fs) => fs.map((f) => (f.id === target.id ? { ...f, name: nextName, updatedAt: now } : f)));
    }
  };

  const addFile = (folder?: string, langOverride?: Language, codeOverride?: string, nameOverride?: string) => {
    if (files.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
    const lang = langOverride ?? file?.language ?? "cpp";
    const f = blank(lang, nameOverride ?? `file${files.length + 1}`, codeOverride ?? starterFor(lang), normalizeFolder(folder));
    setFiles((fs) => [...fs, f]);
    openAndSelect(f.id);
    captureIdeEvent("ide_feature_used", { feature: "file_created" });
    if (!presenting) {
      setShowExplorer(true);
      setExplorerTab("files");
      if (!nameOverride) startRename(f);
    }
    if (autoTimer) {
      setTimerStart((n) => n + 1);
      setNote({ text: `Started "${f.name}" from your template — timer is running.` });
    } else {
      setTimerPrompt(f.name);
    }
  };

  const createFolder = (rawPath: string) => {
    const clean = normalizeFolder(rawPath);
    if (!clean) return;
    setFolders((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setNote({ text: `Created folder "${clean}". Drag files into it to organize.` });
  };

  const renameFolder = (oldPath: string, newPath: string) => {
    const now = Date.now();
    const res = renameFolderPath(files, folders, oldPath, newPath);
    setFiles(res.files.map((f, i) => (f.folder !== files[i]?.folder ? { ...f, updatedAt: now } : f)));
    setFolders(res.folders);
  };

  const moveFolderToTrash = (path: string) => {
    const clean = normalizeFolder(path);
    if (!clean) return;
    const isInside = (p: string | undefined) => {
      const nf = normalizeFolder(p);
      return nf === clean || Boolean(nf?.startsWith(`${clean}/`));
    };
    const folderFiles = files.filter((f) => isInside(f.folder));
    const nestedSubfolders = folders.filter((p) => p.startsWith(`${clean}/`));
    const trashed: TrashedFolderItem = {
      kind: "folder",
      id: `folder-${newId()}`,
      path: clean,
      ...(nestedSubfolders.length > 0 ? { subfolders: nestedSubfolders } : {}),
      files: folderFiles,
      deletedAt: Date.now(),
    };
    setTrash((t) => [trashed, ...t.filter((x) => x.id !== trashed.id)].slice(0, MAX_TRASH));

    const removedIds = new Set(folderFiles.map((f) => f.id));
    const rest = files.filter((f) => !removedIds.has(f.id));
    const fallbackLang = folderFiles[0]?.language ?? file?.language ?? "cpp";
    const next = rest.length ? rest : [blank(fallbackLang, "main", starterFor(fallbackLang))];
    if (rest.length === 0) autoSpawnedStarterIdRef.current = next[0].id;
    setFiles(next);
    setFolders((prev) => prev.filter((p) => p !== clean && !p.startsWith(`${clean}/`)));
    setOpenTabs((tabs) => {
      const filtered = tabs.filter((id) => !removedIds.has(id));
      if (rest.length === 0) return [next[0].id];
      return filtered;
    });
    if (activeId && removedIds.has(activeId)) {
      const nextOpen = openTabs.filter((id) => !removedIds.has(id));
      setActiveId(nextOpen[0] ?? (rest.length === 0 ? next[0].id : null));
    }
    const fileLabel = folderFiles.length > 0 ? ` (${folderFiles.length} file${folderFiles.length === 1 ? "" : "s"})` : "";
    setNote({ text: `Moved folder "${clean}"${fileLabel} to Trash (kept for ${TRASH_TTL_DAYS} days).`, undoId: trashed.id });
  };

  const deleteFolder = (path: string) => {
    const clean = normalizeFolder(path);
    if (!clean) return;
    const count = files.filter((f) => {
      const nf = normalizeFolder(f.folder);
      return nf === clean || nf?.startsWith(`${clean}/`);
    }).length;
    if (count > 0) {
      setPendingConfirm({
        title: "MOVE FOLDER TO TRASH?",
        message: `Move folder "${clean}" and ${count} file${count === 1 ? "" : "s"} inside it to Trash? You can restore them together anytime from Trash.`,
        confirmLabel: "Move to trash",
        onConfirm: () => {
          setPendingConfirm(null);
          moveFolderToTrash(clean);
        },
      });
    } else {
      moveFolderToTrash(clean);
    }
  };

  const moveFile = (fileId: string, targetFolder: string | undefined, beforeFileId?: string | null) => {
    const now = Date.now();
    setFiles((fs) => moveFileInList(fs, fileId, targetFolder, beforeFileId).map((f) => (f.id === fileId ? { ...f, updatedAt: now } : f)));
  };

  // Templates CRUD
  const saveAsTemplate = (name: string, setAsDefault: boolean) => {
    if (ideRestrictions.disableTemplates) return;
    if (!file) return;
    const now = Date.now();
    const tpl: IdeTemplate = {
      id: newId(),
      name: name.trim().slice(0, 40) || "Template",
      language: file.language,
      code: file.code,
      isDefault: setAsDefault,
      updatedAt: now,
    };
    setTemplates((prev) => {
      const base = setAsDefault ? prev.map((t) => (t.language === file.language ? { ...t, isDefault: false, updatedAt: now } : t)) : prev;
      return [tpl, ...base].slice(0, 40);
    });
    setNote({ text: `Saved template "${tpl.name}" (${LANGUAGES[file.language].label}).` });
  };

  const saveDefaultTemplate = () => {
    if (ideRestrictions.disableTemplates) return;
    if (!file) return;
    saveAsTemplate(`Default ${LANGUAGES[file.language].label}`, true);
  };

  const resetDefaultTemplate = (lang?: Language) => {
    if (ideRestrictions.disableTemplates) return;
    const targetLang = lang ?? file?.language ?? "cpp";
    let prevDefaultId: string | null = null;
    const now = Date.now();
    setTemplates((prev) => {
      prevDefaultId = prev.find((t) => t.language === targetLang && t.isDefault)?.id ?? null;
      return prev.map((t) => (t.language === targetLang ? { ...t, isDefault: false, updatedAt: now } : t));
    });
    setNote({
      text: `Restored built-in ${LANGUAGES[targetLang].label} default starter.`,
      onUndo: () => {
        if (!prevDefaultId) return;
        const restoreId = prevDefaultId;
        const undoNow = Date.now();
        setTemplates((prev) =>
          prev.map((t) => (t.language === targetLang ? { ...t, isDefault: t.id === restoreId, updatedAt: undoNow } : t)),
        );
        setNote({ text: `Restored previous ${LANGUAGES[targetLang].label} default template.` });
      },
    });
  };

  const insertTemplate = (tpl: IdeTemplate) => {
    if (ideRestrictions.disableTemplates) {
      captureIdeEvent("ide_restriction_blocked", { kind: "templates" });
      return;
    }
    if (!file) {
      addFile(undefined, tpl.language, tpl.code, tpl.name);
      captureIdeEvent("ide_template_inserted", { language: tpl.language, is_default: Boolean(tpl.isDefault) });
      return;
    }
    const targetFile = file;
    setPendingConfirm({
      title: "APPLY TEMPLATE?",
      message: `Replace the code in "${targetFile.name || "untitled"}" with template "${tpl.name}" (${LANGUAGES[tpl.language].label})?`,
      confirmLabel: "Apply template",
      onConfirm: () => {
        const prevLang = targetFile.language;
        const prevCode = targetFile.code;
        snapshotActiveFile("template");
        update({ language: tpl.language, code: tpl.code });
        captureIdeEvent("ide_template_inserted", { language: tpl.language, is_default: Boolean(tpl.isDefault) });
        enqueueContestEvent("template_insert", { templateName: tpl.name, chars: tpl.code.length, language: tpl.language });
        setPendingConfirm(null);
        setNote({
          text: `Applied template "${tpl.name}" to "${targetFile.name || "untitled"}" (previous code saved in File History).`,
          onUndo: () => {
            setFiles((fs) => fs.map((f) => (f.id === targetFile.id ? { ...f, language: prevLang, code: prevCode, updatedAt: Date.now() } : f)));
            setNote({ text: `Reverted "${targetFile.name || "untitled"}" to previous code.` });
          },
        });
      },
    });
  };

  const setDefaultTemplate = (id: string) => {
    const now = Date.now();
    setTemplates((prev) => {
      const target = prev.find((t) => t.id === id);
      if (!target) return prev;
      const nextVal = !target.isDefault;
      return prev.map((t) =>
        t.language === target.language ? { ...t, isDefault: t.id === id ? nextVal : false, updatedAt: now } : t,
      );
    });
  };

  const deleteTemplate = (id: string) => {
    const target = templates.find((t) => t.id === id);
    if (!target) return;
    setPendingConfirm({
      title: "MOVE TEMPLATE TO TRASH?",
      message: `Move template "${target.name}" to Trash? You can restore it anytime for ${TRASH_TTL_DAYS} days.`,
      confirmLabel: "Move to trash",
      onConfirm: () => {
        const trashed: TrashedTemplateItem = { ...target, kind: "template", deletedAt: Date.now() };
        setTrash((t) => [trashed, ...t.filter((x) => x.id !== trashed.id)].slice(0, MAX_TRASH));
        setTemplates((prev) => prev.filter((t) => t.id !== id));
        setPendingConfirm(null);
        setNote({ text: `Moved template "${target.name}" to Trash (kept for ${TRASH_TTL_DAYS} days).`, undoId: trashed.id });
      },
    });
  };

  const importLocalFile = async (picked: globalThis.File) => {
    if (ideRestrictions.disableUpload) {
      captureIdeEvent("ide_restriction_blocked", { kind: "upload" });
      if (activeContest) {
        enqueueContestEvent("upload_attempt", { fileName: picked.name });
        void flushContestEvents();
      }
      return setNote({ text: "File uploads are locked during Contest Mode." });
    }
    if (files.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
    if (picked.size > MAX_UPLOAD_BYTES) return setNote({ text: `File is too large (max ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB).` });
    const parsed = parseFileName(picked.name, { requireFile: true });
    if (!parsed.ok) {
      setNote({ text: `Unsupported file type ".${parsed.ext}". Only C++ (.cpp), Java (.java), and Python (.py) files are supported.` });
      return;
    }
    const raw = await picked.text();
    const code = raw.slice(0, LIMITS.codeChars);
    const language = parsed.language ?? file?.language ?? "cpp";
    const base = parsed.base.slice(0, 40) || "uploaded";
    const f: IdeFile = { id: newId(), name: base, language, code, input: "", expected: "" };
    setFiles((fs) => [...fs, f]);
    openAndSelect(f.id);
    setNote({ text: `Uploaded "${picked.name}" (${LANGUAGES[language].label}).` });
  };

  const removeFile = (target: IdeFile) => {
    const trashed: TrashedFileItem = { ...target, kind: "file", deletedAt: Date.now() };
    setTrash((t) => [trashed, ...t.filter((x) => x.id !== trashed.id)].slice(0, MAX_TRASH));
    const rest = files.filter((f) => f.id !== target.id);
    const next = rest.length ? rest : [blank(target.language, "main", starterFor(target.language))];
    if (rest.length === 0) autoSpawnedStarterIdRef.current = next[0].id;
    setFiles(next);
    setOpenTabs((tabs) => {
      const filtered = tabs.filter((id) => id !== target.id);
      if (rest.length === 0) return [next[0].id];
      return filtered;
    });
    if (target.id === activeId) {
      const nextOpen = openTabs.filter((id) => id !== target.id);
      setActiveId(nextOpen[0] ?? (rest.length === 0 ? next[0].id : null));
    }
    setPendingDelete(null);
    setNote({ text: `Moved "${target.name || "untitled"}" to Trash (kept for ${TRASH_TTL_DAYS} days).`, undoId: trashed.id });
  };

  const restoreFromTrash = (id: string) => {
    const item = trash.find((t) => t.id === id);
    if (!item) return;
    const now = Date.now();

    if (item.kind === "file") {
      if (files.length >= MAX_FILES) return setNote({ text: `That's ${MAX_FILES} files: delete one first.` });
      const { deletedAt: _d, kind: _k, ...restoredBase } = item;
      void _d;
      void _k;
      const restored: IdeFile = files.some((f) => f.id === restoredBase.id)
        ? { ...restoredBase, id: newId(), updatedAt: now }
        : { ...restoredBase, updatedAt: now };
      saveDeletedTombstones(clearMatchingTombstones(deletedTombstonesRef.current, item));
      setTrash((t) => t.filter((x) => x.id !== id));
      if (restored.folder) {
        const folderPath = normalizeFolder(restored.folder);
        if (folderPath) setFolders((prev) => (prev.includes(folderPath) ? prev : [...prev, folderPath]));
      }
      setFiles((fs) => [...fs, restored]);
      openAndSelect(restored.id);
      setNote({ text: `Restored "${restored.name || "untitled"}".` });
      return;
    }

    if (item.kind === "template") {
      const { deletedAt: _d, kind: _k, ...restoredTpl } = item;
      void _d;
      void _k;
      const hasDefaultForLang = templates.some((t) => t.language === restoredTpl.language && t.isDefault);
      const nextTpl: IdeTemplate = {
        ...restoredTpl,
        id: templates.some((t) => t.id === restoredTpl.id) ? newId() : restoredTpl.id,
        isDefault: restoredTpl.isDefault && !hasDefaultForLang,
        updatedAt: now,
      };
      saveDeletedTombstones(clearMatchingTombstones(deletedTombstonesRef.current, item));
      setTrash((t) => t.filter((x) => x.id !== id));
      setTemplates((prev) => [nextTpl, ...prev].slice(0, 40));
      setNote({ text: `Restored template "${nextTpl.name}".` });
      return;
    }

    if (item.kind === "folder") {
      if (files.length + item.files.length > MAX_FILES) {
        return setNote({ text: `Restoring "${item.path}" needs ${item.files.length} file slots (limit is ${MAX_FILES}).` });
      }
      const existingIds = new Set(files.map((f) => f.id));
      const restoredFiles: IdeFile[] = item.files.map((f) => {
        const fid = existingIds.has(f.id) ? newId() : f.id;
        existingIds.add(fid);
        return { ...f, id: fid, folder: normalizeFolder(f.folder) ?? item.path, updatedAt: now };
      });
      const restoredFolders = [item.path, ...(item.subfolders ?? [])];
      saveDeletedTombstones(clearMatchingTombstones(deletedTombstonesRef.current, item));
      setTrash((t) => t.filter((x) => x.id !== id));
      setFolders((prev) => Array.from(new Set([...prev, ...restoredFolders])));
      if (restoredFiles.length > 0) {
        setFiles((fs) => [...fs, ...restoredFiles]);
        openAndSelect(restoredFiles[0].id);
      }
      setNote({
        text: `Restored folder "${item.path}"${restoredFiles.length ? ` (${restoredFiles.length} file${restoredFiles.length === 1 ? "" : "s"})` : ""}.`,
      });
      return;
    }

    if (item.kind === "room") {
      if (files.length + item.files.length > MAX_FILES) {
        return setNote({ text: `Importing "${item.title}" needs ${item.files.length} file slots (limit is ${MAX_FILES}).` });
      }
      const targetFolder = normalizeFolder(`rooms/${item.title}`) ?? "rooms";
      const existingIds = new Set(files.map((f) => f.id));
      const importedFiles: IdeFile[] = item.files.map((f) => {
        const fid = existingIds.has(f.id) ? newId() : f.id;
        existingIds.add(fid);
        return { ...f, id: fid, folder: targetFolder, updatedAt: now };
      });
      saveDeletedTombstones(clearMatchingTombstones(deletedTombstonesRef.current, item));
      setTrash((t) => t.filter((x) => x.id !== id));
      setFolders((prev) => (prev.includes(targetFolder) ? prev : [...prev, targetFolder]));
      if (importedFiles.length > 0) {
        setFiles((fs) => [...fs, ...importedFiles]);
        openAndSelect(importedFiles[0].id);
      }
      setNote({ text: `Imported ${importedFiles.length} file${importedFiles.length === 1 ? "" : "s"} from "${item.title}" into "${targetFolder}".` });
    }
  };

  const reopenTrashedRoom = async (item: TrashedRoomItem) => {
    if (restoringRoomId) return;
    setRestoringRoomId(item.id);
    try {
      const ownerName = arenaUser?.name || arenaUser?.handle || "Host";
      const ownerArena = arenaUser?.handle
        ? { handle: arenaUser.handle, kind: null, profileUrl: `${endpointsRef.current.arenaOrigin}/u/${encodeURIComponent(arenaUser.handle)}` }
        : undefined;
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: item.title,
          ownerName,
          ownerArena,
          joinMode: "open",
          defaultRole: "editor",
          files: item.files.length > 0 ? item.files : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; ownerToken?: string; error?: string };
      if (!res.ok || !data.id || !data.ownerToken) {
        setNote({ text: data.error || "Could not reopen live room." });
        setRestoringRoomId(null);
        return;
      }
      const nextTrash = trash.filter((x) => x.id !== item.id);
      try {
        localStorage.setItem(roomTokenKey(data.id), data.ownerToken);
        localStorage.setItem(storageKeysRef.current.trash, JSON.stringify(nextTrash));
      } catch {}
      setTrash(nextTrash);
      if (arenaUser && arenaToken) {
        await pushCloudWorkspace(arenaToken, { ...latestWorkspaceRef.current, trash: nextTrash });
      }
      setShowTrash(false);
      router.push(`/r/${data.id}`);
    } catch {
      setNote({ text: "Could not reach the server to reopen room." });
      setRestoringRoomId(null);
    }
  };

  const purgeFromTrash = (id: string) => {
    const target = trash.find((x) => x.id === id);
    if (!target) return;
    const label =
      target.kind === "file"
        ? target.name || "untitled"
        : target.kind === "folder"
          ? target.path
          : target.kind === "template"
            ? target.name
            : target.title;
    setPendingConfirm({
      title: "DELETE FOREVER?",
      message: `Permanently delete "${label}" from Trash? This cannot be undone.`,
      confirmLabel: "Delete forever",
      onConfirm: () => {
        const tomb = tombstoneFromTrashItem(target, Date.now());
        saveDeletedTombstones([tomb, ...deletedTombstonesRef.current]);
        setTrash((t) => t.filter((x) => x.id !== id));
        setPendingConfirm(null);
        setNote({ text: `Permanently deleted "${label}".` });
      },
    });
  };

  const emptyTrash = () => {
    if (trash.length === 0) return;
    const snapshotTrash = [...trash];
    const count = snapshotTrash.length;
    setPendingConfirm({
      title: "EMPTY TRASH?",
      message: `Permanently delete all ${count} item${count === 1 ? "" : "s"} in Trash? This cannot be undone.`,
      confirmLabel: "Empty trash",
      onConfirm: () => {
        const now = Date.now();
        const newTombs = snapshotTrash.map((item) => tombstoneFromTrashItem(item, now));
        saveDeletedTombstones([...newTombs, ...deletedTombstonesRef.current]);
        setTrash([]);
        setPendingConfirm(null);
        setNote({ text: `Emptied Trash (${count} item${count === 1 ? "" : "s"} permanently deleted).` });
      },
    });
  };

  const changeLanguage = (language: Language) => {
    if (!file) return;
    const untouched = !file.code.trim() || file.code === starterFor(file.language) || Object.values(TEMPLATES).includes(file.code);
    update({ language, ...(untouched ? { code: starterFor(language) } : {}) });
    setResult(null);
  };

  const togglePresent = useCallback(() => {
    if (!presenting && (ideRestrictionsRef.current.disablePresent || icpcSession)) {
      setNote({ text: "Presentation mode is disabled during Contest Mode." });
      return;
    }
    const next = !presenting;
    setPresenting(next);
    setShowIo(!next);
    if (next) {
      setRenamingFileId(null);
      setPendingReset(false);
    }
  }, [presenting, icpcSession]);

  const stepFont = (delta: number) =>
    setPresentSize((s) => {
      const next = clampFont(s + delta);
      try {
        localStorage.setItem(PRESENT_SIZE, String(next));
      } catch {}
      return next;
    });

  const lastRunRef = useRef<{ key: string; data: RunResult } | null>(null);
  const sampleRunCacheRef = useRef<Map<string, RunResult>>(new Map());
  const runningRef = useRef(false);

  const run = useCallback(async (override?: unknown) => {
    if (runningRef.current || running || runCooldownRef.current > 0 || !file) return;
    const runGate = idePolicyRef.current.features["ide.public_run"];
    if (!runGate.visible) {
      setNote({ text: ideFeatureMessage(runGate, "Code execution is temporarily paused.") });
      return;
    }

    const runOverride =
      override && typeof override === "object" && ("input" in override || "expected" in override || "trigger" in override)
        ? (override as { input?: string; expected?: string; trigger?: "button" | "shortcut" | "sample" })
        : null;
    const runTrigger: "button" | "shortcut" | "sample" =
      runOverride?.trigger ??
      (runOverride && ("input" in runOverride || "expected" in runOverride) ? "sample" : "button");
    const effectiveInput = runOverride?.input ?? file.input;
    const effectiveExpectedRaw = runOverride?.expected !== undefined ? runOverride.expected : showExpected ? file.expected : "";
    const expected = effectiveExpectedRaw.trim() ? effectiveExpectedRaw : undefined;
    const cacheKey = `${file.language}\0${file.code}\0${effectiveInput}`;
    const cachedRun = lastRunRef.current;
    if (cachedRun && cachedRun.key === cacheKey && cachedRun.data.ok && cachedRun.data.runs[0]) {
      setShowIo(true);
      const r0 = cachedRun.data.runs[0];
      const baseVerdict = r0.verdict === "accepted" || r0.verdict === "wrong-answer" ? "ok" : r0.verdict;
      const verdict = baseVerdict === "ok" && expected !== undefined ? (sameOutput(r0.stdout, expected) ? "accepted" : "wrong-answer") : baseVerdict;
      setResult({ language: file.language, data: { ...cachedRun.data, runs: [{ ...r0, verdict, expected }] } });
      return;
    }

    const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (browserOffline && file.language === "java") {
      setNetOffline(true);
      setNote({ text: "You're offline — reconnect to run Java (your files are safely saved in this browser)." });
      return;
    }
    if (!browserOffline && netOffline) setNetOffline(false);

    setShowIo(true);
    snapshotActiveFile("run");
    const startedAt = performance.now();
    const compareMode = classifyCompareMode(compareOpts);
    const trackRunComplete = (runnerKind: IdeRunnerKind, data: RunResult) => {
      const outcome = classifyIdeRunOutcome(data);
      const timing = sessionTrackerRef.current?.recordRun(Date.now(), outcome);
      const ctx = problemContextRef.current;
      const pKey = analyticsProblemKey(ctx);
      captureIdeEvent("ide_run", {
        language: file.language,
        runner_kind: runnerKind,
        outcome,
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        has_expected: expected !== undefined,
        output_matched: classifyIdeOutputMatched(data, expected !== undefined),
        compare_mode: compareMode,
        trigger: runTrigger,
        ...(timing ?? {}),
        code_lines_bucket: codeLinesBucket(file.code),
        ide_mode: getIdeMode(),
        offline: browserOffline,
        fallback_used: runnerKind === "fallback_runner",
        ...(pKey ? { problem_key: pKey } : {}),
        ...(ctx ? { problem_source: ctx.source } : {}),
      });
    };
    enqueueContestEvent("code_run", { language: file.language, fileName: file.name });
    enqueueContestSnapshot("run", file);
    if (!browserOffline) void flushContestEvents();

    const tryLocalCpp = async (reason: "offline" | "prefer-local" | "arena-down"): Promise<boolean> => {
      const local = await runCppInBrowser(
        file.code,
        [{ input: effectiveInput, ...(expected !== undefined ? { expected } : {}) }],
        { onProgress: reportCppWarmProgress },
      );
      setOfflineCppWarmingLabel(null);
      if (local) {
        setOfflineCppCached(true);
        lastRunRef.current = { key: cacheKey, data: local };
        setResult({ language: file.language, data: local });
        trackRunComplete("cpp_wasm", local);
        if (reason === "offline") {
          setNote({ text: "Compiled & ran offline in your browser (Clang 22)." });
        } else if (reason === "arena-down") {
          setNote({ text: "Compiled & ran in your browser (Clang 22) — Arena is unreachable." });
        }
        return true;
      }
      return false;
    };

    runningRef.current = true;
    setRunning(true);
    setNote(null);
    try {
      if (file.language === "python") {
        const { runPythonInBrowser } = await import("@/lib/pyodide-runner");
        const local = await runPythonInBrowser(file.code, effectiveInput, expected);
        if (local) {
          lastRunRef.current = { key: cacheKey, data: local };
          setResult({ language: file.language, data: local });
          trackRunComplete("pyodide_local", local);
          return;
        }
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setNetOffline(true);
          const msg = "You're offline and Python's offline runtime isn't cached yet — run Python once while online to cache it.";
          setNote({ text: msg });
          const errRes: RunResult = { ok: false, error: msg };
          setResult({ language: file.language, data: errRes });
          trackRunComplete("pyodide_local", errRes);
          return;
        }
      }

      if (file.language === "cpp") {
        if (browserOffline) {
          setNetOffline(true);
          if (await tryLocalCpp("offline")) return;
          const msg = "You're offline and Offline C++ isn't cached yet — click Prefs ▸ Cache offline C++ once while online.";
          setNote({ text: msg });
          const errRes: RunResult = { ok: false, error: msg };
          setResult({ language: file.language, data: errRes });
          trackRunComplete("cpp_wasm", errRes);
          return;
        }
        if (preferLocalCppRef.current && !icpcTokenRef.current) {
          if (await tryLocalCpp("prefer-local")) return;
        }
      }

      const runToken = icpcTokenRef.current || arenaTokenRef.current;
      const primaryUrl = endpointsRef.current.runUrl;
      const outcome = await executeRemoteRun({
        primaryUrl,
        fallbackUrls: configuredFallbackRunUrls(primaryUrl),
        authToken: runToken,
        payload: {
          language: file.language,
          code: file.code,
          inputs: [{ input: effectiveInput, ...(expected !== undefined ? { expected } : {}) }],
          ...ideRunAttributionFromContext(problemContextRef.current),
        } satisfies PublicRunRequest,
      });
      if (outcome.primaryReachable) {
        markConnectivityOk();
      } else {
        markConnectivityLost();
        if (!outcome.reachable && file.language === "cpp") {
          if (await tryLocalCpp("arena-down")) return;
        }
        if (outcome.usedFallback && outcome.data.ok) {
          setNote({ text: "Ran on backup runner — Arena is currently unreachable." });
        }
      }
      if (outcome.data.ok) {
        lastRunRef.current = { key: cacheKey, data: outcome.data };
      } else if (typeof outcome.data.retryAfterSec === "number" && outcome.data.retryAfterSec > 0) {
        setRunCooldownSec(Math.ceil(outcome.data.retryAfterSec));
      }
      setResult({ language: file.language, data: outcome.data });
      trackRunComplete(outcome.usedFallback ? "fallback_runner" : "native_worker", outcome.data);
    } catch {
      markConnectivityLost();
      const errRes: RunResult = { ok: false, error: "Couldn't reach the runner. Check your connection and try again." };
      setResult({ language: file.language, data: errRes });
      trackRunComplete("native_worker", errRes);
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [running, file, netOffline, showExpected, compareOpts, snapshotActiveFile, enqueueContestEvent, enqueueContestSnapshot, flushContestEvents, markConnectivityLost, markConnectivityOk, reportCppWarmProgress, getIdeMode]);

  const runFromShortcut = useCallback(() => {
    void run({ trigger: "shortcut" });
  }, [run]);

  const runSamples = useCallback(
    async (samples: { input: string; expected: string }[]): Promise<RunResult> => {
      if (!file) return { ok: false, error: "Open or create a file first to run sample tests." };
      const runGate = idePolicyRef.current.features["ide.public_run"];
      if (!runGate.visible) {
        const msg = ideFeatureMessage(runGate, "Code execution is temporarily paused by admins.");
        setNote({ text: msg });
        return { ok: false, error: msg };
      }
      if (samples.length === 0) return { ok: true, compile: "", runs: [] };
      if (runningRef.current) {
        return { ok: false, error: "Another run is already in progress — wait for it to finish and try again." };
      }

      const bounded = samples.slice(0, LIMITS.tests);
      const sampleCacheKey = `${file.language}\0${file.code}\0${JSON.stringify(bounded)}`;
      const cachedSamples = sampleRunCacheRef.current.get(sampleCacheKey);
      if (cachedSamples && cachedSamples.ok) {
        sampleRunCacheRef.current.delete(sampleCacheKey);
        sampleRunCacheRef.current.set(sampleCacheKey, cachedSamples);
        return cachedSamples;
      }

      const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (browserOffline && file.language === "java") {
        setNetOffline(true);
        const msg = "You're offline — reconnect to run Java (your files are safely saved in this browser).";
        setNote({ text: msg });
        return { ok: false, error: msg };
      }
      if (!browserOffline && netOffline) setNetOffline(false);

      const startedAt = performance.now();
      const compareMode = classifyCompareMode(compareOpts);
      const trackSamplesComplete = (runnerKind: IdeRunnerKind, data: RunResult) => {
        const outcome = classifyIdeRunOutcome(data);
        const timing = sessionTrackerRef.current?.recordRun(Date.now(), outcome);
        const ctx = problemContextRef.current;
        const pKey = analyticsProblemKey(ctx);
        captureIdeEvent("ide_run", {
          language: file.language,
          runner_kind: runnerKind,
          outcome,
          duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
          has_expected: true,
          output_matched: classifyIdeOutputMatched(data, true),
          compare_mode: compareMode,
          trigger: "sample",
          ...(timing ?? {}),
          code_lines_bucket: codeLinesBucket(file.code),
          ide_mode: getIdeMode(),
          offline: browserOffline,
          fallback_used: runnerKind === "fallback_runner",
          ...(pKey ? { problem_key: pKey } : {}),
          ...(ctx ? { problem_source: ctx.source } : {}),
        });
      };
      enqueueContestEvent("code_run", { language: file.language, fileName: file.name });
      enqueueContestSnapshot("run", file);
      if (!browserOffline) void flushContestEvents();

      const rememberSampleRun = (data: RunResult) => {
        if (!data.ok) return;
        const map = sampleRunCacheRef.current;
        map.delete(sampleCacheKey);
        map.set(sampleCacheKey, data);
        while (map.size > 12) {
          const oldest = map.keys().next().value;
          if (oldest === undefined) break;
          map.delete(oldest);
        }
      };

      const tryLocalCppSamples = async (reason: "offline" | "prefer-local" | "arena-down"): Promise<RunResult | null> => {
        const local = await runCppInBrowser(
          file.code,
          bounded.map((s) => ({ input: s.input, expected: s.expected })),
          { onProgress: reportCppWarmProgress },
        );
        setOfflineCppWarmingLabel(null);
        if (local) {
          setOfflineCppCached(true);
          rememberSampleRun(local);
          trackSamplesComplete("cpp_wasm", local);
          if (reason === "offline") {
            setNote({ text: "Ran samples offline in your browser (Clang 22)." });
          } else if (reason === "arena-down") {
            setNote({ text: "Ran samples in your browser (Clang 22) — Arena is unreachable." });
          }
          return local;
        }
        return null;
      };

      runningRef.current = true;
      setRunning(true);
      try {
        if (file.language === "python") {
          const { runPythonInBrowser } = await import("@/lib/pyodide-runner");
          const pyRuns: (RunOutput & { expected?: string })[] = [];
          let pyodideUnavailable = false;
          for (const sample of bounded) {
            const local = await runPythonInBrowser(file.code, sample.input, sample.expected);
            if (!local) {
              pyodideUnavailable = true;
              break;
            }
            if (!local.ok) {
              trackSamplesComplete("pyodide_local", local);
              return local;
            }
            if (local.runs[0]) pyRuns.push(local.runs[0]);
          }
          if (!pyodideUnavailable && pyRuns.length === bounded.length) {
            const result: RunResult = { ok: true, compile: "", runs: pyRuns };
            rememberSampleRun(result);
            trackSamplesComplete("pyodide_local", result);
            return result;
          }
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            setNetOffline(true);
            const msg = "You're offline and Python's offline runtime isn't cached yet — run Python once while online to cache it.";
            setNote({ text: msg });
            const errRes: RunResult = { ok: false, error: msg };
            trackSamplesComplete("pyodide_local", errRes);
            return errRes;
          }
        }

        if (file.language === "cpp") {
          if (browserOffline) {
            setNetOffline(true);
            const local = await tryLocalCppSamples("offline");
            if (local) return local;
            const msg = "You're offline and Offline C++ isn't cached yet — click Prefs ▸ Cache offline C++ once while online.";
            setNote({ text: msg });
            const errRes: RunResult = { ok: false, error: msg };
            trackSamplesComplete("cpp_wasm", errRes);
            return errRes;
          }
          if (preferLocalCppRef.current && !icpcTokenRef.current) {
            const local = await tryLocalCppSamples("prefer-local");
            if (local) return local;
          }
        }

        const runToken = icpcTokenRef.current || arenaTokenRef.current;
        const primaryUrl = endpointsRef.current.runUrl;
        const outcome = await executeRemoteRun({
          primaryUrl,
          fallbackUrls: configuredFallbackRunUrls(primaryUrl),
          authToken: runToken,
          payload: {
            language: file.language,
            code: file.code,
            inputs: bounded.map((s) => ({ input: s.input, expected: s.expected })),
            ...ideRunAttributionFromContext(problemContextRef.current),
          } satisfies PublicRunRequest,
        });
        if (outcome.primaryReachable) {
          markConnectivityOk();
        } else {
          markConnectivityLost();
          if (!outcome.reachable && file.language === "cpp") {
            const local = await tryLocalCppSamples("arena-down");
            if (local) return local;
          }
          if (outcome.usedFallback && outcome.data.ok) {
            setNote({ text: "Ran samples on backup runner — Arena is currently unreachable." });
          }
        }
        rememberSampleRun(outcome.data);
        trackSamplesComplete(outcome.usedFallback ? "fallback_runner" : "native_worker", outcome.data);
        return outcome.data;
      } catch {
        markConnectivityLost();
        const errRes: RunResult = {
          ok: false,
          error: "Couldn't reach the runner. Check your connection and try again.",
        };
        trackSamplesComplete("native_worker", errRes);
        return errRes;
      } finally {
        runningRef.current = false;
        setRunning(false);
      }
    },
    [file, netOffline, compareOpts, enqueueContestEvent, enqueueContestSnapshot, flushContestEvents, markConnectivityLost, markConnectivityOk, reportCppWarmProgress, getIdeMode],
  );

  const share = async () => {
    if (!file) return;
    const shareGate = idePolicyRef.current.features["ide.share_links"];
    if (!shareGate.visible) {
      setNote({ text: ideFeatureMessage(shareGate, "URL share links are currently paused by admins.") });
      return;
    }
    captureIdeEvent("ide_share", { language: file.language });
    const url = `${window.location.origin}/#${await encodeShare({ name: file.name, language: file.language, code: file.code, input: file.input })}`;
    try {
      await navigator.clipboard.writeText(url);
      setNote({ text: "Share link copied to clipboard." });
    } catch {
      setNote({ text: `Copy this link: ${url}` });
    }
  };

  const openShareModal = () => {
    if (ideRestrictions.disableShare) {
      captureIdeEvent("ide_restriction_blocked", { kind: "share" });
      setNote({ text: "Sharing & live rooms are disabled during Contest Mode." });
      return;
    }
    const collabGate = idePolicyRef.current.features["ide.collab"];
    const shareGate = idePolicyRef.current.features["ide.share_links"];
    if (!collabGate.canWrite && !shareGate.visible) {
      setNote({
        text: ideFeatureMessage(
          collabGate,
          ideFeatureMessage(shareGate, "Sharing & live rooms are currently paused by admins."),
        ),
      });
      return;
    }
    setCreateRoomError(null);
    setShowShareModal(true);
  };

  const createLiveRoom = async (opts: CreateRoomOptions) => {
    setCreatingRoom(true);
    setCreateRoomError(null);
    try {
      saveDisplayName(opts.ownerName);
      const ownerArena = arenaUser?.handle
        ? { handle: arenaUser.handle, kind: null, profileUrl: `${endpointsRef.current.arenaOrigin}/u/${encodeURIComponent(arenaUser.handle)}` }
        : undefined;
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: opts.title,
          ownerName: opts.ownerName,
          ownerArena,
          joinMode: opts.joinMode,
          defaultRole: opts.defaultRole,
          password: opts.password || undefined,
          files: opts.seedCurrentTabs ? files : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; ownerToken?: string; error?: string };
      if (!res.ok || !data.id || !data.ownerToken) {
        setCreateRoomError(data.error || "Could not create live workspace.");
        setCreatingRoom(false);
        return;
      }
      captureIdeEvent("ide_room_created", { join_mode: opts.joinMode, default_role: opts.defaultRole });
      try {
        localStorage.setItem(roomTokenKey(data.id), data.ownerToken);
      } catch {}
      try {
        await navigator.clipboard.writeText(`${window.location.origin}/r/${data.id}`);
      } catch {}
      router.push(`/r/${data.id}`);
    } catch {
      setCreateRoomError("Could not reach the server. Try again.");
      setCreatingRoom(false);
    }
  };

  const download = () => {
    if (!file) return;
    if (ideRestrictions.disableDownload) {
      setNote({ text: "File downloads are disabled during Contest Mode." });
      return;
    }
    captureIdeEvent("ide_feature_used", { feature: "download_file" });
    const url = URL.createObjectURL(new Blob([file.code], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName(file.name, file.language, file.code);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportWorkspace = () => {
    if (ideRestrictions.disableDownload) {
      setNote({ text: "Workspace exports are disabled during Contest Mode." });
      return;
    }
    const json = exportWorkspaceBackup({ files, folders, templates, trash });
    const url = URL.createObjectURL(new Blob([json], { type: "application/json;charset=utf-8" }));
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pxl-ide-backup-${dateStamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote({ text: `Exported ${files.length} file${files.length === 1 ? "" : "s"} to pxl-ide-backup-${dateStamp}.json.` });
  };

  const importWorkspaceBackup = async (picked: globalThis.File) => {
    if (ideRestrictions.disableUpload) {
      enqueueContestEvent("upload_attempt", { fileName: picked.name });
      void flushContestEvents();
      return setNote({ text: "Workspace imports are locked during Contest Mode." });
    }
    if (picked.size > 4_000_000) {
      return setNote({ text: "Backup file is too large (max 4 MB)." });
    }
    const parsed = parseWorkspaceBackup(await picked.text());
    if (!parsed.ok) {
      return setNote({ text: parsed.error });
    }
    const merged = mergeWorkspaces(
      { files: parsed.data.files, folders: parsed.data.folders, templates: parsed.data.templates, trash: parsed.data.trash },
      { files, folders, templates, trash, version: cloudVersionRef.current ?? 0 },
      Date.now(),
      { applyLocalDeletions: false },
    );
    const cappedFiles = merged.files.slice(0, MAX_FILES);
    setFiles(cappedFiles);
    setFolders(merged.folders);
    setTemplates(merged.templates);
    setTrash(merged.trash);
    setOpenTabs((prev) => {
      const valid = prev.filter((id) => cappedFiles.some((f) => f.id === id));
      return valid.length ? valid : cappedFiles[0] ? [cappedFiles[0].id] : [];
    });
    setActiveId((prev) => (cappedFiles.some((f) => f.id === prev) ? prev : cappedFiles[0]?.id ?? null));
    setNote({
      text: `Imported backup (${parsed.data.files.length} file${parsed.data.files.length === 1 ? "" : "s"} merged${merged.conflictCount > 0 ? `; ${merged.conflictCount} conflict${merged.conflictCount === 1 ? "" : "s"} saved in File History` : ""}).`,
    });
  };

  const saveAndSync = () => {
    // Synchronously update latestWorkspaceRef before syncNow reads it (avoids stale ref race).
    if (activeId) {
      const now = Date.now();
      const nextFiles = latestWorkspaceRef.current.files.map((f) => (f.id === activeId ? recordRevision(f, "auto", now) : f));
      latestWorkspaceRef.current = { ...latestWorkspaceRef.current, files: nextFiles };
      setFiles(nextFiles);
    }
    if (arenaUser && arenaToken) {
      void syncNow({ announce: true });
    } else {
      setNote({ text: "Saved snapshot locally (sign in with Arena to sync across devices)." });
    }
  };

  const shortcuts = useRef({ addFile: () => addFile(), openShareModal, download, togglePresent, saveAndSync });
  useEffect(() => {
    shortcuts.current = { addFile: () => addFile(), openShareModal, download, togglePresent, saveAndSync };
  });
  useEffect(() => {
    const onCaptureKey = (e: KeyboardEvent) => {
      const action = matchIdeGlobalShortcut(e);
      if (!action) return;
      e.preventDefault();
      switch (action) {
        case "save-sync":
          shortcuts.current.saveAndSync();
          break;
        case "search-files":
          setIcpcCloseSideSignal((n) => n + 1);
          setShowExplorer(true);
          setExplorerTab("search");
          setSearchFocusSignal((n) => n + 1);
          break;
        case "toggle-present":
          shortcuts.current.togglePresent();
          break;
        case "toggle-explorer": {
          const next = !showExplorerRef.current;
          setShowExplorer(next);
          if (next) setIcpcCloseSideSignal((n) => n + 1);
          break;
        }
        case "toggle-io":
          setShowIo((v) => !v);
          break;
        case "new-file":
          shortcuts.current.addFile();
          break;
        case "share":
          shortcuts.current.openShareModal();
          break;
        case "download":
          shortcuts.current.download();
          break;
      }
    };

    const onBubbleKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented && (e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      setPendingConfirm((prev) => {
        if (prev) return null;
        setShowTrash(false);
        setShowHistory(false);
        setShowShareModal(false);
        setPendingReset(false);
        setPendingDelete(null);
        return null;
      });
    };

    window.addEventListener("keydown", onCaptureKey, true);
    window.addEventListener("keydown", onBubbleKey);
    return () => {
      window.removeEventListener("keydown", onCaptureKey, true);
      window.removeEventListener("keydown", onBubbleKey);
    };
  }, []);

  const diagnostics = useMemo(() => (result ? parseDiagnostics(result.language, result.data) : []), [result]);
  const firstError = useMemo(
    () => diagnostics.find((d) => d.severity === "error") ?? null,
    [diagnostics],
  );
  const seriousContestMode = Boolean(icpcSession || activeContest);
  const inContestMode = Boolean(seriousContestMode || globalContestOpen);
  const cats = useIdeCatController({
    presenting,
    blocked: Boolean(inContestMode || (globalContestOpen && !arenaUser) || icpcLockdown),
    contestMode: inContestMode,
  });
  const [duckOpen, setDuckOpen] = useState(false);
  const [duckSeed, setDuckSeed] = useState<IdeRubberDuckSeed | null>(null);
  const [runReaction, setRunReaction] = useState<RunFinishedReaction | null>(null);
  const lastReactedResultRef = useRef<typeof result>(null);
  const runReactionSeqRef = useRef(0);
  const duckSeqRef = useRef(0);
  const openDuck = useCallback((seed?: IdeRubberDuckSeed) => {
    setDuckSeed({ ...seed, seq: ++duckSeqRef.current });
    setDuckOpen(true);
    setRunReaction(null);
  }, [setDuckOpen]);
  const dismissRunReaction = useCallback(() => setRunReaction(null), []);

  // Mark document root in contest mode so holiday outfits & playful LookFx animations are suppressed.
  useEffect(() => {
    const root = document.documentElement;
    if (inContestMode) {
      root.dataset.contestMode = "1";
    } else {
      delete root.dataset.contestMode;
    }
    return () => {
      delete root.dataset.contestMode;
    };
  }, [inContestMode]);

  const lastContestModeSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (!inContestMode) {
      lastContestModeSigRef.current = null;
      return;
    }
    const mode = icpcSession ? "icpc" : activeContest ? "contest_mode" : "global";
    const disablePaste = Boolean(ideRestrictions.disableExternalPaste);
    const disableShare = Boolean(ideRestrictions.disableShare);
    const disableUpload = Boolean(ideRestrictions.disableUpload);
    const disableTemplates = Boolean(ideRestrictions.disableTemplates);
    const sig = `${mode}:${Number(disablePaste)}${Number(disableShare)}${Number(disableUpload)}${Number(disableTemplates)}`;
    if (lastContestModeSigRef.current === sig) return;
    lastContestModeSigRef.current = sig;
    captureIdeEvent("ide_contest_mode_active", {
      mode,
      disable_paste: disablePaste,
      disable_share: disableShare,
      disable_upload: disableUpload,
      disable_templates: disableTemplates,
    });
  }, [
    inContestMode,
    icpcSession,
    activeContest,
    ideRestrictions.disableExternalPaste,
    ideRestrictions.disableShare,
    ideRestrictions.disableUpload,
    ideRestrictions.disableTemplates,
  ]);

  // Close rubber duck / run reaction immediately if contest mode activates mid-session.
  useEffect(() => {
    if (!inContestMode) return;
    const t = setTimeout(() => {
      setDuckOpen(false);
      setRunReaction(null);
    }, 0);
    return () => clearTimeout(t);
  }, [inContestMode]);

  // Auto-collapse File Explorer and default I/O dock to bottom on entering contest mode
  // so Problem | Code (+ Bottom I/O) has maximum breathing room on lab monitors,
  // restoring the user's normal preferences when leaving contest mode.
  useEffect(() => {
    showExplorerRef.current = showExplorer;
  }, [showExplorer]);
  useEffect(() => {
    ioDockRef.current = ioDock;
    registerIdeSuperProperties({ layout_mode: ioDock });
  }, [ioDock]);
  useEffect(() => {
    if (!ready) return;
    const wasContest = prevSeriousContestRef.current;
    prevSeriousContestRef.current = seriousContestMode;
    if (seriousContestMode && !wasContest) {
      preContestExplorerRef.current = showExplorerRef.current;
      preContestIoDockRef.current = ioDockRef.current;
      let contestDock: IoDock = "bottom";
      try {
        const saved = localStorage.getItem(CONTEST_IO_DOCK);
        if (saved === "right" || saved === "bottom") contestDock = saved;
      } catch {}
      const t = setTimeout(() => {
        setShowExplorer(false);
        setIoDock(contestDock);
      }, 0);
      return () => clearTimeout(t);
    }
    if (!seriousContestMode && wasContest) {
      const restoreExplorer = preContestExplorerRef.current;
      const restoreDock = preContestIoDockRef.current;
      preContestExplorerRef.current = null;
      preContestIoDockRef.current = null;
      const t = setTimeout(() => {
        if (restoreExplorer !== null) setShowExplorer(restoreExplorer);
        if (restoreDock !== null) setIoDock(restoreDock);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [ready, seriousContestMode]);

  const toggleIoDock = useCallback(() => {
    setIoDock((prev) => {
      const next: IoDock = prev === "bottom" ? "right" : "bottom";
      try {
        localStorage.setItem(seriousContestMode ? CONTEST_IO_DOCK : IO_DOCK, next);
      } catch {}
      return next;
    });
    setShowIo(true);
  }, [seriousContestMode]);

  const closeExplorer = useCallback(() => setShowExplorer(false), []);
  const toggleExplorer = useCallback(() => setShowExplorer((v) => !v), []);

  const jumpToPosition = (line: number, col: number | null) => {
    setJump((j) => ({ line, col, n: (j?.n ?? 0) + 1 }));
  };
  const goTo = (d: Pick<Diagnostic, "line" | "col">) => {
    captureIdeEvent("ide_feature_used", { feature: "diagnostic_jumped" });
    jumpToPosition(d.line, d.col);
  };
  const triggerEditorSearch = (mode: "find" | "replace") => setSearchSignal((s) => ({ mode, n: (s?.n ?? 0) + 1 }));
  const openSearchMatch = (fileId: string, line: number, col: number) => {
    if (fileId === activeId) {
      jumpToPosition(line, col);
      return;
    }
    openAndSelect(fileId);
    // Defer jump by one tick when switching tabs so Editor swaps state before jumping.
    setTimeout(() => jumpToPosition(line, col), 0);
  };
  const replaceInWorkspaceFiles = (
    updates: { fileId: string; code: string; count: number }[],
    replacement: string,
  ) => {
    const byId = new Map(updates.map((u) => [u.fileId, u.code]));
    setFiles((prev) => prev.map((f) => (byId.has(f.id) ? { ...f, code: byId.get(f.id)! } : f)));
    if (replacement.length >= 60 && replacement.trim().length >= 20) {
      handleEditorBurst(replacement);
    }
    const total = updates.reduce((sum, u) => sum + u.count, 0);
    setNote({
      text: `Replaced ${total} match${total === 1 ? "" : "es"} in ${updates.length} file${updates.length === 1 ? "" : "s"}.`,
    });
  };
  const out = result?.data.ok ? result.data.runs[0] : null;
  const langShort = (l: Language) => (l === "cpp" ? "C++" : l === "java" ? "Java" : "Py");
  const currentLang: Language = file?.language ?? "cpp";

  useEffect(() => {
    if (!result || result === lastReactedResultRef.current) return;
    lastReactedResultRef.current = result;
    if (inContestMode || !cats.enabled || presenting || (globalContestOpen && !arenaUser) || icpcLockdown || duckOpen || firstError) return;
    const verdict = result.data.ok ? result.data.runs[0]?.verdict : "compile-error";
    const outcome = result.data.ok && (verdict === "ok" || verdict === "accepted") ? "success" : "retry";
    const seq = ++runReactionSeqRef.current;
    const stdout = result.data.ok ? (result.data.runs[0]?.stdout ?? "") : "";
    const boTrigger = outcome === "success" && matchesBoRunTrigger(file?.code ?? "", stdout);
    if (!boTrigger) return;
    const picked = pickRunFinishedReaction(outcome, seq, { force: true, boTrigger: true });
    if (!picked) return;
    const t = window.setTimeout(() => setRunReaction(picked), 350);
    return () => window.clearTimeout(t);
  }, [arenaUser, cats.enabled, duckOpen, file?.code, firstError, globalContestOpen, icpcLockdown, inContestMode, presenting, result]);

  // Re-evaluate expected-output verdict live when compareOpts or expected text changes
  // so toggling Ignore case / Ignore whitespace / Float tolerance needs no extra sandbox run.
  const canLiveCompare =
    out !== null &&
    (out.verdict === "ok" || out.verdict === "accepted" || out.verdict === "wrong-answer");
  const effectiveExpected = showExpected && file?.expected.trim() ? file.expected : undefined;
  const outputDiff = useMemo(
    () =>
      canLiveCompare && effectiveExpected !== undefined && out
        ? firstDiff(effectiveExpected, out.stdout, compareOpts)
        : null,
    [canLiveCompare, effectiveExpected, out, compareOpts],
  );
  const effectiveVerdict = canLiveCompare
    ? effectiveExpected !== undefined
      ? outputDiff === null
        ? "accepted"
        : "wrong-answer"
      : "ok"
    : out?.verdict;
  const compareSummary = describeCompareOptions(compareOpts);

  const output = !result ? (
    inContestMode ? (
      <div className="border border-line/25 bg-surface/60 px-3 py-4 font-mono text-xs text-ink/65">
        {running ? (
          <span>Compiling &amp; running…</span>
        ) : (
          <span>
            Press <strong className="text-ink">Run</strong> or{" "}
            <kbd className="border border-line/35 bg-panel px-1 py-0.5 text-[11px] text-ink">Ctrl/⌘+Enter</kbd>{" "}
            {ioDock === "bottom" ? "to test with your input." : "to test with the input above."}
          </span>
        )}
      </div>
    ) : (
      <IdeWaitingCats
        enabled={cats.enabled && !cats.active && !duckOpen}
        running={running}
        selectedPet={cats.selectedPet}
        onSelectPet={cats.selectPet}
        onOpenDuck={() => openDuck({ buddy: cats.selectedPet !== "auto" ? cats.selectedPet : "luna" })}
      />
    )
  ) : !result.data.ok ? (
    result.data.compile ? (
      <>
        <Badge verdict="compile-error" />
        <Problems list={diagnostics} onPick={goTo} />
        <pre className="out">{result.data.compile}</pre>
      </>
    ) : (
      <p className="border-2 border-line bg-amber/40 px-3 py-2 text-sm">{result.data.error}</p>
    )
  ) : out?.verdict === "compile-error" ? (
    <>
      <Badge verdict="compile-error" />
      <Problems list={diagnostics} onPick={goTo} />
      <pre className="out">{result.data.compile || out.stderr}</pre>
    </>
  ) : (
    out && (
      <>
        <p className="flex flex-wrap items-center gap-2">
          <Badge verdict={effectiveVerdict ?? out.verdict} />
          {compareSummary && (effectiveVerdict === "accepted" || effectiveVerdict === "wrong-answer") && (
            <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-acm">
              {compareSummary}
            </span>
          )}
          <span className="font-term text-lg">{out.ms} ms</span>
          {out.exitCode !== 0 && out.verdict !== "time-limit" && <span className="font-term text-lg text-ink/70">exit code {out.exitCode}</span>}
        </p>
        {effectiveVerdict === "wrong-answer" && effectiveExpected !== undefined && (
          <OutputDiff expected={effectiveExpected} got={out.stdout} options={compareOpts} diff={outputDiff} />
        )}
        {result.data.compile && <pre className="out !border-amber">{result.data.compile}</pre>}
        <pre className="out min-h-16">{out.stdout || "(nothing printed)"}</pre>
        {out.truncated && <p className="text-xs text-ink/70">Output cut after 64,000 characters.</p>}
        {out.stderr && (
          <>
            <Problems list={diagnostics} onPick={goTo} />
            <pre className="out !border-signal">{out.stderr}</pre>
          </>
        )}
      </>
    )
  );

  const showProblemSample = (fileId: string, sample: IdeProblemSample, data: RunResult | null) => {
    if (activeIdRef.current !== fileId || !file) return;
    setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, ...sample } : f)));
    setShowExpected(true);
    setShowIo(true);
    setResult(data && { language: file.language, data });
  };

  const handleIcpcLoadSample = useCallback(
    (input: string, expected: string, runNow?: boolean) => {
      const cur = activeFileRef.current;
      if (!cur) {
        setNote({ text: "Open or create a file first to run sample tests." });
        return;
      }
      setFiles((prev) => prev.map((f) => (f.id === cur.id ? { ...f, input, expected } : f)));
      setShowExpected(Boolean(expected.trim()));
      setShowIo(true);
      setNote({ text: runNow ? "Loaded sample into I/O — running…" : "Loaded sample into I/O." });
      if (runNow) {
        void run({ input, expected });
      }
    },
    [run],
  );

  const runPolicy = idePolicy.features["ide.public_run"];
  const workspacePolicy = idePolicy.features["ide.workspaces"];
  const collabPolicy = idePolicy.features["ide.collab"];
  const shareLinksPolicy = idePolicy.features["ide.share_links"];
  const runPaused = !runPolicy.visible;
  const runPausedMessage = ideFeatureMessage(runPolicy, "Code execution is temporarily paused.");
  const sharePaused = !collabPolicy.canWrite && !shareLinksPolicy.visible;
  const sharePausedMessage = ideFeatureMessage(
    collabPolicy,
    ideFeatureMessage(shareLinksPolicy, "Sharing is temporarily paused."),
  );
  const workspacePolicyConfirmed =
    idePolicy.source === "user" || workspacePolicy.mode === "disabled" || workspacePolicy.mode === "read_only";
  const effectiveWorkspaceAccess =
    !workspacePolicyConfirmed && workspacePolicy.access === "hidden" ? "full" : workspacePolicy.access;
  const showCloudPolicyBanner = Boolean(arenaUser) && !workspacePolicy.canWrite && workspacePolicyConfirmed;

  const confirmDisconnectArena = () => {
    setPendingConfirm({
      title: "DISCONNECT ARENA ACCOUNT?",
      message: "Disconnect your PXL Arena account from this browser? Your local files stay intact, while cloud sync and automatic sign-in will pause until you sign in again.",
      confirmLabel: "Disconnect",
      onConfirm: () => {
        applySignedOutState({ pauseAutoSignIn: true });
        setPendingConfirm(null);
        setNote({ text: "Disconnected from PXL Arena. Your local files stay saved in this browser." });
      },
    });
  };

  const icpcHeaderBridge: IcpcHeaderBridge = {
    language: currentLang,
    hasFile: Boolean(file),
    running,
    runCooldownSec,
    runPaused,
    runPausedMessage,
    onRun: () => void run(),
    onChangeLanguage: changeLanguage,
    onNewFile: () => addFile(),
    onOpenHistory: () => file && setShowHistory(true),
    historyCount: file?.history?.length ?? 0,
    onResetFile: () => file && setPendingReset(true),
    onDownload: download,
    downloadDisabled: ideRestrictions.disableDownload,
    onSyncNow: arenaUser ? () => void syncNow({ announce: true }) : undefined,
    onWarmOfflineCpp: () => void warmOfflineCpp(),
    offlineCppCached,
    offlineCppWarmingLabel,
    isOffline: netOffline,
    isReconnecting: reconnecting || syncStatus === "offline",
    lastLocalSavedAt,
    isDevArena,
    arenaTarget,
    onExitDevArena: exitDevArena,
    activeContestTitle: activeContest?.title ?? null,
    activeContestStrict: Boolean(activeContest?.strictMode),
  };

  return (
    <div
      className="flex min-h-dvh flex-col bg-[var(--code-bg)] text-ink md:h-dvh md:overflow-hidden"
      style={{ "--out-size": presenting ? "1rem" : "0.8rem" } as React.CSSProperties}
    >
      <style>{`.out{max-height:24rem;overflow:auto;border:2px solid var(--color-line);background:var(--color-surface);padding:.5rem;font-family:var(--font-plex-mono),monospace;font-size:var(--out-size,.8rem);white-space:pre-wrap}`}</style>

      {/* Hidden file inputs kept outside header so shortcuts & explorer work in every mode */}
      <input
        ref={uploadRef}
        type="file"
        accept=".cpp,.cc,.cxx,.h,.hpp,.c,.java,.py"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) void importLocalFile(picked);
          e.target.value = "";
        }}
      />
      <input
        ref={backupImportRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) void importWorkspaceBackup(picked);
          e.target.value = "";
        }}
      />

      {/* Title bar: hidden in ICPC mode (merged into IcpcCockpit Bar 1), simplified in Arena Contest Mode, full in normal IDE */}
      {!(icpcSession && !presenting) && (
        activeContest && !presenting ? (
          <header className="relative z-30 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-navy px-3 py-1.5 text-paper">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex shrink-0 items-center gap-2" aria-label="PXL IDE">
                {logo}
              </span>
              <ContestModeBadge
                arenaOrigin={arenaOrigin}
                returnOrigin={returnOrigin}
                user={arenaUser}
                authPending={!authResolved}
                syncStatus={syncStatus}
                lastSyncedAt={lastSyncedAt}
                workspaceAccess={effectiveWorkspaceAccess}
                workspaceMessage={workspacePolicy.message}
                onSyncNow={() => void syncNow({ announce: true })}
                activeSession={activeContest}
                globalContestOpen={globalContestOpen}
                onJoinWithCode={(code) => {
                  pendingJoinCodeRef.current = code;
                  void pollContestMode(arenaToken, code);
                }}
                onDisconnectArena={confirmDisconnectArena}
                onBeforeSignIn={() => setAutoSignInPaused(storageKeysRef.current, false)}
              />
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {(netOffline || reconnecting || syncStatus === "offline") && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex h-8 items-center gap-1.5 border border-amber/70 bg-amber/15 px-2 font-mono text-[11px] font-semibold text-amber"
                >
                  <span
                    className={`inline-block h-2 w-2 rounded-full bg-amber ${!netOffline ? "motion-safe:animate-pulse" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{netOffline ? "Offline" : "Reconnecting…"}</span>
                </span>
              )}
              {isDevArena && (
                <span className="inline-flex h-8 shrink-0 items-center border border-amber bg-amber/20 font-mono text-[11px] font-bold text-amber">
                  <span className="px-2">DEV</span>
                  {arenaTarget === "dev" && (
                    <button
                      type="button"
                      onClick={exitDevArena}
                      aria-label="Switch back to production Arena"
                      className="h-full border-l border-amber/50 px-1.5 hover:bg-amber hover:text-navy"
                    >
                      ×
                    </button>
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => void run()}
                disabled={running || !file || runPaused || runCooldownSec > 0}
                aria-busy={running}
                title={
                  runPaused
                    ? runPausedMessage
                    : runCooldownSec > 0
                      ? `Rate limited — wait ${runCooldownSec}s before running again`
                      : "Compile & run code (Ctrl/⌘+Enter)"
                }
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 border px-3 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                  runPaused
                    ? "cursor-not-allowed border-amber/70 bg-amber/20 text-amber"
                    : "border-phosphor/70 bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-50"
                }`}
              >
                <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : runCooldownSec > 0 ? "⏳" : "▶"}</span>
                <span>
                  {running ? (
                    "Running…"
                  ) : runPaused ? (
                    <>
                      <span className="sm:hidden">Paused</span>
                      <span className="hidden sm:inline">Run Paused</span>
                    </>
                  ) : runCooldownSec > 0 ? (
                    `Wait ${runCooldownSec}s`
                  ) : (
                    "Run"
                  )}
                </span>
              </button>
              <label className="sr-only" htmlFor="contest-file-lang">Language</label>
              <select
                id="contest-file-lang"
                value={currentLang}
                disabled={!file}
                onChange={(e) => changeLanguage(e.target.value as Language)}
                className="h-8 border border-paper/30 bg-navy px-2 font-mono text-xs font-semibold text-paper hover:border-paper/70 disabled:opacity-40"
              >
                {(Object.keys(LANGUAGES) as Language[]).map((l) => (
                  <option key={l} value={l}>{LANGUAGES[l].label}</option>
                ))}
              </select>
              <ThemeMenu compact align="right" />
              <ContestMoreMenu
                onWarmOfflineCpp={() => void warmOfflineCpp()}
                offlineCppCached={offlineCppCached}
                offlineCppWarmingLabel={offlineCppWarmingLabel}
                onNewFile={() => addFile()}
                onOpenHistory={file ? () => setShowHistory(true) : undefined}
                historyCount={file?.history?.length ?? 0}
                onResetFile={file ? () => setPendingReset(true) : undefined}
                onDownload={file ? download : undefined}
                downloadDisabled={ideRestrictions.disableDownload}
                onSyncNow={arenaUser ? () => void syncNow({ announce: true }) : undefined}
              />
            </div>
          </header>
        ) : (
          <header className="relative z-30 flex h-11 shrink-0 items-center gap-1 border-b-[3px] border-line bg-navy px-1.5 text-paper sm:gap-1.5 sm:px-2.5 lg:gap-2.5 lg:px-3">
            <a href="https://psutacm.com" className="flex shrink-0 items-center gap-2" aria-label="PSUT ACM">
              {/* PXL wears today's seasonal or holiday outfit (LookFx). */}
              {logo}
              {!presenting && (
                <span className="font-pixel hidden text-[9px] lg:inline">
                  PXL <span className="text-phosphor">IDE</span>
                </span>
              )}
            </a>
            {presenting && file && (
              <span className="max-w-44 truncate font-mono text-sm font-semibold text-phosphor" title={file.name || "untitled"}>
                {file.name || "untitled"}
              </span>
            )}
            <label className="sr-only" htmlFor="file-lang">Language</label>
            <select
              id="file-lang"
              value={currentLang}
              disabled={!file}
              onChange={(e) => changeLanguage(e.target.value as Language)}
              className="h-8 min-w-0 max-w-[4.5rem] border-2 border-paper/40 bg-navy px-1 font-term text-lg text-paper disabled:opacity-40 sm:max-w-[7.5rem] md:max-w-none"
            >
              {(Object.keys(LANGUAGES) as Language[]).map((l) => (
                <option key={l} value={l}>{LANGUAGES[l].label}</option>
              ))}
            </select>
            <FileMenu
              onNew={() => addFile()}
              onNewFolder={() => {
                setShowExplorer(true);
                openMobileExplorerIfNarrow();
                setExplorerTab("files");
              }}
              onUpload={() => {
                if (ideRestrictions.disableUpload) {
                  if (activeContest) enqueueContestEvent("upload_attempt", { reason: "menu" });
                  setNote({ text: "File uploads are locked during Contest Mode." });
                  return;
                }
                uploadRef.current?.click();
              }}
              uploadDisabled={ideRestrictions.disableUpload}
              onDownload={download}
              downloadDisabled={ideRestrictions.disableDownload}
              onShare={!ideRestrictions.disableShare ? openShareModal : undefined}
              shareDisabled={!file}
              sharePaused={sharePaused}
              sharePausedMessage={sharePausedMessage}
              onExportWorkspace={exportWorkspace}
              onImportWorkspace={() => {
                if (ideRestrictions.disableUpload) {
                  if (activeContest) enqueueContestEvent("upload_attempt", { reason: "backup_import" });
                  setNote({ text: "Workspace imports are locked during Contest Mode." });
                  return;
                }
                backupImportRef.current?.click();
              }}
              onOpenTemplates={() => {
                if (ideRestrictions.disableTemplates) {
                  setNote({ text: "Templates are disabled during Contest Mode." });
                  return;
                }
                setShowExplorer(true);
                openMobileExplorerIfNarrow();
                setExplorerTab("templates");
              }}
              templatesDisabled={ideRestrictions.disableTemplates}
              onOpenHistory={() => file && setShowHistory(true)}
              historyCount={file?.history?.length ?? 0}
              onReset={() => file && setPendingReset(true)}
              onDelete={() => file && setPendingDelete(file)}
              onOpenTrash={() => setShowTrash(true)}
              trashCount={trash.length}
            />
            <ThemeMenu />
            <PrefsMenu
              onSaveTemplate={saveDefaultTemplate}
              onResetTemplate={() => resetDefaultTemplate()}
              hasCustomTemplate={templates.some((t) => t.language === currentLang && t.isDefault)}
              templatesDisabled={ideRestrictions.disableTemplates}
              languageLabel={langShort(currentLang)}
              autoTimer={autoTimer}
              onToggleAutoTimer={() => setAutoTimer((v) => !v)}
              catsEnabled={cats.enabled}
              onToggleCats={cats.requestToggle}
              offlineCppCached={offlineCppCached}
              offlineCppWarmingLabel={offlineCppWarmingLabel}
              onWarmOfflineCpp={() => void warmOfflineCpp()}
              preferLocalCpp={preferLocalCpp}
              onTogglePreferLocalCpp={togglePreferLocalCpp}
              icpcActive={Boolean(icpcSession)}
            />

            <span className="ml-auto flex min-w-0 items-center gap-1 font-term text-lg sm:gap-1.5 lg:gap-2">
              {(netOffline || reconnecting || syncStatus === "offline") && (() => {
                const isOffline = netOffline;
                const savedTime = lastLocalSavedAt
                  ? new Date(lastLocalSavedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
                  : null;
                return (
                  <span
                    role="status"
                    aria-live="polite"
                    title={
                      savedTime
                        ? `Last saved locally at ${savedTime} — your editor files are safely kept in this browser`
                        : "Your editor files are safely saved in this browser"
                    }
                    className={`inline-flex h-8 min-w-0 max-w-36 items-center gap-1.5 border-2 px-1.5 font-mono text-[11px] font-semibold sm:max-w-none sm:px-2 ${
                      isOffline
                        ? "border-amber bg-amber/20 text-amber"
                        : "border-amber/70 bg-amber/10 text-paper"
                    }`}
                  >
                    <span
                      className={`inline-block h-2 w-2 shrink-0 rounded-full bg-amber ${!isOffline ? "motion-safe:animate-pulse" : ""}`}
                      aria-hidden="true"
                    />
                    <span className="truncate sm:hidden">{isOffline ? "Offline · saved" : "Reconnecting…"}</span>
                    <span className="hidden truncate sm:inline">
                      {isOffline ? "Offline · code saved locally" : "Reconnecting… code saved locally"}
                    </span>
                    {savedTime && <span className="hidden shrink-0 opacity-75 tabular-nums xl:inline">· {savedTime}</span>}
                  </span>
                );
              })()}
              {presenting ? (
                <>
                  <span className="flex items-center border-2 border-paper/40" role="group" aria-label="Editor font size">
                    <button type="button" onClick={() => stepFont(-2)} disabled={presentSize <= 16} aria-label="Decrease font size" className="h-7 px-2 hover:text-phosphor disabled:opacity-40">
                      A−
                    </button>
                    <span className="border-x border-paper/30 px-2 font-mono text-xs tabular-nums">{presentSize}px</span>
                    <button type="button" onClick={() => stepFont(2)} disabled={presentSize >= 36} aria-label="Increase font size" className="h-7 px-2 hover:text-phosphor disabled:opacity-40">
                      A+
                    </button>
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowIo((v) => !v)}
                    aria-pressed={showIo}
                    className="h-8 shrink-0 border-2 border-paper/40 px-2 hover:text-phosphor aria-pressed:border-phosphor aria-pressed:text-phosphor"
                    title="Show or hide input and output (Alt+J)"
                  >
                    I/O
                  </button>
                  <button
                    type="button"
                    onClick={run}
                    disabled={running || !file || runPaused}
                    aria-busy={running}
                    title={
                      runPaused
                        ? runPausedMessage
                        : activeContest || icpcSession
                          ? "Compile & run code (Ctrl/⌘+Enter) — Sample runs only (shared contest CPU)"
                          : "Compile & run code (Ctrl/⌘+Enter)"
                    }
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 border-2 px-3 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      runPaused
                        ? "cursor-not-allowed border-amber/70 bg-amber/20 text-amber"
                        : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-60"
                    }`}
                  >
                    <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                    <span>{running ? "RUNNING…" : runPaused ? "RUN PAUSED" : "RUN"}</span>
                  </button>
                  <button type="button" onClick={togglePresent} className="h-8 shrink-0 border-2 border-phosphor px-2 font-pixel text-[9px] text-phosphor hover:bg-phosphor hover:text-navy" title="Exit presentation mode (Alt+P)">
                    ✕ EXIT
                  </button>
                </>
              ) : (
                <>
                  {isDevArena && (
                    <span className="inline-flex h-8 shrink-0 items-center border-2 border-amber bg-amber/20 font-mono text-xs font-bold text-amber">
                      <span className="px-2" title={`Connected to ${arenaOrigin} (this tab only)`}>
                        DEV ARENA
                      </span>
                      {arenaTarget === "dev" && (
                        <button
                          type="button"
                          onClick={exitDevArena}
                          aria-label="Switch back to production Arena"
                          title="Switch this tab back to arena.psutacm.com"
                          className="h-full border-l border-amber/50 px-1.5 hover:bg-amber hover:text-navy"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  )}
                  <ContestModeBadge
                    arenaOrigin={arenaOrigin}
                    returnOrigin={returnOrigin}
                    user={arenaUser}
                    authPending={!authResolved}
                    syncStatus={syncStatus}
                    lastSyncedAt={lastSyncedAt}
                    workspaceAccess={effectiveWorkspaceAccess}
                    workspaceMessage={workspacePolicy.message}
                    onSyncNow={() => void syncNow({ announce: true })}
                    activeSession={activeContest}
                    globalContestOpen={globalContestOpen}
                    onJoinWithCode={(code) => {
                      pendingJoinCodeRef.current = code;
                      void pollContestMode(arenaToken, code);
                    }}
                    onDisconnectArena={confirmDisconnectArena}
                    onBeforeSignIn={() => setAutoSignInPaused(storageKeysRef.current, false)}
                  />
                  {file && (
                    <IdeTimer
                      fileId={file.id}
                      value={file.timer}
                      onChange={(next) => update({ timer: next })}
                      startSignal={timerStart}
                      className="max-md:hidden"
                    />
                  )}
                  <button
                    type="button"
                    onClick={run}
                    disabled={running || !file || runPaused}
                    aria-busy={running}
                    title={runPaused ? runPausedMessage : "Compile & run code (Ctrl/⌘+Enter)"}
                    className={`inline-flex h-8 shrink-0 items-center gap-1 border-2 px-2 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber sm:gap-1.5 sm:px-3 ${
                      runPaused
                        ? "cursor-not-allowed border-amber/70 bg-amber/20 text-amber"
                        : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-60"
                    }`}
                  >
                    <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                    <span>
                      {running ? (
                        "RUNNING…"
                      ) : runPaused ? (
                        <>
                          <span className="sm:hidden">PAUSED</span>
                          <span className="hidden sm:inline">RUN PAUSED</span>
                        </>
                      ) : (
                        "RUN"
                      )}
                    </span>
                  </button>
                  {!ideRestrictions.disableShare && (
                    <button
                      type="button"
                      onClick={openShareModal}
                      disabled={!file}
                      aria-disabled={sharePaused || undefined}
                      aria-label="Share"
                      className={`hidden h-8 shrink-0 items-center gap-1.5 border-2 px-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:opacity-40 sm:inline-flex ${
                        sharePaused
                          ? "border-paper/30 text-paper/65 opacity-75 hover:border-amber/70 hover:text-amber"
                          : "border-paper/40 hover:border-phosphor hover:text-phosphor"
                      }`}
                      title={
                        sharePaused
                          ? sharePausedMessage
                          : "Share a live multi-user room or a static snapshot link (Alt+S)"
                      }
                    >
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="square" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                        <path d="M11 5.5L5 8.5M11 10.5L5 7.5" />
                        <circle cx="12" cy="4.5" r="1.75" />
                        <circle cx="4" cy="8" r="1.75" />
                        <circle cx="12" cy="11.5" r="1.75" />
                      </svg>
                      <span className="hidden md:inline">share</span>
                    </button>
                  )}
                  {!ideRestrictions.disablePresent && (
                    <button
                      type="button"
                      onClick={togglePresent}
                      className="hidden h-8 shrink-0 border-2 border-paper/40 px-2 hover:text-phosphor xl:inline-flex xl:items-center"
                      title="Presentation mode for projectors (Alt+P)"
                    >
                      present
                    </button>
                  )}
                  <a href={arenaOrigin} className="hidden hover:text-phosphor 2xl:inline">arena ↗</a>
                </>
              )}
            </span>
          </header>
        )
      )}

      <div aria-live="polite" aria-atomic="true">
        {(runPaused || (!presenting && showCloudPolicyBanner)) && (
          <div
            role="status"
            className="flex flex-col gap-1 border-b-2 border-line bg-amber/20 px-3 py-1.5 font-mono text-xs text-title"
          >
            {runPaused && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="border border-line bg-panel px-1.5 py-0.5 font-pixel text-[7px] tracking-widest text-title">
                  RUN PAUSED
                </span>
                <span className="min-w-0 flex-1 text-ink">{runPausedMessage}</span>
              </div>
            )}
            {!presenting && showCloudPolicyBanner && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="border border-line bg-panel px-1.5 py-0.5 font-pixel text-[7px] tracking-widest text-title">
                  {workspacePolicy.readOnly ? "CLOUD READ-ONLY" : "CLOUD PAUSED"}
                </span>
                <span className="min-w-0 flex-1 text-ink">
                  {workspacePolicy.readOnly
                    ? ideFeatureMessage(
                        workspacePolicy,
                        "Cloud workspaces are read-only — your edits stay saved locally in this browser.",
                      )
                    : ideFeatureMessage(
                        workspacePolicy,
                        "Cloud workspaces are currently paused — your edits stay saved locally in this browser.",
                      )}
                </span>
              </div>
            )}
          </div>
        )}
        {problemContext && !icpcSession && !activeContest && !presenting && (
          <div className="flex flex-wrap items-center gap-2 border-b-2 border-line/40 bg-panel px-3 py-1 font-mono text-xs text-ink">
            <span className="border border-line/60 bg-surface px-1.5 py-0.5 font-pixel text-[7px] tracking-wider text-title">
              {IDE_PROBLEM_SOURCE_LABELS[problemContext.source]}
            </span>
            <span className="font-semibold text-title">
              {problemContext.isPrivate ? (problemContext.label ?? "Private Problem") : problemContext.key}
            </span>
            {problemContext.label && !problemContext.isPrivate && (
              <span className="min-w-0 truncate text-ink/80">· {problemContext.label}</span>
            )}
            {problemContext.url && (
              <a
                href={problemContext.url}
                target="_blank"
                rel="noreferrer noopener"
                className="ml-auto shrink-0 underline hover:text-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Open statement ↗
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                if (activeIdRef.current) {
                  problemContextByFileRef.current.delete(activeIdRef.current);
                }
                problemContextRef.current = null;
                setProblemContext(null);
              }}
              title="Dismiss problem banner"
              aria-label="Dismiss problem context"
              className={`${problemContext.url ? "" : "ml-auto "}inline-flex min-h-7 min-w-7 shrink-0 cursor-pointer items-center justify-center border border-line/40 bg-surface text-xs leading-none text-ink hover:border-line hover:text-title focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber`}
            >
              ×
            </button>
          </div>
        )}
        {file && samplesByFile[file.id] && !icpcSession && !activeContest && !globalContestOpen && !presenting && (
          <SampleTests
            key={file.id}
            file={file}
            samples={samplesByFile[file.id]}
            compareOpts={compareOpts}
            disabled={running || runPaused}
            onRun={runSamples}
            onShow={showProblemSample}
          />
        )}
      </div>

      {icpcSession && (
        <div className={presenting ? "hidden" : "contents"}>
          <IcpcCockpit
            arenaOrigin={arenaOrigin}
            creds={icpcSession}
            currentCode={file?.code ?? null}
            currentLanguage={file?.language ?? null}
            currentFileName={file?.name ?? null}
            currentFileFolder={file?.folder ?? null}
            headerBridge={icpcHeaderBridge}
            onRestrictionsChange={setIcpcRestrictions}
            onLockdownChange={setIcpcLockdown}
            onTokenRefreshed={(nextToken) => {
              setIcpcSession((prev) => {
                if (!prev || prev.token === nextToken) return prev;
                const updated = { ...prev, token: nextToken };
                saveIcpcSession(updated);
                return updated;
              });
            }}
            onRestoreCode={(restoredCode) => {
              if (!file) {
                setNote({ text: "Open or create a file first to restore a saved draft." });
                return;
              }
              const fileId = file.id;
              const prevCode = file.code;
              setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, code: restoredCode } : f)));
              setNote({
                text: "Restored saved problem draft into editor.",
                onUndo: () => {
                  setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, code: prevCode } : f)));
                },
              });
            }}
            onSyncProblemFolders={(contestSlug, letters) => {
              if (letters.length === 0) return;
              const root = icpcContestRootFolder(contestSlug);
              const needed = [root, ...letters.map((l) => icpcProblemFolderPath(contestSlug, l))];
              setFolders((prev) => {
                const existing = new Set(prev);
                const missing = needed.filter((p) => !existing.has(p));
                return missing.length > 0 ? [...prev, ...missing] : prev;
              });
            }}
            onOpenProblemFolder={(contestSlug, letter) => {
              const root = icpcContestRootFolder(contestSlug);
              const folderPath = icpcProblemFolderPath(contestSlug, letter);
              setFolders((prev) => {
                const next = [...prev];
                if (!next.includes(root)) next.push(root);
                if (!next.includes(folderPath)) next.push(folderPath);
                return next.length === prev.length ? prev : next;
              });
              const existingInFolder = files.find((f) => f.folder === folderPath);
              if (existingInFolder) {
                setActiveId(existingInFolder.id);
                setOpenTabs((tabs) =>
                  tabs.includes(existingInFolder.id) ? tabs : [...tabs, existingInFolder.id],
                );
                return;
              }
              if (files.length >= MAX_FILES) {
                setNote({
                  text: `Workspace has ${MAX_FILES} files (limit reached) — delete an old file to auto-create Problem ${letter}.`,
                });
                return;
              }
              const lang: Language = file?.language ?? "cpp";
              const created = blank(
                lang,
                letter.trim().toUpperCase() || "solution",
                starterFor(lang),
                folderPath,
              );
              setFiles((prev) => [...prev, created]);
              setOpenTabs((tabs) => [...tabs, created.id]);
              setActiveId(created.id);
            }}
            onLoadSample={handleIcpcLoadSample}
            onRunSamples={runSamples}
            onSampleQuickActionChange={setIcpcSampleAction}
            problemPaneHost={icpcProblemPaneHost}
            explorerOpen={showExplorer}
            onToggleExplorer={toggleExplorer}
            onCloseExplorer={closeExplorer}
            filesCount={files.length}
            closeSideViewSignal={icpcCloseSideSignal}
            onDisconnect={() => {
              saveIcpcSession(null);
              setIcpcSession(null);
              setIcpcRestrictions(null);
              setIcpcLockdown(false);
              setActiveContest(null);
            }}
          />
        </div>
      )}

      {timerPrompt && !seriousContestMode && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b-2 border-line bg-phosphor/40 px-3 py-1.5 text-sm text-ink">
          <span>
            Started <strong className="font-mono">&ldquo;{timerPrompt}&rdquo;</strong> from your starter template — start the timer?
          </span>
          <button
            type="button"
            onClick={() => {
              setTimerStart((n) => n + 1);
              setTimerPrompt(null);
            }}
            className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs font-semibold hover:bg-acm hover:text-white"
          >
            ▶ Start timer
          </button>
          <button
            type="button"
            onClick={() => {
              setAutoTimer(true);
              setTimerStart((n) => n + 1);
              setTimerPrompt(null);
              setNote({ text: "Auto-start timer enabled. Toggle anytime in ⚙ Prefs." });
            }}
            className="border-2 border-line bg-surface px-2 py-0.5 font-mono text-xs hover:bg-acm hover:text-white"
          >
            Always auto-start
          </button>
          <button type="button" onClick={() => setTimerPrompt(null)} className="ml-auto px-1.5 text-sm text-ink/70 hover:text-ink" aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {note && (
        <div
          role="status"
          className="ph-no-capture ph-mask fixed right-4 bottom-9 z-40 flex max-w-md items-center gap-3 border-[3px] border-line bg-navy px-3.5 py-2.5 text-sm text-paper shadow-[4px_4px_0_0_var(--color-shadow)]"
        >
          <span className="min-w-0 flex-1 break-words">{note.text}</span>
          {(note.undoId || note.onUndo) && (
            <button
              type="button"
              onClick={() => {
                if (note.onUndo) note.onUndo();
                else if (note.undoId) restoreFromTrash(note.undoId);
              }}
              className="shrink-0 border-2 border-phosphor px-2 py-0.5 font-mono text-xs font-semibold text-phosphor hover:bg-phosphor hover:text-navy"
            >
              Undo
            </button>
          )}
          <button type="button" onClick={() => setNote(null)} className="shrink-0 px-1 text-base leading-none text-paper/70 hover:text-paper" aria-label="Dismiss notification">
            ×
          </button>
        </div>
      )}

      {pendingReset && file && (
        <div role="dialog" aria-modal="true" aria-label="Reset file to starter template" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setPendingReset(false)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">RESET TO TEMPLATE?</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Are you sure you want to reset <strong className="font-mono">&ldquo;{file.name || "untitled"}&rdquo;</strong> back to your{" "}
              {templates.some((t) => t.language === file.language && t.isDefault) ? "saved default" : "built-in"} {LANGUAGES[file.language].label} template?
            </p>
            <div className="mt-4 flex items-center justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingReset(false)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const targetFile = file;
                  const prevCode = targetFile.code;
                  snapshotActiveFile("reset");
                  update({ code: starterFor(targetFile.language) });
                  setPendingReset(false);
                  setNote({
                    text: `Reset "${targetFile.name || "untitled"}" to starter template (previous code saved in File History).`,
                    onUndo: () => {
                      setFiles((fs) => fs.map((f) => (f.id === targetFile.id ? { ...f, code: prevCode, updatedAt: Date.now() } : f)));
                      setNote({ text: `Reverted "${targetFile.name || "untitled"}" to previous code.` });
                    },
                  });
                }}
                className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110"
              >
                Reset file
              </button>
            </div>
          </div>
        </div>
      )}

      {showHistory && file && (
        <FileHistoryModal
          file={file}
          onClose={() => setShowHistory(false)}
          onSaveSnapshotNow={() => snapshotActiveFile("auto", true)}
          onRestore={restoreRevision}
          onOpenAsNewFile={(rev) => {
            addFile(file.folder, rev.language, rev.code, `${file.name || "file"}-rev`.slice(0, 40));
            setShowHistory(false);
          }}
        />
      )}

      {showTrash && (
        <div role="dialog" aria-modal="true" aria-label="Trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setShowTrash(false)}>
          <div className="max-h-[80dvh] w-full max-w-lg overflow-y-auto border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b-2 border-line/30 pb-2">
              <h2 className="font-pixel text-[10px] tracking-widest">TRASH ({trash.length})</h2>
              <div className="flex items-center gap-3 font-mono text-xs">
                {trash.length > 0 && (
                  <button type="button" onClick={emptyTrash} className="text-signal hover:underline">
                    empty trash
                  </button>
                )}
                <button type="button" onClick={() => setShowTrash(false)} className="font-semibold hover:underline">
                  close
                </button>
              </div>
            </div>
            <p className="pt-2 text-xs text-ink/70">
              Deleted files, folders, templates, and closed live rooms are kept for {TRASH_TTL_DAYS} days, then cleared automatically.
              {arenaUser ? " Synced to your Arena account." : ""}
            </p>
            {trash.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1 font-mono text-[11px]">
                {(
                  [
                    ["all", `All (${trash.length})`],
                    ["file", `Files (${trash.filter((t) => t.kind === "file").length})`],
                    ["folder", `Folders (${trash.filter((t) => t.kind === "folder").length})`],
                    ["template", `Templates (${trash.filter((t) => t.kind === "template").length})`],
                    ["room", `Live Rooms (${trash.filter((t) => t.kind === "room").length})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTrashFilter(k)}
                    className={`border px-1.5 py-0.5 ${
                      trashFilter === k ? "border-line bg-navy text-paper" : "border-line/30 bg-surface text-ink/75 hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {(() => {
              const visibleTrash = trashFilter === "all" ? trash : trash.filter((t) => t.kind === trashFilter);
              if (visibleTrash.length === 0) {
                return (
                  <p className="py-6 text-center font-mono text-sm text-ink/70">
                    {trash.length === 0 ? "Trash is empty." : "No items in this category."}
                  </p>
                );
              }
              return (
                <ul className="divide-y divide-line/20 pt-2">
                  {visibleTrash.map((t) => {
                    const badge =
                      t.kind === "file"
                        ? langShort(t.language)
                        : t.kind === "template"
                          ? `TPL·${langShort(t.language)}`
                          : t.kind === "folder"
                            ? "DIR"
                            : "LIVE";
                    const title =
                      t.kind === "file"
                        ? t.name || "untitled"
                        : t.kind === "template"
                          ? t.name
                          : t.kind === "folder"
                            ? t.path
                            : t.title;
                    const subtitle =
                      t.kind === "file"
                        ? t.folder
                          ? `in ${t.folder}`
                          : null
                        : t.kind === "folder"
                          ? `${t.files.length} file${t.files.length === 1 ? "" : "s"}`
                          : t.kind === "template"
                            ? t.isDefault
                              ? "default starter"
                              : "template"
                            : `${t.files.length} file${t.files.length === 1 ? "" : "s"}`;
                    return (
                      <li key={t.id} className="flex items-center gap-2 py-2 font-mono text-sm">
                        <span className="shrink-0 bg-acm/15 px-1.5 py-0.5 text-[10px] font-bold text-acm">{badge}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{title}</span>
                          {subtitle && <span className="block truncate text-[11px] text-ink/60">{subtitle}</span>}
                        </span>
                        {t.kind === "room" ? (
                          <>
                            <button
                              type="button"
                              disabled={restoringRoomId === t.id}
                              onClick={() => void reopenTrashedRoom(t)}
                              className="border-2 border-line bg-acm px-2 py-0.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                              title="Create a fresh Live Room with these files"
                            >
                              {restoringRoomId === t.id ? "opening…" : "reopen"}
                            </button>
                            <button
                              type="button"
                              onClick={() => restoreFromTrash(t.id)}
                              className="border-2 border-line bg-surface px-2 py-0.5 text-xs hover:bg-acm hover:text-white"
                              title="Import these files into your local IDE"
                            >
                              import
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => restoreFromTrash(t.id)}
                            className="border-2 border-line bg-surface px-2 py-0.5 text-xs hover:bg-acm hover:text-white"
                          >
                            restore
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => purgeFromTrash(t.id)}
                          className="px-1 text-xs text-signal hover:underline"
                          aria-label={`Delete ${title} forever`}
                        >
                          ✕
                        </button>
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
          </div>
        </div>
      )}

      {pendingDelete && (
        <div role="dialog" aria-modal="true" aria-label="Move file to trash" className="fixed inset-0 z-50 grid place-items-center bg-navy/60 p-4" onClick={() => setPendingDelete(null)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">MOVE TO TRASH?</h2>
            <p className="mt-3 text-sm leading-relaxed">
              Move <strong className="font-mono">&ldquo;{pendingDelete.name || "untitled"}&rdquo;</strong> to Trash?
            </p>
            <p className="mt-1.5 text-xs text-ink/75">
              You can restore it anytime from <strong>Trash</strong> at the bottom of the Explorer.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingDelete(null)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => removeFile(pendingDelete)}
                className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110"
              >
                Move to trash
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingConfirm && (
        <div role="dialog" aria-modal="true" aria-label={pendingConfirm.title} className="fixed inset-0 z-[60] grid place-items-center bg-navy/60 p-4" onClick={() => setPendingConfirm(null)}>
          <div className="w-full max-w-sm border-[3px] border-line bg-panel p-4 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-pixel text-[10px] tracking-widest text-title">{pendingConfirm.title}</h2>
            <p className="mt-3 text-sm leading-relaxed">{pendingConfirm.message}</p>
            <div className="mt-4 flex items-center justify-end gap-2 font-mono text-xs">
              <button type="button" onClick={() => setPendingConfirm(null)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-ink/5">
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={pendingConfirm.onConfirm}
                className="border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110"
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingAccountSwitch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pxl-account-switch-title"
          className="fixed inset-0 z-[65] grid place-items-center bg-navy/70 p-4"
        >
          <div className="w-full max-w-md border-[3px] border-line bg-panel p-5 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]">
            <h2 id="pxl-account-switch-title" className="font-pixel text-[10px] tracking-widest text-title">
              SWITCH ARENA ACCOUNT?
            </h2>
            <p className="mt-3 text-sm leading-relaxed">
              This browser has unsynced local edits from another Arena account. Switching to{" "}
              <strong>
                {pendingAccountSwitch.incomingUser.handle
                  ? `@${pendingAccountSwitch.incomingUser.handle}`
                  : pendingAccountSwitch.incomingUser.name}
              </strong>{" "}
              will replace these unsynced local edits with their cloud workspace. Export a backup first if you want to keep them.
            </p>
            {accountSwitchBackupExported && (
              <p role="status" className="mt-2 font-mono text-xs font-semibold text-phosphor">
                Backup exported ✓
              </p>
            )}
            <div className="mt-4 flex flex-col-reverse gap-2 font-mono text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  exportWorkspace();
                  if (!ideRestrictions.disableDownload) setAccountSwitchBackupExported(true);
                }}
                className="border-2 border-line bg-surface px-3 py-1.5 text-ink hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Export backup (.json)
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => applySignedOutState({ pauseAutoSignIn: true })}
                className="border-2 border-line bg-surface px-3 py-1.5 text-ink hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Stay disconnected
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingAccountSwitch;
                  pendingAccountSwitchRef.current = false;
                  setPendingAccountSwitch(null);
                  setAccountSwitchBackupExported(false);
                  if (target.deferredCloudFetch) {
                    const keys = storageKeysRef.current;
                    try {
                      localStorage.setItem(keys.arenaToken, target.token);
                    } catch {}
                    const nextMeta: ArenaAuthMeta = {
                      method: "cookie",
                      ...(target.expiresAtMs ? { expiresAt: target.expiresAtMs } : {}),
                    };
                    writeArenaAuthMeta(keys, nextMeta);
                    setAutoSignInPaused(keys, false);
                    arenaAuthMetaRef.current = nextMeta;
                    arenaTokenRef.current = target.token;
                    arenaUserIdRef.current = target.incomingUser.id;
                    updateIdePolicy(baselineIdePolicyForAuth(readCachedIdePolicy(endpointsRef.current.target), true));
                    // Clear Account A's local state before pulling Account B's cloud workspace.
                    adoptCloudWorkspaceCleanly(target.incomingUser, null);
                    cloudHydratedForRef.current = null;
                    setArenaToken(target.token);
                    setArenaUser(target.incomingUser);
                    setAuthResolved(true);
                    void pollContestMode(target.token);
                    setNote({
                      text: `Switched workspace cleanly to ${target.incomingUser.handle ? `@${target.incomingUser.handle}` : target.incomingUser.name}.`,
                    });
                    return;
                  }
                  adoptCloudWorkspaceCleanly(target.incomingUser, target.cloud, target.legacyImported);
                  setNote({
                    text: `Switched workspace cleanly to ${target.incomingUser.handle ? `@${target.incomingUser.handle}` : target.incomingUser.name}.`,
                  });
                }}
                className="max-w-full truncate border-2 border-line bg-signal px-3 py-1.5 font-semibold text-white hover:brightness-110 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Switch to{" "}
                {pendingAccountSwitch.incomingUser.handle
                  ? `@${pendingAccountSwitch.incomingUser.handle}`
                  : pendingAccountSwitch.incomingUser.name}
              </button>
            </div>
          </div>
        </div>
      )}

      {globalContestOpen && !arenaUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Contest Mode sign-in required"
          className="fixed inset-0 z-50 grid place-items-center bg-navy/85 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md border-[3px] border-signal bg-panel p-5 text-ink shadow-[6px_6px_0_0_var(--color-shadow)]">
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 animate-pulse rounded-full bg-signal" />
              <h2 className="font-pixel text-[10px] tracking-widest text-signal">CONTEST MODE ACTIVE</h2>
            </div>
            <p className="mt-3 text-sm leading-relaxed">
              A PSUT ACM Contest Mode session is currently live. Sign in with your verified <strong>PXL Arena</strong> account to continue using PXL IDE.
            </p>
            <p className="mt-2 font-mono text-xs text-ink/75">
              Your local files stay safe in this browser. Once signed in, Contest Mode starts automatically — no join link needed.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <a
                href={arenaLaunchUrl(arenaOrigin, returnOrigin)}
                onClick={() => setAutoSignInPaused(storageKeysRef.current, false)}
                className="inline-flex items-center gap-2 border-2 border-line bg-acm px-4 py-2 font-mono text-xs font-bold text-white shadow-[3px_3px_0_0_var(--color-shadow)] hover:brightness-110"
              >
                <span>Sign in with Arena to continue</span>
                <span>→</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {!presenting && mobileExplorerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Files and templates"
          className="fixed inset-0 z-40 flex bg-navy/55 md:hidden"
          onClick={() => closeMobileExplorer(true)}
        >
          <div ref={mobileDrawerRef} tabIndex={-1} className="h-full outline-none" onClick={(e) => e.stopPropagation()}>
            <FileExplorer
              mobileDrawer
              files={files}
              folders={folders}
              activeFileId={activeId}
              width={explorerWidth}
              trashCount={trash.length}
              renamingFileId={renamingFileId}
              renameDraft={renameDraft}
              onRenameDraftChange={setRenameDraft}
              onCommitRename={commitRename}
              onCancelRename={() => setRenamingFileId(null)}
              onStartRename={startRename}
              onSelectFile={(id) => {
                openAndSelect(id);
                setMobileExplorerOpen(false);
              }}
              onNewFile={(folder) => addFile(folder)}
              onCreateFolder={createFolder}
              onRenameFolder={renameFolder}
              onDeleteFolder={deleteFolder}
              onMoveFile={moveFile}
              onDeleteFile={(f) => {
                setMobileExplorerOpen(false);
                setPendingDelete(f);
              }}
              onUpload={() => {
                if (ideRestrictions.disableUpload) {
                  if (activeContest) enqueueContestEvent("upload_attempt", { reason: "explorer" });
                  setNote({ text: "File uploads are locked during Contest Mode." });
                  return;
                }
                setMobileExplorerOpen(false);
                uploadRef.current?.click();
              }}
              uploadDisabled={ideRestrictions.disableUpload}
              onResetFile={() => {
                setMobileExplorerOpen(false);
                if (file) setPendingReset(true);
              }}
              onOpenHistory={() => {
                setMobileExplorerOpen(false);
                if (file) setShowHistory(true);
              }}
              onOpenTrash={() => {
                setMobileExplorerOpen(false);
                setShowTrash(true);
              }}
              onCollapse={() => closeMobileExplorer(true)}
              searchFocusSignal={searchFocusSignal}
              onOpenMatch={(fileId, line, col) => {
                openSearchMatch(fileId, line, col);
                setMobileExplorerOpen(false);
              }}
              onReplaceInFiles={replaceInWorkspaceFiles}
              explorerTab={ideRestrictions.disableTemplates && explorerTab === "templates" ? "files" : explorerTab}
              onExplorerTabChange={(nextTab) => {
                if (nextTab === "templates" && ideRestrictions.disableTemplates) {
                  setNote({ text: "Templates are disabled during Contest Mode." });
                  return;
                }
                setExplorerTab(nextTab);
              }}
              templates={templates}
              currentLanguage={currentLang}
              onSaveAsTemplate={saveAsTemplate}
              onInsertTemplate={(tpl) => {
                setMobileExplorerOpen(false);
                insertTemplate(tpl);
              }}
              onNewFileFromTemplate={(t) => {
                addFile(undefined, t.language, t.code, t.name);
                setMobileExplorerOpen(false);
              }}
              onSetDefaultTemplate={setDefaultTemplate}
              onDeleteTemplate={deleteTemplate}
              onResetBuiltInDefault={resetDefaultTemplate}
            />
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Unified ICPC Activity Rail + Contestant Console (Prob / Subs / Clars | Files) */}
        {!presenting && icpcSession && <div ref={setIcpcProblemPaneHost} className="contents" />}

        {/* Explorer + Templates sidebar (desktop; in ICPC mode toggled from the unified left rail) */}
        {!presenting && !showExplorer && !icpcSession && (
          <button
            type="button"
            onClick={() => setShowExplorer(true)}
            className="hidden w-8 shrink-0 flex-col items-center justify-start gap-2 border-r-2 border-line/40 bg-panel pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm md:flex"
            aria-label="Show file explorer"
            title="Show file explorer & templates (Alt+B)"
          >
            <span className="font-mono text-base leading-none">›</span>
            <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">FILES</span>
          </button>
        )}
        {!presenting && showExplorer && (
          <>
            <FileExplorer
              files={files}
              folders={folders}
              activeFileId={activeId}
              width={explorerWidth}
              trashCount={trash.length}
              renamingFileId={renamingFileId}
              renameDraft={renameDraft}
              onRenameDraftChange={setRenameDraft}
              onCommitRename={commitRename}
              onCancelRename={() => setRenamingFileId(null)}
              onStartRename={startRename}
              onSelectFile={openAndSelect}
              onNewFile={(folder) => addFile(folder)}
              onCreateFolder={createFolder}
              onRenameFolder={renameFolder}
              onDeleteFolder={deleteFolder}
              onMoveFile={moveFile}
              onDeleteFile={(f) => setPendingDelete(f)}
              onUpload={() => {
                if (ideRestrictions.disableUpload) {
                  if (activeContest) enqueueContestEvent("upload_attempt", { reason: "explorer" });
                  setNote({ text: "File uploads are locked during Contest Mode." });
                  return;
                }
                uploadRef.current?.click();
              }}
              uploadDisabled={ideRestrictions.disableUpload}
              onResetFile={() => file && setPendingReset(true)}
              onOpenHistory={() => file && setShowHistory(true)}
              onOpenTrash={() => setShowTrash(true)}
              onCollapse={() => setShowExplorer(false)}
              searchFocusSignal={searchFocusSignal}
              onOpenMatch={openSearchMatch}
              onReplaceInFiles={replaceInWorkspaceFiles}
              explorerTab={ideRestrictions.disableTemplates && explorerTab === "templates" ? "files" : explorerTab}
              onExplorerTabChange={(nextTab) => {
                if (nextTab === "templates" && ideRestrictions.disableTemplates) {
                  setNote({ text: "Templates are disabled during Contest Mode." });
                  return;
                }
                setExplorerTab(nextTab);
              }}
              templates={templates}
              currentLanguage={currentLang}
              onSaveAsTemplate={saveAsTemplate}
              onInsertTemplate={insertTemplate}
              onNewFileFromTemplate={(t) => addFile(undefined, t.language, t.code, t.name)}
              onSetDefaultTemplate={setDefaultTemplate}
              onDeleteTemplate={deleteTemplate}
              onResetBuiltInDefault={resetDefaultTemplate}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the file explorer"
              aria-valuenow={Math.round(explorerWidth)}
              tabIndex={0}
              onPointerDown={startExplorerResize}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") setExplorerWidth((w) => clampExplorer(w + 20));
                if (e.key === "ArrowLeft") setExplorerWidth((w) => clampExplorer(w - 20));
              }}
              className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
            />
          </>
        )}

        {/* Editor + I/O container: stacks vertically with side-by-side bottom I/O on phones & tablets (<lg), and supports right-docked I/O on laptops/desktops (lg+). */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        {/* Center column: Code Editor + optional Bottom-docked I/O */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Editor with open tabs (closing a tab never deletes the file!) */}
        <section
          aria-label="Editor"
          className={`flex min-h-[46dvh] min-w-0 flex-1 flex-col overflow-hidden md:min-h-0 ${draggingOsFile ? "ring-4 ring-inset ring-acm" : ""}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            if (!activeContest) setDraggingOsFile(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingOsFile(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDraggingOsFile(false);
            const picked = e.dataTransfer.files?.[0];
            if (picked) void importLocalFile(picked);
          }}
        >
          {(!presenting || openTabFiles.length > 1) && (
            <div role="tablist" aria-label="Open files" className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b-2 border-line/35 bg-panel">
              {!presenting && !icpcSession && (
                <button
                  ref={mobileExplorerBtnRef}
                  type="button"
                  onClick={() => setMobileExplorerOpen(true)}
                  aria-label="Open files, search, and templates"
                  title="Files, search & templates"
                  className="inline-flex shrink-0 items-center gap-1 border-r border-line/30 px-2.5 font-mono text-xs text-ink/75 hover:bg-ink/5 hover:text-acm md:hidden"
                >
                  <span aria-hidden="true">📁</span>
                </button>
              )}
              {openTabFiles.map((f) => {
                const isActive = f.id === activeId;
                return (
                  <div
                    key={f.id}
                    className={`flex shrink-0 items-center border-r border-line/30 transition ${
                      isActive
                        ? "border-t-2 border-t-acm bg-[var(--code-bg)] font-semibold text-ink"
                        : "border-t-2 border-t-transparent text-ink/65 hover:bg-ink/5 hover:text-ink"
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => openAndSelect(f.id)}
                      className="flex h-full items-center gap-1.5 pl-3 pr-1.5 font-mono text-xs"
                    >
                      {f.folder && <span className="text-[11px] text-ink/50">{f.folder}/</span>}
                      <span>{f.name || "untitled"}</span>
                      <span className="rounded-xs bg-acm/15 px-1 py-0.5 text-[10px] font-bold text-acm">{langShort(f.language)}</span>
                    </button>
                    {!presenting && (
                      <button
                        type="button"
                        onClick={() => closeTab(f.id)}
                        aria-label={`Close ${f.name || "untitled"} tab`}
                        title="Close tab (keeps file in Explorer)"
                        className="mr-1.5 flex h-5 w-5 items-center justify-center rounded-xs font-mono text-sm text-ink/45 hover:bg-ink/10 hover:text-ink"
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
              {!presenting && (
                <>
                  {!ideRestrictions.disableUpload && (
                    <button
                      type="button"
                      onClick={() => uploadRef.current?.click()}
                      className="inline-flex shrink-0 items-center gap-1 px-2.5 font-mono text-xs text-ink/75 hover:bg-ink/5 hover:text-acm md:hidden"
                      aria-label="Upload file"
                      title="Upload file"
                    >
                      <span>↑</span>
                      <span>upload</span>
                    </button>
                  )}
                  <button type="button" onClick={() => addFile()} className="shrink-0 px-3 font-mono text-sm text-ink/70 hover:bg-ink/5 md:hidden" aria-label="New file">
                    ＋
                  </button>
                  {file && (
                    <span className="ml-auto flex shrink-0 items-center border-l border-line/30">
                      <button
                        type="button"
                        onClick={toggleVim}
                        aria-pressed={vimMode}
                        aria-label={vimMode ? "Disable Vim motions" : "Enable Vim motions"}
                        title={vimMode ? "Vim motions enabled — click to switch to standard editing" : "Enable Vim motions"}
                        className={`inline-flex h-full items-center border-r border-line/30 px-2 font-mono text-xs transition-colors ${
                          vimMode
                            ? "bg-acm/15 font-bold text-acm hover:bg-acm/25"
                            : "text-ink/55 hover:bg-ink/5 hover:text-ink"
                        }`}
                      >
                        VIM
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerEditorSearch("find")}
                        className="inline-flex h-full items-center gap-1 px-2.5 font-mono text-xs text-ink/70 hover:bg-ink/5 hover:text-acm"
                        aria-label="Find in file"
                        title="Find & Replace in file (Ctrl/⌘+F, Ctrl/⌘+H)"
                      >
                        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                          <circle cx="7" cy="7" r="4.5" />
                          <path d="M10.5 10.5L14 14" strokeLinecap="square" />
                        </svg>
                        <span className="hidden sm:inline">Find</span>
                      </button>
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          <div className="ph-no-capture ph-mask min-h-0 flex-1 overflow-hidden">
            {file ? (
              <Editor
                docId={file.id}
                value={file.code}
                language={file.language}
                onChange={(code) => update({ code })}
                onRun={runFromShortcut}
                label={`Code: ${file.name}`}
                diagnostics={diagnostics}
                jump={jump}
                searchSignal={searchSignal}
                fontSize={presenting ? presentSize : 15}
                onCopyText={handleEditorCopy}
                onPasteText={handleEditorPaste}
                onCodeBurst={handleEditorBurst}
                vimMode={vimMode}
                onSave={saveAndSync}
              />
            ) : (
              <div className="grid h-full min-h-[280px] place-items-center bg-[var(--code-bg)] p-6 text-center font-mono text-sm text-ink/75 md:min-h-0">
                <div className="space-y-3">
                  <p>No file tab is open.</p>
                  <div className="flex flex-wrap justify-center gap-2 text-xs">
                    <button type="button" onClick={() => addFile()} className="border-2 border-line bg-acm px-3 py-1.5 font-semibold text-white">
                      + New file
                    </button>
                    {files[0] && (
                      <button type="button" onClick={() => openAndSelect(files[0].id)} className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-panel">
                        Open {files[0].name}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIcpcCloseSideSignal((n) => n + 1);
                        setShowExplorer(true);
                        openMobileExplorerIfNarrow();
                        setExplorerTab("templates");
                      }}
                      className="border-2 border-line bg-surface px-3 py-1.5 hover:bg-panel"
                    >
                      ★ Templates
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Bottom-docked I/O (default in contests; movable to Right side anytime) */}
        {ioDock === "bottom" && (
          <>
            {showIo && (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize the bottom input and output panel"
                aria-valuemin={150}
                aria-valuemax={600}
                aria-valuenow={Math.round(ioHeight)}
                tabIndex={0}
                onPointerDown={startIoHeightResize}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setIoHeight((h) => clampIoHeight(h + 24));
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setIoHeight((h) => clampIoHeight(h - 24));
                  }
                }}
                className="relative z-10 hidden h-1.5 shrink-0 cursor-row-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
              />
            )}
            {!showIo && (
              <div className="relative z-10 flex h-8 shrink-0 items-center justify-between gap-2 border-t-2 border-line/40 bg-panel px-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowIo(true)}
                    className="inline-flex h-6 items-center gap-1.5 font-mono text-xs font-semibold text-ink/80 hover:text-acm"
                    aria-label="Show input and output panel"
                    title="Show input & output (Alt+J)"
                  >
                    <span className="text-sm leading-none">⌃</span>
                    <span className="font-pixel text-[8px] tracking-widest">I/O</span>
                  </button>
                  {seriousContestMode && !presenting && (
                    <>
                      <button
                        type="button"
                        onClick={() => void run()}
                        disabled={running || !file || runPaused}
                        aria-label={runPaused ? "Code execution paused" : "Run code"}
                        title={runPaused ? runPausedMessage : "Run code and show output (Ctrl/⌘+Enter)"}
                        className={`inline-flex h-6 items-center gap-1 border px-2 font-mono text-[11px] font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                          runPaused
                            ? "cursor-not-allowed border-amber bg-amber/15 text-title"
                            : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-45"
                        }`}
                      >
                        <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                        <span>{running ? "Running…" : runPaused ? "Paused" : "Run"}</span>
                      </button>
                      {icpcSampleAction && (
                        <button
                          type="button"
                          onClick={icpcSampleAction.runAll}
                          disabled={icpcSampleAction.testing || running || runPaused || !file?.code.trim()}
                          title={
                            runPaused
                              ? runPausedMessage
                              : `Run all ${icpcSampleAction.sampleCount} official sample tests for Problem ${icpcSampleAction.problemLetter}`
                          }
                          className={`inline-flex h-6 items-center gap-1 border px-2 font-mono text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                            icpcSampleAction.summary?.status === "passed"
                              ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                              : icpcSampleAction.summary
                                ? "border-signal bg-signal/15 text-signal"
                                : "border-line/50 bg-surface text-ink hover:border-acm"
                          }`}
                        >
                          {icpcSampleAction.testing
                            ? "Testing…"
                            : icpcSampleAction.summary
                              ? `Samples ${icpcSampleAction.summary.passedCount}/${icpcSampleAction.summary.totalCount}`
                              : `Test Samples (${icpcSampleAction.sampleCount})`}
                        </button>
                      )}
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={toggleIoDock}
                  aria-label="Move input and output panel to right side"
                  title="Move I/O panel to right side"
                  className="hidden h-6 items-center gap-1 border border-line/40 bg-surface px-1.5 font-mono text-[11px] font-semibold text-ink/75 hover:border-acm hover:text-acm lg:inline-flex"
                >
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                    <rect x="2" y="2.5" width="12" height="11" />
                    <path d="M10 2.5v11" />
                    <rect x="10.5" y="3" width="3" height="10" fill="currentColor" stroke="none" />
                  </svg>
                  <span>Right</span>
                </button>
              </div>
            )}
            {showIo && (
              <section
                aria-label="Input and output"
                className="relative z-10 flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-t-2 border-line/40 bg-panel md:h-[var(--io-h)] md:border-t-0"
                style={{ "--io-h": `${ioHeight}px` } as React.CSSProperties}
              >
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/30 px-2.5 py-1.5">
                  <div className="flex items-center gap-2.5">
                    <span className="font-pixel text-[8px] tracking-widest text-ink/75">
                      INPUT / OUTPUT
                    </span>
                    <label className="flex cursor-pointer items-center gap-1.5 py-0.5 font-mono text-[11px] text-ink/75">
                      <input type="checkbox" className="shrink-0" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} />
                      <span>{seriousContestMode ? "Expected" : "compare with expected"}</span>
                    </label>
                  </div>
                  <span className="flex items-center gap-1.5">
                    {seriousContestMode && !presenting && (
                      <>
                        <button
                          type="button"
                          onClick={() => void run()}
                          disabled={running || !file || runPaused}
                          aria-busy={running}
                          title={runPaused ? runPausedMessage : "Compile & run with the input below (Ctrl/⌘+Enter)"}
                          className={`inline-flex h-7 items-center gap-1 border px-2.5 font-mono text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                            runPaused
                              ? "cursor-not-allowed border-amber bg-amber/15 text-title"
                              : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-50"
                          }`}
                        >
                          <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                          <span>{running ? "Running…" : runPaused ? "Paused" : "Run"}</span>
                        </button>
                        {icpcSampleAction && (
                          <button
                            type="button"
                            onClick={icpcSampleAction.runAll}
                            disabled={icpcSampleAction.testing || running || runPaused || !file?.code.trim()}
                            title={
                              runPaused
                                ? runPausedMessage
                                : `Run all ${icpcSampleAction.sampleCount} official sample tests for Problem ${icpcSampleAction.problemLetter}`
                            }
                            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                              icpcSampleAction.summary?.status === "passed"
                                ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                : icpcSampleAction.summary
                                  ? "border-signal bg-signal/15 text-signal"
                                  : "border-line/50 bg-surface text-ink hover:border-acm"
                            }`}
                          >
                            {icpcSampleAction.testing
                              ? "Testing…"
                              : icpcSampleAction.summary
                                ? `Samples ${icpcSampleAction.summary.passedCount}/${icpcSampleAction.summary.totalCount}`
                                : `Test Samples (${icpcSampleAction.sampleCount})`}
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={toggleIoDock}
                      aria-label="Move input and output panel to right side"
                      title="Move I/O panel to right side"
                      className="hidden h-7 items-center gap-1 border border-line/45 bg-surface px-2 font-mono text-[11px] font-semibold text-ink/80 transition-colors hover:border-acm hover:text-acm lg:inline-flex"
                    >
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                        <rect x="2" y="2.5" width="12" height="11" />
                        <path d="M10 2.5v11" />
                        <rect x="10.5" y="3" width="3" height="10" fill="currentColor" stroke="none" />
                      </svg>
                      <span>Right</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowIo(false)}
                      className="inline-flex h-7 w-7 items-center justify-center font-mono text-sm text-ink/65 hover:text-acm pointer-coarse:min-h-10 pointer-coarse:min-w-10"
                      aria-label="Collapse input and output panel"
                      title="Collapse I/O panel (Alt+J)"
                    >
                      ⌄
                    </button>
                  </span>
                </div>

                {/* Bottom I/O: Input & Output always sit side-by-side (3 columns on lg+ when Expected is toggled on). */}
                <div
                  className={`grid min-h-0 flex-1 grid-cols-2 overflow-y-auto lg:overflow-hidden ${
                    showExpected ? "lg:grid-cols-3" : ""
                  }`}
                >
                  <div className="order-1 flex min-h-0 min-w-0 flex-col gap-1.5 border-r border-line/30 p-1.5 sm:p-2 lg:overflow-y-auto">
                    <label htmlFor="stdin" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">INPUT</label>
                    <textarea
                      id="stdin"
                      value={file?.input ?? ""}
                      disabled={!file}
                      onChange={(e) => update({ input: e.target.value })}
                      rows={5}
                      spellCheck={false}
                      placeholder="what your program reads (stdin)"
                      className={`ph-no-capture ph-mask min-h-24 flex-1 w-full resize-none border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm ${presenting ? "text-base" : "text-sm"}`}
                    />
                  </div>
                  {showExpected && (
                    <div className="order-3 col-span-2 flex min-h-0 min-w-0 flex-col gap-1.5 border-t border-line/30 p-1.5 pb-12 sm:p-2 sm:pb-12 lg:order-2 lg:col-span-1 lg:overflow-y-auto lg:border-t-0 lg:border-r lg:pb-2">
                      <label htmlFor="expected" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">
                        EXPECTED
                      </label>
                      <textarea
                        id="expected"
                        value={file?.expected ?? ""}
                        disabled={!file}
                        onChange={(e) => update({ expected: e.target.value })}
                        rows={3}
                        spellCheck={false}
                        placeholder="expected output"
                        className={`ph-no-capture ph-mask min-h-16 flex-1 w-full resize-none border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm ${presenting ? "text-base" : "text-sm"}`}
                      />
                      <CompareOptionsBar value={compareOpts} onChange={updateCompareOpts} />
                    </div>
                  )}
                  <div
                    aria-live="polite"
                    className="ph-no-capture ph-mask order-2 flex min-h-24 min-w-0 flex-col gap-1.5 p-1.5 pb-12 sm:p-2 sm:pb-12 md:min-h-0 lg:order-3 lg:overflow-y-auto"
                  >
                    <p className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">OUTPUT</p>
                    <div className="min-h-0 flex-1 space-y-2">{output}</div>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
        </div>

        {/* Right-docked I/O (right column on lg+ laptops/desktops; rests at bottom with side-by-side Input | Output on phones & tablets <lg) */}
        {ioDock === "right" && (
          <>
            {/* Horizontal resize handle when resting at bottom on medium viewports (md..lg) */}
            {showIo && (
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize the bottom input and output panel"
                aria-valuemin={150}
                aria-valuemax={600}
                aria-valuenow={Math.round(ioHeight)}
                tabIndex={0}
                onPointerDown={startIoHeightResize}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setIoHeight((h) => clampIoHeight(h + 24));
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setIoHeight((h) => clampIoHeight(h - 24));
                  }
                }}
                className="relative z-10 hidden h-1.5 shrink-0 cursor-row-resize bg-line/30 hover:bg-acm focus:bg-acm md:block lg:hidden"
              />
            )}
            {/* Vertical resize handle on desktop (lg+) */}
            {showIo && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the input and output panel"
                aria-valuenow={Math.round(panel)}
                tabIndex={0}
                onPointerDown={startResize}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") setPanel((w) => clampPanel(w + 24));
                  if (e.key === "ArrowRight") setPanel((w) => clampPanel(w - 24));
                }}
                className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm lg:block"
              />
            )}

            {/* Collapsed I/O strip: bottom bar on <lg, vertical right rail on lg+ */}
            {!showIo && (
              <>
                <div className="relative z-10 flex h-8 shrink-0 items-center justify-between gap-2 border-t-2 border-line/40 bg-panel px-2.5 lg:hidden">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowIo(true)}
                      className="inline-flex h-6 items-center gap-1.5 font-mono text-xs font-semibold text-ink/80 hover:text-acm"
                      aria-label="Show input and output panel"
                      title="Show input & output (Alt+J)"
                    >
                      <span className="text-sm leading-none">⌃</span>
                      <span className="font-pixel text-[8px] tracking-widest">I/O</span>
                    </button>
                    {seriousContestMode && !presenting && (
                      <>
                        <button
                          type="button"
                          onClick={() => void run()}
                          disabled={running || !file || runPaused}
                          aria-label={runPaused ? "Code execution paused" : "Run code"}
                          title={runPaused ? runPausedMessage : "Run code and show output (Ctrl/⌘+Enter)"}
                          className={`inline-flex h-6 items-center gap-1 border px-2 font-mono text-[11px] font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                            runPaused
                              ? "cursor-not-allowed border-amber bg-amber/15 text-title"
                              : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-45"
                          }`}
                        >
                          <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                          <span>{running ? "Running…" : runPaused ? "Paused" : "Run"}</span>
                        </button>
                        {icpcSampleAction && (
                          <button
                            type="button"
                            onClick={icpcSampleAction.runAll}
                            disabled={icpcSampleAction.testing || running || runPaused || !file?.code.trim()}
                            title={
                              runPaused
                                ? runPausedMessage
                                : `Run all ${icpcSampleAction.sampleCount} official sample tests for Problem ${icpcSampleAction.problemLetter}`
                            }
                            className={`inline-flex h-6 items-center gap-1 border px-2 font-mono text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                              icpcSampleAction.summary?.status === "passed"
                                ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                : icpcSampleAction.summary
                                  ? "border-signal bg-signal/15 text-signal"
                                  : "border-line/50 bg-surface text-ink hover:border-acm"
                            }`}
                          >
                            {icpcSampleAction.testing
                              ? "Testing…"
                              : icpcSampleAction.summary
                                ? `Samples ${icpcSampleAction.summary.passedCount}/${icpcSampleAction.summary.totalCount}`
                                : `Test Samples (${icpcSampleAction.sampleCount})`}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="hidden w-8 shrink-0 flex-col items-center border-l-2 border-line/40 bg-panel lg:flex">
                  {seriousContestMode && !presenting && (
                    <button
                      type="button"
                      onClick={() => void run()}
                      disabled={running || !file || runPaused}
                      aria-label={runPaused ? "Code execution paused" : "Run code"}
                      title={runPaused ? runPausedMessage : "Run code and show output (Ctrl/⌘+Enter)"}
                      className={`flex h-8 w-full items-center justify-center border-b border-line/35 font-mono text-xs font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                        runPaused
                          ? "cursor-not-allowed bg-amber/15 text-title"
                          : "bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-45"
                      }`}
                    >
                      <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={toggleIoDock}
                    aria-label="Move input and output panel to bottom"
                    title="Move I/O panel below editor"
                    className="flex h-8 w-full items-center justify-center border-b border-line/35 text-ink/70 hover:bg-acm/15 hover:text-acm"
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5" aria-hidden="true">
                      <rect x="2" y="2.5" width="12" height="11" />
                      <path d="M2 9.5h12" />
                      <rect x="2.5" y="10" width="11" height="3" fill="currentColor" stroke="none" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowIo(true)}
                    className="flex flex-1 w-full flex-col items-center justify-start gap-2 pt-3 text-ink/75 hover:bg-acm/15 hover:text-acm"
                    aria-label="Show input and output panel"
                    title="Show input & output (Alt+J)"
                  >
                    <span className="font-mono text-base leading-none">‹</span>
                    <span className="font-pixel text-[8px] tracking-widest [writing-mode:vertical-rl]">I/O</span>
                  </button>
                </div>
              </>
            )}
            {showIo && (
              <section
                aria-label="Input and output"
                className="flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-t-2 border-line/40 bg-panel md:h-[var(--io-h)] md:border-t-0 lg:h-auto lg:w-[min(var(--panel),40vw)]"
                style={{ "--panel": `${panel}px`, "--io-h": `${ioHeight}px` } as React.CSSProperties}
              >
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/30 px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-pixel text-[8px] tracking-widest text-ink/75 lg:hidden">INPUT / OUTPUT</span>
                    <span aria-hidden="true" className="hidden font-pixel text-[8px] tracking-widest text-ink/70 lg:inline">INPUT</span>
                    <label className="flex cursor-pointer items-center gap-1.5 py-0.5 font-mono text-[11px] text-ink/75">
                      <input type="checkbox" className="shrink-0" checked={showExpected} onChange={(e) => setShowExpected(e.target.checked)} />
                      <span>{seriousContestMode ? "Expected" : "compare with expected"}</span>
                    </label>
                  </div>
                  <span className="flex items-center gap-1.5">
                    {seriousContestMode && !presenting && (
                      <>
                        <button
                          type="button"
                          onClick={() => void run()}
                          disabled={running || !file || runPaused}
                          aria-busy={running}
                          title={runPaused ? runPausedMessage : "Compile & run with the input below (Ctrl/⌘+Enter)"}
                          className={`inline-flex h-7 items-center gap-1 border px-2.5 font-mono text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                            runPaused
                              ? "cursor-not-allowed border-amber bg-amber/15 text-title"
                              : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-50"
                          }`}
                        >
                          <span aria-hidden="true">{running ? "⟳" : runPaused ? "⏸" : "▶"}</span>
                          <span>{running ? "Running…" : runPaused ? "Paused" : "Run"}</span>
                        </button>
                        {icpcSampleAction && (
                          <button
                            type="button"
                            onClick={icpcSampleAction.runAll}
                            disabled={icpcSampleAction.testing || running || runPaused || !file?.code.trim()}
                            title={
                              runPaused
                                ? runPausedMessage
                                : `Run all ${icpcSampleAction.sampleCount} official sample tests for Problem ${icpcSampleAction.problemLetter}`
                            }
                            className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-[11px] font-semibold transition-colors disabled:opacity-45 ${
                              icpcSampleAction.summary?.status === "passed"
                                ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                : icpcSampleAction.summary
                                  ? "border-signal bg-signal/15 text-signal"
                                  : "border-line/50 bg-surface text-ink hover:border-acm"
                            }`}
                          >
                            {icpcSampleAction.testing
                              ? "Testing…"
                              : icpcSampleAction.summary
                                ? `Samples ${icpcSampleAction.summary.passedCount}/${icpcSampleAction.summary.totalCount}`
                                : `Test Samples (${icpcSampleAction.sampleCount})`}
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={toggleIoDock}
                      aria-label="Move input and output panel below editor"
                      title="Move I/O panel below editor"
                      className="hidden h-7 items-center gap-1 border border-line/45 bg-surface px-2 font-mono text-[11px] font-semibold text-ink/80 transition-colors hover:border-acm hover:text-acm lg:inline-flex"
                    >
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                        <rect x="2" y="2.5" width="12" height="11" />
                        <path d="M2 9.5h12" />
                        <rect x="2.5" y="10" width="11" height="3" fill="currentColor" stroke="none" />
                      </svg>
                      <span>Bottom</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowIo(false)}
                      className="inline-flex h-7 w-7 items-center justify-center font-mono text-sm text-ink/60 hover:text-acm pointer-coarse:min-h-10 pointer-coarse:min-w-10"
                      aria-label="Collapse input and output panel"
                      title="Collapse I/O panel (Alt+J)"
                    >
                      <span className="lg:hidden">⌄</span>
                      <span className="hidden lg:inline">›</span>
                    </button>
                  </span>
                </div>

                {/* Side-by-side Input | Output when resting at bottom (<lg); stacked Input above Output in right sidebar (lg+). */}
                <div className="grid min-h-0 flex-1 grid-cols-2 overflow-y-auto lg:flex lg:flex-col lg:divide-y lg:divide-line/30 lg:overflow-hidden">
                  <div className="order-1 flex min-h-0 min-w-0 flex-col gap-1.5 border-r border-line/30 p-1.5 sm:p-2 lg:shrink-0 lg:flex-none lg:overflow-y-auto lg:border-r-0">
                    <label htmlFor="stdin" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70 lg:sr-only">INPUT</label>
                    <textarea
                      id="stdin"
                      value={file?.input ?? ""}
                      disabled={!file}
                      onChange={(e) => update({ input: e.target.value })}
                      rows={5}
                      spellCheck={false}
                      placeholder="what your program reads (stdin)"
                      className={`ph-no-capture ph-mask min-h-24 w-full flex-1 resize-none border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm lg:flex-none lg:resize-y ${presenting ? "text-base" : "text-sm"}`}
                    />
                  </div>
                  {showExpected && (
                    <div className="order-3 col-span-2 flex min-h-0 min-w-0 flex-col gap-1.5 border-t border-line/30 p-1.5 pb-12 sm:p-2 sm:pb-12 lg:order-2 lg:col-span-1 lg:shrink-0 lg:overflow-y-auto lg:border-t-0 lg:pb-2">
                      <label htmlFor="expected" className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">EXPECTED</label>
                      <textarea
                        id="expected"
                        value={file?.expected ?? ""}
                        disabled={!file}
                        onChange={(e) => update({ expected: e.target.value })}
                        rows={3}
                        spellCheck={false}
                        placeholder="expected output"
                        className={`ph-no-capture ph-mask w-full resize-y border-2 border-line bg-[var(--code-bg)] p-2 font-mono outline-none focus:border-acm ${presenting ? "text-base" : "text-sm"}`}
                      />
                      <CompareOptionsBar value={compareOpts} onChange={updateCompareOpts} />
                    </div>
                  )}
                  <div
                    aria-live="polite"
                    className="ph-no-capture ph-mask order-2 flex min-h-24 min-w-0 flex-col gap-1.5 p-1.5 pb-12 sm:p-2 sm:pb-12 md:min-h-0 lg:order-3 lg:flex-1 lg:overflow-y-auto"
                  >
                    <p className="shrink-0 font-pixel text-[8px] leading-none tracking-widest text-ink/70">OUTPUT</p>
                    <div className="min-h-0 flex-1 space-y-2">{output}</div>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
        </div>
      </div>

      {/* Status bar: minimal 1-line strip in serious contest mode, full bar in normal IDE */}
      {!presenting && (
        seriousContestMode ? (
          <footer className={`flex h-6 shrink-0 items-center gap-3 overflow-hidden px-3 font-mono text-[11px] whitespace-nowrap ${activeContest && !icpcSession ? "bg-signal text-white" : "border-t border-line/40 bg-console text-paper/80"}`}>
            {activeContest && !icpcSession && (
              <span className="inline-flex items-center gap-1.5 font-bold">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-white" />
                CONTEST: {activeContest.title}
              </span>
            )}
            <span className="font-semibold">{LANGUAGES[currentLang].label}</span>
            <span className="hidden sm:inline">Ctrl/⌘+Enter Run</span>
            <span className="hidden md:inline">
              {netOffline
                ? "Offline · saved locally"
                : reconnecting || syncStatus === "offline"
                  ? "Reconnecting · saved locally"
                  : "Saved locally"}
            </span>
            <span className="ml-auto hidden lg:inline opacity-75">Sandbox: 5s</span>
          </footer>
        ) : (
          <footer className="flex h-6 shrink-0 items-center gap-3 overflow-hidden bg-acm px-3 font-mono text-xs whitespace-nowrap text-white">
            <span>{LANGUAGES[currentLang].label}</span>
            <span className="hidden sm:inline">Ctrl/⌘+Enter run</span>
            <span className="hidden md:inline">{files.length} file{files.length === 1 ? "" : "s"} · saved in browser</span>
            <button type="button" onClick={() => setShowTrash(true)} className="ml-auto inline-flex items-center gap-1 hover:underline" title="Open Trash">
              <span>🗑 Trash{trash.length > 0 ? ` (${trash.length})` : ""}</span>
            </button>
            <span className="hidden lg:inline">· sandbox: 5 s · no internet</span>
            <a href="https://psutacm.com" className="hover:underline">PSUT ACM</a>
          </footer>
        )
      )}
      {!inContestMode && cats.active && (
        <IdeCatWalker
          active={cats.active}
          walkerRef={cats.walkerRef}
          bubbleX={cats.bubbleX}
          onPet={cats.petCat}
          onAskTip={cats.askTip}
          onCloseBubble={cats.closeBubble}
          onHoverChange={cats.setHovered}
        />
      )}
      {!inContestMode && cats.hydrated && (
        <PetToyOverlay
          enabled={cats.enabled}
          visible={!presenting && !icpcLockdown && !(globalContestOpen && !arenaUser) && !duckOpen}
          selectedPet={cats.selectedPet}
          onSelectPet={cats.selectPet}
          onToggleEnabled={cats.requestToggle}
          onWakeSilent={cats.wakeSilent}
          floorOffset={34}
          duckOpen={duckOpen}
          onToggleDuck={() =>
            duckOpen
              ? setDuckOpen(false)
              : openDuck({
                  buddy: cats.enabled && cats.selectedPet !== "auto" ? cats.selectedPet : cats.enabled ? "luna" : "quackers",
                })
          }
        />
      )}
      {!inContestMode && cats.enabled && !presenting && !(globalContestOpen && !arenaUser) && !icpcLockdown && runReaction && (
        <IdeRunReactionToast
          key={runReaction.id}
          reaction={runReaction}
          onDismiss={dismissRunReaction}
          onOpenDuck={(buddy) => openDuck({ buddy })}
        />
      )}
      {!inContestMode && (
        <IdeRubberDuckPanel
          open={duckOpen}
          seed={duckSeed}
          contestMode={false}
          onClose={() => setDuckOpen(false)}
        />
      )}
      {!inContestMode && (
        <IdeDisableCatsModal
          open={cats.confirmOpen}
          seed={cats.promptSeed}
          onKeep={cats.cancelDisable}
          onConfirm={cats.confirmDisable}
        />
      )}
      {showShareModal && (
        <ShareModal
          fileName={file?.name ?? "untitled"}
          fileLangLabel={LANGUAGES[currentLang].label}
          fileCount={files.length}
          defaultName={getSavedDisplayName()}
          arenaName={arenaUser?.name ?? null}
          busy={creatingRoom}
          error={createRoomError}
          collabAccess={idePolicy.features["ide.collab"].access}
          collabMessage={idePolicy.features["ide.collab"].message}
          shareLinksAccess={idePolicy.features["ide.share_links"].visible ? "full" : "hidden"}
          shareLinksMessage={idePolicy.features["ide.share_links"].message}
          onClose={() => setShowShareModal(false)}
          onCopySnapshot={share}
          onCreateRoom={(opts) => void createLiveRoom(opts)}
        />
      )}
    </div>
  );
}

function Badge({ verdict }: { verdict: string }) {
  const v = VERDICT[verdict];
  return <span className={`inline-block border-2 border-line px-2 py-0.5 font-pixel text-[8px] leading-relaxed ${v?.tone ?? "bg-surface"}`}>{v?.label ?? verdict}</span>;
}

function Problems({ list, onPick }: { list: Diagnostic[]; onPick: (d: Diagnostic) => void }) {
  if (!list.length) return null;
  return (
    <ul className="space-y-1">
      {list.slice(0, 8).map((d, i) => (
        <li key={i}>
          <button type="button" onClick={() => onPick(d)} className="w-full border-2 border-line bg-surface px-2 py-1 text-left font-mono text-xs hover:bg-sky/60">
            <span className="font-bold">
              {d.severity === "error" ? "✖" : "⚠"} line {d.line}
              {d.col ? `:${d.col}` : ""}
            </span>{" "}
            {d.message}
          </button>
        </li>
      ))}
    </ul>
  );
}
