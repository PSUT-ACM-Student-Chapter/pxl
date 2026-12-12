"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchIcpcClarifications,
  fetchIcpcScoreboard,
  fetchIcpcState,
  fetchIcpcStatementBlobUrl,
  fetchIcpcStatementJson,
  formatCountdownMs,
  groupIcpcClarifications,
  postIcpcClarification,
  problemVerdictMap,
  requestIcpcCodePrint,
  saveIcpcSession,
  submitIcpcSolution,
  type IcpcClarificationItem,
  type IcpcContestState,
  type IcpcScoreboardData,
  type IcpcSessionCreds,
} from "@/lib/icpc-cockpit";
import { loadIcpcDraft, saveIcpcDraft, type IcpcSavedDraft } from "@/lib/icpc-drafts";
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
import type { Language } from "@/lib/ide";

type DrawerTab = "statement" | "samples" | "submissions" | "clarifications" | "scoreboard";
type StatementDock = "side" | "drawer" | "modal";
type StatementFormat = "reader" | "pdf";
const SOUND_PREF_KEY = "pxl-ide:icpc-sound";

function IcpcStatementBody({ statement }: { statement: IcpcProblemStatement }) {
  if (statement.format === "html" && statement.html) {
    return <div className="space-y-3" dangerouslySetInnerHTML={{ __html: statement.html }} />;
  }
  const sections: Array<[string | null, string | undefined]> = [
    [null, statement.legend],
    ["Input", statement.input],
    ["Output", statement.output],
    ["Interaction", statement.interaction],
    ["Scoring", statement.scoring],
    ["Note", statement.notes],
  ];
  return (
    <div className="space-y-4">
      {sections.map(([heading, content], idx) =>
        content ? (
          <div key={heading ?? `legend-${idx}`} className="space-y-1.5">
            {heading && (
              <h3 className="border-b border-line/30 pb-0.5 font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                {heading}
              </h3>
            )}
            <div
              className="space-y-2"
              dangerouslySetInnerHTML={{ __html: renderStatementLatexToHtml(content, statement.images) }}
            />
          </div>
        ) : null,
      )}
    </div>
  );
}

