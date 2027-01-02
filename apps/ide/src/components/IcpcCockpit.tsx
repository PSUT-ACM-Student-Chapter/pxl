"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ContestMoreMenu, ThemeMenu } from "@/components/FileMenu";
import { captureIdeEvent } from "@/components/PostHogAnalytics";
import {
  IcpcProblemPane,
  type ProblemPaneTab,
  type SideConsoleView,
  type StatementDock,
  type StatementFormat,
} from "@/components/IcpcProblemPane";
import {
  clearCachedIcpcState,
  extractIcpcProblemLetterFromFolder,
  fetchIcpcClarifications,
  fetchIcpcState,
  fetchIcpcStatementBlobUrl,
  fetchIcpcStatementJson,
  formatCountdownMs,
  icpcLastSubCacheKey,
  loadCachedIcpcState,
  loadCachedIcpcStatement,
  postIcpcClarification,
  problemVerdictMap,
  refreshIcpcToken,
  requestIcpcCodePrint,
  saveCachedIcpcState,
  saveCachedIcpcStatement,
  saveIcpcSession,
  sortIdeProblems,
  submitIcpcSolution,
  type IcpcClarificationItem,
  type IcpcContestState,
  type IcpcSessionCreds,
} from "@/lib/icpc-cockpit";
import {
  checkPreSubmitSanity,
  computeCodeFingerprint,
  type PreSubmitCheckResult,
} from "@/lib/icpc-presubmit-check";
import { loadIcpcDraft, migrateIcpcDrafts, saveIcpcDraft, type IcpcSavedDraft } from "@/lib/icpc-drafts";
import {
  clearQueuedIcpcSubmissions,
  createClientDedupKey,
  enqueueIcpcSubmission,
  icpcSubmitQueueKey,
  loadQueuedIcpcSubmissions,
  markQueuedIcpcSubmissionAttempt,
  QUEUED_SUBMISSION_TTL_MS,
  removeQueuedIcpcSubmission,
  saveQueuedIcpcSubmissions,
  withCrossTabSubmitLock,
  type QueuedIcpcSubmission,
} from "@/lib/icpc-submit-queue";
import {
  clampProblemPaneWidth,
  createBlobUrlLru,
  createValueLru,
  nextProblemPanePresetWidth,
  PROBLEM_PANE_DEFAULT_WIDTH,
  PROBLEM_PANE_WIDE_TARGET,
} from "@/lib/icpc-pdf-cache";
import {
  computeSampleCheckKey,
  evaluateSampleRunResult,
  hasOutputMismatch,
  isOutputMismatchOnly,
  type SampleCheckSummary,
} from "@/lib/icpc-sample-gate";
import type { IcpcProblemStatement } from "@/lib/icpc-statement";
import {
  detectNewJudgeClarifications,
  detectVerdictTransitions,
  flashDocumentTitle,
  formatAlertTabTitle,
  isPendingVerdict,
  launchBalloonConfetti,
  mergeAlertToasts,
  pickPrimaryAlertEvent,
  playVerdictChime,
  sendBrowserNotification,
  toastDurationMs,
  triggerVisualAlertFlash,
  type VerdictToastEvent,
} from "@/lib/icpc-alerts";
import type { IdeContestRestrictions } from "@/lib/contest-mode";
import { LANGUAGES, LIMITS, type Language, type RunResult } from "@/lib/ide";

const SOUND_PREF_KEY = "pxl-ide:icpc-sound";
const PROBLEM_PANE_WIDTH_KEY = "pxl-ide:icpc-problem-width";
const PROBLEM_PANE_OPEN_KEY = "pxl-ide:icpc-problem-open";
const STMT_FONT_SIZE_KEY = "pxl-ide:icpc-stmt-font";
const PDF_DIM_PREF_KEY = "pxl-ide:icpc-pdf-dim";

export type IcpcSampleQuickAction = {
  problemLetter: string;
  sampleCount: number;
  testing: boolean;
  summary: SampleCheckSummary | null;
  runAll: () => void;
};

export type IcpcHeaderBridge = {
  language: Language;
  hasFile: boolean;
  running: boolean;
  runCooldownSec?: number;
  runPaused?: boolean;
  runPausedMessage?: string | null;
  onRun: () => void;
  onChangeLanguage: (lang: Language) => void;
  onNewFile: () => void;
  onOpenHistory: () => void;
  historyCount: number;
  onResetFile: () => void;
  onDownload: () => void;
  downloadDisabled: boolean;
  onSyncNow?: () => void;
  onWarmOfflineCpp?: () => void;
  offlineCppCached?: boolean;
  offlineCppWarmingLabel?: string | null;
  isOffline: boolean;
  isReconnecting: boolean;
  lastLocalSavedAt: number | null;
  isDevArena: boolean;
  arenaTarget: string;
  onExitDevArena: () => void;
  activeContestTitle?: string | null;
  activeContestStrict?: boolean;
};

