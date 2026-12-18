"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  clearCachedIcpcState,
  extractIcpcProblemLetterFromFolder,
  fetchIcpcClarifications,
  fetchIcpcScoreboard,
  fetchIcpcState,
  fetchIcpcStatementBlobUrl,
  fetchIcpcStatementJson,
  formatCountdownMs,
  groupIcpcClarifications,
  icpcLastSubCacheKey,
  loadCachedIcpcState,
  loadCachedIcpcStatement,
  postIcpcClarification,
  problemVerdictMap,
  requestIcpcCodePrint,
  saveCachedIcpcState,
  saveCachedIcpcStatement,
  saveIcpcSession,
  sortIdeProblems,
  submitIcpcSolution,
  type IcpcClarificationItem,
  type IcpcContestState,
  type IcpcScoreboardData,
  type IcpcSessionCreds,
} from "@/lib/icpc-cockpit";
import {
  checkPreSubmitSanity,
  computeCodeFingerprint,
  type PreSubmitCheckResult,
} from "@/lib/icpc-presubmit-check";
import { loadIcpcDraft, saveIcpcDraft, type IcpcSavedDraft } from "@/lib/icpc-drafts";
import {
  computeSampleCheckKey,
  evaluateSampleRunResult,
  formatSampleVerdictLabel,
  hasOutputMismatch,
  isOutputMismatchOnly,
  type SampleCheckSummary,
} from "@/lib/icpc-sample-gate";
import { renderStatementLatexToHtml, type IcpcProblemStatement } from "@/lib/icpc-statement";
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
import { LIMITS, type Language, type RunResult } from "@/lib/ide";

type DrawerTab = "submissions" | "clarifications" | "scoreboard";
type ProblemPaneTab = "statement" | "samples";
type StatementDock = "side" | "modal";
type StatementFormat = "reader" | "pdf";
const SOUND_PREF_KEY = "pxl-ide:icpc-sound";
const PROBLEM_PANE_WIDTH_KEY = "pxl-ide:icpc-problem-width";
const clampProblemWidth = (w: number) =>
  Math.round(Math.min(Math.max(w, 300), typeof window === "undefined" ? 760 : Math.min(780, window.innerWidth * 0.55)));

const FROZEN_SNOWFLAKES = [
  { left: "6%", delay: "0s", duration: "7.5s", size: "12px", glyph: "❄" },
  { left: "16%", delay: "1.8s", duration: "9.2s", size: "14px", glyph: "❅" },
  { left: "28%", delay: "0.7s", duration: "8.1s", size: "11px", glyph: "❄" },
  { left: "41%", delay: "2.9s", duration: "10.4s", size: "15px", glyph: "❆" },
  { left: "54%", delay: "1.1s", duration: "7.8s", size: "12px", glyph: "❄" },
  { left: "67%", delay: "3.4s", duration: "9.6s", size: "13px", glyph: "❅" },
  { left: "79%", delay: "0.4s", duration: "8.6s", size: "11px", glyph: "❄" },
  { left: "91%", delay: "2.2s", duration: "9.0s", size: "14px", glyph: "❆" },
] as const;

const IcpcStatementBody = memo(function IcpcStatementBody({ statement }: { statement: IcpcProblemStatement }) {
  const renderedSections = useMemo(() => {
    if (statement.format === "html" && statement.html) return null;
    const raw: Array<[string | null, string | undefined]> = [
      [null, statement.legend],
      ["Input", statement.input],
      ["Output", statement.output],
      ["Interaction", statement.interaction],
      ["Scoring", statement.scoring],
      ["Note", statement.notes],
    ];
    return raw
      .filter((entry): entry is [string | null, string] => Boolean(entry[1]))
      .map(([heading, content]) => ({
        heading,
        html: renderStatementLatexToHtml(content, statement.images),
      }));
  }, [statement]);

  if (statement.format === "html" && statement.html) {
    return <div className="space-y-3" dangerouslySetInnerHTML={{ __html: statement.html }} />;
  }
  return (
    <div className="space-y-4">
      {(renderedSections ?? []).map(({ heading, html }, idx) => (
        <div key={heading ?? `legend-${idx}`} className="space-y-1.5">
          {heading && (
            <h3 className="border-b border-line/30 pb-0.5 font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
              {heading}
            </h3>
          )}
          <div className="space-y-2" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      ))}
    </div>
  );
});