export function IcpcCockpit({
  arenaOrigin,
  creds,
  currentCode,
  currentLanguage,
  currentFileName,
  onLoadSample,
  onRestoreCode,
  onSyncProblemFolders,
  onOpenProblemFolder,
  onRestrictionsChange,
  onDisconnect,
}: {
  arenaOrigin: string;
  creds: IcpcSessionCreds;
  currentCode: string | null;
  currentLanguage: Language | null;
  currentFileName: string | null;
  onLoadSample: (input: string, expected: string, runNow?: boolean) => void;
  onRestoreCode?: (code: string) => void;
  onSyncProblemFolders?: (contestSlug: string, letters: string[]) => void;
  onOpenProblemFolder?: (contestSlug: string, letter: string) => void;
  onRestrictionsChange?: (restrictions: Partial<IdeContestRestrictions> | null) => void;
  onDisconnect: () => void;
}) {
  const [state, setState] = useState<IcpcContestState | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(0);

  // Monotonic poll sequences & alert baselines (transient empty polls never wipe history)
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
  const [stmtWide, setStmtWide] = useState(false);
  const [stmtFontSize, setStmtFontSize] = useState(14);
  const [stmtJson, setStmtJson] = useState<IcpcProblemStatement | null>(null);
  const [stmtJsonLoading, setStmtJsonLoading] = useState(false);
  const loadedJsonKeyRef = useRef<string>("");

  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const pdfUrlRef = useRef<string | null>(null);
  const loadedPdfKeyRef = useRef<string>("");

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [confirmResubmit, setConfirmResubmit] = useState(false);
  const [cooldownUntilMs, setCooldownUntilMs] = useState(0);
  const [submitBanner, setSubmitBanner] = useState<{
    tone: "pending" | "ac" | "wrong" | "error";
    text: string;
    submissionId?: string;
    problemLetter?: string;
    language?: string;
  } | null>(null);

  // PC² Code Printing state & Per-Problem Local Draft Auto-Save state
  const [printing, setPrinting] = useState(false);
  const [printCooldownUntilMs, setPrintCooldownUntilMs] = useState(0);
  const [printNotice, setPrintNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [savedDraft, setSavedDraft] = useState<IcpcSavedDraft | null>(null);
  const [draftJustSaved, setDraftJustSaved] = useState(false);

  // Clarifications & Scoreboard drawer data
  const [clarifications, setClarifications] = useState<IcpcClarificationItem[]>([]);
  const [clarText, setClarText] = useState("");
  const [clarGeneral, setClarGeneral] = useState(false);
  const [clarSending, setClarSending] = useState(false);
  const [clarError, setClarError] = useState<string | null>(null);
  const [scoreboard, setScoreboard] = useState<IcpcScoreboardData | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const pollState = useCallback(async () => {
    const seq = ++pollSeqRef.current;
    const res = await fetchIcpcState(arenaOrigin, creds);
    if (seq !== pollSeqRef.current) return;
    if (res.status === "unauthorized") {
      saveIcpcSession(null);
      setSessionExpired(true);
      return;
    }
    if (res.status !== "ok") return;
    setSessionExpired(false);
    const next = res.state;

    const letterByProbId = new Map(next.problems.map((p) => [p.id, p.letter]));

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

    // Keep the live submit banner in sync with the tracked submission's verdict.
    let bannerStillPending = false;
    setSubmitBanner((prev) => {
      if (!prev?.submissionId) return prev;
      const matched = next.submissions.find((s) => s.id === prev.submissionId);
      if (!matched) {
        if (prev.tone === "pending") bannerStillPending = true;
        return prev;
      }
      const v = matched.verdict.toUpperCase();
      const label = `Problem ${prev.problemLetter ?? matched.problemLetter} (${prev.language ?? matched.language.toUpperCase()})`;
      const rt = matched.maxRunTimeMs !== null ? ` · ${matched.maxRunTimeMs}ms` : "";
      if (v === "AWAITING_REVIEW") {
        bannerStillPending = true;
        const text = `${label} — auto-tests done, awaiting judge review…`;
        return prev.text === text && prev.tone === "pending" ? prev : { ...prev, tone: "pending", text };
      }
      if (isPendingVerdict(v)) {
        bannerStillPending = true;
        return prev;
      }
      const isAc = v === "AC";
      const text = isAc ? `${label} — ACCEPTED${rt}` : `${label} — ${v}${rt}`;
      return {
        ...prev,
        tone: isAc ? "ac" : "wrong",
        text,
      };
    });

    hasPendingRef.current = bannerStillPending || next.submissions.some((s) => isPendingVerdict(s.verdict));
    contestEndedRef.current = next.contest.status === "ended" || next.contest.status === "archived";

    onRestrictionsChange?.(
      next.contest.status === "running" && !next.actor.isStaff ? (next.contest.ideRestrictions ?? null) : null,
    );

    setState(next);
    const localNow = Date.now();
    clockOffsetRef.current = next.serverNowMs - localNow;
    setNowMs(next.serverNowMs);
    setSelectedProblemId((prev) => {
      if (prev && next.problems.some((p) => p.id === prev)) return prev;
      return next.problems[0]?.id ?? null;
    });
  }, [arenaOrigin, creds, pushEvents, onRestrictionsChange]);

  const kickPollRef = useRef<((delayMs?: number) => void) | null>(null);

  // Adaptive recursive-timeout polling: 3s while judging, 8s active, 15s background (so OS notifications fire!)
  useEffect(() => {
    if (sessionExpired) return;
    const seqRef = pollSeqRef;
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        await pollState();
        if (cancelled || gen !== loopGen) return;
        if (contestEndedRef.current && !hasPendingRef.current) return;
        const nextDelay = document.hidden
          ? (hasPendingRef.current ? 10_000 : 20_000)
          : (hasPendingRef.current ? 3_000 : 8_000);
        schedule(nextDelay, gen);
      }, delayMs);
    };

    kickPollRef.current = (delayMs = 1_500) => {
      if (!cancelled) schedule(delayMs, ++loopGen);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    schedule(0, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      seqRef.current++;
      kickPollRef.current = null;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [pollState, sessionExpired]);

  // 1s countdown ticker (pauses when tab is hidden; reads clockOffsetRef without recreating interval)
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) {
        setNowMs(Date.now() + clockOffsetRef.current);
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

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

  const effectiveStmtFormat: StatementFormat =
    stmtFormatPref === "pdf" && activeProbHasPdf
      ? "pdf"
      : stmtFormatPref === "reader" && activeProbHasText
        ? "reader"
        : activeProbHasText
          ? "reader"
          : "pdf";

  // Load structured statement JSON when Statement viewer is open in reader mode
  useEffect(() => {
    if (drawer !== "statement" || effectiveStmtFormat !== "reader") return;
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
      loadedJsonKeyRef.current = "";
      setStmtJson(null);
      setStmtJsonLoading(true);

      void fetchIcpcStatementJson(arenaOrigin, creds, activeProbId, activeProbVersion)
        .then((data) => {
          if (cancelled) return;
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
  }, [drawer, effectiveStmtFormat, activeProbId, activeProbVersion, activeProbHasText, arenaOrigin, creds]);

  // Load PDF statement blob when Statement viewer is open in PDF mode (or when switching to PDF)
  useEffect(() => {
    if (drawer !== "statement" || effectiveStmtFormat !== "pdf") return;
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
  }, [drawer, effectiveStmtFormat, activeProbId, activeProbVersion, activeProbHasPdf, arenaOrigin, creds]);

  // Cleanup PDF blob URL on unmount
  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  // Background clarification polling (10s when drawer open, 20s closed, 30s hidden) without drawer churn
  useEffect(() => {
    if (sessionExpired) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        const res = await fetchIcpcClarifications(arenaOrigin, creds);
        if (cancelled) return;
        if (res.ok) {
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
        if (contestEndedRef.current) return;
        const nextDelay = document.hidden ? 30_000 : clarsOpenRef.current ? 10_000 : 20_000;
        schedule(nextDelay);
      }, delayMs);
    };

    schedule(1_500);
    return () => {
      cancelled = true;
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [arenaOrigin, creds, sessionExpired, pushEvents]);

  // Load & refresh Scoreboard when its drawer tab is open (with seq guard so transient errors never wipe data)
  useEffect(() => {
    if (drawer !== "scoreboard" || sessionExpired) return;
    let cancelled = false;
    const load = () => {
      const seq = ++drawerSeqRef.current;
      void fetchIcpcScoreboard(arenaOrigin, creds).then((res) => {
        if (cancelled || seq !== drawerSeqRef.current) return;
        if (res.ok) {
          setScoreboard(res.data);
          setDrawerError(null);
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
  }, [drawer, arenaOrigin, creds, sessionExpired]);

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

  const strictLocked =
    state.contest.idePolicy === "strict_ide" && state.contest.status === "running" && !state.actor.isStaff;

  const upsolvingActive = Boolean(state.contest.upsolving?.active);
  const canSubmitNow = Boolean(
    activeProblem &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (state.contest.status === "running" || upsolvingActive || state.actor.isStaff),
  );

  const endMs = new Date(state.contest.endsAt).getTime();
  const startMs = new Date(state.contest.startsAt).getTime();
  const cStatus = state.contest.status;
  const countdown =
    cStatus === "draft"
      ? "DRAFT"
      : cStatus === "ended" || cStatus === "archived"
        ? "ENDED"
        : nowMs === 0
          ? "--:--:--"
          : cStatus === "running"
            ? nowMs < endMs
              ? formatCountdownMs(endMs - nowMs)
              : "ENDED"
            : nowMs < startMs
              ? `T-${formatCountdownMs(startMs - nowMs)}`
              : nowMs < endMs
                ? formatCountdownMs(endMs - nowMs)
                : "ENDED";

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

  async function handleSubmit() {
    if (!activeProblem || submitting || cooldownRemSec > 0 || !currentLanguage || currentCode === null) return;
    if (!currentCode.trim()) {
      setSubmitBanner({ tone: "error", text: "Editor is empty — write your solution before submitting." });
      return;
    }
    setSubmitting(true);
    setSubmitBanner(null);
    try {
      const res = await submitIcpcSolution(arenaOrigin, creds, {
        problemId: activeProblem.id,
        language: currentLanguage,
        code: currentCode,
        filename: currentFileName ?? undefined,
      });
      if (res.ok) {
        const cd = res.cooldownSec ?? state?.contest.submissionCooldownSec ?? 0;
        if (cd > 0) setCooldownUntilMs(Date.now() + clockOffsetRef.current + cd * 1000);
        if (knownVerdictsRef.current && res.submission?.id) {
          knownVerdictsRef.current.set(res.submission.id, "PENDING");
        }
        hasPendingRef.current = true;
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
  }

  async function handleSendClarification() {
    if (!clarText.trim() || clarSending) return;
    setClarSending(true);
    setClarError(null);
    try {
      const res = await postIcpcClarification(arenaOrigin, creds, {
        text: clarText.trim(),
        problemId: clarGeneral ? null : (activeProblem?.id ?? null),
      });
      if (res.ok) {
        setClarText("");
        const updated = await fetchIcpcClarifications(arenaOrigin, creds);
        if (updated.ok) setClarifications(updated.data);
      } else {
        setClarError(res.error ?? "Could not send clarification.");
      }
    } finally {
      setClarSending(false);
    }
  }

  return (
    <div className="border-b-2 border-line bg-panel text-ink">
      {/* Compact Contest Cockpit Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-console px-3 py-1.5 text-paper">
        <div className="flex flex-wrap items-center gap-2">
          <span className="border border-phosphor/60 bg-phosphor/15 px-2 py-0.5 font-mono text-[11px] font-bold text-phosphor">
            ICPC · {countdown}
          </span>
          {state.contest.isFrozen && (
            <span className="border border-glow/60 bg-glow/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-glow">
              FROZEN
            </span>
          )}
          {upsolvingActive && (
            <span className="border border-phosphor/70 bg-phosphor/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-phosphor">
              🎓 UPSOLVING
            </span>
          )}
          {upsolvingActive && state.contest.upsolving?.codeforcesUrl && (
            <a
              href={state.contest.upsolving.codeforcesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="border border-paper/40 px-1.5 py-0.5 font-mono text-[10px] font-bold text-paper hover:border-paper"
            >
              CF ↗
            </a>
          )}
          <span className="font-mono text-xs font-semibold truncate max-w-44" title={state.contest.title}>
            {state.actor.teamName ?? state.contest.title}
          </span>
          {state.actor.lab && (
            <span className="hidden md:inline font-mono text-[11px] text-paper/60">
              ({state.actor.lab}
              {state.actor.seat ? ` / ${state.actor.seat}` : ""})
            </span>
          )}

          {/* Problem Pills */}
          <div className="flex items-center gap-1 pl-1">
            {state.problems.map((p) => {
              const v = verdicts.get(p.id);
              const isActive = activeProblem?.id === p.id;
              const statusRing =
                v === "AC"
                  ? "border-phosphor bg-phosphor/20 text-phosphor"
                  : v === "PENDING"
                    ? "border-amber bg-amber/20 text-amber"
                    : v === "ATTEMPTED"
                      ? "border-signal bg-signal/20 text-signal"
                      : "border-paper/30 text-paper/85";
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedProblemId(p.id);
                    setConfirmResubmit(false);
                    onOpenProblemFolder?.(creds.slug, p.letter);
                  }}
                  title={`${p.letter}: ${p.title} (${(p.timeLimitMs / 1000).toFixed(1)}s)${v ? ` · ${v}` : ""}`}
                  className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-xs font-bold transition-colors ${statusRing} ${
                    isActive ? "ring-2 ring-paper" : "opacity-80 hover:opacity-100"
                  }`}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full border border-black/40"
                    style={{ backgroundColor: p.balloonColor }}
                  />
                  <span>{p.letter}</span>
                  {v === "AC" && <span aria-label="Accepted">✓</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["statement", "STATEMENT"],
              ["samples", `SAMPLES${activeProblem ? ` (${activeProblem.samples.length})` : ""}`],
              ["submissions", `SUBS (${state.submissions.length})`],
              ["clarifications", unreadClars > 0 ? `CLARS (${unreadClars}!)` : "CLARS"],
              ["scoreboard", "BOARD"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === "clarifications") setUnreadClars(0);
                setDrawer((prev) => (prev === id ? null : id));
              }}
              className={`h-7 border px-2 font-mono text-[11px] font-bold ${
                drawer === id
                  ? "border-phosphor bg-phosphor text-navy"
                  : id === "clarifications" && unreadClars > 0
                    ? "border-amber bg-amber/25 text-amber animate-pulse"
                    : "border-paper/35 text-paper hover:border-paper"
              }`}
            >
              {label}
            </button>
          ))}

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
            title={
              soundEnabled
                ? "Mute sound chimes (visual alerts stay on)"
                : "Enable sound chimes (visual alerts always on)"
            }
            className="h-7 border border-paper/30 px-1.5 font-mono text-[11px] text-paper/80 hover:text-paper"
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
              title={
                notifPerm === "granted"
                  ? "Desktop verdict & clarification notifications active"
                  : "Enable desktop notifications for verdicts & judge broadcasts"
              }
              className={`h-7 border px-1.5 font-mono text-[11px] ${
                notifPerm === "granted"
                  ? "border-phosphor/60 bg-phosphor/15 text-phosphor"
                  : "border-paper/30 text-paper/80 hover:text-paper"
              }`}
            >
              {notifPerm === "granted" ? "🔔 ON" : "🔔"}
            </button>
          )}

          {hasRestorableDraft && activeProblem && (
            <button
              type="button"
              onClick={() => {
                if (!savedDraft || !onRestoreCode) return;
                prevDraftCodeRef.current = savedDraft.code;
                onRestoreCode(savedDraft.code);
              }}
              title={`Restore locally saved draft for Problem ${activeProblem.letter}`}
              className="h-7 border border-amber-400/70 bg-amber-500/20 px-2 font-mono text-[11px] font-bold text-amber-200 hover:bg-amber-500/30"
            >
              ↺ Draft {activeProblem.letter}
            </button>
          )}

          {draftJustSaved && !hasRestorableDraft && (
            <span
              className="hidden font-mono text-[10px] text-emerald-300/90 sm:inline"
              title="Draft auto-saved locally for this problem & language"
            >
              ✓ Draft
            </span>
          )}

          <button
            type="button"
            disabled={
              !canSubmitNow ||
              (state.contest.status !== "running" && !state.actor.isStaff) ||
              printing ||
              printCooldownRemSec > 0
            }
            onClick={() => void handlePrintCode()}
            title={
              !canSubmitNow || (state.contest.status !== "running" && !state.actor.isStaff)
                ? "Code printing is available while the contest is running with a linked team"
                : "Send current editor code to the lab runner print queue (PC² style)"
            }
            className="h-7 border border-paper/40 bg-paper/10 px-2 font-mono text-xs font-semibold text-paper hover:bg-paper/20 disabled:opacity-45"
          >
            {printing
              ? "PRINTING…"
              : printCooldownRemSec > 0
                ? `🖨 ${printCooldownRemSec}s`
                : "🖨 PRINT"}
          </button>

          {(() => {
            const activeIsAc = Boolean(activeProblem && verdicts.get(activeProblem.id) === "AC");
            const blockedByAc = Boolean(
              activeIsAc && state.contest.blockPostAcSubmissions && !state.actor.isStaff && !upsolvingActive,
            );
            return (
              <button
                type="button"
                disabled={!canSubmitNow || submitting || cooldownRemSec > 0 || blockedByAc}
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
                      ? "Submissions open while the contest is running with a linked team"
                      : undefined
                }
                className="h-7 border-2 border-line bg-acm px-2.5 font-mono text-xs font-bold text-white hover:brightness-110 disabled:opacity-50"
              >
                {submitting
                  ? "SUBMITTING…"
                  : cooldownRemSec > 0
                    ? `WAIT ${cooldownRemSec}s`
                    : blockedByAc
                      ? `SOLVED ${activeProblem?.letter ?? ""} ✓`
                      : `SUBMIT ${activeProblem?.letter ?? ""}${activeIsAc ? " ✓" : ""}`}
              </button>
            );
          })()}

          {!strictLocked && (
            <button
              type="button"
              onClick={onDisconnect}
              title="Disconnect ICPC contest cockpit"
              className="h-7 border border-paper/30 px-1.5 font-mono text-[11px] text-paper/70 hover:text-paper"
            >
              ✕
            </button>
          )}
        </div>
      </div>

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
            const openClarsFromToast = () => {
              setUnreadClars(0);
              setDrawer("clarifications");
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
                tabIndex={isClar ? 0 : undefined}
                onClick={isClar ? openClarsFromToast : undefined}
                onKeyDown={
                  isClar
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
                    : isClar
                      ? "border-amber cursor-pointer hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-amber"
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
                {isClar && (
                  <p className="mt-1.5 font-mono text-[10px] font-semibold text-amber">
                    {drawer === "clarifications"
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
              className="border border-line/50 bg-paper px-2 py-0.5 font-bold hover:border-line"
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

      {/* Statement Viewer: Side Split Panel / Centered Modal (renders outside top drawer for full-height reading) */}
      {drawer === "statement" && (stmtDock === "side" || stmtDock === "modal") && (() => {
        const activeIdx = activeProblem ? state.problems.findIndex((p) => p.id === activeProblem.id) : -1;
        const prevProb = activeIdx > 0 ? state.problems[activeIdx - 1] : null;
        const nextProb = activeIdx >= 0 && activeIdx < state.problems.length - 1 ? state.problems[activeIdx + 1] : null;

        const panelContent = (
          <div
            className={
              stmtDock === "modal"
                ? "flex h-[88vh] w-[min(960px,94vw)] flex-col border-[3px] border-line bg-panel text-ink shadow-hard"
                : `fixed right-0 top-12 bottom-0 z-40 flex flex-col border-l-[3px] border-line bg-panel text-ink shadow-hard ${
                    stmtWide ? "w-[min(780px,62vw)]" : "w-[min(560px,44vw)]"
                  } max-w-[96vw]`
            }
          >
            {/* Statement Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line bg-console px-3 py-2 text-paper">
              <div className="flex items-center gap-2 min-w-0">
                {activeProblem && (
                  <>
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center border border-paper/40 font-mono text-xs font-bold text-white"
                      style={{ backgroundColor: activeProblem.balloonColor }}
                    >
                      {activeProblem.letter}
                    </span>
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-bold truncate">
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
                      onClick={() => prevProb && setSelectedProblemId(prevProb.id)}
                      title={prevProb ? `Previous: ${prevProb.letter}` : undefined}
                      className="px-1.5 py-0.5 font-mono text-xs disabled:opacity-30 hover:bg-paper/15"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      disabled={!nextProb}
                      onClick={() => nextProb && setSelectedProblemId(nextProb.id)}
                      title={nextProb ? `Next: ${nextProb.letter}` : undefined}
                      className="border-l border-paper/30 px-1.5 py-0.5 font-mono text-xs disabled:opacity-30 hover:bg-paper/15"
                    >
                      ›
                    </button>
                  </div>
                )}

                {/* Format Switcher: READER | PDF */}
                {activeProbHasText && activeProbHasPdf && (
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

                {/* Font Size Controls (Reader Mode) */}
                {effectiveStmtFormat === "reader" && (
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

                {/* Dock / Width Controls */}
                {stmtDock === "side" && (
                  <button
                    type="button"
                    onClick={() => setStmtWide((w) => !w)}
                    title={stmtWide ? "Narrow side panel" : "Widen side panel"}
                    className="hidden sm:inline-block border border-paper/30 px-1.5 py-0.5 font-mono text-[10px] hover:border-paper"
                  >
                    {stmtWide ? "⇥" : "⇤"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStmtDock(stmtDock === "side" ? "modal" : "side")}
                  title={stmtDock === "side" ? "Expand to centered reader" : "Dock to right side"}
                  className="border border-paper/30 px-1.5 py-0.5 font-mono text-[10px] hover:border-paper"
                >
                  {stmtDock === "side" ? "⛶" : "◫"}
                </button>
                <button
                  type="button"
                  onClick={() => setStmtDock("drawer")}
                  title="Dock as top drawer"
                  className="border border-paper/30 px-1.5 py-0.5 font-mono text-[10px] hover:border-paper"
                >
                  ⬓
                </button>

                {effectiveStmtFormat === "pdf" && pdfUrl && (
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
                  onClick={() => setDrawer(null)}
                  aria-label="Close statement"
                  className="border border-paper/30 px-1.5 py-0.5 font-mono text-xs text-paper/80 hover:text-paper"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Statement Body */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {!activeProblem ? (
                <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
              ) : effectiveStmtFormat === "reader" ? (
                stmtJsonLoading ? (
                  <p className="font-mono text-xs text-ink/70">Loading problem statement…</p>
                ) : stmtJson ? (
                  <div className="space-y-5 font-sans leading-relaxed" style={{ fontSize: `${stmtFontSize}px` }}>
                    <IcpcStatementBody statement={stmtJson} />

                    {/* Inline Sample Tests right inside the Statement Reader */}
                    {activeProblem.samples.length > 0 && (
                      <div className="space-y-2.5 border-t-2 border-line/30 pt-4">
                        <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                          Examples ({activeProblem.samples.length})
                        </h3>
                        <div className="space-y-3">
                          {activeProblem.samples.map((s) => (
                            <div key={s.name} className="border-2 border-line/50 bg-surface p-2.5 space-y-2">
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
                              <div className="grid gap-2 sm:grid-cols-2 font-mono text-xs">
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
              )}
            </div>
          </div>
        );

        if (stmtDock === "modal") {
          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Problem Statement"
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget) setDrawer(null);
              }}
            >
              {panelContent}
            </div>
          );
        }
        return panelContent;
      })()}

      {/* Collapsible Top Cockpit Drawer (samples, submissions, clarifications, scoreboard, or statement when docked top) */}
      {drawer && (drawer !== "statement" || stmtDock === "drawer") && (
        <div className="max-h-[48vh] overflow-y-auto border-t-2 border-line bg-panel p-3 text-sm">
          {/* STATEMENT VIEWER (TOP DRAWER DOCK) */}
          {drawer === "statement" && (
            !activeProblem ? (
              <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
            ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs font-bold">
                  Problem {activeProblem.letter}: {activeProblem.title} · {(activeProblem.timeLimitMs / 1000).toFixed(2)}s ·{" "}
                  {activeProblem.memoryLimitMb} MB
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {activeProbHasText && activeProbHasPdf && (
                    <div className="inline-flex border border-line font-mono text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setStmtFormatPref("reader")}
                        className={`px-2 py-0.5 ${effectiveStmtFormat === "reader" ? "bg-acm text-white" : "bg-surface"}`}
                      >
                        READER
                      </button>
                      <button
                        type="button"
                        onClick={() => setStmtFormatPref("pdf")}
                        className={`border-l border-line px-2 py-0.5 ${effectiveStmtFormat === "pdf" ? "bg-acm text-white" : "bg-surface"}`}
                      >
                        PDF
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setStmtDock("side")}
                    className="border border-line/60 bg-surface px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                  >
                    ◫ Dock Side
                  </button>
                  <button
                    type="button"
                    onClick={() => setStmtDock("modal")}
                    className="border border-line/60 bg-surface px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                  >
                    ⛶ Expand
                  </button>
                  {effectiveStmtFormat === "pdf" && activeProbHasPdf && pdfUrl && (
                    <a href={pdfUrl} target="_blank" rel="noreferrer" className="font-mono text-xs underline text-acm-dark">
                      Open PDF ↗
                    </a>
                  )}
                </div>
              </div>
              {effectiveStmtFormat === "reader" ? (
                stmtJsonLoading ? (
                  <p className="font-mono text-xs text-ink/70">Loading problem statement…</p>
                ) : stmtJson ? (
                  <div className="space-y-3 font-sans text-sm leading-relaxed">
                    <IcpcStatementBody statement={stmtJson} />
                  </div>
                ) : (
                  <p className="font-mono text-xs text-ink/70">No text statement available.</p>
                )
              ) : !activeProbHasPdf ? (
                <p className="font-mono text-xs text-ink/70">No PDF statement uploaded for Problem {activeProblem.letter}.</p>
              ) : pdfLoading ? (
                <p className="font-mono text-xs text-ink/70">Loading cached statement PDF…</p>
              ) : pdfUrl ? (
                <iframe
                  src={pdfUrl}
                  title={`Problem ${activeProblem.letter} Statement`}
                  className="h-[40vh] w-full border-2 border-line bg-white"
                />
              ) : (
                <p className="font-mono text-xs text-signal">Could not load PDF statement.</p>
              )}
            </div>
            )
          )}

          {/* AUTO-LOADED SAMPLE TESTS */}
          {drawer === "samples" && (
            !activeProblem ? (
              <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
            ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-mono text-xs font-bold">
                  Problem {activeProblem.letter} Sample Tests ({activeProblem.samples.length})
                </p>
                <span className="font-mono text-[11px] text-ink/60">
                  Python runs 100% locally in browser · C++/Java use sandbox runner
                </span>
              </div>
              {activeProblem.samples.length === 0 ? (
                <p className="font-mono text-xs text-ink/70">No sample tests attached to this problem.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {activeProblem.samples.map((s) => (
                    <div key={s.name} className="border-2 border-line/50 bg-surface p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold">Sample {s.name}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => onLoadSample(s.input, s.output, false)}
                            className="border border-line/60 bg-panel px-2 py-0.5 font-mono text-[11px] hover:border-acm"
                          >
                            Load into I/O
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
                      <div className="grid gap-2 sm:grid-cols-2 font-mono text-[11px]">
                        <pre className="max-h-24 overflow-auto border border-line/30 bg-panel p-1.5">{s.input}</pre>
                        <pre className="max-h-24 overflow-auto border border-line/30 bg-panel p-1.5">{s.output}</pre>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )
          )}

          {/* SUBMISSIONS HISTORY */}
          {drawer === "submissions" && (
            <div className="space-y-2">
              <p className="font-mono text-xs font-bold">Recent Team Submissions ({state.submissions.length})</p>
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
                        return (
                          <tr key={s.id} className="border-b border-line/20">
                            <td className="py-1 pr-3">{s.contestTime}</td>
                            <td className="py-1 pr-3 font-bold">
                              <span>{s.problemLetter}</span>
                              {isSolvedProb && (
                                <span className="ml-1.5 border border-acm/60 bg-acm/15 px-1 py-0.5 text-[10px] font-bold text-acm-dark">
                                  SOLVED ✓
                                </span>
                              )}
                            </td>
                            <td className="py-1 pr-3">{s.language}</td>
                            <td
                              className={`py-1 pr-3 font-bold ${
                                s.verdict === "AC"
                                  ? "text-acm-dark"
                                  : isPendingVerdict(s.verdict)
                                    ? "text-amber"
                                    : "text-signal"
                              }`}
                            >
                              <span>{s.verdict === "AWAITING_REVIEW" ? "AWAITING JUDGE" : s.verdict}</span>
                              {isPostAcNonAc && (
                                <span
                                  className="ml-1.5 border border-line/40 bg-paper px-1 py-0.5 text-[10px] font-normal text-ink/70"
                                  title="Already accepted earlier — no penalty added."
                                >
                                  post-AC · no penalty
                                </span>
                              )}
                            </td>
                            <td className="py-1 pr-3">{s.maxRunTimeMs != null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                            {state.actor.canViewSubmissionDetails && (
                              <td className="py-1 text-right">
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
          {drawer === "clarifications" && (
            <div className="space-y-3">
              {drawerError && <p className="font-mono text-[11px] text-signal">{drawerError}</p>}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendClarification();
                }}
                className="flex flex-wrap gap-2"
              >
                <select
                  aria-label="Clarification topic"
                  value={clarGeneral || !activeProblem ? "general" : "problem"}
                  onChange={(e) => setClarGeneral(e.target.value === "general")}
                  className="border-2 border-line bg-surface px-2 py-1.5 font-mono text-xs"
                >
                  {activeProblem && <option value="problem">Problem {activeProblem.letter}</option>}
                  <option value="general">General</option>
                </select>
                <input
                  value={clarText}
                  onChange={(e) => setClarText(e.target.value)}
                  placeholder={`Ask judges about ${clarGeneral || !activeProblem ? "General Contest" : `Problem ${activeProblem.letter}`}…`}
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
          {drawer === "scoreboard" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs font-bold">
                  Live Scoreboard {scoreboard?.isFrozen ? "(FROZEN)" : ""}
                </p>
                {drawerError && <span className="font-mono text-[11px] text-signal">{drawerError}</span>}
              </div>
              {!scoreboard || scoreboard.rows.length === 0 ? (
                <p className="font-mono text-xs text-ink/70">Scoreboard has no entries yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse font-mono text-xs">
                    <thead>
                      <tr className="border-b border-line/40 text-left text-ink/60">
                        <th className="py-1 pr-2">#</th>
                        <th className="py-1 pr-3">Team</th>
                        <th className="py-1 pr-2">Solved</th>
                        <th className="py-1 pr-3">Penalty</th>
                        {scoreboard.problems.map((p) => (
                          <th key={p.id} className="px-1.5 py-1 text-center">
                            {p.letter}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {scoreboard.rows.map((r) => (
                        <tr
                          key={r.teamId}
                          className={`border-b border-line/20 ${r.isMe ? "bg-acm/15 font-bold" : ""}`}
                        >
                          <td className="py-1 pr-2">{r.rank}</td>
                          <td className="py-1 pr-3">{r.teamName}</td>
                          <td className="py-1 pr-2 font-bold">{r.solved}</td>
                          <td className="py-1 pr-3">{r.penalty}</td>
                          {r.problems.map((p) => (
                            <td
                              key={p.letter}
                              className={`px-1.5 py-1 text-center ${
                                p.solved
                                  ? p.firstToSolve
                                    ? "bg-phosphor/30 font-bold"
                                    : "bg-acm/15 font-bold"
                                  : p.pending > 0
                                    ? "bg-amber/20"
                                    : p.attempts > 0
                                      ? "bg-signal/15 text-signal"
                                      : ""
                              }`}
                            >
                              {p.solved ? `+${p.attempts > 1 ? p.attempts - 1 : ""}` : p.pending > 0 ? "?" : p.attempts > 0 ? `-${p.attempts}` : ""}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