export function IcpcCockpit({
  arenaOrigin,
  creds,
  currentCode,
  currentLanguage,
  currentFileName,
  currentFileFolder,
  headerBridge,
  onLoadSample,
  onRunSamples,
  onSampleQuickActionChange,
  problemPaneHost,
  explorerOpen = false,
  onToggleExplorer,
  onCloseExplorer,
  filesCount,
  closeSideViewSignal = 0,
  onRestoreCode,
  onSyncProblemFolders,
  onOpenProblemFolder,
  onRestrictionsChange,
  onLockdownChange,
  onTokenRefreshed,
  onDisconnect,
}: {
  arenaOrigin: string;
  creds: IcpcSessionCreds;
  currentCode: string | null;
  currentLanguage: Language | null;
  currentFileName: string | null;
  currentFileFolder?: string | null;
  headerBridge: IcpcHeaderBridge;
  onLoadSample: (input: string, expected: string, runNow?: boolean) => void;
  onRunSamples?: (samples: { input: string; expected: string }[]) => Promise<RunResult>;
  onSampleQuickActionChange?: (action: IcpcSampleQuickAction | null) => void;
  problemPaneHost?: HTMLElement | null;
  explorerOpen?: boolean;
  onToggleExplorer?: () => void;
  onCloseExplorer?: () => void;
  filesCount?: number;
  closeSideViewSignal?: number;
  onRestoreCode?: (code: string) => void;
  onSyncProblemFolders?: (contestSlug: string, letters: string[]) => void;
  onOpenProblemFolder?: (contestSlug: string, letter: string) => void;
  onRestrictionsChange?: (restrictions: Partial<IdeContestRestrictions> | null) => void;
  onLockdownChange?: (locked: boolean) => void;
  onTokenRefreshed?: (nextToken: string) => void;
  onDisconnect: () => void;
}) {
  const credsKey = `${creds.slug}\x00${creds.token}`;
  const [prevCredsKey, setPrevCredsKey] = useState(credsKey);
  const [silentRefreshedKey, setSilentRefreshedKey] = useState<string | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [state, setState] = useState<IcpcContestState | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(null);
  const [confirmCockpitAction, setConfirmCockpitAction] = useState<"print" | "disconnect" | "clear-queue" | null>(null);
  const appliedInitialProblemRef = useRef<string | null>(null);
  const [probSort, setProbSort] = useState<"letter" | "solves_desc">("letter");
  const [sideView, setSideView] = useState<SideConsoleView | null>(null);
  const [problemPaneTab, setProblemPaneTab] = useState<ProblemPaneTab>("statement");
  const [problemPaneWidth, setProblemPaneWidth] = useState(PROBLEM_PANE_DEFAULT_WIDTH);
  const [isResizingPane, setIsResizingPane] = useState(false);
  const autoOpenedPaneRef = useRef(false);
  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(0);

  const [stmtJson, setStmtJson] = useState<IcpcProblemStatement | null>(null);
  const [stmtJsonLoading, setStmtJsonLoading] = useState(false);
  const [stmtJsonError, setStmtJsonError] = useState(false);
  const [jsonRetrySeq, setJsonRetrySeq] = useState(0);

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [pdfRetrySeq, setPdfRetrySeq] = useState(0);

  if (prevCredsKey !== credsKey) {
    setPrevCredsKey(credsKey);
    if (silentRefreshedKey !== credsKey) {
      setSessionEpoch((e) => e + 1);
      setState(null);
      setNowMs(0);
      setSessionExpired(false);
      setStmtJson(null);
      setPdfUrl(null);
    }
  }

  // Monotonic poll sequences, ETag cursors & alert baselines
  const stateRef = useRef<IcpcContestState | null>(null);
  const stateEtagRef = useRef<string | null>(null);
  const clarificationsEtagRef = useRef<string | null>(null);
  const clarificationsLoadedRef = useRef(false);
  const lastSubmittedByProblemRef = useRef<Map<string, { codeHash: string; language: Language }>>(new Map());
  const pollSeqRef = useRef(0);
  const knownVerdictsRef = useRef<Map<string, string> | null>(null);
  const knownSolvedRef = useRef<Set<string>>(new Set());
  const seenClarIdsRef = useRef<Set<string> | null>(null);
  const confettiCleanupRef = useRef<(() => void) | null>(null);
  const visualFlashCleanupRef = useRef<(() => void) | null>(null);
  const titleFlashCleanupRef = useRef<(() => void) | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const hasPendingRef = useRef(false);
  const hasFastPendingRef = useRef(false);
  const contestEndedRef = useRef(false);
  const clarsOpenRef = useRef(false);
  useEffect(() => {
    clarsOpenRef.current = sideView === "clarifications";
  }, [sideView]);

  // Live Verdict Toasts, Visual Fallback, Sound Chime & Desktop Notification state
  const [toasts, setToasts] = useState<VerdictToastEvent[]>([]);
  const [unreadClars, setUnreadClars] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  const soundEnabledRef = useRef(true);

  // Statement viewer preferences & bounded in-memory LRU caches (0ms switching between problems)
  const [stmtDock, setStmtDock] = useState<StatementDock>("side");
  const [stmtFormatPref, setStmtFormatPref] = useState<StatementFormat | null>(null);
  const [stmtFontSize, setStmtFontSize] = useState(15);
  const [pdfDim, setPdfDim] = useState(false);

  const [jsonCache] = useState(() => createValueLru<IcpcProblemStatement>(16));
  const [pdfCache] = useState(() => createBlobUrlLru(12));
  const jsonCacheRef = useRef(jsonCache);
  const pdfCacheRef = useRef(pdfCache);

  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const timers = toastTimersRef.current;
    const t = setTimeout(() => {
      try {
        const pref = localStorage.getItem(SOUND_PREF_KEY) !== "0";
        soundEnabledRef.current = pref;
        setSoundEnabled(pref);
        const savedWidth = Number(localStorage.getItem(PROBLEM_PANE_WIDTH_KEY));
        if (Number.isFinite(savedWidth) && savedWidth >= 300) {
          setProblemPaneWidth(clampProblemPaneWidth(savedWidth));
        }
        const savedFont = Number(localStorage.getItem(STMT_FONT_SIZE_KEY));
        if (Number.isFinite(savedFont) && savedFont >= 12 && savedFont <= 20) {
          setStmtFontSize(Math.round(savedFont));
        }
        const savedPdfDim = localStorage.getItem(PDF_DIM_PREF_KEY);
        if (savedPdfDim === "1") {
          setPdfDim(true);
        } else if (savedPdfDim === null) {
          const themeAttr = document.documentElement.dataset.theme ?? "";
          const isExplicitLight = themeAttr === "light" || themeAttr === "paper";
          const isDarkTheme =
            !isExplicitLight &&
            (document.documentElement.classList.contains("dark") ||
              (themeAttr !== "" && themeAttr !== "system") ||
              ((themeAttr === "" || themeAttr === "system") &&
                window.matchMedia?.("(prefers-color-scheme: dark)").matches));
          if (isDarkTheme) setPdfDim(true);
        }
      } catch {
        // ignore storage errors
      }
      if (typeof Notification !== "undefined") {
        setNotifPerm(Notification.permission);
      }
    }, 0);
    return () => {
      clearTimeout(t);
      confettiCleanupRef.current?.();
      confettiCleanupRef.current = null;
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = null;
      titleFlashCleanupRef.current?.();
      titleFlashCleanupRef.current = null;
      for (const id of timers.values()) clearTimeout(id);
      timers.clear();
    };
  }, []);

  const enteredTrackedSlugRef = useRef<string | null>(null);
  useEffect(() => {
    if (!state || enteredTrackedSlugRef.current === creds.slug) return;
    enteredTrackedSlugRef.current = creds.slug;
    captureIdeEvent("ide_icpc_entered", {
      contest_slug: creds.slug,
      is_staff: Boolean(state.actor.isStaff),
    });
  }, [creds.slug, state]);

  // Auto-open the Problem side panel on desktop once problems arrive (unless contestant explicitly closed it).
  useEffect(() => {
    if (autoOpenedPaneRef.current || !state || state.problems.length === 0) return;
    autoOpenedPaneRef.current = true;
    const t = setTimeout(() => {
      let userClosed = false;
      try {
        userClosed = localStorage.getItem(PROBLEM_PANE_OPEN_KEY) === "0";
      } catch {
        // ignore
      }
      if (!userClosed && typeof window !== "undefined" && window.innerWidth >= 1024) {
        setSideView("problem");
      }
    }, 0);
    return () => clearTimeout(t);
  }, [state]);

  const onCloseExplorerRef = useRef(onCloseExplorer);
  useEffect(() => {
    onCloseExplorerRef.current = onCloseExplorer;
  }, [onCloseExplorer]);

  const sideViewRef = useRef<SideConsoleView | null>(sideView);
  useEffect(() => {
    sideViewRef.current = sideView;
  }, [sideView]);

  const selectSideView = useCallback((view: SideConsoleView) => {
    if (view === "clarifications") setUnreadClars(0);
    const next: SideConsoleView | null = sideViewRef.current === view ? null : view;
    sideViewRef.current = next;
    setSideView(next);
    if (next !== null) onCloseExplorerRef.current?.();
    try {
      localStorage.setItem(PROBLEM_PANE_OPEN_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const openSideView = useCallback((view: SideConsoleView) => {
    if (view === "clarifications") setUnreadClars(0);
    onCloseExplorerRef.current?.();
    setSideView(view);
    try {
      localStorage.setItem(PROBLEM_PANE_OPEN_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  const closeSideView = useCallback(() => {
    setSideView(null);
    setStmtDock("side");
    try {
      localStorage.setItem(PROBLEM_PANE_OPEN_KEY, "0");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (closeSideViewSignal <= 0) return;
    const t = setTimeout(() => closeSideView(), 0);
    return () => clearTimeout(t);
  }, [closeSideViewSignal, closeSideView]);

  const handleToggleExplorerFromRail = useCallback(() => {
    if (!explorerOpen) {
      closeSideView();
    }
    onToggleExplorer?.();
  }, [explorerOpen, closeSideView, onToggleExplorer]);

  const dismissToast = useCallback((id: string) => {
    const t = toastTimersRef.current.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const pushEvents = useCallback((events: VerdictToastEvent[]) => {
    if (events.length === 0) return;
    const retainedIds = new Set<string>();
    setToasts((prev) => {
      const { next, evictedIds } = mergeAlertToasts(prev, events, 5);
      for (const id of evictedIds) {
        const t = toastTimersRef.current.get(id);
        if (t !== undefined) {
          clearTimeout(t);
          toastTimersRef.current.delete(id);
        }
      }
      for (const t of next) retainedIds.add(t.id);
      return next;
    });

    const primary = pickPrimaryAlertEvent(events);
    if (primary) {
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = triggerVisualAlertFlash(primary.kind, primary.balloonColor);

      titleFlashCleanupRef.current?.();
      titleFlashCleanupRef.current = flashDocumentTitle(formatAlertTabTitle(primary));

      if (soundEnabledRef.current) {
        playVerdictChime(primary.kind, { isFirstAc: primary.isFirstAc });
      }
    }

    const firstAc = events.find((e) => e.isFirstAc);
    if (firstAc) {
      confettiCleanupRef.current?.();
      confettiCleanupRef.current = launchBalloonConfetti(firstAc.balloonColor);
    }

    for (const ev of events) {
      sendBrowserNotification(ev.title, ev.body, ev.id);
      const existing = toastTimersRef.current.get(ev.id);
      if (existing !== undefined) {
        clearTimeout(existing);
        toastTimersRef.current.delete(ev.id);
      }
      const dur = toastDurationMs(ev);
      if (dur !== null && (retainedIds.size === 0 || retainedIds.has(ev.id))) {
        const tid = setTimeout(() => {
          toastTimersRef.current.delete(ev.id);
          setToasts((prev) => prev.filter((t) => t.id !== ev.id));
        }, dur);
        toastTimersRef.current.set(ev.id, tid);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const canEscapePrintConfirm = Boolean(
    state &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (state.actor.isStaff ||
        (state.contest.status === "running" &&
          !(nowMs > 0 && Number.isFinite(Date.parse(state.contest.endsAt)) && nowMs >= Date.parse(state.contest.endsAt)))),
  );
  const canEscapeDisconnectConfirm = Boolean(
    state &&
      !(
        state.contest.idePolicy === "strict_ide" &&
        state.contest.status === "running" &&
        !(nowMs > 0 && Number.isFinite(Date.parse(state.contest.endsAt)) && nowMs >= Date.parse(state.contest.endsAt)) &&
        !state.actor.isStaff
      ),
  );
  const hasVisibleConfirm =
    (confirmCockpitAction === "print" && canEscapePrintConfirm) ||
    (confirmCockpitAction === "disconnect" && canEscapeDisconnectConfirm) ||
    confirmCockpitAction === "clear-queue";

  useEffect(() => {
    const hasModalPane = sideView === "problem" && stmtDock === "modal";
    if (!hasModalPane && !hasVisibleConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (hasVisibleConfirm) {
        setConfirmCockpitAction(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest(".monaco-editor, .cm-editor")) return;
      if (hasModalPane) {
        setStmtDock("side");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sideView, stmtDock, hasVisibleConfirm]);

  const startProblemResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      resizeCleanupRef.current?.();
      const target = e.currentTarget;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unsupported
      }
      const startX = e.clientX;
      const startWidth = problemPaneWidth;
      let latest = startWidth;
      setIsResizingPane(true);
      const onMove = (ev: PointerEvent) => {
        latest = clampProblemPaneWidth(startWidth + (ev.clientX - startX));
        setProblemPaneWidth(latest);
      };
      const cleanup = () => {
        setIsResizingPane(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onFinish);
        window.removeEventListener("pointercancel", onFinish);
        try {
          if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        resizeCleanupRef.current = null;
      };
      const onFinish = () => {
        cleanup();
        try {
          localStorage.setItem(PROBLEM_PANE_WIDTH_KEY, String(latest));
        } catch {
          // ignore storage errors
        }
      };
      resizeCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onFinish);
      window.addEventListener("pointercancel", onFinish);
    },
    [problemPaneWidth],
  );

  const stepProblemResize = useCallback((delta: number) => {
    setProblemPaneWidth((prev) => {
      const next = clampProblemPaneWidth(prev + delta);
      try {
        localStorage.setItem(PROBLEM_PANE_WIDTH_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleProblemWide = useCallback(() => {
    setProblemPaneWidth((prev) => {
      const next = nextProblemPanePresetWidth(prev);
      try {
        localStorage.setItem(PROBLEM_PANE_WIDTH_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleStmtDock = useCallback(() => {
    setStmtDock((d) => (d === "side" ? "modal" : "side"));
  }, []);

  const stepStmtFontSize = useCallback((delta: number) => {
    setStmtFontSize((prev) => {
      const next = Math.min(20, Math.max(12, prev + delta));
      try {
        localStorage.setItem(STMT_FONT_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const togglePdfDim = useCallback(() => {
    setPdfDim((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PDF_DIM_PREF_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Submit, 0ms pre-submit sanity guard & sample gate state
  const submitInFlightRef = useRef(false);
  const latestSampleKeyRef = useRef<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [testingSamples, setTestingSamples] = useState(false);
  const [sampleCheck, setSampleCheck] = useState<{ key: string; summary: SampleCheckSummary } | null>(null);
  const [preSubmitWarning, setPreSubmitWarning] = useState<{
    key: string;
    problemLetter: string;
    check: PreSubmitCheckResult;
  } | null>(null);
  const [sampleGatePaused, setSampleGatePaused] = useState<{
    key: string;
    problemLetter: string;
    summary: SampleCheckSummary;
    allowDuplicate?: boolean;
  } | null>(null);
  const [confirmResubmit, setConfirmResubmit] = useState(false);
  const [cooldownUntilMs, setCooldownUntilMs] = useState(0);
  const cooldownUntilMsRef = useRef(0);
  useEffect(() => {
    cooldownUntilMsRef.current = cooldownUntilMs;
  }, [cooldownUntilMs]);
  const [submitBanner, setSubmitBanner] = useState<{
    tone: "pending" | "ac" | "wrong" | "error";
    text: string;
    submissionId?: string;
    problemLetter?: string;
    language?: string;
  } | null>(null);
  const submitBannerRef = useRef(submitBanner);
  useEffect(() => {
    submitBannerRef.current = submitBanner;
  }, [submitBanner]);

  // Offline submission retry queue (persisted per contest + team token, reusing clientDedupKey).
  const [queuedSubmissions, setQueuedSubmissions] = useState<QueuedIcpcSubmission[]>([]);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const queuedSubmissionsRef = useRef<QueuedIcpcSubmission[]>([]);
  const flushQueueInFlightRef = useRef(false);
  const flushQueuedSubmissionsRef = useRef<((manual?: boolean) => Promise<void>) | null>(null);
  const cockpitMountedRef = useRef(true);
  const activeCredsKeyRef = useRef(`${creds.slug}:${creds.token}`);

  useEffect(() => {
    cockpitMountedRef.current = true;
    activeCredsKeyRef.current = `${creds.slug}:${creds.token}`;
    return () => {
      cockpitMountedRef.current = false;
    };
  }, [creds.slug, creds.token]);

  // Stable per-team storage scope once /state resolves (survives 12h token rotation and 401 re-launch),
  // falling back to the session token before the first /state response arrives.
  const storageScope = state?.actor.teamId ? `team:${state.actor.teamId}` : creds.token;

  useEffect(() => {
    if (!state?.actor.teamId) return;
    const teamScope = `team:${state.actor.teamId}`;
    // Migrate any drafts or queued submissions saved under the raw token before /state resolved.
    migrateIcpcDrafts(creds.slug, creds.token, teamScope);
    const legacyQueued = loadQueuedIcpcSubmissions(creds.slug, creds.token);
    if (legacyQueued.length > 0) {
      const existing = loadQueuedIcpcSubmissions(creds.slug, teamScope);
      const seen = new Set(existing.map((i) => i.clientDedupKey));
      const merged = [...existing, ...legacyQueued.filter((i) => !seen.has(i.clientDedupKey))];
      saveQueuedIcpcSubmissions(creds.slug, teamScope, merged);
      clearQueuedIcpcSubmissions(creds.slug, creds.token);
    }
  }, [creds.slug, creds.token, state?.actor.teamId]);

  const updateQueuedSubmissions = useCallback(
    (updater: (prev: QueuedIcpcSubmission[]) => QueuedIcpcSubmission[]) => {
      const next = updater(queuedSubmissionsRef.current);
      queuedSubmissionsRef.current = next;
      setQueuedSubmissions(next);
      saveQueuedIcpcSubmissions(creds.slug, storageScope, next);
      return next;
    },
    [creds.slug, storageScope],
  );

  useEffect(() => {
    queuedSubmissionsRef.current = [];
    const queueKey = icpcSubmitQueueKey(creds.slug, storageScope);
    const syncQueueFromStorage = () => {
      const restored = loadQueuedIcpcSubmissions(creds.slug, storageScope);
      queuedSubmissionsRef.current = restored;
      setQueuedSubmissions(restored);
    };
    const t = setTimeout(syncQueueFromStorage, 0);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === queueKey) syncQueueFromStorage();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(t);
      window.removeEventListener("storage", onStorage);
    };
  }, [creds.slug, storageScope]);

  const flushQueuedSubmissions = useCallback(
    async (manual = false) => {
      if (flushQueueInFlightRef.current) return;
      if (queuedSubmissionsRef.current.length === 0) return;

      // Drop stale queued entries that exceeded TTL before sending.
      const nowWall = Date.now();
      const nonExpired = queuedSubmissionsRef.current.filter(
        (item) => nowWall - item.queuedAtMs <= QUEUED_SUBMISSION_TTL_MS,
      );
      if (nonExpired.length !== queuedSubmissionsRef.current.length) {
        updateQueuedSubmissions(() => nonExpired);
      }
      if (nonExpired.length === 0) return;

      // Respect active submission cooldown on automatic flushes to avoid avoidable 429s.
      const serverNow = Date.now() + clockOffsetRef.current;
      if (!manual && cooldownUntilMsRef.current > serverNow) {
        return;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        if (manual) {
          setSubmitBanner({
            tone: "error",
            text: "Still offline — queued submissions will send automatically once reconnected.",
          });
        }
        return;
      }

      const sessionKey = `${creds.slug}:${creds.token}`;
      const lockName = icpcSubmitQueueKey(creds.slug, storageScope);
      flushQueueInFlightRef.current = true;
      setFlushingQueue(true);
      try {
        await withCrossTabSubmitLock(lockName, 20_000, async () => {
          // Re-read storage inside the cross-tab lock so another tab's flush is observed.
          const freshQueue = loadQueuedIcpcSubmissions(creds.slug, storageScope);
          queuedSubmissionsRef.current = freshQueue;
          setQueuedSubmissions(freshQueue);

          while (queuedSubmissionsRef.current.length > 0) {
            if (!cockpitMountedRef.current || activeCredsKeyRef.current !== sessionKey) break;
            const item = queuedSubmissionsRef.current[0];
            if (Date.now() - item.queuedAtMs > QUEUED_SUBMISSION_TTL_MS) {
              updateQueuedSubmissions((prev) => removeQueuedIcpcSubmission(prev, item.clientDedupKey));
              continue;
            }
            const res = await submitIcpcSolution(arenaOrigin, creds, {
              problemId: item.problemId,
              language: item.language,
              code: item.code,
              filename: item.filename,
              ...(item.allowDuplicate ? { allowDuplicate: true } : {}),
              clientDedupKey: item.clientDedupKey,
            });
            if (!cockpitMountedRef.current || activeCredsKeyRef.current !== sessionKey) break;
            if (res.ok) {
              updateQueuedSubmissions((prev) => removeQueuedIcpcSubmission(prev, item.clientDedupKey));
              lastSubmittedByProblemRef.current.set(item.problemId, {
                codeHash: computeCodeFingerprint(item.code),
                language: item.language,
              });
              try {
                const obj = Object.fromEntries(lastSubmittedByProblemRef.current.entries());
                sessionStorage.setItem(icpcLastSubCacheKey(creds.slug, creds.token), JSON.stringify(obj));
              } catch {
                // ignore storage errors
              }
              const cd = res.cooldownSec ?? stateRef.current?.contest.submissionCooldownSec ?? 0;
              if (cd > 0) {
                const until = Date.now() + clockOffsetRef.current + cd * 1000;
                cooldownUntilMsRef.current = until;
                setCooldownUntilMs(until);
              }
              if (knownVerdictsRef.current && res.submission?.id) {
                knownVerdictsRef.current.set(res.submission.id, "PENDING");
              }
              hasPendingRef.current = true;
              hasFastPendingRef.current = true;
              setSubmitBanner({
                tone: "pending",
                submissionId: res.submission?.id,
                problemLetter: item.problemLetter,
                language: item.language.toUpperCase(),
                text: res.deduplicated
                  ? `Queued submission for Problem ${item.problemLetter} (${item.language.toUpperCase()}) was already received — judging…`
                  : `Sent queued Problem ${item.problemLetter} (${item.language.toUpperCase()}) — judging…`,
              });
              kickPollRef.current?.(1_500);
              if (cd > 0 && queuedSubmissionsRef.current.length > 0) break;
            } else if (res.retryAfterSec && res.retryAfterSec > 0) {
              const until = Date.now() + clockOffsetRef.current + res.retryAfterSec * 1000;
              cooldownUntilMsRef.current = until;
              setCooldownUntilMs(until);
              updateQueuedSubmissions((prev) =>
                markQueuedIcpcSubmissionAttempt(prev, item.clientDedupKey, res.error),
              );
              if (manual) {
                setSubmitBanner({ tone: "error", text: res.error });
              }
              break;
            } else if (res.networkError || res.retryable) {
              // Transient server/timeout/rate-limit/auth failure: retain in queue and retry later.
              updateQueuedSubmissions((prev) =>
                markQueuedIcpcSubmissionAttempt(prev, item.clientDedupKey, res.error),
              );
              if (manual || res.status === 401) {
                setSubmitBanner({
                  tone: "error",
                  text:
                    res.status === 401
                      ? "Session expired — queued submission was kept locally. Re-open from Arena to send."
                      : res.error,
                });
              }
              break;
            } else {
              // Permanent server rejection (e.g. contest ended, invalid problem/language): dequeue and surface error.
              updateQueuedSubmissions((prev) => removeQueuedIcpcSubmission(prev, item.clientDedupKey));
              setSubmitBanner({
                tone: "error",
                text: `Queued Problem ${item.problemLetter} could not be submitted: ${res.error}`,
              });
            }
          }
        });
      } finally {
        flushQueueInFlightRef.current = false;
        if (cockpitMountedRef.current) setFlushingQueue(false);
      }
    },
    [arenaOrigin, creds, storageScope, updateQueuedSubmissions],
  );

  useEffect(() => {
    flushQueuedSubmissionsRef.current = flushQueuedSubmissions;
  }, [flushQueuedSubmissions]);

  // PC² Code Printing state & Per-Problem Local Draft Auto-Save state
  const [printing, setPrinting] = useState(false);
  const [printCooldownUntilMs, setPrintCooldownUntilMs] = useState(0);
  const [printNotice, setPrintNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [savedDraft, setSavedDraft] = useState<IcpcSavedDraft | null>(null);
  const [draftJustSaved, setDraftJustSaved] = useState(false);

  // Clarifications side console data
  const [clarifications, setClarifications] = useState<IcpcClarificationItem[]>([]);
  const [clarSending, setClarSending] = useState(false);
  const [clarError, setClarError] = useState<string | null>(null);
  const [clarDrawerError, setClarDrawerError] = useState<string | null>(null);

  const openProblemFolderRef = useRef(onOpenProblemFolder);
  useEffect(() => {
    openProblemFolderRef.current = onOpenProblemFolder;
  }, [onOpenProblemFolder]);

  const currentFileFolderRef = useRef(currentFileFolder ?? null);
  useEffect(() => {
    currentFileFolderRef.current = currentFileFolder ?? null;
  }, [currentFileFolder]);

  const latestCredsRef = useRef(creds);
  useEffect(() => {
    latestCredsRef.current = creds;
  }, [creds]);

  // Reset per-session refs/cursors/caches only when switching to a genuinely different session
  // (NOT during silent 12h token rotations for the same session).
  useEffect(() => {
    const pdfCache = pdfCacheRef.current;
    const jsonCache = jsonCacheRef.current;
    stateRef.current = null;
    knownVerdictsRef.current = null;
    knownSolvedRef.current.clear();
    seenClarIdsRef.current = null;
    stateEtagRef.current = null;
    clarificationsEtagRef.current = null;
    clarificationsLoadedRef.current = false;
    autoOpenedPaneRef.current = false;
    pdfCache.clear();
    jsonCache.clear();
    const map = new Map<string, { codeHash: string; language: Language }>();
    try {
      const { slug, token } = latestCredsRef.current;
      const raw = sessionStorage.getItem(icpcLastSubCacheKey(slug, token));
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, { codeHash?: unknown; language?: unknown }>;
        if (parsed && typeof parsed === "object") {
          for (const [pid, entry] of Object.entries(parsed)) {
            if (
              entry &&
              typeof entry.codeHash === "string" &&
              (entry.language === "cpp" || entry.language === "java" || entry.language === "python")
            ) {
              map.set(pid, { codeHash: entry.codeHash, language: entry.language });
            }
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    lastSubmittedByProblemRef.current = map;
    return () => {
      pdfCache.clear();
      jsonCache.clear();
    };
  }, [sessionEpoch]);

  // Keep selectedProblemId in sync when contestant switches editor tabs inside `icpc/<slug>/<letter>/`.
  const prevSyncedFolderRef = useRef<string | null>(null);

  const pollState = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const seq = ++pollSeqRef.current;
    const requestEtag = stateRef.current ? stateEtagRef.current : null;
    const res = await fetchIcpcState(arenaOrigin, creds, requestEtag);
    if (seq !== pollSeqRef.current) return;
    if (!res.ok) {
      if (res.status === "unauthorized") {
        saveIcpcSession(null);
        clearCachedIcpcState(creds.slug, undefined, creds.token);
        lastSubmittedByProblemRef.current.clear();
        setSessionExpired(true);
      }
      return;
    }
    setSessionExpired(false);
    if (queuedSubmissionsRef.current.length > 0) {
      void flushQueuedSubmissionsRef.current?.(false);
    }
    if (res.notModified) {
      stateEtagRef.current = res.etag;
      if (res.serverNowMs !== null) {
        clockOffsetRef.current = res.serverNowMs - Date.now();
      }
      return;
    }

    stateEtagRef.current = res.etag;
    const next = res.data;
    const isDegraded = Boolean(next.degraded);
    if (!isDegraded) {
      saveCachedIcpcState(creds.slug, next, undefined, creds.token);
    }

    const letterByProbId = new Map(next.problems.map((p) => [p.id, p.letter]));

    if (!isDegraded) {
      if (knownVerdictsRef.current === null) {
        if (next.problemVerdicts) {
          for (const [pid, v] of Object.entries(next.problemVerdicts)) {
            if (v === "AC") {
              const letter = letterByProbId.get(pid);
              if (letter) knownSolvedRef.current.add(letter);
            }
          }
        }
        const seed = new Map<string, string>();
        for (const s of next.submissions) {
          seed.set(s.id, s.verdict);
          if (s.verdict.toUpperCase() === "AC") knownSolvedRef.current.add(s.problemLetter);
        }
        knownVerdictsRef.current = seed;
      } else if (next.submissions.length > 0) {
        const balloonByLetter = new Map(next.problems.map((p) => [p.letter, p.balloonColor]));
        const events = detectVerdictTransitions(
          knownVerdictsRef.current,
          knownSolvedRef.current,
          next.submissions,
          balloonByLetter,
        );
        for (const s of next.submissions) {
          const prevVerdict = knownVerdictsRef.current.get(s.id);
          if (!isPendingVerdict(s.verdict) && (!prevVerdict || prevVerdict.toUpperCase() !== s.verdict.toUpperCase())) {
            captureIdeEvent("ide_icpc_verdict_shown", {
              contest_slug: creds.slug,
              problem_letter: s.problemLetter,
              verdict: s.verdict.toUpperCase(),
            });
          }
          knownVerdictsRef.current.set(s.id, s.verdict);
          if (s.verdict.toUpperCase() === "AC") knownSolvedRef.current.add(s.problemLetter);
        }
        if (next.problemVerdicts) {
          for (const [pid, v] of Object.entries(next.problemVerdicts)) {
            if (v === "AC") {
              const letter = letterByProbId.get(pid);
              if (letter) knownSolvedRef.current.add(letter);
            }
          }
        }
        pushEvents(events);
      }
    }

    let bannerStillFastPending = false;
    let bannerStillAnyPending = false;
    if (!isDegraded) {
      const curBanner = submitBannerRef.current;
      if (curBanner?.submissionId) {
        const matched = next.submissions.find((s) => s.id === curBanner.submissionId);
        if (!matched) {
          if (curBanner.tone === "pending") {
            bannerStillFastPending = true;
            bannerStillAnyPending = true;
          }
        } else {
          const v = matched.verdict.toUpperCase();
          const label = `Problem ${curBanner.problemLetter ?? matched.problemLetter} (${curBanner.language ?? matched.language.toUpperCase()})`;
          const rt = matched.maxRunTimeMs !== null ? ` · ${matched.maxRunTimeMs}ms` : "";
          if (v === "AWAITING_REVIEW") {
            bannerStillAnyPending = true;
            const text = `${label} — auto-tests done, awaiting judge review…`;
            if (curBanner.text !== text || curBanner.tone !== "pending") {
              setSubmitBanner((prev) =>
                prev?.submissionId === curBanner.submissionId ? { ...prev, tone: "pending", text } : prev,
              );
            }
          } else if (isPendingVerdict(v)) {
            bannerStillFastPending = true;
            bannerStillAnyPending = true;
          } else {
            const isAc = v === "AC";
            const text = isAc ? `${label} — ACCEPTED${rt}` : `${label} — ${v}${rt}`;
            setSubmitBanner((prev) =>
              prev?.submissionId === curBanner.submissionId
                ? { ...prev, tone: isAc ? "ac" : "wrong", text }
                : prev,
            );
          }
        }
      }
    }

    if (!isDegraded) {
      const anyActiveFastPending = next.submissions.some((s) => {
        const v = s.verdict.toUpperCase();
        return v === "PENDING" || v === "QUEUED" || v === "RUNNING";
      });
      hasFastPendingRef.current = bannerStillFastPending || anyActiveFastPending;
      hasPendingRef.current =
        bannerStillAnyPending || next.submissions.some((s) => isPendingVerdict(s.verdict));
    }
    contestEndedRef.current = next.contest.status === "ended" || next.contest.status === "archived";

    onRestrictionsChange?.(
      next.contest.status === "running" && !next.actor.isStaff ? (next.contest.ideRestrictions ?? null) : null,
    );
    onLockdownChange?.(Boolean(next.contest.contestLockdown));

    setState((prev) => {
      const preserveSolveStats = isDegraded || Boolean(next.solveStatsDegraded);
      let resolved: IcpcContestState;
      if ((!isDegraded && !preserveSolveStats) || !prev) {
        resolved = next;
      } else {
        const prevById = new Map(prev.problems.map((p) => [p.id, p]));
        resolved = {
          ...next,
          problems: next.problems.map((p) => {
            const old = prevById.get(p.id);
            if (!old) return p;
            return {
              ...p,
              solvedCount: typeof p.solvedCount === "number" ? p.solvedCount : old.solvedCount,
              attemptedCount: typeof p.attemptedCount === "number" ? p.attemptedCount : old.attemptedCount,
            };
          }),
          ...(isDegraded
            ? {
                problemVerdicts: prev.problemVerdicts,
                submissions: prev.submissions,
              }
            : {}),
        };
      }
      stateRef.current = resolved;
      return resolved;
    });
    const localNow = Date.now();
    const effectiveServerNow = res.serverNowMs ?? next.serverNowMs;
    clockOffsetRef.current = effectiveServerNow - localNow;
    setNowMs(effectiveServerNow);
    const wantedLetter = creds.initialProblemLetter;
    const initKey = wantedLetter ? `${creds.slug}:${wantedLetter}` : null;
    const initialMatch =
      initKey && appliedInitialProblemRef.current !== initKey
        ? next.problems.find((p) => p.letter.toUpperCase() === wantedLetter)
        : null;
    if (initialMatch && initKey) {
      appliedInitialProblemRef.current = initKey;
      prevSyncedFolderRef.current = currentFileFolderRef.current;
      setSelectedProblemId(initialMatch.id);
      openProblemFolderRef.current?.(next.contest.slug, initialMatch.letter);
    } else {
      setSelectedProblemId((prev) => {
        if (prev && next.problems.some((p) => p.id === prev)) return prev;
        return next.problems[0]?.id ?? null;
      });
    }
  }, [arenaOrigin, creds, pushEvents, onRestrictionsChange, onLockdownChange]);

  useEffect(() => {
    const problems = state?.problems;
    if (!problems || problems.length === 0) return;
    const normalizedFolder = currentFileFolder ?? null;
    if (normalizedFolder === prevSyncedFolderRef.current) return;
    prevSyncedFolderRef.current = normalizedFolder;
    const letter = extractIcpcProblemLetterFromFolder(creds.slug, normalizedFolder);
    if (!letter) return;
    const match = problems.find((p) => p.letter.toUpperCase() === letter);
    if (!match) return;
    const t = setTimeout(() => {
      setSelectedProblemId((prev) => (prev === match.id ? prev : match.id));
    }, 0);
    return () => clearTimeout(t);
  }, [creds.slug, currentFileFolder, state?.problems]);

  useEffect(() => () => onLockdownChange?.(false), [onLockdownChange]);

  const kickPollRef = useRef<((delayMs?: number) => void) | null>(null);

  useEffect(() => {
    if (sessionExpired) return;
    const seqRef = pollSeqRef;
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const nextAdaptiveDelay = (): number => {
      if (document.hidden) {
        const base = hasFastPendingRef.current ? 12_000 : 25_000;
        return Math.round(base * (0.85 + Math.random() * 0.3));
      }
      if (hasFastPendingRef.current) {
        return 3_000 + Math.round((Math.random() * 2 - 1) * 350);
      }
      return 11_000 + Math.round((Math.random() * 2 - 1) * 1_000);
    };

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        if (!stateRef.current) {
          const cached = loadCachedIcpcState(creds.slug, undefined, creds.token);
          if (cached && !cancelled) {
            stateRef.current = cached;
            setState(cached);
            onRestrictionsChange?.(
              cached.contest.status === "running" && !cached.actor.isStaff
                ? (cached.contest.ideRestrictions ?? null)
                : null,
            );
            onLockdownChange?.(Boolean(cached.contest.contestLockdown));
            setSelectedProblemId((prev) => {
              if (prev && cached.problems.some((p) => p.id === prev)) return prev;
              const wanted = creds.initialProblemLetter;
              const matched = wanted
                ? cached.problems.find((p) => p.letter.toUpperCase() === wanted)
                : null;
              return matched?.id ?? cached.problems[0]?.id ?? null;
            });
          }
        }
        await pollState();
        if (cancelled || gen !== loopGen) return;
        const nextDelay =
          contestEndedRef.current && !hasPendingRef.current
            ? Math.round(60_000 * (0.9 + Math.random() * 0.2))
            : nextAdaptiveDelay();
        schedule(nextDelay, gen);
      }, delayMs);
    };

    kickPollRef.current = (delayMs = 1_500) => {
      if (!cancelled) schedule(delayMs, ++loopGen);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(Math.round(Math.random() * 400), ++loopGen);
      }
    };

    const onOnline = () => {
      if (!cancelled) {
        schedule(Math.round(Math.random() * 400), ++loopGen);
        if (queuedSubmissionsRef.current.length > 0) {
          void flushQueuedSubmissionsRef.current?.(false);
        }
      }
    };

    schedule(0, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      loopGen++;
      seqRef.current++;
      kickPollRef.current = null;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("online", onOnline);
    };
  }, [pollState, sessionExpired, creds.slug, creds.token, creds.initialProblemLetter, onRestrictionsChange, onLockdownChange]);

  // Sliding 12h ICPC token refresh (proactive when <8.5h left or >3.5h since last refresh)
  // so early-morning lab logins and tab reloads never expire mid-contest.
  const onTokenRefreshedRef = useRef(onTokenRefreshed);
  useEffect(() => {
    onTokenRefreshedRef.current = onTokenRefreshed;
  }, [onTokenRefreshed]);

  const storageScopeRef = useRef(storageScope);
  useEffect(() => {
    storageScopeRef.current = storageScope;
  }, [storageScope]);

  useEffect(() => {
    if (sessionExpired) return;
    let cancelled = false;
    const REFRESH_INTERVAL_MS = 3.5 * 60 * 60 * 1000;
    const REFRESH_REMAINING_THRESHOLD_MS = 8.5 * 60 * 60 * 1000;
    const stampKey = `pxl-ide:icpc-token-ts:${creds.slug}`;

    const decodeTokenExpMs = (tok: string): number | null => {
      try {
        const payloadB64 = tok.split(".")[0];
        if (!payloadB64) return null;
        const norm = payloadB64.replace(/-/g, "+").replace(/_/g, "/");
        const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
        const parsed = JSON.parse(atob(padded)) as { exp?: unknown } | null;
        if (typeof parsed?.exp === "number" && Number.isFinite(parsed.exp)) {
          return parsed.exp > 1e12 ? parsed.exp : parsed.exp * 1000;
        }
      } catch {
        // opaque or non-JSON token format
      }
      return null;
    };

    const readLastRefreshAt = (): number => {
      try {
        const raw = localStorage.getItem(stampKey);
        if (raw) {
          const parsed = Number.parseInt(raw, 10);
          if (Number.isFinite(parsed) && parsed > 0) return parsed;
        }
        const now = Date.now();
        localStorage.setItem(stampKey, String(now));
        return now;
      } catch {
        return Date.now();
      }
    };

    let lastRefreshAt = readLastRefreshAt();
    let inFlight = false;

    const maybeRefresh = async () => {
      if (cancelled || inFlight || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      const now = Date.now();
      const expMs = decodeTokenExpMs(creds.token);
      const due =
        expMs !== null
          ? expMs - now < REFRESH_REMAINING_THRESHOLD_MS
          : now - lastRefreshAt >= REFRESH_INTERVAL_MS;
      if (!due) return;

      inFlight = true;
      try {
        const res = await refreshIcpcToken(arenaOrigin, { slug: creds.slug, token: creds.token });
        if (cancelled) return;
        if (res.ok && res.token !== creds.token) {
          lastRefreshAt = Date.now();
          try {
            localStorage.setItem(stampKey, String(lastRefreshAt));
          } catch {
            // ignore
          }
          // If storageScope is still token-based (before /state resolved a teamId), migrate both drafts and queue.
          if (storageScopeRef.current === creds.token) {
            migrateIcpcDrafts(creds.slug, creds.token, res.token);
            const currentQueued = loadQueuedIcpcSubmissions(creds.slug, creds.token);
            if (currentQueued.length > 0) {
              saveQueuedIcpcSubmissions(creds.slug, res.token, currentQueued);
              clearQueuedIcpcSubmissions(creds.slug, creds.token);
            }
          }
          setSilentRefreshedKey(`${creds.slug}\x00${res.token}`);
          onTokenRefreshedRef.current?.(res.token);
        }
      } finally {
        inFlight = false;
      }
    };

    // Check shortly after mount in case the browser reloaded an older morning token.
    const initTimer = setTimeout(() => {
      void maybeRefresh();
    }, 5_000);
    const intervalId = setInterval(() => {
      void maybeRefresh();
    }, 30 * 60 * 1000);
    const onVis = () => {
      if (!document.hidden) void maybeRefresh();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [arenaOrigin, creds.slug, creds.token, sessionExpired]);

  // 1s countdown ticker
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) {
        setNowMs(Date.now() + clockOffsetRef.current);
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Immediately refresh /state when crossing scheduled->running or running->ended
  const lastStartKickMsRef = useRef(0);
  const lastEndKickMsRef = useRef(0);
  useEffect(() => {
    if (!state || nowMs <= 0) return;
    const status = state.contest.status;
    const sMs = Date.parse(state.contest.startsAt);
    const eMs = Date.parse(state.contest.endsAt);
    if (status === "scheduled" && Number.isFinite(sMs)) {
      if (nowMs < sMs) {
        lastStartKickMsRef.current = 0;
      } else if (nowMs - lastStartKickMsRef.current >= 4_500) {
        lastStartKickMsRef.current = nowMs;
        kickPollRef.current?.(Math.round(Math.random() * 4_000));
      }
    }
    if ((status === "running" || status === "scheduled") && Number.isFinite(eMs)) {
      if (nowMs < eMs) {
        lastEndKickMsRef.current = 0;
      } else if (nowMs - lastEndKickMsRef.current >= 4_500) {
        lastEndKickMsRef.current = nowMs;
        kickPollRef.current?.(Math.round(Math.random() * 4_000));
      }
    }
  }, [state, nowMs]);

  const activeProblem = useMemo(
    () => state?.problems.find((p) => p.id === selectedProblemId) ?? state?.problems[0] ?? null,
    [state, selectedProblemId],
  );

  const verdicts = useMemo(() => {
    if (state?.problemVerdicts) {
      return new Map(Object.entries(state.problemVerdicts));
    }
    return problemVerdictMap(state?.submissions ?? []);
  }, [state]);

  const activeProbId = activeProblem?.id ?? null;
  const activeProbVersion = activeProblem?.statementVersion ?? 0;
  const activeProbHasPdf = Boolean(activeProblem?.hasStatementPdf);
  const activeProbPdfUrl = activeProblem?.statementPdfUrl ?? null;
  const activeProbHasText = Boolean(activeProblem?.hasStatementText);
  const canUseLocalStatementCache = Boolean(
    state &&
      !state.actor.isStaff &&
      state.contest.status !== "draft" &&
      state.contest.status !== "scheduled",
  );

  const effectiveStmtFormat: StatementFormat =
    stmtFormatPref === "pdf" && activeProbHasPdf
      ? "pdf"
      : stmtFormatPref === "reader" && activeProbHasText
        ? "reader"
        : activeProbHasText
          ? "reader"
          : "pdf";

  const problemViewVisible = sideView === "problem";
  const activeProblemLetter = activeProblem?.letter ?? null;
  const hasLoadedContestState = Boolean(state);
  const lastStmtViewKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!problemViewVisible || !activeProblemLetter || !hasLoadedContestState) return;
    const key = `${creds.slug}:${activeProblemLetter}:${effectiveStmtFormat}`;
    if (lastStmtViewKeyRef.current === key) return;
    lastStmtViewKeyRef.current = key;
    captureIdeEvent("ide_icpc_statement_viewed", {
      contest_slug: creds.slug,
      problem_letter: activeProblemLetter,
      format: effectiveStmtFormat === "pdf" ? "pdf" : "html",
      dock: stmtDock,
    });
  }, [problemViewVisible, activeProblemLetter, hasLoadedContestState, creds.slug, effectiveStmtFormat, stmtDock]);

  // Load structured statement JSON with instant in-memory LRU + bounded localStorage cache
  useEffect(() => {
    if (!problemViewVisible || effectiveStmtFormat !== "reader") return;
    if (!activeProbId || !activeProbHasText) {
      const t = setTimeout(() => {
        setStmtJson(null);
        setStmtJsonLoading(false);
        setStmtJsonError(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const key = `${activeProbId}:v${activeProbVersion}`;
    let cancelled = false;
    const t = setTimeout(() => {
      const inMem = jsonCacheRef.current.get(key);
      if (inMem) {
        setStmtJson(inMem);
        setStmtJsonLoading(false);
        setStmtJsonError(false);
        return;
      }

      if (canUseLocalStatementCache) {
        const cached = loadCachedIcpcStatement(creds.slug, activeProbId, activeProbVersion);
        if (cached) {
          jsonCacheRef.current.set(key, cached);
          setStmtJson(cached);
          setStmtJsonLoading(false);
          setStmtJsonError(false);
          return;
        }
      }

      setStmtJson(null);
      setStmtJsonError(false);
      setStmtJsonLoading(true);

      void fetchIcpcStatementJson(arenaOrigin, creds, activeProbId, activeProbVersion)
        .then((data) => {
          if (cancelled) return;
          if (data) {
            jsonCacheRef.current.set(key, data);
            if (canUseLocalStatementCache) {
              saveCachedIcpcStatement(creds.slug, activeProbId, activeProbVersion, data);
            }
            setStmtJson(data);
            setStmtJsonError(false);
          } else {
            setStmtJson(null);
            setStmtJsonError(true);
          }
        })
        .finally(() => {
          if (!cancelled) setStmtJsonLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    problemViewVisible,
    effectiveStmtFormat,
    activeProbId,
    activeProbVersion,
    activeProbHasText,
    canUseLocalStatementCache,
    arenaOrigin,
    creds,
    jsonRetrySeq,
  ]);

  // Load PDF statement blob with bounded in-memory LRU cache (0ms switching)
  useEffect(() => {
    if (!problemViewVisible || effectiveStmtFormat !== "pdf") return;
    if (!activeProbId || !activeProbHasPdf) {
      const t = setTimeout(() => {
        setPdfUrl(null);
        setPdfLoading(false);
        setPdfError(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const key = `${activeProbId}:v${activeProbVersion}`;
    let cancelled = false;
    const t = setTimeout(() => {
      const cachedUrl = pdfCacheRef.current.get(key);
      if (cachedUrl) {
        setPdfUrl(cachedUrl);
        setPdfLoading(false);
        setPdfError(false);
        return;
      }

      setPdfUrl(null);
      setPdfError(false);
      setPdfLoading(true);

      void fetchIcpcStatementBlobUrl(
        arenaOrigin,
        creds,
        activeProbId,
        activeProbVersion,
        activeProbPdfUrl,
      )
        .then((url) => {
          if (cancelled) {
            if (url) URL.revokeObjectURL(url);
            return;
          }
          if (url) {
            pdfCacheRef.current.set(key, url);
            setPdfUrl(url);
            setPdfError(false);
          } else {
            setPdfUrl(null);
            setPdfError(true);
          }
        })
        .finally(() => {
          if (!cancelled) setPdfLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    problemViewVisible,
    effectiveStmtFormat,
    activeProbId,
    activeProbVersion,
    activeProbHasPdf,
    activeProbPdfUrl,
    arenaOrigin,
    creds,
    pdfRetrySeq,
  ]);

  const allowClarifications = !state || state.actor.isStaff || state.contest.allowClarifications !== false;
  const effectiveSideView: SideConsoleView | null =
    sideView === "clarifications" && !allowClarifications ? null : sideView;

  // Background clarification polling (10s when open, 20s closed, 30s hidden) with ETag/304
  useEffect(() => {
    if (sessionExpired || !allowClarifications) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (typeof navigator === "undefined" || navigator.onLine !== false) {
          const reqEtag = clarificationsLoadedRef.current ? clarificationsEtagRef.current : null;
          const res = await fetchIcpcClarifications(arenaOrigin, creds, reqEtag);
          if (cancelled) return;
          if (res.ok) {
            clarificationsEtagRef.current = res.etag;
            if (res.serverNowMs !== null) {
              clockOffsetRef.current = res.serverNowMs - Date.now();
            }
            if (res.notModified) {
              if (clarsOpenRef.current) setClarDrawerError(null);
            } else if (!res.degraded) {
              clarificationsLoadedRef.current = true;
              const rows = res.data;
              setClarifications(rows);
              if (clarsOpenRef.current) setClarDrawerError(null);
              if (seenClarIdsRef.current === null) {
                seenClarIdsRef.current = new Set(rows.map((r) => r.id));
              } else {
                const newEvents = detectNewJudgeClarifications(seenClarIdsRef.current, rows);
                for (const r of rows) seenClarIdsRef.current.add(r.id);
                if (newEvents.length > 0) {
                  pushEvents(newEvents);
                  if (!clarsOpenRef.current) {
                    setUnreadClars((n) => n + newEvents.length);
                  }
                }
              }
            } else if (clarsOpenRef.current) {
              setClarDrawerError("Could not refresh clarifications. Retrying…");
            }
          } else if (clarsOpenRef.current) {
            setClarDrawerError("Could not refresh clarifications. Retrying…");
          }
        }
        const baseDelay = contestEndedRef.current
          ? 60_000
          : document.hidden
            ? 30_000
            : clarsOpenRef.current
              ? 10_000
              : 20_000;
        schedule(Math.round(baseDelay * (0.85 + Math.random() * 0.3)));
      }, delayMs);
    };

    schedule(1_500 + Math.round(Math.random() * 1_500));
    return () => {
      cancelled = true;
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [arenaOrigin, creds, sessionExpired, allowClarifications, pushEvents]);

  const syncFoldersRef = useRef(onSyncProblemFolders);
  useEffect(() => {
    syncFoldersRef.current = onSyncProblemFolders;
  }, [onSyncProblemFolders]);

  const syncedFolderKeyRef = useRef<string>("");
  const problemLettersKey = state?.problems.map((p) => p.letter).join(",") ?? "";
  useEffect(() => {
    if (!problemLettersKey) return;
    const key = `${creds.slug}:${problemLettersKey}`;
    if (syncedFolderKeyRef.current === key) return;
    syncedFolderKeyRef.current = key;
    const letters = problemLettersKey.split(",").filter(Boolean);
    const t = setTimeout(() => {
      syncFoldersRef.current?.(creds.slug, letters);
    }, 0);
    return () => clearTimeout(t);
  }, [creds.slug, problemLettersKey]);

  // Per-problem local draft auto-save (scoped by stable teamId when known, or session token fingerprint)
  const activeProblemId = activeProblem?.id ?? null;
  const draftContextKey =
    activeProblemId && currentLanguage
      ? `${creds.slug}:${storageScope}:${activeProblemId}:${currentLanguage}`
      : null;
  const prevDraftKeyRef = useRef<string | null>(null);
  const prevDraftCodeRef = useRef<string | null>(null);
  const pendingDraftRef = useRef<{
    slug: string;
    scope: string;
    problemId: string;
    language: string;
    code: string;
  } | null>(null);

  useEffect(() => {
    const flushPending = () => {
      const pending = pendingDraftRef.current;
      if (!pending) return;
      pendingDraftRef.current = null;
      saveIcpcDraft(pending.slug, pending.problemId, pending.language, pending.code, Date.now(), undefined, pending.scope);
    };
    window.addEventListener("pagehide", flushPending);
    return () => {
      window.removeEventListener("pagehide", flushPending);
      flushPending();
    };
  }, []);

  useEffect(() => {
    if (!draftContextKey || !activeProblemId || !currentLanguage) {
      if (pendingDraftRef.current) {
        const p = pendingDraftRef.current;
        pendingDraftRef.current = null;
        saveIcpcDraft(p.slug, p.problemId, p.language, p.code, Date.now(), undefined, p.scope);
      }
      prevDraftKeyRef.current = null;
      prevDraftCodeRef.current = null;
      const t = setTimeout(() => setSavedDraft(null), 0);
      return () => clearTimeout(t);
    }

    const keyChanged = prevDraftKeyRef.current !== draftContextKey;
    prevDraftKeyRef.current = draftContextKey;

    if (keyChanged) {
      if (pendingDraftRef.current) {
        const p = pendingDraftRef.current;
        pendingDraftRef.current = null;
        saveIcpcDraft(p.slug, p.problemId, p.language, p.code, Date.now(), undefined, p.scope);
      }
      prevDraftCodeRef.current = currentCode;
      const t = setTimeout(() => {
        setSavedDraft(loadIcpcDraft(creds.slug, activeProblemId, currentLanguage, undefined, storageScope));
        setDraftJustSaved(false);
      }, 0);
      return () => clearTimeout(t);
    }

    if (currentCode === null || currentCode === prevDraftCodeRef.current) return;
    prevDraftCodeRef.current = currentCode;
    if (!currentCode.trim()) return;

    pendingDraftRef.current = {
      slug: creds.slug,
      scope: storageScope,
      problemId: activeProblemId,
      language: currentLanguage,
      code: currentCode,
    };

    let clearBadgeTimer: ReturnType<typeof setTimeout> | undefined;
    const saveTimer = setTimeout(() => {
      pendingDraftRef.current = null;
      const ok = saveIcpcDraft(creds.slug, activeProblemId, currentLanguage, currentCode, Date.now(), undefined, storageScope);
      if (ok) {
        setSavedDraft({ code: currentCode, updatedAtMs: Date.now() });
        setDraftJustSaved(true);
        clearBadgeTimer = setTimeout(() => setDraftJustSaved(false), 2000);
      }
    }, 600);

    return () => {
      clearTimeout(saveTimer);
      if (clearBadgeTimer !== undefined) clearTimeout(clearBadgeTimer);
    };
  }, [draftContextKey, creds.slug, storageScope, activeProblemId, currentLanguage, currentCode]);

  const boundedActiveSamples = useMemo(
    () => (activeProblem ? activeProblem.samples.slice(0, LIMITS.tests) : []),
    [activeProblem],
  );

  const currentSampleKey = useMemo(
    () =>
      activeProblem && currentLanguage && currentCode !== null
        ? computeSampleCheckKey(activeProblem.id, currentLanguage, currentCode, boundedActiveSamples)
        : null,
    [activeProblem, currentLanguage, currentCode, boundedActiveSamples],
  );

  useEffect(() => {
    latestSampleKeyRef.current = currentSampleKey;
  }, [currentSampleKey]);

  const activeSampleSummary = useMemo(
    () => (sampleCheck && currentSampleKey && sampleCheck.key === currentSampleKey ? sampleCheck.summary : null),
    [sampleCheck, currentSampleKey],
  );

  const runAllSamples = useCallback(async (): Promise<SampleCheckSummary | null> => {
    if (!activeProblem || !currentLanguage || currentCode === null || !onRunSamples || testingSamples) return null;
    if (boundedActiveSamples.length === 0) {
      const empty = evaluateSampleRunResult([], { ok: true, compile: "", runs: [] });
      if (currentSampleKey) setSampleCheck({ key: currentSampleKey, summary: empty });
      return empty;
    }
    if (!currentCode.trim()) {
      setSubmitBanner({ tone: "error", text: "Editor is empty — write your solution before running samples." });
      return null;
    }

    const keyAtStart = computeSampleCheckKey(activeProblem.id, currentLanguage, currentCode, boundedActiveSamples);
    const samplesSnapshot = boundedActiveSamples.map((s) => ({
      name: s.name,
      input: s.input,
      output: s.output,
    }));

    setTestingSamples(true);
    setSampleGatePaused(null);
    try {
      const runRes = await onRunSamples(
        samplesSnapshot.map((s) => ({ input: s.input, expected: s.output })),
      );
      const summary = evaluateSampleRunResult(samplesSnapshot, runRes);
      setSampleCheck({ key: keyAtStart, summary });
      captureIdeEvent("ide_icpc_samples_run", {
        contest_slug: creds.slug,
        problem_letter: activeProblem.letter,
        sample_count: samplesSnapshot.length,
        all_passed: summary.status === "passed",
        status: summary.status,
      });
      return summary;
    } finally {
      setTestingSamples(false);
    }
  }, [activeProblem, creds.slug, currentLanguage, currentCode, onRunSamples, testingSamples, boundedActiveSamples, currentSampleKey]);

  const handleQuickRunSamples = useCallback(() => {
    setProblemPaneTab("samples");
    openSideView("problem");
    void runAllSamples();
  }, [runAllSamples, openSideView]);

  // Publish live sample runner action to Compiler's I/O bar
  useEffect(() => {
    if (!onSampleQuickActionChange) return;
    if (!state || !activeProblem || boundedActiveSamples.length === 0 || !onRunSamples) {
      onSampleQuickActionChange(null);
      return;
    }
    onSampleQuickActionChange({
      problemLetter: activeProblem.letter,
      sampleCount: boundedActiveSamples.length,
      testing: testingSamples,
      summary: activeSampleSummary,
      runAll: handleQuickRunSamples,
    });
  }, [
    onSampleQuickActionChange,
    state,
    activeProblem,
    boundedActiveSamples.length,
    onRunSamples,
    testingSamples,
    activeSampleSummary,
    handleQuickRunSamples,
  ]);

  useEffect(() => {
    return () => onSampleQuickActionChange?.(null);
  }, [onSampleQuickActionChange]);

  const selectProblem = useCallback(
    (prob: { id: string; letter: string }) => {
      if (prob.id !== selectedProblemId) {
        captureIdeEvent("ide_icpc_problem_switched", {
          contest_slug: creds.slug,
          problem_letter: prob.letter,
        });
      }
      setSelectedProblemId(prob.id);
      setConfirmResubmit(false);
      setPreSubmitWarning(null);
      setSampleGatePaused(null);
      onOpenProblemFolder?.(creds.slug, prob.letter);
    },
    [creds.slug, onOpenProblemFolder, selectedProblemId],
  );

  const toggleSound = useCallback(() => {
    const next = !soundEnabledRef.current;
    soundEnabledRef.current = next;
    setSoundEnabled(next);
    if (next) playVerdictChime("test");
    try {
      localStorage.setItem(SOUND_PREF_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const requestDesktopNotifs = useCallback(() => {
    if (notifPerm === "default" && typeof Notification !== "undefined") {
      try {
        void Promise.resolve(Notification.requestPermission())
          .then((p) => setNotifPerm(p))
          .catch(() => {});
      } catch {
        // ignore
      }
    }
  }, [notifPerm]);

  const handleRetryJson = useCallback(() => setJsonRetrySeq((n) => n + 1), []);
  const handleRetryPdf = useCallback(() => {
    if (activeProbId) {
      pdfCacheRef.current.delete(`${activeProbId}:v${activeProbVersion}`);
    }
    setPdfRetrySeq((n) => n + 1);
  }, [activeProbId, activeProbVersion]);

  const handleSendClarification = useCallback(
    async (text: string, problemId: string | null): Promise<boolean> => {
      if (!text.trim() || clarSending) return false;
      setClarSending(true);
      setClarError(null);
      try {
        const res = await postIcpcClarification(arenaOrigin, creds, {
          text: text.trim(),
          problemId,
        });
        if (res.ok) {
          captureIdeEvent("ide_icpc_clarification_sent", {
            contest_slug: creds.slug,
            has_problem: problemId !== null,
          });
          const updated = await fetchIcpcClarifications(arenaOrigin, creds, null);
          if (updated.ok && !updated.notModified) {
            clarificationsEtagRef.current = updated.etag;
            clarificationsLoadedRef.current = true;
            setClarifications(updated.data);
          }
          return true;
        }
        setClarError(res.error ?? "Could not send clarification.");
        return false;
      } finally {
        setClarSending(false);
      }
    },
    [arenaOrigin, creds, clarSending],
  );

  const canShowSolveCounts = Boolean(
    state &&
      (state.actor.isStaff || state.contest.allowScoreboard !== false) &&
      state.problems.some((p) => typeof p.solvedCount === "number"),
  );
  const orderedProblems = useMemo(
    () => (state ? sortIdeProblems(state.problems, probSort, canShowSolveCounts) : []),
    [state, probSort, canShowSolveCounts],
  );
  const { prevProblem, nextProblem } = useMemo(() => {
    const idx = activeProblem ? orderedProblems.findIndex((p) => p.id === activeProblem.id) : -1;
    return {
      prevProblem: idx > 0 ? { id: orderedProblems[idx - 1].id, letter: orderedProblems[idx - 1].letter } : null,
      nextProblem:
        idx >= 0 && idx < orderedProblems.length - 1
          ? { id: orderedProblems[idx + 1].id, letter: orderedProblems[idx + 1].letter }
          : null,
    };
  }, [activeProblem, orderedProblems]);

  const renderTopRightTools = (opts?: {
    canPrint?: boolean;
    printCooldownRemSec?: number;
    upsolveUrl?: string | null;
    canLeave?: boolean;
  }) => (
    <div className="flex shrink-0 items-center gap-1.5">
      {(headerBridge.isOffline || headerBridge.isReconnecting) && (
        <span
          role="status"
          aria-live="polite"
          title={
            headerBridge.lastLocalSavedAt
              ? `Last saved locally at ${new Date(headerBridge.lastLocalSavedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
              : "Your files are saved locally in this browser"
          }
          className="inline-flex h-8 items-center gap-1.5 border border-amber/70 bg-amber/15 px-2 font-mono text-[11px] font-semibold text-amber"
        >
          <span
            className={`inline-block h-2 w-2 rounded-full bg-amber ${!headerBridge.isOffline ? "motion-safe:animate-pulse" : ""}`}
            aria-hidden="true"
          />
          <span>{headerBridge.isOffline ? "Offline" : "Reconnecting…"}</span>
        </span>
      )}
      {headerBridge.isDevArena && (
        <span className="inline-flex h-8 items-center border border-amber bg-amber/20 font-mono text-[11px] font-bold text-amber">
          <span className="px-2">DEV</span>
          {headerBridge.arenaTarget === "dev" && (
            <button
              type="button"
              onClick={headerBridge.onExitDevArena}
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
        onClick={headerBridge.onRun}
        disabled={
          headerBridge.running ||
          !headerBridge.hasFile ||
          Boolean(headerBridge.runPaused) ||
          (headerBridge.runCooldownSec ?? 0) > 0
        }
        aria-busy={headerBridge.running}
        title={
          headerBridge.runPaused
            ? headerBridge.runPausedMessage || "Code execution is temporarily paused."
            : (headerBridge.runCooldownSec ?? 0) > 0
              ? `Rate limited — wait ${headerBridge.runCooldownSec}s before running again`
              : "Compile & run code (Ctrl/⌘+Enter)"
        }
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 border px-3 font-mono text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
          headerBridge.runPaused
            ? "cursor-not-allowed border-amber/70 bg-amber/20 text-amber"
            : "border-line bg-phosphor text-navy enabled:hover:brightness-105 disabled:opacity-50"
        }`}
      >
        <span aria-hidden="true">
          {headerBridge.running ? "⟳" : headerBridge.runPaused ? "⏸" : (headerBridge.runCooldownSec ?? 0) > 0 ? "⏳" : "▶"}
        </span>
        <span>
          {headerBridge.running ? (
            "Running…"
          ) : headerBridge.runPaused ? (
            <>
              <span className="sm:hidden">Paused</span>
              <span className="hidden sm:inline">Run Paused</span>
            </>
          ) : (headerBridge.runCooldownSec ?? 0) > 0 ? (
            `Wait ${headerBridge.runCooldownSec}s`
          ) : (
            "Run"
          )}
        </span>
      </button>
      <label className="sr-only" htmlFor="icpc-file-lang">
        Language
      </label>
      <select
        id="icpc-file-lang"
        value={headerBridge.language}
        disabled={!headerBridge.hasFile}
        onChange={(e) => headerBridge.onChangeLanguage(e.target.value as Language)}
        className="h-8 border border-paper/30 bg-navy px-2 font-mono text-xs font-semibold text-paper transition-colors hover:border-paper/70 disabled:opacity-40"
      >
        {(Object.keys(LANGUAGES) as Language[]).map((l) => (
          <option key={l} value={l}>
            {LANGUAGES[l].label}
          </option>
        ))}
      </select>
      <ThemeMenu compact align="right" />
      <ContestMoreMenu
        hubUrl={arenaOrigin && creds.slug ? `${arenaOrigin.replace(/\/+$/, "")}/icpc/${encodeURIComponent(creds.slug)}` : null}
        scoreboardUrl={
          arenaOrigin && creds.slug && (state?.actor.isStaff || state?.contest.allowScoreboard !== false)
            ? `${arenaOrigin.replace(/\/+$/, "")}/icpc/${encodeURIComponent(creds.slug)}/scoreboard`
            : null
        }
        problemsetPdfUrl={
          arenaOrigin && state?.contest.problemsetPdfUrl
            ? /^https?:\/\//i.test(state.contest.problemsetPdfUrl)
              ? state.contest.problemsetPdfUrl
              : state.contest.problemsetPdfUrl.startsWith("/")
                ? `${arenaOrigin.replace(/\/+$/, "")}${state.contest.problemsetPdfUrl}`
                : null
            : null
        }
        onPrintCode={opts?.canPrint !== undefined ? () => setConfirmCockpitAction("print") : undefined}
        canPrint={opts?.canPrint}
        printing={printing}
        printCooldownRemSec={opts?.printCooldownRemSec}
        soundEnabled={state ? soundEnabled : undefined}
        onToggleSound={state ? toggleSound : undefined}
        notifPerm={state ? notifPerm : undefined}
        onRequestNotif={state ? requestDesktopNotifs : undefined}
        upsolveUrl={opts?.upsolveUrl}
        onLeaveContest={opts?.canLeave ? () => setConfirmCockpitAction("disconnect") : undefined}
        onWarmOfflineCpp={headerBridge.onWarmOfflineCpp}
        offlineCppCached={headerBridge.offlineCppCached}
        offlineCppWarmingLabel={headerBridge.offlineCppWarmingLabel}
        onNewFile={headerBridge.onNewFile}
        onOpenHistory={headerBridge.hasFile ? headerBridge.onOpenHistory : undefined}
        historyCount={headerBridge.historyCount}
        onResetFile={headerBridge.hasFile ? headerBridge.onResetFile : undefined}
        onDownload={headerBridge.hasFile ? headerBridge.onDownload : undefined}
        downloadDisabled={headerBridge.downloadDisabled}
        onSyncNow={headerBridge.onSyncNow}
      />
    </div>
  );

  const endMs = state ? new Date(state.contest.endsAt).getTime() : NaN;
  const startMs = state ? new Date(state.contest.startsAt).getTime() : NaN;
  const cStatus = state?.contest.status ?? "draft";
  const isContestEnded =
    cStatus === "ended" ||
    cStatus === "archived" ||
    ((cStatus === "running" || cStatus === "scheduled") &&
      nowMs > 0 &&
      Number.isFinite(endMs) &&
      nowMs >= endMs);
  const isContestRunning = cStatus === "running" && !isContestEnded;

  const strictLocked = Boolean(
    state && state.contest.idePolicy === "strict_ide" && isContestRunning && !state.actor.isStaff,
  );

  const upsolvingActive = Boolean(state?.contest.upsolving?.active);
  const canSubmitNow = Boolean(
    state &&
      activeProblem &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (isContestRunning || upsolvingActive || state.actor.isStaff),
  );
  const canPrintNow = Boolean(
    state &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (isContestRunning || state.actor.isStaff),
  );
  const canClarifyNow = Boolean(
    state && state.actor.teamId && (isContestRunning || state.actor.isStaff),
  );

  const countdown =
    cStatus === "draft"
      ? "DRAFT"
      : isContestEnded
        ? "ENDED"
        : nowMs === 0
          ? "--:--:--"
          : cStatus === "running"
            ? formatCountdownMs(endMs - nowMs)
            : nowMs < startMs
              ? `T-${formatCountdownMs(startMs - nowMs)}`
              : formatCountdownMs(endMs - nowMs);

  const cooldownRemSec = cooldownUntilMs > nowMs ? Math.ceil((cooldownUntilMs - nowMs) / 1000) : 0;
  const printCooldownRemSec =
    printCooldownUntilMs > nowMs ? Math.ceil((printCooldownUntilMs - nowMs) / 1000) : 0;

  const hasRestorableDraft = Boolean(
    savedDraft &&
      onRestoreCode &&
      currentCode !== null &&
      savedDraft.code !== currentCode &&
      savedDraft.code.trim().length > 0,
  );

  async function handlePrintCode() {
    if (printing || printCooldownRemSec > 0 || !currentLanguage || currentCode === null) return;
    if (!currentCode.trim()) {
      setPrintNotice({ tone: "err", text: "Editor is empty — write code before requesting a printout." });
      return;
    }
    setPrinting(true);
    setPrintNotice(null);
    try {
      const res = await requestIcpcCodePrint(arenaOrigin, creds, {
        code: currentCode,
        language: currentLanguage,
        filename: currentFileName ?? undefined,
      });
      if (res.ok) {
        captureIdeEvent("ide_icpc_print_sent", {
          contest_slug: creds.slug,
          language: currentLanguage,
          pages: res.job.pages,
        });
        const cd = res.cooldownSec ?? 60;
        setPrintCooldownUntilMs(Date.now() + clockOffsetRef.current + cd * 1000);
        const desk =
          state?.actor.lab || state?.actor.seat
            ? ` to ${[state.actor.lab, state.actor.seat].filter(Boolean).join(" · ")}`
            : "";
        setPrintNotice({
          tone: "ok",
          text: `Print queued: ${res.job.filename} (~${res.job.pages} ${res.job.pages === 1 ? "page" : "pages"}) — runner will deliver${desk}.`,
        });
      } else {
        if (res.retryAfterSec && res.retryAfterSec > 0) {
          setPrintCooldownUntilMs(Date.now() + clockOffsetRef.current + res.retryAfterSec * 1000);
        }
        setPrintNotice({ tone: "err", text: res.error });
      }
    } finally {
      setPrinting(false);
    }
  }

  const activeIsAc = Boolean(activeProblem && verdicts.get(activeProblem.id) === "AC");
  const blockedByAc = Boolean(
    state && activeIsAc && state.contest.blockPostAcSubmissions && !state.actor.isStaff && !upsolvingActive,
  );

  const currentPreSubmitKey =
    activeProblem && currentLanguage && currentCode !== null
      ? `${activeProblem.id}\x00${currentLanguage}\x00${currentCode}`
      : null;

  const activePreSubmitWarning =
    preSubmitWarning && currentPreSubmitKey && preSubmitWarning.key === currentPreSubmitKey
      ? preSubmitWarning
      : null;

  const activeSampleGatePaused =
    sampleGatePaused && currentSampleKey && sampleGatePaused.key === currentSampleKey ? sampleGatePaused : null;

  async function handleSubmit(opts?: {
    skipSampleGate?: boolean;
    skipPreSubmitGuard?: boolean;
    allowDuplicate?: boolean;
  }) {
    if (
      !state ||
      submitInFlightRef.current ||
      !canSubmitNow ||
      blockedByAc ||
      !activeProblem ||
      submitting ||
      testingSamples ||
      cooldownRemSec > 0 ||
      !currentLanguage ||
      currentCode === null
    ) {
      return;
    }

    const lastSubmitted = lastSubmittedByProblemRef.current.get(activeProblem.id) ?? null;
    const preCheck = checkPreSubmitSanity({
      language: currentLanguage,
      code: currentCode,
      lastSubmittedCodeHash: lastSubmitted?.codeHash ?? null,
      lastSubmittedLanguage: lastSubmitted?.language ?? null,
    });
    if (preCheck.blocked) {
      setPreSubmitWarning(null);
      setSubmitBanner({
        tone: "error",
        text: preCheck.issues[0]?.detail ?? "Editor is empty — write your solution before submitting.",
      });
      return;
    }
    if (!opts?.skipPreSubmitGuard && preCheck.issues.length > 0 && currentPreSubmitKey) {
      setSubmitBanner(null);
      setPreSubmitWarning({
        key: currentPreSubmitKey,
        problemLetter: activeProblem.letter,
        check: preCheck,
      });
      captureIdeEvent("ide_icpc_presubmit_warning", {
        contest_slug: creds.slug,
        warning_type: preCheck.issues[0]?.kind ?? "unknown",
        action: "shown",
      });
      return;
    }
    const allowDuplicate = Boolean(opts?.allowDuplicate || (opts?.skipPreSubmitGuard && preCheck.isDuplicate));
    setPreSubmitWarning(null);

    submitInFlightRef.current = true;
    try {
      const keyAtStart = computeSampleCheckKey(
        activeProblem.id,
        currentLanguage,
        currentCode,
        boundedActiveSamples,
      );

      if (!opts?.skipSampleGate && !headerBridge.runPaused && onRunSamples && boundedActiveSamples.length > 0) {
        if (activeSampleSummary?.status !== "passed") {
          setSubmitBanner(null);
          const summary = await runAllSamples();
          if (latestSampleKeyRef.current !== keyAtStart) {
            setSubmitBanner({
              tone: "error",
              text: "Code or problem changed while running samples — click Submit again to test and submit.",
            });
            return;
          }
          if (!summary || summary.status !== "passed") {
            if (summary) {
              setSampleGatePaused({
                key: keyAtStart,
                problemLetter: activeProblem.letter,
                summary,
                allowDuplicate,
              });
            }
            openSideView("problem");
            setProblemPaneTab("samples");
            return;
          }
        }
      }

      setSampleGatePaused(null);
      setSubmitting(true);
      setSubmitBanner(null);
      const existingQueued = queuedSubmissionsRef.current.find(
        (q) => q.problemId === activeProblem.id && q.language === currentLanguage && q.code === currentCode,
      );
      const clientDedupKey = existingQueued?.clientDedupKey ?? createClientDedupKey();
      const queueFailedSubmission = (errorText: string) => {
        updateQueuedSubmissions((prev) =>
          enqueueIcpcSubmission(prev, {
            clientDedupKey,
            problemId: activeProblem.id,
            problemLetter: activeProblem.letter,
            language: currentLanguage,
            code: currentCode,
            filename: currentFileName ?? undefined,
            ...(allowDuplicate ? { allowDuplicate: true } : {}),
            queuedAtMs: Date.now(),
            attempts: 1,
            lastError: errorText,
          }),
        );
        if (!existingQueued) {
          captureIdeEvent("ide_icpc_submitted", {
            contest_slug: creds.slug,
            problem_letter: activeProblem.letter,
            language: currentLanguage,
            queued: true,
            upsolving: upsolvingActive,
            samples_passed_before_submit: activeSampleSummary?.status === "passed",
          });
        }
        setSubmitBanner({
          tone: "pending",
          problemLetter: activeProblem.letter,
          language: currentLanguage.toUpperCase(),
          text: `Arena unreachable — queued Problem ${activeProblem.letter} (${currentLanguage.toUpperCase()}) for automatic retry.`,
        });
      };

      try {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          queueFailedSubmission("Offline — waiting for connection.");
          return;
        }
        const res = await submitIcpcSolution(arenaOrigin, creds, {
          problemId: activeProblem.id,
          language: currentLanguage,
          code: currentCode,
          filename: currentFileName ?? undefined,
          ...(allowDuplicate ? { allowDuplicate: true } : {}),
          clientDedupKey,
        });
        if (res.ok) {
          if (!existingQueued) {
            captureIdeEvent("ide_icpc_submitted", {
              contest_slug: creds.slug,
              problem_letter: activeProblem.letter,
              language: currentLanguage,
              queued: false,
              upsolving: upsolvingActive,
              samples_passed_before_submit: activeSampleSummary?.status === "passed",
            });
          }
          if (existingQueued) {
            updateQueuedSubmissions((prev) => removeQueuedIcpcSubmission(prev, existingQueued.clientDedupKey));
          }
          lastSubmittedByProblemRef.current.set(activeProblem.id, {
            codeHash: computeCodeFingerprint(currentCode),
            language: currentLanguage,
          });
          try {
            const obj = Object.fromEntries(lastSubmittedByProblemRef.current.entries());
            sessionStorage.setItem(icpcLastSubCacheKey(creds.slug, creds.token), JSON.stringify(obj));
          } catch {
            // ignore storage errors
          }
          const cd = res.cooldownSec ?? state?.contest.submissionCooldownSec ?? 0;
          if (cd > 0) {
            const until = Date.now() + clockOffsetRef.current + cd * 1000;
            cooldownUntilMsRef.current = until;
            setCooldownUntilMs(until);
          }
          if (knownVerdictsRef.current && res.submission?.id) {
            knownVerdictsRef.current.set(res.submission.id, "PENDING");
          }
          hasPendingRef.current = true;
          hasFastPendingRef.current = true;
          setSubmitBanner({
            tone: "pending",
            submissionId: res.submission?.id,
            problemLetter: activeProblem.letter,
            language: currentLanguage.toUpperCase(),
            text: `Submitted Problem ${activeProblem.letter} (${currentLanguage.toUpperCase()}) — judging…`,
          });
          kickPollRef.current?.(1_500);
        } else if (res.networkError) {
          queueFailedSubmission(res.error);
        } else {
          if (res.retryAfterSec && res.retryAfterSec > 0) {
            const until = Date.now() + clockOffsetRef.current + res.retryAfterSec * 1000;
            cooldownUntilMsRef.current = until;
            setCooldownUntilMs(until);
          }
          setSubmitBanner({ tone: "error", text: res.error });
        }
      } finally {
        setSubmitting(false);
      }
    } finally {
      submitInFlightRef.current = false;
    }
  }

  const handleSubmitRef = useRef(handleSubmit);
  const activeSampleGatePausedRef = useRef(activeSampleGatePaused);
  useEffect(() => {
    handleSubmitRef.current = handleSubmit;
    activeSampleGatePausedRef.current = activeSampleGatePaused;
  });
  const handleSubmitAnyway = useCallback(() => {
    void handleSubmitRef.current({
      skipSampleGate: true,
      skipPreSubmitGuard: true,
      allowDuplicate: activeSampleGatePausedRef.current?.allowDuplicate,
    });
  }, []);

  if (sessionExpired) {
    return (
      <header className="relative z-30 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-navy px-3 py-1.5 text-paper">
        <div className="flex items-center gap-2 font-mono text-xs text-rose-200">
          <span className="inline-block h-2 w-2 rounded-full bg-signal" aria-hidden="true" />
          <span>ICPC session expired ({creds.slug}). Re-launch from Arena to continue.</span>
          <button
            type="button"
            onClick={onDisconnect}
            className="border border-paper/40 px-2 py-0.5 font-bold text-paper hover:border-paper"
          >
            Dismiss
          </button>
        </div>
        {renderTopRightTools()}
      </header>
    );
  }

  if (!state) {
    return (
      <header className="relative z-30 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-navy px-3 py-1.5 text-paper">
        <div className="flex items-center gap-2 font-mono text-xs text-paper/85">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-phosphor" aria-hidden="true" />
          <span>Connecting to ICPC contest ({creds.slug})…</span>
          <button
            type="button"
            onClick={onDisconnect}
            className="text-paper/65 underline hover:text-paper"
          >
            Cancel
          </button>
        </div>
        {renderTopRightTools()}
      </header>
    );
  }

  const isFrozenCounts = Boolean(state.contest.isFrozen && !state.actor.isStaff && canShowSolveCounts);
  const sampleGateMismatchOnly = activeSampleGatePaused ? isOutputMismatchOnly(activeSampleGatePaused.summary) : false;
  const sampleGateAnyMismatch = activeSampleGatePaused ? hasOutputMismatch(activeSampleGatePaused.summary) : false;
  const sampleGateIsRunnerErr = activeSampleGatePaused ? activeSampleGatePaused.summary.status === "error" : false;
  const sampleGateWarmTone = sampleGateMismatchOnly || sampleGateIsRunnerErr;
  const isWidePane = problemPaneWidth >= PROBLEM_PANE_WIDE_TARGET - 40;

  return (
    <div className="relative z-30 shrink-0 border-b-2 border-line bg-panel text-ink">
      {/* Bar 1: Focused Top Bar — Time & Team on the left, Run & Tool Menu on the right */}
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 bg-navy px-3 py-1.5 text-paper">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold tabular-nums ${
              isContestEnded
                ? "border-rose-400/80 bg-rose-500/20 text-rose-100"
                : "border-phosphor/65 bg-phosphor/15 text-phosphor"
            }`}
            title={state.contest.title}
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                isContestEnded ? "bg-rose-400" : "bg-phosphor"
              }`}
              aria-hidden="true"
            />
            <span>{countdown}</span>
          </span>
          {state.contest.isFrozen && (
            <span className="border border-sky-400/70 bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-sky-100">
              Frozen
            </span>
          )}
          {upsolvingActive && (
            <span className="border border-emerald-400/70 bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-100">
              Upsolving
            </span>
          )}
          {headerBridge.activeContestTitle && (
            <span
              className="inline-flex h-7 items-center gap-1.5 border border-signal/80 bg-signal/20 px-2 font-mono text-[10px] font-bold uppercase text-paper"
              title={`Proctored Contest Mode: ${headerBridge.activeContestTitle}`}
            >
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-signal" aria-hidden="true" />
              <span>{headerBridge.activeContestStrict ? "REC · Strict" : "REC"}</span>
            </span>
          )}
          <span
            className="hidden max-w-60 truncate font-mono text-xs font-medium text-paper/85 sm:inline"
            title={[state.actor.teamName, state.actor.lab, state.actor.seat, state.contest.title]
              .filter(Boolean)
              .join(" · ")}
          >
            {state.actor.teamName ?? state.contest.title}
          </span>
        </div>

        {renderTopRightTools({
          canPrint: canPrintNow,
          printCooldownRemSec,
          upsolveUrl: upsolvingActive ? state.contest.upsolving?.codeforcesUrl ?? null : null,
          canLeave: !strictLocked,
        })}
      </header>

      {/* Bar 2: Problem Selector Strip + Active Problem Meta + Primary Submit CTA */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-line/35 bg-panel px-3 py-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {orderedProblems.length > 0 && (
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Contest problems">
              {canShowSolveCounts && (
                <button
                  type="button"
                  onClick={() => setProbSort((s) => (s === "letter" ? "solves_desc" : "letter"))}
                  title={
                    probSort === "solves_desc"
                      ? isFrozenCounts
                        ? "Sorted by pre-freeze solves — click to sort A–Z"
                        : "Sorted by most solved — click to sort A–Z"
                      : isFrozenCounts
                        ? "Sort by pre-freeze solves"
                        : "Sort by most solved"
                  }
                  aria-pressed={probSort === "solves_desc"}
                  className={`inline-flex h-7 items-center border px-2 font-mono text-[11px] font-semibold transition-colors ${
                    probSort === "solves_desc"
                      ? "border-acm bg-acm/15 text-title"
                      : "border-line/35 bg-surface text-ink/70 hover:border-line"
                  }`}
                >
                  {probSort === "solves_desc" ? "↓ Solves" : "A–Z"}
                </button>
              )}
              {orderedProblems.map((p) => {
                const v = verdicts.get(p.id);
                const balloonStatus = state.balloonStatuses?.[p.id];
                const isActive = activeProblem?.id === p.id;
                const statusRing =
                  v === "AC"
                    ? "border-emerald-600/80 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                    : v === "PENDING"
                      ? "border-violet-500/80 bg-violet-500/15 text-violet-800 dark:text-violet-200"
                      : v === "ATTEMPTED"
                        ? "border-rose-500/80 bg-rose-500/15 text-rose-700 dark:text-rose-200"
                        : "border-line/40 bg-surface text-ink";
                const solveSuffix =
                  canShowSolveCounts && typeof p.solvedCount === "number"
                    ? ` · ${p.solvedCount} solved${isFrozenCounts ? " (frozen)" : ""}`
                    : "";
                const balloonSuffix =
                  balloonStatus === "delivered"
                    ? " · Balloon delivered"
                    : balloonStatus === "claimed"
                      ? " · Balloon on the way"
                      : balloonStatus === "unclaimed"
                        ? " · Balloon queued"
                        : "";
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectProblem(p)}
                    title={`${p.letter}: ${p.title} (${(p.timeLimitMs / 1000).toFixed(1)}s)${v ? ` · ${v}` : ""}${solveSuffix}${balloonSuffix}`}
                    className={`inline-flex h-7 items-center gap-1.5 border-2 px-2 font-mono text-xs font-bold transition-colors ${statusRing} ${
                      isActive ? "ring-2 ring-acm ring-offset-1 ring-offset-panel" : "opacity-85 hover:opacity-100"
                    }`}
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full border border-black/35"
                      style={{ backgroundColor: p.balloonColor }}
                    />
                    <span>{p.letter}</span>
                    {canShowSolveCounts && typeof p.solvedCount === "number" && (
                      <span className="text-[10px] font-semibold opacity-70 tabular-nums">{p.solvedCount}</span>
                    )}
                    {v === "AC" && <span aria-label="Accepted">✓</span>}
                    {balloonStatus && (
                      <span
                        aria-label={balloonSuffix.slice(3)}
                        className="text-[10px] leading-none"
                      >
                        {balloonStatus === "delivered" ? "🎈" : "🎈…"}
                      </span>
                    )}
                    {v === "PENDING" && <span aria-label="Pending">{state.contest.isFrozen ? "?" : "…"}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {activeProblem && sideView !== "problem" && (
            <span className="hidden truncate font-mono text-xs text-ink/75 xl:inline">
              <strong className="text-ink">
                {activeProblem.letter}. {activeProblem.title}
              </strong>{" "}
              · {(activeProblem.timeLimitMs / 1000).toFixed(1)}s · {activeProblem.memoryLimitMb} MB
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2" role="group" aria-label="Submission actions">
          {hasRestorableDraft && activeProblem && (
            <button
              type="button"
              onClick={() => {
                if (!savedDraft || !onRestoreCode) return;
                prevDraftCodeRef.current = savedDraft.code;
                onRestoreCode(savedDraft.code);
              }}
              title={`Restore locally saved draft for Problem ${activeProblem.letter}`}
              className="inline-flex h-7 items-center border border-amber-500/80 bg-amber-500/15 px-2.5 font-mono text-xs font-semibold text-amber-900 hover:bg-amber-500/25 dark:text-amber-200"
            >
              Restore Draft
            </button>
          )}

          {draftJustSaved && !hasRestorableDraft && (
            <span
              className="hidden font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300 xl:inline"
              title="Draft auto-saved locally for this problem and language"
            >
              Draft saved
            </span>
          )}

          <button
            type="button"
            disabled={!canSubmitNow || submitting || testingSamples || cooldownRemSec > 0 || blockedByAc}
            onClick={() => {
              if (blockedByAc) return;
              if (activeIsAc && !confirmResubmit) {
                setConfirmResubmit(true);
                return;
              }
              setConfirmResubmit(false);
              void handleSubmit();
            }}
            title={
              blockedByAc
                ? `Problem ${activeProblem?.letter ?? ""} is already Accepted — re-submissions after Accepted are disabled for this contest.`
                : !canSubmitNow
                  ? isContestEnded
                    ? "Contest has ended — submissions are closed."
                    : "Submissions open while the contest is running with a linked team"
                  : !headerBridge.runPaused &&
                      Boolean(onRunSamples) &&
                      (activeProblem?.samples.length ?? 0) > 0 &&
                      activeSampleSummary?.status !== "passed"
                    ? `Verifies ${activeProblem?.samples.length ?? 0} sample test${(activeProblem?.samples.length ?? 0) === 1 ? "" : "s"} first, then submits if all pass`
                    : `Submit Problem ${activeProblem?.letter ?? ""} to the judge`
            }
            className={`inline-flex h-8 items-center gap-1.5 border-2 px-3.5 font-mono text-xs font-bold text-white transition-colors disabled:opacity-45 ${
              blockedByAc
                ? "border-emerald-700 bg-emerald-700"
                : testingSamples
                  ? "border-amber-600 bg-amber-600"
                  : "border-emerald-700 bg-emerald-600 hover:bg-emerald-500"
            }`}
          >
            {testingSamples
              ? "Testing Samples…"
              : submitting
                ? "Submitting…"
                : cooldownRemSec > 0
                  ? `Wait ${cooldownRemSec}s`
                  : blockedByAc
                    ? `Solved ${activeProblem?.letter ?? ""} ✓`
                    : `Submit ${activeProblem?.letter ?? ""}${activeIsAc ? " ✓" : ""}`}
          </button>
        </div>
      </div>

      {/* Inline Confirmation Strip for Print Code / Leave Contest */}
      {confirmCockpitAction === "print" && canPrintNow && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-amber bg-amber/20 px-3 py-1.5 font-mono text-xs text-ink"
        >
          <span>
            Send <strong>{currentFileName || `Problem ${activeProblem?.letter ?? ""}`}</strong> ({currentLanguage?.toUpperCase()}) to the lab runner print queue?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmCockpitAction(null)}
              className="border border-line/50 bg-surface px-2.5 py-0.5 font-semibold hover:border-line"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={printing || printCooldownRemSec > 0}
              onClick={() => {
                setConfirmCockpitAction(null);
                void handlePrintCode();
              }}
              className="border border-line bg-navy px-2.5 py-0.5 font-bold text-paper hover:brightness-110 disabled:opacity-45"
            >
              Confirm Print
            </button>
          </div>
        </div>
      )}

      {confirmCockpitAction === "disconnect" && !strictLocked && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-signal bg-signal/15 px-3 py-1.5 font-mono text-xs text-ink"
        >
          <span>
            Disconnect from ICPC contest ({state.contest.title})? Your local code files stay saved in this browser.
            {queuedSubmissions.length > 0 && (
              <strong className="ml-1 text-signal">
                {queuedSubmissions.length} queued offline submission{queuedSubmissions.length === 1 ? "" : "s"} will be discarded.
              </strong>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmCockpitAction(null)}
              className="border border-line/50 bg-surface px-2.5 py-0.5 font-semibold hover:border-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmCockpitAction(null);
                clearCachedIcpcState(creds.slug, undefined, creds.token);
                clearQueuedIcpcSubmissions(creds.slug, storageScope);
                queuedSubmissionsRef.current = [];
                setQueuedSubmissions([]);
                lastSubmittedByProblemRef.current.clear();
                onDisconnect();
              }}
              className="border border-line bg-signal px-2.5 py-0.5 font-bold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              Leave Contest
            </button>
          </div>
        </div>
      )}

      {confirmCockpitAction === "clear-queue" && queuedSubmissions.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-signal/70 bg-signal/15 px-3 py-1.5 font-mono text-xs text-ink"
        >
          <span>
            Discard {queuedSubmissions.length} queued offline submission
            {queuedSubmissions.length === 1 ? "" : "s"}? They will not be sent when Arena reconnects.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmCockpitAction(null)}
              className="border border-line/60 bg-surface px-2.5 py-1 font-semibold hover:border-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              Keep queued
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmCockpitAction(null);
                updateQueuedSubmissions(() => []);
                setSubmitBanner({ tone: "error", text: "Cleared queued offline submissions." });
              }}
              className="border border-line bg-signal px-2.5 py-1 font-bold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber"
            >
              Discard queue
            </button>
          </div>
        </div>
      )}

      {/* Contest Ended Banner */}
      {isContestEnded && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/70 bg-rose-500/15 px-3 py-1.5 font-mono text-xs"
        >
          <span className="font-bold text-rose-800 dark:text-rose-200">
            CONTEST ENDED —{" "}
            {upsolvingActive
              ? "Official time is over. Clarifications and printing are closed; upsolving submissions are open."
              : "Contest time is over. Submissions, clarifications, and code printing are now disabled."}
          </span>
        </div>
      )}

      {printNotice && (
        <div
          className={`flex items-center justify-between gap-2 border-t border-line/35 px-3 py-1 font-mono text-xs ${
            printNotice.tone === "ok"
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
              : "bg-signal/15 text-signal"
          }`}
        >
          <span>{printNotice.text}</span>
          <button
            type="button"
            onClick={() => setPrintNotice(null)}
            className="text-[11px] opacity-70 hover:opacity-100"
            aria-label="Dismiss print notification"
          >
            ✕
          </button>
        </div>
      )}

      {/* Pinned Contest Announcements */}
      {(state.contest.announcements?.length ?? 0) > 0 && (
        <div className="divide-y divide-line/20 border-t border-line/35">
          {state.contest.announcements!.map((a) => (
            <div
              key={a.id}
              className={`px-3 py-1 font-mono text-xs ${
                a.severity === "urgent"
                  ? "bg-signal/20 font-bold text-signal"
                  : a.severity === "warning"
                    ? "bg-amber/20 text-ink"
                    : "bg-acm/15 text-ink"
              }`}
            >
              <span className="mr-2 font-bold uppercase">
                {a.severity === "urgent" ? "URGENT:" : a.severity === "warning" ? "NOTICE:" : "INFO:"}
              </span>
              <span>{a.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Floating Live Verdict & Clarification Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed top-14 right-4 z-50 flex w-96 max-w-[94vw] flex-col gap-2.5"
        >
          {toasts.map((t) => {
            const dur = toastDurationMs(t);
            const isClar = t.kind === "clar";
            const canOpenClarToast = isClar && allowClarifications;
            const openClarsFromToast = () => {
              if (allowClarifications) openSideView("clarifications");
              dismissToast(t.id);
            };
            const badgeCls =
              t.kind === "ac"
                ? "bg-phosphor text-navy"
                : isClar
                  ? "bg-amber text-navy"
                  : "bg-signal text-white";
            const barCls =
              t.kind === "ac" ? "bg-phosphor" : isClar ? "bg-amber" : "bg-signal";
            return (
              <div
                key={t.id}
                role={t.kind === "ac" ? "status" : "alert"}
                tabIndex={canOpenClarToast ? 0 : undefined}
                onClick={canOpenClarToast ? openClarsFromToast : undefined}
                onKeyDown={
                  canOpenClarToast
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openClarsFromToast();
                        }
                      }
                    : undefined
                }
                style={
                  t.kind === "ac" && t.balloonColor
                    ? { borderLeftColor: t.balloonColor }
                    : undefined
                }
                className={`icpc-toast-in pointer-events-auto relative overflow-hidden border-2 border-l-[6px] bg-console px-3.5 py-3 text-paper shadow-hard ${
                  t.kind === "ac"
                    ? "border-phosphor"
                    : canOpenClarToast
                      ? "cursor-pointer border-amber hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-amber"
                      : isClar
                        ? "border-amber"
                        : "border-signal"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${badgeCls}`}>
                      {t.kind === "ac" ? (t.isFirstAc ? "FIRST AC" : "ACCEPTED") : isClar ? "JUDGE ALERT" : "VERDICT"}
                    </span>
                    {t.balloonColor && (
                      <span
                        className="inline-block h-3 w-3 shrink-0 rounded-full border border-white/60"
                        style={{ backgroundColor: t.balloonColor }}
                      />
                    )}
                    <p className="font-mono text-xs font-bold leading-snug">{t.title}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss alert"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissToast(t.id);
                    }}
                    className="shrink-0 px-1 font-mono text-xs text-paper/65 hover:text-paper"
                  >
                    ✕
                  </button>
                </div>
                <p className="mt-1.5 font-mono text-xs leading-snug text-paper/90">{t.body}</p>
                {canOpenClarToast && (
                  <p className="mt-1.5 font-mono text-[10px] font-semibold text-amber">
                    {effectiveSideView === "clarifications"
                      ? "Stays until dismissed"
                      : "Click to open clarifications · stays until dismissed"}
                  </p>
                )}
                {dur !== null && (
                  <div
                    aria-hidden="true"
                    className={`icpc-toast-bar absolute right-0 bottom-0 left-0 h-1 ${barCls}`}
                    style={{ animationDuration: `${dur}ms` }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Already-Accepted Re-Submit Confirmation Bar */}
      {confirmResubmit &&
        activeProblem &&
        verdicts.get(activeProblem.id) === "AC" &&
        !(state.contest.blockPostAcSubmissions && !state.actor.isStaff && !upsolvingActive) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber bg-amber/20 px-3 py-1.5 font-mono text-xs text-ink">
            <span>
              <strong>Problem {activeProblem.letter} is already ACCEPTED.</strong> Re-submitting will not revoke your AC or add penalty. Submit anyway?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmResubmit(false)}
                className="border border-line/50 bg-surface px-2 py-0.5 font-bold hover:border-line"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || cooldownRemSec > 0}
                onClick={() => {
                  setConfirmResubmit(false);
                  void handleSubmit();
                }}
                className="border border-line bg-acm px-2 py-0.5 font-bold text-white hover:brightness-110 disabled:opacity-50"
              >
                Submit {activeProblem.letter} Anyway
              </button>
            </div>
          </div>
        )}

      {/* 0ms Pre-Submit Sanity Guard Warning Banner */}
      {activePreSubmitWarning && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2.5 border-t-2 border-amber bg-amber/20 px-3 py-2 font-mono text-xs text-ink"
        >
          <div className="min-w-48 flex-1 space-y-0.5">
            {activePreSubmitWarning.check.issues.map((issue) => (
              <p key={issue.kind} className="leading-snug">
                <strong className="text-ink">{issue.title}:</strong>{" "}
                <span className="text-ink/85">{issue.detail}</span>
              </p>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                captureIdeEvent("ide_icpc_presubmit_warning", {
                  contest_slug: creds.slug,
                  warning_type: activePreSubmitWarning.check.issues[0]?.kind ?? "unknown",
                  action: "canceled",
                });
                setPreSubmitWarning(null);
              }}
              className="border border-line/50 bg-surface px-2.5 py-1 font-bold hover:border-line"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSubmitNow || blockedByAc || submitting || testingSamples || cooldownRemSec > 0}
              onClick={() => {
                captureIdeEvent("ide_icpc_presubmit_warning", {
                  contest_slug: creds.slug,
                  warning_type: activePreSubmitWarning.check.issues[0]?.kind ?? "unknown",
                  action: "submitted_anyway",
                });
                void handleSubmit({
                  skipPreSubmitGuard: true,
                  allowDuplicate: activePreSubmitWarning.check.isDuplicate,
                });
              }}
              className="border-2 border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
            >
              {submitting
                ? "Submitting…"
                : cooldownRemSec > 0
                  ? `Wait ${cooldownRemSec}s`
                  : "Submit anyway"}
            </button>
          </div>
        </div>
      )}

      {/* Offline Queued Submissions Bar */}
      {queuedSubmissions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber/70 bg-amber/15 px-3 py-1.5 font-mono text-xs text-ink">
          <div
            role="status"
            aria-live="polite"
            className="flex min-w-48 flex-1 flex-wrap items-center gap-x-2 gap-y-1"
          >
            <span className="font-bold">
              {queuedSubmissions.length} submission{queuedSubmissions.length === 1 ? "" : "s"} queued offline
            </span>
            <span className="opacity-80">
              (
              {queuedSubmissions
                .map((q) => `Problem ${q.problemLetter} · ${q.language.toUpperCase()}`)
                .join(", ")}
              ) — auto-sends safely when you reconnect
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={flushingQueue}
              onClick={() => void flushQueuedSubmissions(true)}
              className="border border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber disabled:opacity-50"
            >
              {flushingQueue ? "Sending…" : "Retry now"}
            </button>
            <button
              type="button"
              disabled={flushingQueue}
              onClick={() => setConfirmCockpitAction("clear-queue")}
              className="ml-2 border border-line/60 bg-surface px-2.5 py-1 hover:border-line focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber disabled:opacity-50"
            >
              Cancel all
            </button>
          </div>
        </div>
      )}

      {/* Submit Verdict Banner */}
      {submitBanner && (
        <div
          className={`flex items-center justify-between border-t border-line/30 px-3 py-1 font-mono text-xs ${
            submitBanner.tone === "ac"
              ? "bg-phosphor/25 font-bold text-ink"
              : submitBanner.tone === "pending"
                ? "bg-amber/20 text-ink"
                : "bg-signal/15 font-bold text-signal"
          }`}
        >
          <span>{submitBanner.text}</span>
          <button type="button" onClick={() => setSubmitBanner(null)} className="underline">
            dismiss
          </button>
        </div>
      )}

      {/* Pre-Submit Sample Gate Paused Banner */}
      {activeSampleGatePaused && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2.5 border-t-2 px-3 py-2 font-mono text-xs text-ink ${
            sampleGateWarmTone ? "border-amber bg-amber/15" : "border-signal bg-signal/15"
          }`}
        >
          <div className="min-w-48 flex-1 space-y-0.5">
            <p className={`font-bold ${sampleGateWarmTone ? "text-ink" : "text-signal"}`}>
              {activeSampleGatePaused.summary.compileError
                ? `Compilation failed on Problem ${activeSampleGatePaused.problemLetter} — submission paused.`
                : sampleGateIsRunnerErr
                  ? `Sample runner error on Problem ${activeSampleGatePaused.problemLetter}: ${activeSampleGatePaused.summary.errorMessage ?? "runner unavailable"} — submission paused.`
                  : sampleGateMismatchOnly
                    ? `Sample output differs on Problem ${activeSampleGatePaused.problemLetter} (${activeSampleGatePaused.summary.passedCount}/${activeSampleGatePaused.summary.totalCount} matched).`
                    : `Sample check failed on Problem ${activeSampleGatePaused.problemLetter} (${activeSampleGatePaused.summary.passedCount}/${activeSampleGatePaused.summary.totalCount} passed) — submission paused to prevent a +20 min penalty.`}
            </p>
            {sampleGateMismatchOnly ? (
              <p className="text-[11px] leading-snug text-ink/85">
                Does this problem accept <strong>multiple valid answers</strong> (custom checker / any valid order)?
              </p>
            ) : sampleGateAnyMismatch ? (
              <p className="text-[11px] leading-snug text-ink/80">
                Check the Samples panel for details before submitting anyway.
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {sampleGateMismatchOnly && (
              <button
                type="button"
                disabled={!canSubmitNow || blockedByAc || submitting || testingSamples || cooldownRemSec > 0}
                onClick={() =>
                  void handleSubmit({
                    skipSampleGate: true,
                    skipPreSubmitGuard: true,
                    allowDuplicate: activeSampleGatePaused.allowDuplicate,
                  })
                }
                className="border-2 border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
              >
                {submitting
                  ? "Submitting…"
                  : cooldownRemSec > 0
                    ? `Wait ${cooldownRemSec}s`
                    : `Submit ${activeSampleGatePaused.problemLetter} Anyway`}
              </button>
            )}
            {!(effectiveSideView === "problem" && problemPaneTab === "samples") && (
              <button
                type="button"
                onClick={() => {
                  openSideView("problem");
                  setProblemPaneTab("samples");
                }}
                className="border-2 border-line bg-surface px-2.5 py-1 font-bold text-ink hover:border-acm"
              >
                View Samples
              </button>
            )}
            <button
              type="button"
              disabled={!canSubmitNow || blockedByAc || testingSamples || submitting || cooldownRemSec > 0}
              onClick={() =>
                void handleSubmit({
                  skipPreSubmitGuard: true,
                  allowDuplicate: activeSampleGatePaused.allowDuplicate,
                })
              }
              className="border-2 border-line bg-phosphor px-2.5 py-1 font-bold text-navy hover:brightness-105 disabled:opacity-50"
            >
              {testingSamples ? "Testing…" : "Re-test & Submit"}
            </button>
            {!sampleGateMismatchOnly && (
              <button
                type="button"
                disabled={!canSubmitNow || blockedByAc || submitting || testingSamples || cooldownRemSec > 0}
                onClick={() =>
                  void handleSubmit({
                    skipSampleGate: true,
                    skipPreSubmitGuard: true,
                    allowDuplicate: activeSampleGatePaused.allowDuplicate,
                  })
                }
                title="Use this for custom-checker problems or if the sample runner is unavailable"
                className="border-2 border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
              >
                {submitting
                  ? "Submitting…"
                  : cooldownRemSec > 0
                    ? `Wait ${cooldownRemSec}s`
                    : `Submit ${activeSampleGatePaused.problemLetter} Anyway`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSampleGatePaused(null)}
              className="text-ink/70 underline hover:text-ink"
            >
              dismiss
            </button>
          </div>
        </div>
      )}

      {/* Left Contestant Side Console (Activity Rail + Problem / Submissions / Clarifications) */}
      <IcpcProblemPane
        activeView={effectiveSideView}
        onSelectView={selectSideView}
        onClose={closeSideView}
        explorerOpen={explorerOpen}
        onToggleExplorer={onToggleExplorer ? handleToggleExplorerFromRail : undefined}
        filesCount={filesCount}
        tab={problemPaneTab}
        onTabChange={setProblemPaneTab}
        dock={stmtDock}
        onToggleDock={toggleStmtDock}
        width={problemPaneWidth}
        isWide={isWidePane}
        onToggleWide={toggleProblemWide}
        isResizing={isResizingPane}
        onStartResize={startProblemResize}
        onStepResize={stepProblemResize}
        host={problemPaneHost ?? null}
        problems={state.problems}
        activeProblem={activeProblem}
        prevProblem={prevProblem}
        nextProblem={nextProblem}
        onSelectProblem={selectProblem}
        effectiveFormat={effectiveStmtFormat}
        hasText={activeProbHasText}
        hasPdf={activeProbHasPdf}
        onFormatChange={setStmtFormatPref}
        fontSize={stmtFontSize}
        onFontSizeChange={stepStmtFontSize}
        stmtJson={stmtJson}
        stmtJsonLoading={stmtJsonLoading}
        stmtJsonError={stmtJsonError}
        onRetryJson={handleRetryJson}
        pdfUrl={pdfUrl}
        pdfLoading={pdfLoading}
        pdfError={pdfError}
        onRetryPdf={handleRetryPdf}
        pdfDim={pdfDim}
        onTogglePdfDim={togglePdfDim}
        disableDownload={headerBridge.downloadDisabled}
        activeSampleSummary={activeSampleSummary}
        hasSampleGateBanner={Boolean(activeSampleGatePaused)}
        testingSamples={testingSamples}
        canRunSamples={Boolean(!headerBridge.runPaused && onRunSamples && currentCode?.trim())}
        onRunAllSamples={handleQuickRunSamples}
        onLoadSample={onLoadSample}
        canSubmitNow={canSubmitNow}
        blockedByAc={blockedByAc}
        submitting={submitting}
        cooldownRemSec={cooldownRemSec}
        onSubmitAnyway={handleSubmitAnyway}
        submissions={state.submissions}
        verdicts={verdicts}
        canViewSubmissionDetails={Boolean(state.actor.canViewSubmissionDetails)}
        arenaOrigin={arenaOrigin}
        contestSlug={state.contest.slug}
        icpcToken={creds.token}
        allowClarifications={allowClarifications}
        unreadClars={unreadClars}
        clarifications={clarifications}
        clarDrawerError={clarDrawerError}
        canClarifyNow={canClarifyNow}
        isContestEnded={isContestEnded}
        clarSending={clarSending}
        clarError={clarError}
        onSendClarification={handleSendClarification}
      />
    </div>
  );
}