export function IcpcCockpit({
  arenaOrigin,
  creds,
  currentCode,
  currentLanguage,
  currentFileName,
  currentFileFolder,
  onLoadSample,
  onRunSamples,
  problemPaneHost,
  onRestoreCode,
  onSyncProblemFolders,
  onOpenProblemFolder,
  onRestrictionsChange,
  onLockdownChange,
  onDisconnect,
}: {
  arenaOrigin: string;
  creds: IcpcSessionCreds;
  currentCode: string | null;
  currentLanguage: Language | null;
  currentFileName: string | null;
  currentFileFolder?: string | null;
  onLoadSample: (input: string, expected: string, runNow?: boolean) => void;
  onRunSamples?: (samples: { input: string; expected: string }[]) => Promise<RunResult>;
  problemPaneHost?: HTMLElement | null;
  onRestoreCode?: (code: string) => void;
  onSyncProblemFolders?: (contestSlug: string, letters: string[]) => void;
  onOpenProblemFolder?: (contestSlug: string, letter: string) => void;
  onRestrictionsChange?: (restrictions: Partial<IdeContestRestrictions> | null) => void;
  onLockdownChange?: (locked: boolean) => void;
  onDisconnect: () => void;
}) {
  const credsKey = `${creds.slug}\x00${creds.token}`;
  const [prevCredsKey, setPrevCredsKey] = useState(credsKey);
  const [state, setState] = useState<IcpcContestState | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(null);
  const [confirmCockpitAction, setConfirmCockpitAction] = useState<"print" | "disconnect" | null>(null);
  const appliedInitialProblemRef = useRef<string | null>(null);
  const [probSort, setProbSort] = useState<"letter" | "solves_desc">("letter");
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const [problemPaneOpen, setProblemPaneOpen] = useState(false);
  const [problemPaneTab, setProblemPaneTab] = useState<ProblemPaneTab>("statement");
  const [problemPaneWidth, setProblemPaneWidth] = useState(460);
  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(0);

  if (prevCredsKey !== credsKey) {
    setPrevCredsKey(credsKey);
    setState(null);
    setNowMs(0);
    setSessionExpired(false);
  }

  // Monotonic poll sequences, ETag cursors & alert baselines (transient empty polls never wipe history)
  const stateRef = useRef<IcpcContestState | null>(null);
  const stateEtagRef = useRef<string | null>(null);
  const scoreboardEtagRef = useRef<string | null>(null);
  const scoreboardRef = useRef<IcpcScoreboardData | null>(null);
  const clarificationsEtagRef = useRef<string | null>(null);
  const clarificationsLoadedRef = useRef(false);
  const lastSubmittedByProblemRef = useRef<Map<string, { codeHash: string; language: Language }>>(new Map());
  const pollSeqRef = useRef(0);
  const drawerSeqRef = useRef(0);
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
    clarsOpenRef.current = drawer === "clarifications";
  }, [drawer]);

  // Live Verdict Toasts, Visual Fallback, Sound Chime & Desktop Notification state (SSR-safe defaults, hydrated in effect)
  const [toasts, setToasts] = useState<VerdictToastEvent[]>([]);
  const [unreadClars, setUnreadClars] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    const timers = toastTimersRef.current;
    const t = setTimeout(() => {
      try {
        const pref = localStorage.getItem(SOUND_PREF_KEY) !== "0";
        soundEnabledRef.current = pref;
        setSoundEnabled(pref);
        const savedWidth = Number(localStorage.getItem(PROBLEM_PANE_WIDTH_KEY));
        if (Number.isFinite(savedWidth) && savedWidth >= 280) {
          setProblemPaneWidth(clampProblemWidth(savedWidth));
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

  const dismissToast = useCallback((id: string) => {
    const t = toastTimersRef.current.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const pushEvents = useCallback(
    (events: VerdictToastEvent[]) => {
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
    },
    [],
  );

  // Statement viewer state (Reader JSON + PDF blob cache, dock mode, font size)
  const [stmtDock, setStmtDock] = useState<StatementDock>("side");
  const [stmtFormatPref, setStmtFormatPref] = useState<StatementFormat | null>(null);
  const [stmtFontSize, setStmtFontSize] = useState(14);
  const [stmtJson, setStmtJson] = useState<IcpcProblemStatement | null>(null);
  const [stmtJsonLoading, setStmtJsonLoading] = useState(false);
  const loadedJsonKeyRef = useRef<string>("");

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const pdfUrlRef = useRef<string | null>(null);
  const loadedPdfKeyRef = useRef<string>("");

  const resizeCleanupRef = useRef<(() => void) | null>(null);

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
    (confirmCockpitAction === "disconnect" && canEscapeDisconnectConfirm);
  const hasVisibleDrawer = Boolean(
    drawer &&
      !(drawer === "scoreboard" && state && !state.actor.isStaff && state.contest.allowScoreboard === false) &&
      !(drawer === "clarifications" && state && !state.actor.isStaff && state.contest.allowClarifications === false),
  );

  useEffect(() => {
    const hasModalPane = problemPaneOpen && !(stmtDock === "side" && Boolean(problemPaneHost));
    if (!hasModalPane && !hasVisibleDrawer && !hasVisibleConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (hasVisibleConfirm) {
        setConfirmCockpitAction(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest(".monaco-editor")) return;
      if (hasModalPane) {
        setProblemPaneOpen(false);
      } else if (hasVisibleDrawer) {
        setDrawer(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [problemPaneOpen, stmtDock, problemPaneHost, hasVisibleDrawer, hasVisibleConfirm]);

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
      const onMove = (ev: PointerEvent) => {
        latest = clampProblemWidth(startWidth + (ev.clientX - startX));
        setProblemPaneWidth(latest);
      };
      const cleanup = () => {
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

  // PC² Code Printing state & Per-Problem Local Draft Auto-Save state
  const [printing, setPrinting] = useState(false);
  const [printCooldownUntilMs, setPrintCooldownUntilMs] = useState(0);
  const [printNotice, setPrintNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [savedDraft, setSavedDraft] = useState<IcpcSavedDraft | null>(null);
  const [draftJustSaved, setDraftJustSaved] = useState(false);

  // Clarifications & Scoreboard drawer data
  const [clarifications, setClarifications] = useState<IcpcClarificationItem[]>([]);
  const [clarText, setClarText] = useState("");
  const [clarTopicChoice, setClarTopicChoice] = useState<string>("__active__");
  const [clarSending, setClarSending] = useState(false);
  const [clarError, setClarError] = useState<string | null>(null);
  const [scoreboard, setScoreboard] = useState<IcpcScoreboardData | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const openProblemFolderRef = useRef(onOpenProblemFolder);
  useEffect(() => {
    openProblemFolderRef.current = onOpenProblemFolder;
  }, [onOpenProblemFolder]);

  const currentFileFolderRef = useRef(currentFileFolder ?? null);
  useEffect(() => {
    currentFileFolderRef.current = currentFileFolder ?? null;
  }, [currentFileFolder]);

  // Reset per-session refs/cursors and hydrate hashed last-submitted map from token-scoped sessionStorage when creds change.
  useEffect(() => {
    stateRef.current = null;
    knownVerdictsRef.current = null;
    knownSolvedRef.current.clear();
    seenClarIdsRef.current = null;
    stateEtagRef.current = null;
    scoreboardEtagRef.current = null;
    scoreboardRef.current = null;
    clarificationsEtagRef.current = null;
    clarificationsLoadedRef.current = false;
    const map = new Map<string, { codeHash: string; language: Language }>();
    try {
      const raw = sessionStorage.getItem(icpcLastSubCacheKey(creds.slug, creds.token));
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
  }, [creds.slug, creds.token]);

  // Keep selectedProblemId in sync when contestant switches editor tabs inside `icpc/<slug>/<letter>/`.
  const prevSyncedFolderRef = useRef<string | null>(null);

  const pollState = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const seq = ++pollSeqRef.current;
    // Only send If-None-Match when we already hold live state in memory (first fetch always revalidates cleanly).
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

    // Keep the live submit banner in sync with the tracked submission's verdict.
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

  // Instant sessionStorage hydration (for accidental F5 reload) + adaptive recursive-timeout polling:
  // 3s (±350ms jitter) ONLY while a team has a PENDING submission, relaxed to 10-12s when idle,
  // slowed when tab is hidden, and immediately re-kicked on tab visibility or network reconnect.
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
        // 3s with tiny jitter (±350ms)
        return 3_000 + Math.round((Math.random() * 2 - 1) * 350);
      }
      // 10–12s with jitter when idle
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
            // Keep nowMs at 0 until the live /state response establishes clockOffsetRef so skewed lab clocks never flash "ENDED".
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
        if (contestEndedRef.current && !hasPendingRef.current) return;
        schedule(nextAdaptiveDelay(), gen);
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

  // 1s countdown ticker (pauses when tab is hidden; reads clockOffsetRef without recreating interval)
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) {
        setNowMs(Date.now() + clockOffsetRef.current);
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Immediately refresh /state when crossing scheduled->running or running->ended (throttled retry for clock skew)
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
      } else if (nowMs - lastStartKickMsRef.current >= 1_500) {
        lastStartKickMsRef.current = nowMs;
        kickPollRef.current?.(0);
      }
    }
    if ((status === "running" || status === "scheduled") && Number.isFinite(eMs)) {
      if (nowMs < eMs) {
        lastEndKickMsRef.current = 0;
      } else if (nowMs - lastEndKickMsRef.current >= 1_500) {
        lastEndKickMsRef.current = nowMs;
        kickPollRef.current?.(0);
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

  // Load structured statement JSON when Statement viewer is open in reader mode (bounded localStorage cache first).
  useEffect(() => {
    if (!problemPaneOpen || problemPaneTab !== "statement" || effectiveStmtFormat !== "reader") return;
    if (!activeProbId || !activeProbHasText) {
      const t = setTimeout(() => {
        loadedJsonKeyRef.current = "";
        setStmtJson(null);
        setStmtJsonLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const key = `${activeProbId}:v${activeProbVersion}`;
    if (loadedJsonKeyRef.current === key) return;

    let cancelled = false;
    const t = setTimeout(() => {
      if (canUseLocalStatementCache) {
        const cached = loadCachedIcpcStatement(creds.slug, activeProbId, activeProbVersion);
        if (cached) {
          loadedJsonKeyRef.current = key;
          setStmtJson(cached);
          setStmtJsonLoading(false);
          return;
        }
      }

      loadedJsonKeyRef.current = "";
      setStmtJson(null);
      setStmtJsonLoading(true);

      void fetchIcpcStatementJson(arenaOrigin, creds, activeProbId, activeProbVersion)
        .then((data) => {
          if (cancelled) return;
          if (data && canUseLocalStatementCache) {
            saveCachedIcpcStatement(creds.slug, activeProbId, activeProbVersion, data);
          }
          loadedJsonKeyRef.current = data ? key : "";
          setStmtJson(data);
        })
        .finally(() => {
          if (!cancelled) setStmtJsonLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [problemPaneOpen, problemPaneTab, effectiveStmtFormat, activeProbId, activeProbVersion, activeProbHasText, canUseLocalStatementCache, arenaOrigin, creds]);

  // Load PDF statement blob when Statement viewer is open in PDF mode (or when switching to PDF)
  useEffect(() => {
    if (!problemPaneOpen || problemPaneTab !== "statement" || effectiveStmtFormat !== "pdf") return;
    if (!activeProbId || !activeProbHasPdf) {
      const t = setTimeout(() => {
        if (pdfUrlRef.current) {
          URL.revokeObjectURL(pdfUrlRef.current);
          pdfUrlRef.current = null;
        }
        loadedPdfKeyRef.current = "";
        setPdfUrl(null);
        setPdfLoading(false);
      }, 0);
      return () => clearTimeout(t);
    }

    const key = `${activeProbId}:v${activeProbVersion}`;
    if (loadedPdfKeyRef.current === key && pdfUrlRef.current) return;

    let cancelled = false;
    const t = setTimeout(() => {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      loadedPdfKeyRef.current = "";
      setPdfUrl(null);
      setPdfLoading(true);

      void fetchIcpcStatementBlobUrl(arenaOrigin, creds, activeProbId, activeProbVersion)
        .then((url) => {
          if (cancelled) {
            if (url) URL.revokeObjectURL(url);
            return;
          }
          pdfUrlRef.current = url;
          loadedPdfKeyRef.current = url ? key : "";
          setPdfUrl(url);
        })
        .finally(() => {
          if (!cancelled) setPdfLoading(false);
        });
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [problemPaneOpen, problemPaneTab, effectiveStmtFormat, activeProbId, activeProbVersion, activeProbHasPdf, arenaOrigin, creds]);

  // Cleanup PDF blob URL on unmount
  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  const allowScoreboard = !state || state.actor.isStaff || state.contest.allowScoreboard !== false;
  const allowClarifications = !state || state.actor.isStaff || state.contest.allowClarifications !== false;
  const effectiveDrawer: DrawerTab | null =
    drawer === "scoreboard" && !allowScoreboard
      ? null
      : drawer === "clarifications" && !allowClarifications
        ? null
        : drawer;

  // Background clarification polling (10s when drawer open, 20s closed, 30s hidden) with ETag/304 support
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
              if (clarsOpenRef.current) setDrawerError(null);
            } else if (!res.degraded) {
              clarificationsLoadedRef.current = true;
              const rows = res.data;
              setClarifications(rows);
              if (clarsOpenRef.current) setDrawerError(null);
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
              setDrawerError("Could not refresh clarifications. Retrying…");
            }
          } else if (clarsOpenRef.current) {
            setDrawerError("Could not refresh clarifications. Retrying…");
          }
        }
        if (contestEndedRef.current) return;
        const baseDelay = document.hidden ? 30_000 : clarsOpenRef.current ? 10_000 : 20_000;
        schedule(Math.round(baseDelay * (0.85 + Math.random() * 0.3)));
      }, delayMs);
    };

    schedule(1_500 + Math.round(Math.random() * 1_500));
    return () => {
      cancelled = true;
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [arenaOrigin, creds, sessionExpired, allowClarifications, pushEvents]);

  // Load & refresh Scoreboard when its drawer tab is open (ETag/304 + seq guard so transient errors never wipe data)
  useEffect(() => {
    if (effectiveDrawer !== "scoreboard" || sessionExpired || !allowScoreboard) return;
    let cancelled = false;
    const load = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const seq = ++drawerSeqRef.current;
      const reqEtag = scoreboardRef.current ? scoreboardEtagRef.current : null;
      void fetchIcpcScoreboard(arenaOrigin, creds, reqEtag).then((res) => {
        if (cancelled || seq !== drawerSeqRef.current) return;
        if (res.ok) {
          scoreboardEtagRef.current = res.etag;
          if (res.serverNowMs !== null) {
            clockOffsetRef.current = res.serverNowMs - Date.now();
          }
          if (res.notModified) {
            setDrawerError(null);
          } else if (!res.data.degraded) {
            scoreboardRef.current = res.data;
            setScoreboard(res.data);
            setDrawerError(null);
          } else {
            setDrawerError("Could not refresh scoreboard. Retrying…");
          }
        } else {
          setDrawerError("Could not refresh scoreboard. Retrying…");
        }
      });
    };
    const t = setTimeout(load, 0);
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, 10_000);
    return () => {
      cancelled = true;
      clearTimeout(t);
      clearInterval(id);
    };
  }, [effectiveDrawer, arenaOrigin, creds, sessionExpired, allowScoreboard]);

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

  // Per-problem local draft auto-save (keyed by contest + problem + language).
  // Tracks the active (slug, problemId, language) key so switching problems never clobbers
  // the newly selected problem's saved draft with the previous problem's editor buffer.
  const activeProblemId = activeProblem?.id ?? null;
  const draftContextKey =
    activeProblemId && currentLanguage
      ? `${creds.slug}:${activeProblemId}:${currentLanguage}`
      : null;
  const prevDraftKeyRef = useRef<string | null>(null);
  const prevDraftCodeRef = useRef<string | null>(null);
  const pendingDraftRef = useRef<{
    slug: string;
    problemId: string;
    language: string;
    code: string;
  } | null>(null);

  useEffect(() => {
    const flushPending = () => {
      const pending = pendingDraftRef.current;
      if (!pending) return;
      pendingDraftRef.current = null;
      saveIcpcDraft(pending.slug, pending.problemId, pending.language, pending.code);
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
        saveIcpcDraft(p.slug, p.problemId, p.language, p.code);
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
        saveIcpcDraft(p.slug, p.problemId, p.language, p.code);
      }
      prevDraftCodeRef.current = currentCode;
      const t = setTimeout(() => {
        setSavedDraft(loadIcpcDraft(creds.slug, activeProblemId, currentLanguage));
        setDraftJustSaved(false);
      }, 0);
      return () => clearTimeout(t);
    }

    if (currentCode === null || currentCode === prevDraftCodeRef.current) return;
    prevDraftCodeRef.current = currentCode;
    if (!currentCode.trim()) return;

    pendingDraftRef.current = {
      slug: creds.slug,
      problemId: activeProblemId,
      language: currentLanguage,
      code: currentCode,
    };

    let clearBadgeTimer: ReturnType<typeof setTimeout> | undefined;
    const saveTimer = setTimeout(() => {
      pendingDraftRef.current = null;
      const ok = saveIcpcDraft(creds.slug, activeProblemId, currentLanguage, currentCode);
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
  }, [draftContextKey, creds.slug, activeProblemId, currentLanguage, currentCode]);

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

  if (sessionExpired) {
    return (
      <div className="flex items-center justify-between border-b-2 border-line bg-signal/20 px-3 py-1.5 font-mono text-xs text-signal">
        <span>ICPC contest session expired ({creds.slug}). Re-launch from Arena to continue.</span>
        <button type="button" onClick={onDisconnect} className="underline font-bold">
          Dismiss
        </button>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex items-center justify-between border-b-2 border-line bg-console px-3 py-1.5 font-mono text-xs text-paper">
        <span>⟳ Connecting to ICPC contest ({creds.slug})…</span>
        <button type="button" onClick={onDisconnect} className="underline text-paper/70 hover:text-paper">
          Dismiss
        </button>
      </div>
    );
  }

  const endMs = new Date(state.contest.endsAt).getTime();
  const startMs = new Date(state.contest.startsAt).getTime();
  const cStatus = state.contest.status;
  const isContestEnded =
    cStatus === "ended" ||
    cStatus === "archived" ||
    ((cStatus === "running" || cStatus === "scheduled") &&
      nowMs > 0 &&
      Number.isFinite(endMs) &&
      nowMs >= endMs);
  const isContestRunning = cStatus === "running" && !isContestEnded;

  const strictLocked =
    state.contest.idePolicy === "strict_ide" && isContestRunning && !state.actor.isStaff;

  const upsolvingActive = Boolean(state.contest.upsolving?.active);
  const canSubmitNow = Boolean(
    activeProblem &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (isContestRunning || upsolvingActive || state.actor.isStaff),
  );
  const canPrintNow = Boolean(
    currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (isContestRunning || state.actor.isStaff),
  );
  const canClarifyNow = Boolean(
    state.actor.teamId && (isContestRunning || state.actor.isStaff),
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
        const cd = res.cooldownSec ?? 60;
        setPrintCooldownUntilMs(Date.now() + clockOffsetRef.current + cd * 1000);
        const desk =
          state?.actor.lab || state?.actor.seat
            ? ` to ${[state.actor.lab, state.actor.seat].filter(Boolean).join(" · ")}`
            : "";
        setPrintNotice({
          tone: "ok",
          text: `🖨 Print queued: ${res.job.filename} (~${res.job.pages} ${res.job.pages === 1 ? "page" : "pages"}) — runner will deliver${desk}.`,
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
    activeIsAc && state.contest.blockPostAcSubmissions && !state.actor.isStaff && !upsolvingActive,
  );

  const activeSampleSummary =
    sampleCheck && currentSampleKey && sampleCheck.key === currentSampleKey ? sampleCheck.summary : null;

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

  const selectProblem = (prob: { id: string; letter: string }) => {
    setSelectedProblemId(prob.id);
    setConfirmResubmit(false);
    setPreSubmitWarning(null);
    setSampleGatePaused(null);
    onOpenProblemFolder?.(creds.slug, prob.letter);
  };

  async function runAllSamples(): Promise<SampleCheckSummary | null> {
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
      return summary;
    } finally {
      setTestingSamples(false);
    }
  }

  async function handleSubmit(opts?: {
    skipSampleGate?: boolean;
    skipPreSubmitGuard?: boolean;
    allowDuplicate?: boolean;
  }) {
    if (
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

    // 0ms pre-submit sanity guard: hard-blocks empty code; soft-warns on language mismatch,
    // Java DOMjudge pitfalls, or byte-for-byte duplicate submission with a 1-click "Submit anyway" override.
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

      // Automatically run all sample test cases before submitting (soft gate: pauses on failure with "Submit Anyway" escape hatch).
      if (!opts?.skipSampleGate && onRunSamples && boundedActiveSamples.length > 0) {
        if (activeSampleSummary?.status !== "passed") {
          setSubmitBanner(null);
          const summary = await runAllSamples();
          // Abort if the contestant edited code or switched problems while samples were running.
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
            setProblemPaneOpen(true);
            setProblemPaneTab("samples");
            return;
          }
        }
      }

      setSampleGatePaused(null);
      setSubmitting(true);
      setSubmitBanner(null);
      try {
        const res = await submitIcpcSolution(arenaOrigin, creds, {
          problemId: activeProblem.id,
          language: currentLanguage,
          code: currentCode,
          filename: currentFileName ?? undefined,
          ...(allowDuplicate ? { allowDuplicate: true } : {}),
        });
        if (res.ok) {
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
          if (cd > 0) setCooldownUntilMs(Date.now() + clockOffsetRef.current + cd * 1000);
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
        } else {
          if (res.retryAfterSec && res.retryAfterSec > 0) {
            setCooldownUntilMs(Date.now() + clockOffsetRef.current + res.retryAfterSec * 1000);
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

  const resolvedClarProblem =
    clarTopicChoice === "general"
      ? null
      : clarTopicChoice === "__active__"
        ? activeProblem
        : (state.problems.find((p) => p.id === clarTopicChoice) ?? activeProblem);

  async function handleSendClarification() {
    if (!clarText.trim() || clarSending) return;
    setClarSending(true);
    setClarError(null);
    const resolvedProblemId = resolvedClarProblem?.id ?? null;
    try {
      const res = await postIcpcClarification(arenaOrigin, creds, {
        text: clarText.trim(),
        problemId: resolvedProblemId,
      });
      if (res.ok) {
        setClarText("");
        const updated = await fetchIcpcClarifications(arenaOrigin, creds, null);
        if (updated.ok && !updated.notModified) {
          clarificationsEtagRef.current = updated.etag;
          clarificationsLoadedRef.current = true;
          setClarifications(updated.data);
        }
      } else {
        setClarError(res.error ?? "Could not send clarification.");
      }
    } finally {
      setClarSending(false);
    }
  }

  const toggleProblemPane = (tab: ProblemPaneTab) => {
    if (problemPaneOpen && problemPaneTab === tab) {
      setProblemPaneOpen(false);
    } else {
      setProblemPaneTab(tab);
      setProblemPaneOpen(true);
    }
  };

  const canShowSolveCounts =
    allowScoreboard && state.problems.some((p) => typeof p.solvedCount === "number");
  const orderedProblems = sortIdeProblems(state.problems, probSort, canShowSolveCounts);
  const isFrozenCounts = Boolean(state.contest.isFrozen && !state.actor.isStaff && canShowSolveCounts);
  const sampleGateMismatchOnly = activeSampleGatePaused ? isOutputMismatchOnly(activeSampleGatePaused.summary) : false;
  const sampleGateAnyMismatch = activeSampleGatePaused ? hasOutputMismatch(activeSampleGatePaused.summary) : false;
  const sampleGateIsRunnerErr = activeSampleGatePaused ? activeSampleGatePaused.summary.status === "error" : false;
  const sampleGateWarmTone = sampleGateMismatchOnly || sampleGateIsRunnerErr;

  return (
    <div className="border-b-2 border-line bg-panel text-ink">
      {/* Row 1: Contest Clock, Team Status & Clearly Labeled Tool Rail */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-console px-3 py-2 text-paper">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold tabular-nums ${
              isContestEnded
                ? "border-rose-400/80 bg-rose-500/25 text-rose-100"
                : "border-phosphor/70 bg-phosphor/15 text-phosphor"
            }`}
          >
            <span>{isContestEnded ? "🏁" : "⏱"}</span>
            <span>{countdown}</span>
          </span>
          {state.contest.isFrozen && (
            <span className="border border-sky-400/70 bg-sky-500/25 px-2 py-1 font-mono text-[11px] font-bold text-sky-100">
              ❄ FROZEN
            </span>
          )}
          {upsolvingActive && (
            <span className="border border-emerald-400/70 bg-emerald-500/25 px-2 py-1 font-mono text-[11px] font-bold text-emerald-100">
              🎓 UPSOLVING
            </span>
          )}
          {upsolvingActive && state.contest.upsolving?.codeforcesUrl && (
            <a
              href={state.contest.upsolving.codeforcesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="border border-paper/40 px-2 py-1 font-mono text-[11px] font-bold text-paper hover:border-paper"
            >
              CF Upsolve ↗
            </a>
          )}
          <span
            className="hidden max-w-44 truncate font-mono text-xs text-paper/85 md:inline"
            title={[state.actor.teamName, state.actor.lab, state.actor.seat, state.contest.title]
              .filter(Boolean)
              .join(" · ")}
          >
            {state.actor.teamName ?? state.contest.title}
          </span>
        </div>

        {/* Clearly labeled Contest Panels & Utilities */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Problem and contest panels">
          <button
            type="button"
            aria-pressed={problemPaneOpen && problemPaneTab === "statement"}
            onClick={() => toggleProblemPane("statement")}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold transition-colors ${
              problemPaneOpen && problemPaneTab === "statement"
                ? "border-paper bg-paper text-console"
                : "border-paper/35 bg-paper/10 text-paper hover:border-paper hover:bg-paper/20"
            }`}
          >
            <span aria-hidden="true">📖</span>
            <span>Statement</span>
          </button>
          <button
            type="button"
            aria-pressed={problemPaneOpen && problemPaneTab === "samples"}
            onClick={() => toggleProblemPane("samples")}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold transition-colors ${
              problemPaneOpen && problemPaneTab === "samples"
                ? "border-paper bg-paper text-console"
                : activeSampleSummary?.status === "passed"
                  ? "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                  : activeSampleSummary
                    ? "border-rose-400 bg-rose-500/25 text-rose-100"
                    : "border-paper/35 bg-paper/10 text-paper hover:border-paper hover:bg-paper/20"
            }`}
          >
            <span aria-hidden="true">🧪</span>
            <span>Samples{activeProblem ? ` (${activeProblem.samples.length})` : ""}</span>
            {activeSampleSummary?.status === "passed" && (
              <span className="text-emerald-300" aria-label="All samples passed">✓</span>
            )}
            {activeSampleSummary && activeSampleSummary.status !== "passed" && (
              <span className="text-rose-300" aria-label="Sample check failed">✗</span>
            )}
          </button>
          {allowClarifications && (
            <button
              type="button"
              aria-pressed={effectiveDrawer === "clarifications"}
              onClick={() => {
                setUnreadClars(0);
                setDrawer((prev) => (prev === "clarifications" ? null : "clarifications"));
              }}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold transition-colors ${
                effectiveDrawer === "clarifications"
                  ? "border-paper bg-paper text-console"
                  : unreadClars > 0
                    ? "border-amber-300 bg-amber-500/35 text-amber-100 animate-pulse"
                    : "border-paper/35 bg-paper/10 text-paper hover:border-paper hover:bg-paper/20"
              }`}
            >
              <span aria-hidden="true">💬</span>
              <span>{unreadClars > 0 ? `Clarifications (${unreadClars}!)` : "Clarifications"}</span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={effectiveDrawer === "submissions"}
            onClick={() => setDrawer((prev) => (prev === "submissions" ? null : "submissions"))}
            className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold transition-colors ${
              effectiveDrawer === "submissions"
                ? "border-paper bg-paper text-console"
                : "border-paper/35 bg-paper/10 text-paper hover:border-paper hover:bg-paper/20"
            }`}
          >
            <span aria-hidden="true">📄</span>
            <span>Submissions ({state.submissions.length})</span>
          </button>
          {allowScoreboard && (
            <button
              type="button"
              aria-pressed={effectiveDrawer === "scoreboard"}
              onClick={() => setDrawer((prev) => (prev === "scoreboard" ? null : "scoreboard"))}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-xs font-bold transition-colors ${
                effectiveDrawer === "scoreboard"
                  ? "border-paper bg-paper text-console"
                  : "border-paper/35 bg-paper/10 text-paper hover:border-paper hover:bg-paper/20"
              }`}
            >
              <span aria-hidden="true">{state.contest.isFrozen ? "❄" : "🏆"}</span>
              <span>Scoreboard</span>
            </button>
          )}
          {confirmCockpitAction === "print" && canPrintNow ? (
            <div className="inline-flex min-h-8 flex-wrap items-center gap-1 border border-amber-300 bg-amber-500/25 px-2 py-0.5 font-mono text-[11px]">
              <span className="font-bold text-amber-100">Queue print?</span>
              <button
                type="button"
                disabled={printing || printCooldownRemSec > 0}
                onClick={() => {
                  setConfirmCockpitAction(null);
                  void handlePrintCode();
                }}
                className="border border-paper/40 bg-paper px-1.5 py-0.5 font-bold text-console hover:brightness-105 disabled:opacity-40"
              >
                PRINT
              </button>
              <button
                type="button"
                onClick={() => setConfirmCockpitAction(null)}
                className="px-1.5 py-0.5 text-paper/80 underline hover:text-paper"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canPrintNow || printing || printCooldownRemSec > 0}
              onClick={() => setConfirmCockpitAction("print")}
              aria-label="Print code"
              title={
                !canPrintNow
                  ? "Code printing is only available while the contest is running"
                  : "Send current editor code to the lab runner print queue"
              }
              className="inline-flex h-8 items-center gap-1.5 border border-paper/35 bg-paper/10 px-2.5 font-mono text-xs font-bold text-paper hover:border-paper hover:bg-paper/20 disabled:opacity-40"
            >
              <span aria-hidden="true">🖨</span>
              <span>
                {printing
                  ? "Printing…"
                  : printCooldownRemSec > 0
                    ? `Print (${printCooldownRemSec}s)`
                    : "Print Code"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              soundEnabledRef.current = next;
              setSoundEnabled(next);
              if (next) playVerdictChime("test");
              try {
                localStorage.setItem(SOUND_PREF_KEY, next ? "1" : "0");
              } catch {
                // ignore
              }
            }}
            aria-label={soundEnabled ? "Mute sound chimes" : "Enable sound chimes"}
            aria-pressed={soundEnabled}
            title={
              soundEnabled
                ? "Mute sound chimes (visual alerts stay on)"
                : "Enable sound chimes (visual alerts always on)"
            }
            className="inline-flex h-8 items-center border border-paper/35 bg-paper/10 px-2 font-mono text-xs text-paper hover:border-paper"
          >
            {soundEnabled ? "🔊" : "🔇"}
          </button>

          {notifPerm !== "unsupported" && notifPerm !== "denied" && (
            <button
              type="button"
              onClick={() => {
                if (notifPerm === "default" && typeof Notification !== "undefined") {
                  try {
                    void Promise.resolve(Notification.requestPermission())
                      .then((p) => setNotifPerm(p))
                      .catch(() => {});
                  } catch {
                    // ignore
                  }
                }
              }}
              aria-label={
                notifPerm === "granted"
                  ? "Desktop notifications active"
                  : "Enable desktop notifications"
              }
              aria-pressed={notifPerm === "granted"}
              title={
                notifPerm === "granted"
                  ? "Desktop verdict & clarification notifications active"
                  : "Enable desktop notifications for verdicts & judge broadcasts"
              }
              className={`inline-flex h-8 items-center border px-2 font-mono text-xs ${
                notifPerm === "granted"
                  ? "border-phosphor/60 bg-phosphor/15 text-phosphor"
                  : "border-paper/35 bg-paper/10 text-paper hover:border-paper"
              }`}
            >
              {notifPerm === "granted" ? "🔔" : "🔕"}
            </button>
          )}

          {!strictLocked &&
            (confirmCockpitAction === "disconnect" ? (
              <div className="inline-flex min-h-8 flex-wrap items-center gap-1 border border-rose-400 bg-rose-500/25 px-2 py-0.5 font-mono text-[11px]">
                <span className="font-bold text-rose-100">Leave ICPC?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCockpitAction(null);
                    clearCachedIcpcState(creds.slug, undefined, creds.token);
                    lastSubmittedByProblemRef.current.clear();
                    onDisconnect();
                  }}
                  className="bg-rose-500 px-1.5 py-0.5 font-bold text-white hover:bg-rose-400"
                >
                  EXIT
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCockpitAction(null)}
                  className="px-1.5 py-0.5 text-paper/80 underline hover:text-paper"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmCockpitAction("disconnect")}
                aria-label="Disconnect ICPC contest cockpit"
                title="Disconnect ICPC contest cockpit"
                className="inline-flex h-8 items-center border border-paper/35 bg-paper/10 px-2 font-mono text-xs text-paper/80 hover:border-paper hover:text-paper"
              >
                ✕
              </button>
            ))}
        </div>
      </div>

      {/* Row 2: Problem Selector Pills + Active Problem Summary + Prominent Submit CTA */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line/40 bg-panel px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {orderedProblems.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Contest problems">
              {canShowSolveCounts && (
                <button
                  type="button"
                  onClick={() => setProbSort((s) => (s === "letter" ? "solves_desc" : "letter"))}
                  title={
                    probSort === "solves_desc"
                      ? isFrozenCounts
                        ? "Sorted by pre-freeze solves (descending) — click to sort A–Z"
                        : "Sorted by most solved — click to sort A–Z"
                      : isFrozenCounts
                        ? "Sort problems by pre-freeze solves (descending)"
                        : "Sort problems by most solved"
                  }
                  aria-pressed={probSort === "solves_desc"}
                  className={`inline-flex h-8 items-center gap-1 border px-2 font-mono text-[11px] font-bold transition-colors ${
                    probSort === "solves_desc"
                      ? "border-acm bg-acm/15 text-acm-dark"
                      : "border-line/40 bg-surface text-ink/70 hover:border-line"
                  }`}
                >
                  <span>{probSort === "solves_desc" ? "↓ Solves" : "A–Z"}</span>
                  {isFrozenCounts && <span aria-label="Frozen">❄</span>}
                </button>
              )}
              {orderedProblems.map((p) => {
                const v = verdicts.get(p.id);
                const isActive = activeProblem?.id === p.id;
                const statusRing =
                  v === "AC"
                    ? "border-emerald-500/80 bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                    : v === "PENDING"
                      ? "border-violet-500/80 bg-violet-500/20 text-violet-800 dark:text-violet-200"
                      : v === "ATTEMPTED"
                        ? "border-rose-500/80 bg-rose-500/20 text-rose-700 dark:text-rose-200"
                        : "border-line/40 bg-surface text-ink";
                const solveSuffix =
                  canShowSolveCounts && typeof p.solvedCount === "number"
                    ? ` · ${p.solvedCount} solved${isFrozenCounts ? " (frozen)" : ""}`
                    : "";
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => selectProblem(p)}
                    title={`${p.letter}: ${p.title} (${(p.timeLimitMs / 1000).toFixed(1)}s)${v ? ` · ${v}` : ""}${solveSuffix}`}
                    className={`inline-flex h-8 items-center gap-1.5 border-2 px-2.5 font-mono text-xs font-bold transition-colors ${statusRing} ${
                      isActive ? "ring-2 ring-acm ring-offset-1 ring-offset-panel" : "opacity-90 hover:opacity-100"
                    }`}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full border border-black/40"
                      style={{ backgroundColor: p.balloonColor }}
                    />
                    <span>{p.letter}</span>
                    {canShowSolveCounts && typeof p.solvedCount === "number" && (
                      <span className="text-[10px] font-semibold opacity-75 tabular-nums">
                        {p.solvedCount}
                        {isFrozenCounts ? "❄" : ""}
                      </span>
                    )}
                    {v === "AC" && <span aria-label="Accepted">✓</span>}
                    {v === "PENDING" && <span aria-label="Pending">{state.contest.isFrozen ? "?" : "…"}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {activeProblem && (
            <span className="hidden truncate font-mono text-xs text-ink/75 lg:inline">
              <strong className="text-ink">
                {activeProblem.letter}. {activeProblem.title}
              </strong>{" "}
              · {(activeProblem.timeLimitMs / 1000).toFixed(1)}s · {activeProblem.memoryLimitMb} MB
              {canShowSolveCounts && typeof activeProblem.solvedCount === "number"
                ? ` · 👤 ×${activeProblem.solvedCount}${isFrozenCounts ? "❄" : ""}`
                : ""}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Contest submission actions">
          {hasRestorableDraft && activeProblem && (
            <button
              type="button"
              onClick={() => {
                if (!savedDraft || !onRestoreCode) return;
                prevDraftCodeRef.current = savedDraft.code;
                onRestoreCode(savedDraft.code);
              }}
              title={`Restore locally saved draft for Problem ${activeProblem.letter}`}
              className="inline-flex h-8 items-center border-2 border-amber-500/70 bg-amber-500/20 px-2.5 font-mono text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/30"
            >
              ↺ Restore Draft
            </button>
          )}

          {draftJustSaved && !hasRestorableDraft && (
            <span
              className="hidden font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 xl:inline"
              title="Draft auto-saved locally for this problem & language"
            >
              ✓ Draft Saved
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
                  : Boolean(onRunSamples) && (activeProblem?.samples.length ?? 0) > 0 && activeSampleSummary?.status !== "passed"
                    ? `Runs ${activeProblem?.samples.length ?? 0} sample test${(activeProblem?.samples.length ?? 0) === 1 ? "" : "s"} first, then submits if all pass`
                    : `Submit Problem ${activeProblem?.letter ?? ""} to the judge`
            }
            className={`inline-flex h-8 items-center gap-1.5 border-2 px-4 font-mono text-xs font-bold text-white transition-colors disabled:opacity-45 ${
              blockedByAc
                ? "border-emerald-700 bg-emerald-700"
                : testingSamples
                  ? "border-amber-600 bg-amber-600"
                  : "border-emerald-700 bg-emerald-600 hover:bg-emerald-500"
            }`}
          >
            {testingSamples
              ? "🧪 Testing Samples…"
              : submitting
                ? "Submitting…"
                : cooldownRemSec > 0
                  ? `Wait ${cooldownRemSec}s`
                  : blockedByAc
                    ? `✓ Solved ${activeProblem?.letter ?? ""}`
                    : `▶ Submit Problem ${activeProblem?.letter ?? ""}${activeIsAc ? " ✓" : ""}`}
          </button>
        </div>
      </div>

      {/* Prominent Auto-Triggered Contest Ended Banner */}
      {isContestEnded && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-rose-500/70 bg-rose-500/15 px-3 py-2 font-mono text-xs"
        >
          <span className="font-bold text-rose-800 dark:text-rose-200">
            🏁 CONTEST ENDED —{" "}
            {upsolvingActive
              ? "Official contest time is over. Clarifications and printing are closed; upsolving submissions are open."
              : "Contest time is over. Submissions, clarifications, and code printing are now disabled."}
          </span>
          {state.contest.isFrozen && (
            <span className="border border-sky-400/70 bg-sky-500/20 px-2 py-0.5 text-[11px] font-bold text-sky-800 dark:text-sky-200">
              ❄ STANDINGS FROZEN
            </span>
          )}
        </div>
      )}

      {printNotice && (
        <div
          className={`flex items-center justify-between gap-2 border-b border-line/40 px-3 py-1 font-mono text-xs ${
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

      {/* Pinned Private Contest Announcements */}
      {(state.contest.announcements?.length ?? 0) > 0 && (
        <div className="divide-y divide-line/20 border-b border-line/40">
          {state.contest.announcements!.map((a) => (
            <div
              key={a.id}
              className={`px-3 py-1 font-mono text-xs ${
                a.severity === "urgent"
                  ? "bg-signal/20 text-signal font-bold"
                  : a.severity === "warning"
                    ? "bg-amber/20 text-ink"
                    : "bg-acm/15 text-ink"
              }`}
            >
              <span className="mr-2 uppercase font-bold">
                {a.severity === "urgent" ? "🚨 URGENT:" : a.severity === "warning" ? "⚠ NOTICE:" : "📢 INFO:"}
              </span>
              <span>{a.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Floating Live Verdict & Clarification Toasts (primary visual alert for silent PCs) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed right-4 top-14 z-50 flex w-96 max-w-[94vw] flex-col gap-2.5 pointer-events-none"
        >
          {toasts.map((t) => {
            const dur = toastDurationMs(t);
            const isClar = t.kind === "clar";
            const canOpenClarToast = isClar && allowClarifications;
            const openClarsFromToast = () => {
              setUnreadClars(0);
              if (allowClarifications) setDrawer("clarifications");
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
                      ? "border-amber cursor-pointer hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-amber"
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
                <p className="mt-1.5 font-mono text-xs text-paper/90 leading-snug">{t.body}</p>
                {canOpenClarToast && (
                  <p className="mt-1.5 font-mono text-[10px] font-semibold text-amber">
                    {effectiveDrawer === "clarifications"
                      ? "Stays until dismissed"
                      : "Click to open clarifications · stays until dismissed"}
                  </p>
                )}
                {dur !== null && (
                  <div
                    aria-hidden="true"
                    className={`icpc-toast-bar absolute bottom-0 left-0 right-0 h-1 ${barCls}`}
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber bg-amber/20 px-3 py-1.5 font-mono text-xs text-ink">
          <span>
            ⚠ <strong>Problem {activeProblem.letter} is already ACCEPTED!</strong> Re-submitting won&apos;t revoke your AC or add penalty. Submit anyway?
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

      {/* 0ms Pre-Submit Sanity Guard Warning Banner (soft-guard with 1-click Submit anyway override) */}
      {activePreSubmitWarning && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-amber bg-amber/20 px-3 py-2 font-mono text-xs text-ink"
        >
          <div className="min-w-48 flex-1 space-y-0.5">
            {activePreSubmitWarning.check.issues.map((issue) => (
              <p key={issue.kind} className="leading-snug">
                <strong className="text-ink">⚠ {issue.title}:</strong>{" "}
                <span className="text-ink/85">{issue.detail}</span>
              </p>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreSubmitWarning(null)}
              className="border border-line/50 bg-surface px-2.5 py-1 font-bold hover:border-line"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSubmitNow || blockedByAc || submitting || testingSamples || cooldownRemSec > 0}
              onClick={() =>
                void handleSubmit({
                  skipPreSubmitGuard: true,
                  allowDuplicate: activePreSubmitWarning.check.isDuplicate,
                })
              }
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

      {/* Submit Verdict Banner */}
      {submitBanner && (
        <div
          className={`flex items-center justify-between px-3 py-1 font-mono text-xs ${
            submitBanner.tone === "ac"
              ? "bg-phosphor/25 text-ink font-bold"
              : submitBanner.tone === "pending"
                ? "bg-amber/20 text-ink"
                : "bg-signal/15 text-signal font-bold"
          }`}
        >
          <span>{submitBanner.text}</span>
          <button type="button" onClick={() => setSubmitBanner(null)} className="underline">
            dismiss
          </button>
        </div>
      )}

      {/* Pre-Submit Sample Gate Paused Banner (soft-gate with explicit Submit Anyway override) */}
      {activeSampleGatePaused && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2.5 border-b-2 px-3 py-2.5 font-mono text-xs text-ink ${
            sampleGateWarmTone ? "border-amber bg-amber/15" : "border-signal bg-signal/15"
          }`}
        >
          <div className="min-w-48 flex-1 space-y-0.5">
            <p className={`font-bold ${sampleGateWarmTone ? "text-ink" : "text-signal"}`}>
              {activeSampleGatePaused.summary.compileError
                ? `⚠ Compilation failed on Problem ${activeSampleGatePaused.problemLetter} — submission paused.`
                : sampleGateIsRunnerErr
                  ? `⚠ Sample runner error on Problem ${activeSampleGatePaused.problemLetter}: ${activeSampleGatePaused.summary.errorMessage ?? "runner unavailable"} — submission paused.`
                  : sampleGateMismatchOnly
                    ? `⚠ Sample output doesn't match on Problem ${activeSampleGatePaused.problemLetter} (${activeSampleGatePaused.summary.passedCount}/${activeSampleGatePaused.summary.totalCount} matched).`
                    : `⚠ Sample check failed on Problem ${activeSampleGatePaused.problemLetter} (${activeSampleGatePaused.summary.passedCount}/${activeSampleGatePaused.summary.totalCount} passed) — submission paused to save you a +20 min penalty.`}
            </p>
            {sampleGateMismatchOnly ? (
              <p className="text-[11px] leading-snug text-ink/85">
                Does this question have <strong>multiple valid answers</strong> (custom checker / any valid order)? Would you like to submit anyway?
              </p>
            ) : sampleGateAnyMismatch ? (
              <p className="text-[11px] leading-snug text-ink/80">
                Some samples differed in output while another had a runtime/time error — check Samples before submitting anyway.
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
                    : `Yes, Submit ${activeSampleGatePaused.problemLetter} Anyway`}
              </button>
            )}
            {!(problemPaneOpen && problemPaneTab === "samples") && (
              <button
                type="button"
                onClick={() => {
                  setProblemPaneOpen(true);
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
              {testingSamples ? "⟳ Testing…" : "⟳ Re-test & Submit"}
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
                title="Use this for special-judge / multiple-answer problems or if the IDE runner is unavailable"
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
              className="underline text-ink/70 hover:text-ink"
            >
              dismiss
            </button>
          </div>
        </div>
      )}

      {/* Problem & Samples Reader: Left Split Pane (portaled into workspace flex row so it NEVER hides contest buttons or I/O) or Centered Modal */}
      {problemPaneOpen && (() => {
        const activeIdx = activeProblem ? orderedProblems.findIndex((p) => p.id === activeProblem.id) : -1;
        const prevProb = activeIdx > 0 ? orderedProblems[activeIdx - 1] : null;
        const nextProb = activeIdx >= 0 && activeIdx < orderedProblems.length - 1 ? orderedProblems[activeIdx + 1] : null;
        const useSideSplit = stmtDock === "side" && Boolean(problemPaneHost);

        const panelContent = (
          <aside
            aria-label="Problem statement and samples"
            style={useSideSplit ? { ["--icpc-pane-w" as string]: `${problemPaneWidth}px` } : undefined}
            className={
              useSideSplit
                ? "flex max-h-[46vh] w-full shrink-0 flex-col border-b-2 border-line bg-panel text-ink md:max-h-none md:w-[var(--icpc-pane-w)] md:border-r-2 md:border-b-0"
                : "flex h-[88vh] w-[min(960px,94vw)] flex-col border-[3px] border-line bg-panel text-ink shadow-hard"
            }
          >
            {/* Pane Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-console px-3 py-2 text-paper">
              <div className="flex min-w-0 items-center gap-2">
                {activeProblem && (
                  <>
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center border border-paper/40 font-mono text-xs font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
                      style={{ backgroundColor: activeProblem.balloonColor }}
                    >
                      {activeProblem.letter}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-bold">
                        {activeProblem.letter}. {activeProblem.title}
                      </p>
                      <p className="font-mono text-[10px] text-paper/65">
                        {(activeProblem.timeLimitMs / 1000).toFixed(2)}s · {activeProblem.memoryLimitMb} MB ·{" "}
                        {activeProblem.samples.length} sample{activeProblem.samples.length === 1 ? "" : "s"}
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Prev / Next Problem */}
                {state.problems.length > 1 && (
                  <div className="inline-flex border border-paper/30">
                    <button
                      type="button"
                      disabled={!prevProb}
                      onClick={() => prevProb && selectProblem(prevProb)}
                      title={prevProb ? `Previous: ${prevProb.letter}` : undefined}
                      className="px-1.5 py-0.5 font-mono text-xs hover:bg-paper/15 disabled:opacity-30"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      disabled={!nextProb}
                      onClick={() => nextProb && selectProblem(nextProb)}
                      title={nextProb ? `Next: ${nextProb.letter}` : undefined}
                      className="border-l border-paper/30 px-1.5 py-0.5 font-mono text-xs hover:bg-paper/15 disabled:opacity-30"
                    >
                      ›
                    </button>
                  </div>
                )}

                {problemPaneTab === "statement" && activeProbHasText && activeProbHasPdf && (
                  <div className="inline-flex border border-paper/40 font-mono text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setStmtFormatPref("reader")}
                      className={`px-2 py-0.5 ${
                        effectiveStmtFormat === "reader" ? "bg-phosphor text-navy" : "text-paper/80 hover:text-paper"
                      }`}
                    >
                      READER
                    </button>
                    <button
                      type="button"
                      onClick={() => setStmtFormatPref("pdf")}
                      className={`border-l border-paper/40 px-2 py-0.5 ${
                        effectiveStmtFormat === "pdf" ? "bg-phosphor text-navy" : "text-paper/80 hover:text-paper"
                      }`}
                    >
                      PDF
                    </button>
                  </div>
                )}

                {problemPaneTab === "statement" && effectiveStmtFormat === "reader" && (
                  <div className="inline-flex border border-paper/30 font-mono text-[10px]">
                    <button
                      type="button"
                      onClick={() => setStmtFontSize((n) => Math.max(12, n - 1))}
                      title="Decrease text size"
                      className="px-1.5 py-0.5 hover:bg-paper/15"
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      onClick={() => setStmtFontSize((n) => Math.min(20, n + 1))}
                      title="Increase text size"
                      className="border-l border-paper/30 px-1.5 py-0.5 hover:bg-paper/15"
                    >
                      A+
                    </button>
                  </div>
                )}

                {problemPaneHost && (
                  <button
                    type="button"
                    onClick={() => setStmtDock((d) => (d === "side" ? "modal" : "side"))}
                    title={stmtDock === "side" ? "Expand to centered reader" : "Dock to left split pane"}
                    className="border border-paper/30 px-1.5 py-0.5 font-mono text-[10px] hover:border-paper"
                  >
                    {stmtDock === "side" ? "⛶" : "◫"}
                  </button>
                )}

                {problemPaneTab === "statement" && effectiveStmtFormat === "pdf" && pdfUrl && (
                  <a
                    href={pdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="border border-paper/30 px-1.5 py-0.5 font-mono text-[10px] text-phosphor hover:border-phosphor"
                  >
                    TAB ↗
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => setProblemPaneOpen(false)}
                  aria-label="Close problem panel"
                  className="border border-paper/30 px-1.5 py-0.5 font-mono text-xs text-paper/80 hover:text-paper"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Sub-tabs: STATEMENT | SAMPLES */}
            <div className="flex items-center justify-between border-b-2 border-line/40 bg-surface px-2 py-1.5">
              <div className="inline-flex border-2 border-line font-mono text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setProblemPaneTab("statement")}
                  className={`px-3 py-1 transition-colors ${
                    problemPaneTab === "statement"
                      ? "bg-acm text-white"
                      : "bg-panel text-ink/80 hover:text-ink"
                  }`}
                >
                  📖 Statement
                </button>
                <button
                  type="button"
                  onClick={() => setProblemPaneTab("samples")}
                  className={`inline-flex items-center gap-1.5 border-l-2 border-line px-3 py-1 transition-colors ${
                    problemPaneTab === "samples"
                      ? "bg-acm text-white"
                      : "bg-panel text-ink/80 hover:text-ink"
                  }`}
                >
                  <span>🧪 Samples ({activeProblem?.samples.length ?? 0})</span>
                  {activeSampleSummary?.status === "passed" && (
                    <span className="rounded bg-emerald-600 px-1 text-[10px] text-white">✓</span>
                  )}
                  {activeSampleSummary && activeSampleSummary.status !== "passed" && (
                    <span className="rounded bg-signal px-1 text-[10px] text-white">✗</span>
                  )}
                </button>
              </div>

              {activeProblem && activeProblem.samples.length > 0 && onRunSamples && (
                <button
                  type="button"
                  disabled={testingSamples || !currentCode?.trim()}
                  onClick={() => {
                    setProblemPaneTab("samples");
                    void runAllSamples();
                  }}
                  className="inline-flex items-center gap-1 border-2 border-line bg-phosphor px-2.5 py-1 font-mono text-[11px] font-bold text-navy hover:brightness-105 disabled:opacity-50"
                >
                  {testingSamples ? "⟳ TESTING…" : "▶ RUN ALL SAMPLES"}
                </button>
              )}
            </div>

            {/* Pane Body */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {!activeProblem ? (
                <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
              ) : problemPaneTab === "statement" ? (
                effectiveStmtFormat === "reader" ? (
                  stmtJsonLoading ? (
                    <p className="font-mono text-xs text-ink/70">Loading problem statement…</p>
                  ) : stmtJson ? (
                    <div className="space-y-5 font-sans leading-relaxed" style={{ fontSize: `${stmtFontSize}px` }}>
                      <IcpcStatementBody statement={stmtJson} />

                      {/* Inline Sample Tests right inside the Statement Reader */}
                      {activeProblem.samples.length > 0 && (
                        <div className="space-y-2.5 border-t-2 border-line/30 pt-4">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                              Examples ({activeProblem.samples.length})
                            </h3>
                            <button
                              type="button"
                              onClick={() => setProblemPaneTab("samples")}
                              className="font-mono text-[11px] font-bold text-acm-dark underline hover:text-acm"
                            >
                              Open Sample Runner →
                            </button>
                          </div>
                          <div className="space-y-3">
                            {activeProblem.samples.map((s) => (
                              <div key={s.name} className="space-y-2 border-2 border-line/50 bg-surface p-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-xs font-bold">Sample {s.name}</span>
                                  <div className="flex gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onLoadSample(s.input, s.output, false)}
                                      className="border border-line/60 bg-panel px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                                    >
                                      Load I/O
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onLoadSample(s.input, s.output, true)}
                                      className="border border-line bg-phosphor px-2 py-0.5 font-mono text-[11px] font-bold text-navy"
                                    >
                                      ▶ Load &amp; Run
                                    </button>
                                  </div>
                                </div>
                                <div className="grid gap-2 font-mono text-xs sm:grid-cols-2">
                                  <div>
                                    <p className="mb-0.5 text-[10px] uppercase text-ink/60">Input</p>
                                    <pre className="max-h-36 overflow-auto border border-line/30 bg-panel p-2">{s.input}</pre>
                                  </div>
                                  <div>
                                    <p className="mb-0.5 text-[10px] uppercase text-ink/60">Output</p>
                                    <pre className="max-h-36 overflow-auto border border-line/30 bg-panel p-2">{s.output}</pre>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2 font-mono text-xs text-ink/70">
                      <p>No structured text statement available for Problem {activeProblem.letter}.</p>
                      {activeProbHasPdf && (
                        <button
                          type="button"
                          onClick={() => setStmtFormatPref("pdf")}
                          className="border border-line bg-acm px-2.5 py-1 font-bold text-white"
                        >
                          SWITCH TO PDF VIEW
                        </button>
                      )}
                    </div>
                  )
                ) : !activeProbHasPdf ? (
                  <p className="font-mono text-xs text-ink/70">No PDF statement uploaded for Problem {activeProblem.letter}.</p>
                ) : pdfLoading ? (
                  <p className="font-mono text-xs text-ink/70">Loading cached statement PDF…</p>
                ) : pdfUrl ? (
                  <iframe
                    src={pdfUrl}
                    title={`Problem ${activeProblem.letter} Statement`}
                    className="h-full min-h-[70vh] w-full border-2 border-line bg-white"
                  />
                ) : (
                  <p className="font-mono text-xs text-signal">Could not load PDF statement.</p>
                )
              ) : (
                /* SAMPLES TAB (with live pre-submit check results) */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-xs font-bold">
                      Problem {activeProblem.letter} Sample Tests ({activeProblem.samples.length})
                    </p>
                    {activeSampleSummary && (
                      <span
                        className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${
                          activeSampleSummary.status === "passed"
                            ? "border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "border-signal bg-signal/15 text-signal"
                        }`}
                      >
                        {activeSampleSummary.status === "passed"
                          ? `✓ ALL ${activeSampleSummary.totalCount} PASSED — READY TO SUBMIT`
                          : `${activeSampleSummary.passedCount}/${activeSampleSummary.totalCount} PASSED`}
                      </span>
                    )}
                  </div>

                  <p className="font-mono text-[11px] text-ink/65">
                    Clicking <strong>SUBMIT</strong> automatically runs all samples first. Python runs locally in browser · C++/Java use the sandbox runner.
                  </p>

                  {activeSampleSummary?.compileError && (
                    <div className="border-2 border-signal bg-signal/10 p-2.5 font-mono text-xs">
                      <p className="mb-1 font-bold text-signal">Compilation Error</p>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-ink">
                        {activeSampleSummary.compileError}
                      </pre>
                    </div>
                  )}

                  {activeSampleSummary?.status === "error" && activeSampleSummary.errorMessage && (
                    <div className="border-2 border-amber bg-amber/15 p-2.5 font-mono text-xs text-ink">
                      <strong>Runner error:</strong> {activeSampleSummary.errorMessage}
                    </div>
                  )}

                  {activeSampleSummary &&
                    isOutputMismatchOnly(activeSampleSummary) &&
                    (!activeSampleGatePaused || !useSideSplit) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber bg-amber/15 p-2.5 font-mono text-xs text-ink">
                        <div className="min-w-44 flex-1 space-y-0.5">
                          <p className="font-bold">
                            Output doesn&apos;t match sample — does this question have multiple valid answers?
                          </p>
                          <p className="text-[11px] text-ink/80">
                            If your output is another valid answer (custom checker / any valid order), you can submit anyway.
                          </p>
                        </div>
                        {canSubmitNow && !blockedByAc && (
                          <button
                            type="button"
                            disabled={submitting || testingSamples || cooldownRemSec > 0}
                            onClick={() => void handleSubmit({ skipSampleGate: true })}
                            className="border-2 border-line bg-acm px-2.5 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
                          >
                            {submitting
                              ? "Submitting…"
                              : cooldownRemSec > 0
                                ? `Wait ${cooldownRemSec}s`
                                : `Submit ${activeProblem.letter} Anyway`}
                          </button>
                        )}
                      </div>
                    )}

                  {activeProblem.samples.length === 0 ? (
                    <p className="font-mono text-xs text-ink/70">No sample tests attached to this problem.</p>
                  ) : (
                    <div className="space-y-3">
                      {activeProblem.samples.map((s, idx) => {
                        const outcome = activeSampleSummary?.cases[idx] ?? null;
                        const verdictLabel = outcome ? formatSampleVerdictLabel(outcome.verdict) : null;
                        const badgeCls = !outcome
                          ? ""
                          : outcome.passed
                            ? "border-emerald-600 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            : outcome.verdict === "time-limit"
                              ? "border-amber-600 bg-amber-500/20 text-amber-800 dark:text-amber-300"
                              : outcome.verdict === "runtime-error"
                                ? "border-violet-600 bg-violet-500/20 text-violet-800 dark:text-violet-300"
                                : "border-signal bg-signal/20 text-signal";
                        return (
                          <div
                            key={s.name}
                            className={`space-y-2 border-2 bg-surface p-2.5 ${
                              outcome
                                ? outcome.passed
                                  ? "border-emerald-600/60"
                                  : "border-signal/70"
                                : "border-line/50"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold">Sample {s.name}</span>
                                {outcome && verdictLabel && (
                                  <span className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${badgeCls}`}>
                                    {outcome.passed ? "✓ PASS" : `✗ ${verdictLabel}`}
                                    {outcome.ms != null ? ` · ${outcome.ms}ms` : ""}
                                  </span>
                                )}
                              </div>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onLoadSample(s.input, s.output, false)}
                                  className="border border-line/60 bg-panel px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                                >
                                  Load I/O
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onLoadSample(s.input, s.output, true)}
                                  className="border border-line bg-phosphor px-2 py-0.5 font-mono text-[11px] font-bold text-navy"
                                >
                                  ▶ Load &amp; Run
                                </button>
                              </div>
                            </div>
                            <div className="grid gap-2 font-mono text-[11px] sm:grid-cols-2">
                              <div>
                                <p className="mb-0.5 text-[10px] uppercase text-ink/60">Input</p>
                                <pre className="max-h-28 overflow-auto border border-line/30 bg-panel p-1.5">{s.input}</pre>
                              </div>
                              <div>
                                <p className="mb-0.5 text-[10px] uppercase text-ink/60">Expected Output</p>
                                <pre className="max-h-28 overflow-auto border border-line/30 bg-panel p-1.5">{s.output}</pre>
                              </div>
                            </div>
                            {outcome && !outcome.passed && (outcome.stdout || outcome.stderr) && (
                              <div className="font-mono text-[11px]">
                                <p className="mb-0.5 text-[10px] font-bold uppercase text-signal">
                                  {outcome.stdout ? "Your Output" : "Error Output"}
                                </p>
                                <pre className="max-h-28 overflow-auto border border-signal/50 bg-signal/5 p-1.5 whitespace-pre-wrap">
                                  {outcome.stdout || outcome.stderr}
                                </pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        );

        if (useSideSplit && problemPaneHost) {
          return createPortal(
            <>
              {panelContent}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize problem panel"
                aria-valuemin={300}
                aria-valuemax={780}
                aria-valuenow={Math.round(problemPaneWidth)}
                tabIndex={0}
                onPointerDown={startProblemResize}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                  e.preventDefault();
                  const next = clampProblemWidth(problemPaneWidth + (e.key === "ArrowRight" ? 24 : -24));
                  setProblemPaneWidth(next);
                  try {
                    localStorage.setItem(PROBLEM_PANE_WIDTH_KEY, String(next));
                  } catch {
                    // ignore storage errors
                  }
                }}
                className="hidden w-1.5 shrink-0 cursor-col-resize bg-line/30 hover:bg-acm focus:bg-acm md:block"
              />
            </>,
            problemPaneHost,
          );
        }

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Problem Statement and Samples"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setProblemPaneOpen(false);
            }}
          >
            {panelContent}
          </div>
        );
      })()}

      {/* Collapsible Contest Utility Drawer (submissions, clarifications, scoreboard — sits cleanly below the persistent toolbar) */}
      {effectiveDrawer && (
        <div className="flex max-h-[46vh] flex-col border-t-2 border-line bg-panel text-sm">
          <div className="flex shrink-0 items-center justify-between border-b border-line/25 px-3 py-2 font-mono text-[11px]">
            <span className="font-bold uppercase tracking-wider text-ink/70">
              {effectiveDrawer === "submissions"
                ? `Team Submissions (${state.submissions.length})`
                : effectiveDrawer === "clarifications"
                  ? "Clarifications & Broadcasts"
                  : "Live Scoreboard"}
            </span>
            <button
              type="button"
              onClick={() => setDrawer(null)}
              aria-label="Close drawer"
              className="border border-line/40 bg-surface px-2 py-0.5 font-bold text-ink/80 hover:border-line hover:text-ink"
            >
              ✕ Close (Esc)
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {/* SUBMISSIONS HISTORY */}
          {effectiveDrawer === "submissions" && (
            <div className="space-y-2">
              {state.submissions.length === 0 ? (
                <p className="font-mono text-xs text-ink/70">No submissions yet.</p>
              ) : (
                <table className="w-full border-collapse font-mono text-xs">
                  <thead>
                    <tr className="border-b border-line/40 text-left text-ink/60">
                      <th className="py-1 pr-3">Time</th>
                      <th className="py-1 pr-3">Prob</th>
                      <th className="py-1 pr-3">Lang</th>
                      <th className="py-1 pr-3">Verdict</th>
                      <th className="py-1 pr-3">Runtime</th>
                      {state.actor.canViewSubmissionDetails && <th className="py-1 text-right">Details</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const firstAcMsByProb = new Map<string, number>();
                      for (const sub of state.submissions) {
                        if (sub.verdict.toUpperCase() === "AC") {
                          const ms = Date.parse(sub.time) || 0;
                          const prev = firstAcMsByProb.get(sub.problemId);
                          if (prev === undefined || ms < prev) firstAcMsByProb.set(sub.problemId, ms);
                        }
                      }
                      return state.submissions.map((s) => {
                        const isSolvedProb = verdicts.get(s.problemId) === "AC" || firstAcMsByProb.has(s.problemId);
                        const firstAcMs = firstAcMsByProb.get(s.problemId);
                        const subMs = Date.parse(s.time) || 0;
                        const isPostAcNonAc =
                          s.verdict.toUpperCase() !== "AC" &&
                          !isPendingVerdict(s.verdict) &&
                          firstAcMs !== undefined &&
                          subMs > firstAcMs;
                        const upperV = s.verdict.toUpperCase();
                        const verdictBadgeCls =
                          upperV === "AC"
                            ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            : isPendingVerdict(upperV)
                              ? "border-violet-500/70 bg-violet-500/20 text-violet-700 dark:text-violet-300"
                              : upperV === "TLE" || upperV === "MLE"
                                ? "border-amber-500/70 bg-amber-500/20 text-amber-800 dark:text-amber-300"
                                : upperV === "RE" || upperV === "CE" || upperV === "RTE"
                                  ? "border-fuchsia-500/70 bg-fuchsia-500/20 text-fuchsia-800 dark:text-fuchsia-300"
                                  : "border-rose-500/70 bg-rose-500/20 text-rose-700 dark:text-rose-300";
                        return (
                          <tr key={s.id} className="border-b border-line/20">
                            <td className="py-1.5 pr-3">{s.contestTime}</td>
                            <td className="py-1.5 pr-3 font-bold">
                              <span>{s.problemLetter}</span>
                              {isSolvedProb && (
                                <span className="ml-1.5 border border-emerald-500/60 bg-emerald-500/15 px-1 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                  SOLVED ✓
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 pr-3">{s.language}</td>
                            <td className="py-1.5 pr-3 font-bold">
                              <span className={`inline-block border px-1.5 py-0.5 text-[11px] font-bold ${verdictBadgeCls}`}>
                                {upperV === "AWAITING_REVIEW" ? "AWAITING JUDGE" : upperV}
                              </span>
                              {isPostAcNonAc && (
                                <span
                                  className="ml-1.5 border border-line/40 bg-surface px-1 py-0.5 text-[10px] font-normal text-ink/70"
                                  title="Already accepted earlier — no penalty added."
                                >
                                  post-AC · no penalty
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 pr-3">{s.maxRunTimeMs != null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                            {state.actor.canViewSubmissionDetails && (
                              <td className="py-1.5 text-right">
                                <a
                                  href={`${arenaOrigin}/icpc/${encodeURIComponent(state.contest.slug)}/submissions/${encodeURIComponent(s.id)}#icpc-token=${encodeURIComponent(creds.token)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-block border border-line/50 bg-surface px-2 py-0.5 text-[10px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
                                >
                                  OPEN ↗
                                </a>
                              </td>
                            )}
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* CLARIFICATIONS DRAWER */}
          {effectiveDrawer === "clarifications" && allowClarifications && (
            <div className="space-y-3">
              {drawerError && <p className="font-mono text-[11px] text-signal">{drawerError}</p>}
              {canClarifyNow ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendClarification();
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <select
                    aria-label="Clarification topic"
                    value={resolvedClarProblem?.id ?? "general"}
                    onChange={(e) => setClarTopicChoice(e.target.value)}
                    className="max-w-full sm:max-w-xs border-2 border-line bg-surface px-2 py-1.5 font-mono text-xs"
                  >
                    <option value="general">General</option>
                    {state.problems.map((p) => (
                      <option key={p.id} value={p.id}>
                        Problem {p.letter} — {p.title}
                      </option>
                    ))}
                  </select>
                  <input
                    value={clarText}
                    onChange={(e) => setClarText(e.target.value)}
                    placeholder={`Ask judges about ${resolvedClarProblem ? `Problem ${resolvedClarProblem.letter}` : "General Contest"}…`}
                    className="min-w-48 flex-1 border-2 border-line bg-surface px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    disabled={clarSending || !clarText.trim()}
                    className="border-2 border-line bg-acm px-3 py-1 font-mono text-xs font-bold text-white disabled:opacity-50"
                  >
                    {clarSending ? "SENDING…" : "ASK"}
                  </button>
                </form>
              ) : (
                <p className="border border-rose-500/50 bg-rose-500/10 px-2.5 py-1.5 font-mono text-xs text-rose-800 dark:text-rose-200">
                  {isContestEnded
                    ? "🏁 Clarifications are closed — the contest has ended."
                    : "Clarifications open once the contest is running."}
                </p>
              )}
              {clarError && (
                <p className="border border-signal bg-signal/10 px-2 py-1 font-mono text-xs text-signal">{clarError}</p>
              )}
              {clarifications.length === 0 ? (
                <p className="font-mono text-xs text-ink/70">No clarifications or judge broadcasts yet.</p>
              ) : (
                <div className="space-y-2">
                  {groupIcpcClarifications(clarifications).map((t) => (
                    <div
                      key={t.id}
                      className={`border-2 p-2.5 font-mono text-xs space-y-2 ${
                        t.kind === "broadcast"
                          ? t.isBroadcast
                            ? "border-amber bg-amber/10"
                            : "border-acm bg-acm/10"
                          : t.replies.length > 0
                            ? "border-acm bg-surface"
                            : "border-line/40 bg-surface"
                      }`}
                    >
                      <div>
                        <div className="flex justify-between text-[11px] text-ink/65">
                          <span>
                            {t.kind === "broadcast"
                              ? t.isBroadcast
                                ? "📢 JUDGE BROADCAST"
                                : "💬 JUDGE REPLY"
                              : "YOUR QUESTION"}
                            {t.problemLetter ? ` · Problem ${t.problemLetter}` : ""}
                          </span>
                          <span>{t.contestTime}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap">{t.text}</p>
                      </div>

                      {t.kind === "question" && t.replies.length === 0 && (
                        <p className="text-[10px] text-ink/55">⏳ Waiting for judge answer…</p>
                      )}

                      {t.replies.length > 0 && (
                        <div className="space-y-1.5 border-l-4 border-acm bg-acm/10 pl-2.5 py-1.5 pr-2">
                          {t.replies.map((r) => (
                            <div key={r.id}>
                              <div className="flex justify-between text-[10px] text-acm-dark">
                                <span className="font-bold">
                                  {r.isBroadcast ? "📢 JUDGE ANSWER (BROADCAST)" : "💬 JUDGE ANSWER"}
                                </span>
                                <span>{r.contestTime}</span>
                              </div>
                              <p className="mt-0.5 whitespace-pre-wrap">{r.text}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SCOREBOARD DRAWER */}
          {effectiveDrawer === "scoreboard" && allowScoreboard && (() => {
            const isBoardFrozen = Boolean(scoreboard?.isFrozen || state.contest.isFrozen);
            return (
              <div
                className={`relative overflow-hidden space-y-2.5 ${
                  isBoardFrozen
                    ? "border-2 border-sky-400/70 bg-gradient-to-b from-sky-500/15 via-cyan-500/5 to-transparent p-3"
                    : ""
                }`}
              >
                {isBoardFrozen && (
                  <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                    {FROZEN_SNOWFLAKES.map((flake, i) => (
                      <span
                        key={i}
                        className="icpc-snowflake text-sky-400/75 dark:text-sky-200/75"
                        style={{
                          left: flake.left,
                          fontSize: flake.size,
                          animationDelay: flake.delay,
                          animationDuration: flake.duration,
                        }}
                      >
                        {flake.glyph}
                      </span>
                    ))}
                  </div>
                )}

                <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs font-bold">
                      {isBoardFrozen ? "❄️ Frozen Standings" : "🏆 Live Scoreboard"}
                    </p>
                    {isBoardFrozen && (
                      <span className="border border-sky-400/80 bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-200">
                        FROZEN · BLIND HOUR
                      </span>
                    )}
                    {drawerError && <span className="font-mono text-[11px] text-signal">{drawerError}</span>}
                  </div>
                  {/* Color Legend */}
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
                    <span className="border border-emerald-600 bg-emerald-600 px-1.5 py-0.5 text-white">★ First AC</span>
                    <span className="border border-emerald-500/70 bg-emerald-500/20 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-200">+ AC</span>
                    <span className="border border-rose-500/70 bg-rose-500/20 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">-1 WA</span>
                    <span className="border border-violet-500/70 bg-violet-500/20 px-1.5 py-0.5 text-violet-800 dark:text-violet-200">? Pending / Blind</span>
                  </div>
                </div>

                {!scoreboard || scoreboard.rows.length === 0 ? (
                  <p className="relative z-10 font-mono text-xs text-ink/70">Scoreboard has no entries yet.</p>
                ) : (
                  <div className="relative z-10 overflow-x-auto">
                    <table className="w-full border-collapse font-mono text-xs">
                      <thead>
                        <tr className="border-b-2 border-line/40 text-left text-ink/70">
                          <th className="py-1.5 pr-2 text-center">#</th>
                          <th className="py-1.5 pr-3">Team</th>
                          <th className="py-1.5 pr-2 text-center">Solved</th>
                          <th className="py-1.5 pr-3 text-center">Penalty</th>
                          {scoreboard.problems.map((p) => (
                            <th key={p.id} className="min-w-[52px] px-1.5 py-1.5 text-center font-bold">
                              <div className="inline-flex items-center justify-center gap-1">
                                {p.balloonColor && (
                                  <span
                                    className="inline-block h-2.5 w-2.5 rounded-full border border-line/40"
                                    style={{ backgroundColor: p.balloonColor }}
                                  />
                                )}
                                <span>{p.letter}</span>
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {scoreboard.rows.map((r) => (
                          <tr
                            key={r.teamId}
                            className={`border-b border-line/20 ${r.isMe ? "bg-acm/15 font-bold" : "hover:bg-surface/60"}`}
                          >
                            <td className="py-1.5 pr-2 text-center tabular-nums">{r.rank}</td>
                            <td className="py-1.5 pr-3">{r.teamName}</td>
                            <td className="py-1.5 pr-2 text-center font-bold tabular-nums">{r.solved}</td>
                            <td className="py-1.5 pr-3 text-center tabular-nums">{r.penalty}</td>
                            {r.problems.map((p) => {
                              const tone = p.solved
                                ? p.firstToSolve
                                  ? "border border-emerald-500 bg-emerald-600 font-bold text-white"
                                  : "border border-emerald-500/50 bg-emerald-500/25 font-bold text-emerald-800 dark:text-emerald-200"
                                : p.pending > 0
                                  ? "border border-violet-500/50 bg-violet-500/25 font-bold text-violet-800 dark:text-violet-200"
                                  : p.attempts > 0
                                    ? "border border-rose-500/40 bg-rose-500/20 font-bold text-rose-700 dark:text-rose-300"
                                    : "";
                              const top = p.solved
                                ? `${p.firstToSolve ? "★ " : ""}+${p.attempts > 1 ? p.attempts - 1 : ""}`
                                : p.pending > 0
                                  ? `?${p.pending > 1 ? p.pending : ""}`
                                  : p.attempts > 0
                                    ? `-${p.attempts}`
                                    : "";
                              const sub = p.solved
                                ? p.time !== null
                                  ? `${p.time}m`
                                  : ""
                                : p.pending > 0 && p.attempts > 0
                                  ? `(${p.attempts})`
                                  : "";
                              return (
                                <td key={p.letter} className="border-l border-line/15 px-1 py-1 text-center tabular-nums">
                                  <div className={`px-1 py-0.5 ${tone}`}>
                                    <div className="leading-tight">{top || "\u00A0"}</div>
                                    {sub && <div className="text-[10px] leading-tight opacity-85">{sub}</div>}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}
          </div>
        </div>
      )}
    </div>
  );
}
