"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClientTabs } from "@pxl/ui/ClientTabs";
import type { IcpcAnnouncement } from "@/db/schema";
import { IcpcScoreboardTable } from "@/components/IcpcScoreboardTable";
import { IcpcNotificationPrompt } from "@/components/IcpcNotificationPrompt";
import { TeamCodeArchivePanel } from "./_components/TeamCodeArchivePanel";
import { PublicSolutionsPanel } from "./_components/PublicSolutionsPanel";
import { Badge } from "@pxl/ui";
import { useCampusLanProbe } from "@/lib/icpc-lan-probe";
import { groupTeamClarifications } from "@/lib/icpc-clarifications";
import {
  enqueueSubmissionOutbox,
  generateClientDedupKey,
  outboxStorageKey,
  readSubmissionOutbox,
  removeSubmissionOutboxItem,
  subscribeSharedSse,
  withCrossTabLock,
  type OfflineQueuedSubmission,
  type SharedSseController,
} from "@/lib/icpc-offline-client";
import { DEFAULT_ICPC_ROLE_POLICY, type IcpcContestantAccess } from "@/lib/icpc-roles";
import {
  DEFAULT_STANDINGS_POLICY,
  isUnofficialCategory,
  type IcpcStandingsPolicy,
  type IcpcStandingsScope,
  type IcpcTeamCategory,
} from "@/lib/icpc-standings-policy";
import {
  detectHubJudgeClarifications,
  detectHubVerdictTransitions,
  flashHubDocumentTitle,
  formatHubAlertTabTitle,
  formatHubCountdown,
  hubToastDurationMs,
  isHubPendingVerdict,
  launchHubConfetti,
  mergeHubToasts,
  pickPrimaryHubAlert,
  playHubChime,
  sendHubNotification,
  triggerHubVisualFlash,
  type HubClarification,
  type HubSubmission,
  type HubToastEvent,
} from "@/lib/icpc-hub-alerts";

import { judgeVerdictBadgeClass } from "@/lib/icpc-judge-alerts";
import {
  countProblemClarBroadcasts,
  effectiveProblemSort,
  filterAndSortHubProblems,
  parseProblemLayout,
  parseProblemSort,
  type ProblemBalloonStatus,
  type ProblemFilterMode,
  type ProblemLayoutMode,
  type ProblemSortMode,
} from "@/lib/icpc-hub-problems";
import { checkIcpcSubmissionSanity, type IcpcSubmitLang } from "@/lib/icpc-presubmit-check";
import {
  renderStatementLatexToHtml,
  type IcpcProblemStatement,
} from "@/lib/icpc-statement";
import {
  createTabSyncChannel,
  readLocalStatement,
  readSessionSnapshot,
  writeLocalStatement,
  writeSessionSnapshot,
} from "@/lib/icpc-tab-sync";

function ContestCountdown({
  contestStatus,
  startsAtMs,
  endsAtMs,
  offsetMsRef,
  onStarted,
  onEnded,
}: {
  contestStatus: string;
  startsAtMs: number;
  endsAtMs: number;
  offsetMsRef: React.RefObject<number>;
  onStarted?: () => void;
  onEnded?: () => void;
}) {
  const [label, setLabel] = useState<string>("");
  const lastStartKickMsRef = useRef(0);
  const lastEndKickMsRef = useRef(0);
  const onStartedRef = useRef(onStarted);
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    onStartedRef.current = onStarted;
  }, [onStarted]);
  useEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);

  useEffect(() => {
    const tick = () => {
      if (contestStatus === "draft") {
        setLabel("Draft");
        return;
      }
      if (contestStatus === "ended" || contestStatus === "archived") {
        setLabel("Contest Ended");
        return;
      }
      const now = Date.now() + offsetMsRef.current;
      if (contestStatus === "running") {
        if (now < endsAtMs) {
          lastEndKickMsRef.current = 0;
          setLabel(`Remaining ${formatHubCountdown(endsAtMs - now)}`);
        } else {
          setLabel("Contest Ended");
          if (now - lastEndKickMsRef.current >= 1_500) {
            lastEndKickMsRef.current = now;
            onEndedRef.current?.();
          }
        }
        return;
      }
      // scheduled
      if (now < startsAtMs) {
        lastStartKickMsRef.current = 0;
        setLabel(`Starts in ${formatHubCountdown(startsAtMs - now)}`);
      } else if (now < endsAtMs) {
        setLabel(`Remaining ${formatHubCountdown(endsAtMs - now)}`);
        if (now - lastStartKickMsRef.current >= 1_500) {
          lastStartKickMsRef.current = now;
          onStartedRef.current?.();
        }
      } else {
        setLabel("Contest Ended");
        if (now - lastEndKickMsRef.current >= 1_500) {
          lastEndKickMsRef.current = now;
          onEndedRef.current?.();
        }
      }
    };
    const t = setTimeout(tick, 0);
    const id = setInterval(tick, 1_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, [contestStatus, startsAtMs, endsAtMs, offsetMsRef]);

  if (!label) return null;
  const isEndedLabel = label === "Contest Ended";
  const toneCls = isEndedLabel
    ? "border-rose-500/70 bg-rose-500/20 text-rose-800 dark:text-rose-200"
    : contestStatus === "running"
      ? "border-line bg-console text-phosphor"
      : contestStatus === "scheduled"
        ? "border-line bg-sky/20 text-ink"
        : "border-line bg-panel text-ink/75";
  return (
    <span className={`border-2 px-2.5 py-1 font-mono text-xs font-bold ${toneCls}`}>
      {isEndedLabel ? "🏁" : "⏱"} {label}
    </span>
  );
}

type HubSample = {
  name: string;
  input: string;
  output: string;
};

type HubProblem = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  judgingMode?: "auto" | "auto_manual" | "manual";
  sampleCount: number;
  samples?: HubSample[];
  hasStatementPdf: boolean;
  statementPdfUrl?: string;
  hasStatementText?: boolean;
  statementVersion?: number;
  solvedCount?: number | null;
  attemptedCount?: number | null;
};

type ScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
  category?: IcpcTeamCategory;
  isMe: boolean;
  solved: number;
  penalty: number;
  problems: Array<{
    letter: string;
    solved: boolean;
    attempts: number;
    pending: number;
    time: number | null;
    firstToSolve: boolean;
  }>;
};

type ClarRow = HubClarification;

const HUB_SOUND_KEY = "pxl-arena:icpc-sound";
const HUB_PROB_LAYOUT_KEY = "pxl-arena:icpc-prob-layout";
const HUB_PROB_SORT_KEY = "pxl-arena:icpc-prob-sort";

const BALLOON_STATUS_META: Record<
  ProblemBalloonStatus,
  { label: string; cls: string; title: string }
> = {
  unclaimed: {
    label: "🎈 Queued",
    cls: "border-amber-500/70 bg-amber-500/15 text-amber-900 dark:text-amber-200",
    title: "Your balloon is in the runner queue",
  },
  claimed: {
    label: "🎈 On the way",
    cls: "border-sky-500/70 bg-sky-500/15 text-sky-900 dark:text-sky-200",
    title: "A balloon runner has claimed your balloon and is heading to your desk",
  },
  delivered: {
    label: "🎈 Delivered",
    cls: "border-emerald-500/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
    title: "Balloon delivered to your desk",
  },
};

function ProblemActionButtons({
  problem,
  slug,
  canSubmit,
  liveStatus,
  upsolvingActive,
  idePolicy,
  isStaff,
  isActiveReader,
  compact,
  onOpenSubmit,
  onOpenReader,
}: {
  problem: HubProblem;
  slug: string;
  canSubmit: boolean;
  liveStatus: string;
  upsolvingActive: boolean;
  idePolicy: "strict_ide" | "open_ide";
  isStaff: boolean;
  isActiveReader: boolean;
  compact: boolean;
  onOpenSubmit: (problemId: string) => void;
  onOpenReader: (problem: HubProblem) => void;
}) {
  const baseBtn = compact
    ? "inline-flex items-center justify-center border-2 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wide whitespace-nowrap transition-colors"
    : "inline-flex items-center justify-center border-2 px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-wide whitespace-nowrap transition-colors";
  const primaryBtn = `${baseBtn} border-line bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110`;
  const ghostBtn = `${baseBtn} border-line/60 bg-surface text-ink hover:border-line hover:bg-panel`;
  const canOpenReader = Boolean(problem.hasStatementText || problem.sampleCount > 0);

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
      {canSubmit && (liveStatus === "running" || upsolvingActive) && (
        idePolicy === "open_ide" || upsolvingActive || isStaff ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSubmit(problem.id);
            }}
            className={primaryBtn}
          >
            SUBMIT
          </button>
        ) : (
          <a
            href={`/api/ide/launch?icpc=${encodeURIComponent(slug)}&problem=${encodeURIComponent(problem.letter)}`}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={primaryBtn}
          >
            {compact ? "IDE ↗" : "SUBMIT IN IDE ↗"}
          </a>
        )
      )}
      {canOpenReader && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenReader(problem);
          }}
          className={isActiveReader ? primaryBtn : ghostBtn}
        >
          {problem.hasStatementText ? "READ" : "SAMPLES"}
        </button>
      )}
      {problem.hasStatementPdf && (
        <a
          href={
            problem.statementPdfUrl ||
            `/api/icpc/${encodeURIComponent(slug)}/problems/${problem.id}/statement${typeof problem.statementVersion === "number" ? `?v=${problem.statementVersion}` : ""}`
          }
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className={ghostBtn}
        >
          PDF ↗
        </a>
      )}
    </div>
  );
}

function SolveCountBadge({
  problem,
  canSeeSolveCounts,
  isFrozenCounts,
  size = "md",
}: {
  problem: HubProblem;
  canSeeSolveCounts: boolean;
  isFrozenCounts: boolean;
  size?: "sm" | "md";
}) {
  if (!canSeeSolveCounts || typeof problem.solvedCount !== "number") return null;
  const countTitle = isFrozenCounts
    ? `${problem.solvedCount} team${problem.solvedCount === 1 ? "" : "s"} solved before scoreboard freeze (blind-hour solves hidden)`
    : `${problem.solvedCount} team${problem.solvedCount === 1 ? "" : "s"} solved${
        typeof problem.attemptedCount === "number" && problem.attemptedCount > 0
          ? ` · ${problem.attemptedCount} attempted`
          : ""
      }`;
  return (
    <span
      title={countTitle}
      className={`inline-flex items-center justify-center gap-1 border font-mono font-bold tabular-nums shrink-0 ${
        size === "sm" ? "px-1.5 py-0.5 text-[10px]" : "min-w-[4.5rem] px-2 py-1 text-xs"
      } ${
        isFrozenCounts
          ? "border-sky-500/60 bg-sky-500/15 text-sky-900 dark:text-sky-200"
          : "border-line/45 bg-surface text-ink/85"
      }`}
    >
      <span aria-hidden="true">👤</span>
      <span>×{problem.solvedCount}</span>
      {isFrozenCounts && <span aria-label="Frozen count">❄</span>}
    </span>
  );
}

export function ContestHubClient({
  slug,
  idePolicy,
  contestStatus,
  initialFrozen = false,
  initialAnnouncements = [],
  initialUpsolving = { active: false, codeforcesUrl: null, note: null },
  initialCodeArchive = { ownTeamCodeAvailable: false, publicAcceptedAvailable: false },
  initialStandingsPolicy = DEFAULT_STANDINGS_POLICY,
  isStaff = false,
  canSubmit,
  initialTeamId = null,
  blockPostAcSubmissions: initialBlockPostAc = false,
  contestantAccess = DEFAULT_ICPC_ROLE_POLICY.contestantAccess,
  contestantAlertsEnabled = true,
  pushPublicKey = null,
  isSignedInUser = false,
  initialProblemsetPdfUrl = null,
  problems: initialProblems,
}: {
  slug: string;
  idePolicy: "strict_ide" | "open_ide";
  contestStatus: string;
  initialFrozen?: boolean;
  initialAnnouncements?: IcpcAnnouncement[];
  initialUpsolving?: { active: boolean; codeforcesUrl: string | null; note: string | null };
  initialCodeArchive?: { ownTeamCodeAvailable: boolean; publicAcceptedAvailable: boolean };
  initialStandingsPolicy?: IcpcStandingsPolicy;
  isStaff?: boolean;
  canSubmit: boolean;
  initialTeamId?: string | null;
  blockPostAcSubmissions?: boolean;
  contestantAccess?: IcpcContestantAccess;
  contestantAlertsEnabled?: boolean;
  pushPublicKey?: string | null;
  isSignedInUser?: boolean;
  initialProblemsetPdfUrl?: string | null;
  problems: HubProblem[];
}) {
  const [myTeamId, setMyTeamId] = useState<string | null>(initialTeamId);
  const [liveStatus, setLiveStatus] = useState(contestStatus);
  const [liveFrozen, setLiveFrozen] = useState(initialFrozen);
  const [liveProblemsetPdfUrl, setLiveProblemsetPdfUrl] = useState<string | null>(
    initialProblemsetPdfUrl,
  );
  const [liveAnnouncements, setLiveAnnouncements] = useState<IcpcAnnouncement[]>(initialAnnouncements);
  const [liveUpsolving, setLiveUpsolving] = useState(initialUpsolving);
  const [liveCodeArchive, setLiveCodeArchive] = useState(initialCodeArchive);
  const [liveStandingsPolicy, setLiveStandingsPolicy] = useState<IcpcStandingsPolicy>(initialStandingsPolicy);
  const [scoreboardScope, setScoreboardScope] = useState<IcpcStandingsScope>(
    initialStandingsPolicy.hubDefaultScope,
  );
  const [liveAllowScoreboard, setLiveAllowScoreboard] = useState(contestantAccess.allowScoreboard);
  const [liveAllowClarifications, setLiveAllowClarifications] = useState(contestantAccess.allowClarifications);
  const [problems, setProblems] = useState<HubProblem[]>(initialProblems);
  const [tab, setTab] = useState<
    "problems" | "submissions" | "scoreboard" | "clarifications" | "submit" | "code" | "solutions"
  >("problems");
  const [visitedCodeTab, setVisitedCodeTab] = useState(false);
  const [visitedSolutionsTab, setVisitedSolutionsTab] = useState(false);
  const [probLayout, setProbLayout] = useState<ProblemLayoutMode>("vertical");
  const [probSort, setProbSort] = useState<ProblemSortMode>("letter");
  const [probFilter, setProbFilter] = useState<ProblemFilterMode>("all");
  const [probSearch, setProbSearch] = useState("");
  const [readerProb, setReaderProb] = useState<HubProblem | null>(null);
  const [readerData, setReaderData] = useState<IcpcProblemStatement | null>(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const readerSeqRef = useRef(0);
  const readerContainerRef = useRef<HTMLDivElement | null>(null);
  const [board, setBoard] = useState<{
    isFrozen: boolean;
    hasUnofficialTeams?: boolean;
    problems: Array<{ id: string; letter: string }>;
    rows: ScoreboardRow[];
  } | null>(null);
  const [clars, setClars] = useState<ClarRow[]>([]);
  const [clarText, setClarText] = useState("");
  const [clarProbId, setClarProbId] = useState("");
  const [clarStatus, setClarStatus] = useState<string | null>(null);
  const [clarSending, setClarSending] = useState(false);

  // Live submissions, synced contest clock & verdict/clarification alerts (SSR-safe defaults)
  const [submissions, setSubmissions] = useState<HubSubmission[]>([]);
  const [problemVerdicts, setProblemVerdicts] = useState<Record<string, "AC" | "PENDING" | "ATTEMPTED">>({});
  const [balloonStatuses, setBalloonStatuses] = useState<Record<string, ProblemBalloonStatus>>({});
  const [blockPostAc, setBlockPostAc] = useState(initialBlockPostAc);
  const [canViewSubDetails, setCanViewSubDetails] = useState(isStaff);
  const [confirmResubmit, setConfirmResubmit] = useState(false);
  const [clockBounds, setClockBounds] = useState<{ startsAtMs: number; endsAtMs: number } | null>(null);
  const clockOffsetRef = useRef(0);
  const [toasts, setToasts] = useState<HubToastEvent[]>([]);
  const [unreadClars, setUnreadClars] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const knownVerdictsRef = useRef<Map<string, string> | null>(null);
  const knownSolvedRef = useRef<Set<string>>(new Set());
  const seenClarIdsRef = useRef<Set<string> | null>(null);
  const clarsTabOpenRef = useRef(false);
  useEffect(() => {
    clarsTabOpenRef.current = tab === "clarifications";
  }, [tab]);
  const pollSeqRef = useRef(0);
  const kickStatePollRef = useRef<((delayMs?: number, force?: boolean) => void) | null>(null);
  const sseControlRef = useRef<SharedSseController | null>(null);
  const hasPendingRef = useRef(false);
  const contestEndedRef = useRef(contestStatus === "ended" || contestStatus === "archived");
  const confettiCleanupRef = useRef<(() => void) | null>(null);
  const visualFlashCleanupRef = useRef<(() => void) | null>(null);
  const titleFlashCleanupRef = useRef<(() => void) | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const balloonByLetterRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    balloonByLetterRef.current = new Map(problems.map((p) => [p.letter, p.balloonColor]));
  }, [problems]);

  const [isLgViewport, setIsLgViewport] = useState(true);
  const lanProbe = useCampusLanProbe(process.env.NEXT_PUBLIC_CAMPUS_LAN_URL);

  useEffect(() => {
    const timers = toastTimersRef.current;
    const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1024px)")
      : null;
    const onMqChange = (e: MediaQueryListEvent) => setIsLgViewport(e.matches);
    mq?.addEventListener("change", onMqChange);

    const t = setTimeout(() => {
      if (mq) setIsLgViewport(mq.matches);
      try {
        const pref = localStorage.getItem(HUB_SOUND_KEY) !== "0";
        soundEnabledRef.current = pref;
        setSoundEnabled(pref);
        setProbLayout(parseProblemLayout(localStorage.getItem(HUB_PROB_LAYOUT_KEY)));
        setProbSort(parseProblemSort(localStorage.getItem(HUB_PROB_SORT_KEY)));
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => {
      clearTimeout(t);
      mq?.removeEventListener("change", onMqChange);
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

  const setLayoutPreference = useCallback((next: ProblemLayoutMode) => {
    setProbLayout(next);
    try {
      localStorage.setItem(HUB_PROB_LAYOUT_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setSortPreference = useCallback((next: ProblemSortMode) => {
    setProbSort(next);
    try {
      localStorage.setItem(HUB_PROB_SORT_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const [readerScrollNonce, setReaderScrollNonce] = useState(0);

  useEffect(() => {
    if (readerScrollNonce === 0) return;
    const t = setTimeout(() => {
      readerContainerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
    return () => clearTimeout(t);
  }, [readerScrollNonce]);

  const closeProblemReader = useCallback(() => {
    readerSeqRef.current++;
    setReaderProb(null);
    setReaderData(null);
    setReaderError(null);
    setReaderLoading(false);
  }, []);

  const canUseLocalStatementCache = !isStaff && liveStatus !== "draft" && liveStatus !== "scheduled";

  const openProblemReader = useCallback(
    async (p: HubProblem, opts?: { scrollIntoView?: boolean }) => {
      const reqSeq = ++readerSeqRef.current;
      setReaderProb(p);
      setReaderError(null);
      if (opts?.scrollIntoView) {
        setReaderScrollNonce((n) => n + 1);
      }
      if (!p.hasStatementText) {
        setReaderData(null);
        setReaderLoading(false);
        return;
      }
      const stmtVersion = typeof p.statementVersion === "number" ? p.statementVersion : null;
      if (canUseLocalStatementCache && stmtVersion !== null) {
        const cached = readLocalStatement<IcpcProblemStatement>(slug, p.id, stmtVersion);
        if (cached) {
          setReaderData(cached);
          setReaderLoading(false);
          return;
        }
      }
      setReaderData(null);
      setReaderLoading(true);
      try {
        const versionQs = stmtVersion !== null ? `&v=${stmtVersion}` : "";
        const res = await fetch(
          `/api/icpc/${encodeURIComponent(slug)}/problems/${p.id}/statement?format=json${versionQs}`,
        );
        const data = (await res.json().catch(() => null)) as
          | { ok: true; statement: IcpcProblemStatement }
          | { ok: false; error?: string }
          | null;
        if (reqSeq !== readerSeqRef.current) return;
        if (res.ok && data?.ok) {
          if (canUseLocalStatementCache && stmtVersion !== null) {
            writeLocalStatement(slug, p.id, stmtVersion, data.statement);
          }
          setReaderData(data.statement);
        } else {
          setReaderError((data && !data.ok && data.error) || "Could not load statement.");
        }
      } catch {
        if (reqSeq !== readerSeqRef.current) return;
        setReaderError("Network error loading statement.");
      } finally {
        if (reqSeq === readerSeqRef.current) setReaderLoading(false);
      }
    },
    [slug, canUseLocalStatementCache],
  );

  const jumpToClarificationsForProblem = useCallback((problemId: string) => {
    setClarProbId(problemId);
    setUnreadClars(0);
    setTab("clarifications");
  }, []);

  const dismissToast = useCallback((id: string) => {
    const t = toastTimersRef.current.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((x) => x.id !== id));
  }, []);

  // Sync toast auto-dismiss timers cleanly to `toasts` state so evicted or dismissed
  // toasts never leak timers and unmount always clears pending timeouts.
  useEffect(() => {
    const activeIds = new Set(toasts.map((t) => t.id));
    for (const [id, tid] of toastTimersRef.current.entries()) {
      if (!activeIds.has(id)) {
        clearTimeout(tid);
        toastTimersRef.current.delete(id);
      }
    }
    for (const ev of toasts) {
      if (toastTimersRef.current.has(ev.id)) continue;
      const dur = hubToastDurationMs(ev);
      if (dur !== null) {
        const tid = setTimeout(() => {
          toastTimersRef.current.delete(ev.id);
          setToasts((prev) => prev.filter((t) => t.id !== ev.id));
        }, dur);
        toastTimersRef.current.set(ev.id, tid);
      }
    }
  }, [toasts]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const tid of timers.values()) clearTimeout(tid);
      timers.clear();
    };
  }, []);

  const pushAlertEvents = useCallback((events: HubToastEvent[]) => {
    if (events.length === 0) return;
    setToasts((prev) => mergeHubToasts(prev, events, 5).next);

    const primary = pickPrimaryHubAlert(events);
    if (primary) {
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = triggerHubVisualFlash(primary.kind, primary.balloonColor);

      titleFlashCleanupRef.current?.();
      titleFlashCleanupRef.current = flashHubDocumentTitle(formatHubAlertTabTitle(primary));

      if ((isStaff || contestantAlertsEnabled) && soundEnabledRef.current) {
        playHubChime(primary.kind, { isFirstAc: primary.isFirstAc });
      }
    }

    const firstAc = events.find((e) => e.isFirstAc);
    if (firstAc) {
      confettiCleanupRef.current?.();
      confettiCleanupRef.current = launchHubConfetti(firstAc.balloonColor);
    }

    for (const ev of events) {
      if (isStaff || contestantAlertsEnabled) {
        sendHubNotification(ev.title, ev.body, ev.id);
      }
    }
  }, [isStaff, contestantAlertsEnabled]);

  // Open-IDE quick submit state (supports file upload from offline compilers & paste)
  const [subProbId, setSubProbId] = useState(problems[0]?.id ?? "");
  const effectiveSubProbId = subProbId || problems[0]?.id || "";
  const [subLang, setSubLang] = useState<"cpp" | "java" | "python">("cpp");
  const [subMode, setSubMode] = useState<"upload" | "paste">("upload");
  const [sampleCopyState, setSampleCopyState] = useState<{ key: string; ok: boolean } | null>(null);
  const sampleCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (sampleCopyTimerRef.current !== null) clearTimeout(sampleCopyTimerRef.current);
  }, []);
  const [subCode, setSubCode] = useState("");
  const [subFileName, setSubFileName] = useState<string | null>(null);
  const [subFileSize, setSubFileSize] = useState<number | null>(null);
  const [subDragOver, setSubDragOver] = useState(false);
  const [subPreviewOpen, setSubPreviewOpen] = useState(false);
  const subFileInputRef = useRef<HTMLInputElement | null>(null);
  const [subBanner, setSubBanner] = useState<{
    ok: boolean;
    tone?: "pending" | "ac" | "wrong" | "error";
    text: string;
    submissionId?: string;
    problemLetter?: string;
    language?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [netState, setNetState] = useState<"online" | "reconnecting" | "offline">("online");
  const [lastSubmittedByProb, setLastSubmittedByProb] = useState<
    Record<string, { code: string; lang: IcpcSubmitLang }>
  >({});
  const [confirmPreSubmitKey, setConfirmPreSubmitKey] = useState<string | null>(null);
  const currentPreSubmitKey = `${effectiveSubProbId}\x00${subLang}\x00${subCode}`;
  const confirmPreSubmit = confirmPreSubmitKey !== null && confirmPreSubmitKey === currentPreSubmitKey;
  const preSubmitWarnings = useMemo(() => {
    if (!subCode.trim()) return [];
    const lastSub = effectiveSubProbId ? lastSubmittedByProb[effectiveSubProbId] : undefined;
    return checkIcpcSubmissionSanity({
      language: subLang,
      code: subCode,
      lastSubmittedCode: lastSub?.code ?? null,
      lastSubmittedLang: lastSub?.lang ?? null,
    }).filter((i) => i.severity === "warn");
  }, [effectiveSubProbId, lastSubmittedByProb, subLang, subCode]);
  const [scoreboardError, setScoreboardError] = useState<string | null>(null);
  const [clarError, setClarError] = useState<string | null>(null);
  const tabPollSeqRef = useRef(0);

  const hasPending = submissions.some((s) => isHubPendingVerdict(s.verdict));

  // Track browser online/offline transitions so campus Wi-Fi blips show a calm status pill
  // and immediately re-sync state on reconnect without wiping problems or verdicts.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const initTimer = setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setNetState("offline");
      }
    }, 0);
    const onOffline = () => setNetState("offline");
    const onOnline = () => {
      setNetState("reconnecting");
      kickStatePollRef.current?.(150, true);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      clearTimeout(initTimer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Background poll /state with ETag/304, adaptive 3s/11s cadence, and BroadcastChannel tab sync
  useEffect(() => {
    knownVerdictsRef.current = null;
    knownSolvedRef.current.clear();
    let cancelled = false;
    let authStopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let lastEtag: string | null = null;
    let lastSharedAt = 0;
    const stateSync = createTabSyncChannel<{ etag: string | null; at: number; serverNowMs?: number }>(
      `pxl:icpc:hub-state:${slug}`,
    );
    const unsubStateSync = stateSync.subscribe((msg) => {
      if (cancelled || !msg) return;
      if (msg.etag && msg.etag === lastEtag) {
        lastSharedAt = msg.at || Date.now();
        if (typeof msg.serverNowMs === "number") {
          clockOffsetRef.current = msg.serverNowMs - Date.now();
        }
        setNetState("online");
      }
    });

    const loadState = async (force = false) => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setNetState("offline");
        return;
      }
      if (!force && Date.now() - lastSharedAt < 3_000 && !hasPendingRef.current) return;
      const seq = ++pollSeqRef.current;
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/state`, {
          headers: lastEtag ? { "If-None-Match": lastEtag } : undefined,
        });
        if (cancelled || seq !== pollSeqRef.current) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          authStopped = true;
          return;
        }
        if (res.status === 304) {
          const nowHeader = Number(res.headers.get("x-server-now-ms"));
          if (Number.isFinite(nowHeader) && nowHeader > 0) {
            clockOffsetRef.current = nowHeader - Date.now();
          }
          setNetState("online");
          stateSync.publish({
            etag: lastEtag,
            at: Date.now(),
            serverNowMs: Number.isFinite(nowHeader) && nowHeader > 0 ? nowHeader : undefined,
          });
          return;
        }
        if (!res.ok) {
          setNetState("reconnecting");
          return;
        }
        const nextEtag = res.headers.get("etag");
        if (nextEtag) lastEtag = nextEtag;
        setNetState("online");
        const d = (await res.json()) as {
          ok?: boolean;
          degraded?: boolean;
          solveStatsDegraded?: boolean;
          serverNowMs?: number;
          contest?: {
            status?: string;
            isFrozen?: boolean;
            announcements?: IcpcAnnouncement[];
            startsAt?: string;
            endsAt?: string;
            blockPostAcSubmissions?: boolean;
            allowScoreboard?: boolean;
            allowClarifications?: boolean;
            upsolving?: {
              active?: boolean;
              codeforcesUrl?: string | null;
              note?: string | null;
            };
            codeArchive?: {
              ownTeamCodeAvailable?: boolean;
              publicAcceptedAvailable?: boolean;
            };
          };
          problems?: Array<{
            id: string;
            letter: string;
            title?: string;
            judgingMode?: "auto" | "auto_manual" | "manual";
            balloonColor?: string;
            balloonLabel?: string;
            timeLimitMs?: number;
            memoryLimitMb?: number;
            samples?: HubSample[];
            hasStatementPdf?: boolean;
            statementPdfUrl?: string;
            hasStatementText?: boolean;
            statementVersion?: number;
            solvedCount?: number | null;
            attemptedCount?: number | null;
          }>;
          actor?: {
            teamId?: string | null;
            canViewSubmissionDetails?: boolean;
          };
          problemVerdicts?: Record<string, string>;
          balloonStatuses?: Record<string, ProblemBalloonStatus>;
          submissions?: HubSubmission[];
        };
        if (cancelled || seq !== pollSeqRef.current || !d?.ok) return;
        const isDegraded = Boolean(d.degraded);
        const preserveSolveStats = isDegraded || Boolean(d.solveStatsDegraded);

        if (d.contest?.status) setLiveStatus(d.contest.status);
        if (typeof d.contest?.isFrozen === "boolean") setLiveFrozen(d.contest.isFrozen);
        const nextBookletUrl = (d.contest as { problemsetPdfUrl?: string | null } | undefined)?.problemsetPdfUrl;
        if (typeof nextBookletUrl === "string") {
          setLiveProblemsetPdfUrl(nextBookletUrl);
        } else if (
          nextBookletUrl === null ||
          d.contest?.status === "draft" ||
          d.contest?.status === "scheduled"
        ) {
          setLiveProblemsetPdfUrl(null);
        }
        if (typeof d.contest?.blockPostAcSubmissions === "boolean") setBlockPostAc(d.contest.blockPostAcSubmissions);
        if (typeof d.contest?.allowScoreboard === "boolean") setLiveAllowScoreboard(d.contest.allowScoreboard);
        if (typeof d.contest?.allowClarifications === "boolean") setLiveAllowClarifications(d.contest.allowClarifications);
        if (d.actor && "teamId" in d.actor) {
          setMyTeamId(typeof d.actor.teamId === "string" ? d.actor.teamId : null);
        }
        if (typeof d.actor?.canViewSubmissionDetails === "boolean") {
          setCanViewSubDetails(d.actor.canViewSubmissionDetails);
        }
        if (Array.isArray(d.contest?.announcements)) setLiveAnnouncements(d.contest.announcements);
        if (d.balloonStatuses && typeof d.balloonStatuses === "object") {
          setBalloonStatuses(d.balloonStatuses);
        }
        if (!isDegraded && d.problemVerdicts && Array.isArray(d.problems)) {
          setProblemVerdicts(d.problemVerdicts as Record<string, "AC" | "PENDING" | "ATTEMPTED">);
          const letterById = new Map(d.problems.map((p) => [p.id, p.letter]));
          for (const [pid, v] of Object.entries(d.problemVerdicts)) {
            if (v === "AC") {
              const letter = letterById.get(pid);
              if (letter) knownSolvedRef.current.add(letter);
            }
          }
        }
        if (Array.isArray(d.problems)) {
          setProblems((prev) => {
            const prevStatsById = preserveSolveStats
              ? new Map(prev.map((x) => [x.id, { solvedCount: x.solvedCount, attemptedCount: x.attemptedCount }]))
              : null;
            const prevVersionById = new Map(prev.map((x) => [x.id, x.statementVersion]));
            const nextProblems: HubProblem[] = d.problems!.map((p) => {
              const prevStats = prevStatsById?.get(p.id);
              const solvedCount = typeof p.solvedCount === "number" ? p.solvedCount : prevStats?.solvedCount;
              const attemptedCount = typeof p.attemptedCount === "number" ? p.attemptedCount : prevStats?.attemptedCount;
              const statementVersion =
                typeof p.statementVersion === "number" ? p.statementVersion : prevVersionById.get(p.id);
              return {
                id: p.id,
                letter: p.letter,
                title: p.title ?? `Problem ${p.letter}`,
                ...(p.judgingMode ? { judgingMode: p.judgingMode } : {}),
                balloonColor: p.balloonColor ?? "#3B82F6",
                balloonLabel: p.balloonLabel ?? "Blue",
                timeLimitMs: p.timeLimitMs ?? 2000,
                memoryLimitMb: p.memoryLimitMb ?? 256,
                sampleCount: Array.isArray(p.samples) ? p.samples.length : 0,
                samples: Array.isArray(p.samples) ? p.samples : [],
                hasStatementPdf: Boolean(p.hasStatementPdf),
                ...(typeof p.statementPdfUrl === "string" ? { statementPdfUrl: p.statementPdfUrl } : {}),
                hasStatementText: Boolean(p.hasStatementText),
                ...(typeof statementVersion === "number" ? { statementVersion } : {}),
                ...(typeof solvedCount === "number" ? { solvedCount } : {}),
                ...(typeof attemptedCount === "number" ? { attemptedCount } : {}),
              };
            });
            return prev.length === nextProblems.length &&
              prev.every(
                (x, i) =>
                  x.id === nextProblems[i].id &&
                  x.title === nextProblems[i].title &&
                  x.judgingMode === nextProblems[i].judgingMode &&
                  x.sampleCount === nextProblems[i].sampleCount &&
                  (x.samples?.length ?? 0) === (nextProblems[i].samples?.length ?? 0) &&
                  x.hasStatementPdf === nextProblems[i].hasStatementPdf &&
                  x.statementPdfUrl === nextProblems[i].statementPdfUrl &&
                  x.hasStatementText === nextProblems[i].hasStatementText &&
                  x.statementVersion === nextProblems[i].statementVersion &&
                  x.solvedCount === nextProblems[i].solvedCount &&
                  x.attemptedCount === nextProblems[i].attemptedCount,
              )
              ? prev
              : nextProblems;
          });
        }

        const nextSubs: HubSubmission[] = Array.isArray(d.submissions) ? d.submissions : [];
        if (!isDegraded) {
          if (knownVerdictsRef.current === null) {
            if (d.problemVerdicts && Array.isArray(d.problems)) {
              const letterById = new Map(d.problems.map((p) => [p.id, p.letter]));
              for (const [pid, v] of Object.entries(d.problemVerdicts)) {
                if (v === "AC") {
                  const letter = letterById.get(pid);
                  if (letter) knownSolvedRef.current.add(letter);
                }
              }
            }
            const seed = new Map<string, string>();
            for (const s of nextSubs) {
              seed.set(s.id, s.verdict);
              if (s.verdict.toUpperCase() === "AC") knownSolvedRef.current.add(s.problemLetter);
            }
            knownVerdictsRef.current = seed;
          } else if (nextSubs.length > 0) {
            const events = detectHubVerdictTransitions(
              knownVerdictsRef.current,
              knownSolvedRef.current,
              nextSubs,
              balloonByLetterRef.current,
            );
            for (const s of nextSubs) {
              knownVerdictsRef.current.set(s.id, s.verdict);
              if (s.verdict.toUpperCase() === "AC") knownSolvedRef.current.add(s.problemLetter);
            }
            if (d.problemVerdicts && Array.isArray(d.problems)) {
              const letterById = new Map(d.problems.map((p) => [p.id, p.letter]));
              for (const [pid, v] of Object.entries(d.problemVerdicts)) {
                if (v === "AC") {
                  const letter = letterById.get(pid);
                  if (letter) knownSolvedRef.current.add(letter);
                }
              }
            }
            pushAlertEvents(events);
          }

          setSubBanner((prev) => {
            if (!prev?.submissionId) return prev;
            const matched = nextSubs.find((s) => s.id === prev.submissionId);
            if (!matched) return prev;
            const v = matched.verdict.toUpperCase();
            const label = `Problem ${prev.problemLetter ?? matched.problemLetter} (${prev.language ?? matched.language.toUpperCase()})`;
            const rt = matched.maxRunTimeMs !== null ? ` · ${matched.maxRunTimeMs}ms` : "";
            if (v === "AWAITING_REVIEW") {
              const text = `${label} — auto-tests done, awaiting judge review…`;
              return prev.text === text && prev.tone === "pending" ? prev : { ...prev, ok: true, tone: "pending", text };
            }
            if (isHubPendingVerdict(v)) return prev;
            const isAc = v === "AC";
            return {
              ...prev,
              ok: isAc,
              tone: isAc ? "ac" : "wrong",
              text: isAc ? `${label} — ACCEPTED${rt}` : `${label} — ${v}${rt}`,
            };
          });

          hasPendingRef.current = nextSubs.some((s) => isHubPendingVerdict(s.verdict));
          setSubmissions(nextSubs);
        }

        contestEndedRef.current = d.contest?.status === "ended" || d.contest?.status === "archived";
        if (d.contest?.status) setLiveStatus(d.contest.status);
        if (d.contest?.upsolving) {
          setLiveUpsolving({
            active: Boolean(d.contest.upsolving.active),
            codeforcesUrl: d.contest.upsolving.codeforcesUrl ?? null,
            note: d.contest.upsolving.note ?? null,
          });
        }
        if (d.contest?.codeArchive) {
          const nextOwn = Boolean(d.contest.codeArchive.ownTeamCodeAvailable);
          const nextPub = Boolean(d.contest.codeArchive.publicAcceptedAvailable);
          setLiveCodeArchive((prev) =>
            prev.ownTeamCodeAvailable === nextOwn && prev.publicAcceptedAvailable === nextPub
              ? prev
              : { ownTeamCodeAvailable: nextOwn, publicAcceptedAvailable: nextPub },
          );
        }

        if (typeof d.serverNowMs === "number" && d.contest?.startsAt && d.contest?.endsAt) {
          clockOffsetRef.current = d.serverNowMs - Date.now();
          const sMs = Date.parse(d.contest.startsAt);
          const eMs = Date.parse(d.contest.endsAt);
          setClockBounds((prev) =>
            prev && prev.startsAtMs === sMs && prev.endsAtMs === eMs
              ? prev
              : { startsAtMs: sMs, endsAtMs: eMs },
          );
        }
        if (!isDegraded && nextEtag) {
          stateSync.publish({ etag: nextEtag, at: Date.now(), serverNowMs: d.serverNowMs });
        }
      } catch {
        if (!cancelled) {
          setNetState(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "reconnecting");
        }
      }
    };

    const seqRef = pollSeqRef;
    let loopGen = 0;
    const jitterDelay = (baseMs: number) =>
      baseMs <= 0 ? 0 : Math.round(baseMs * (0.85 + Math.random() * 0.3));
    const schedule = (delayMs: number, gen: number, force = false) => {
      if (cancelled || authStopped || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        await loadState(force);
        if (cancelled || authStopped || gen !== loopGen) return;
        // Post-end: keep calm 60s ETag polling so unfreeze, upsolving, code archive, and public solutions appear automatically.
        if (contestEndedRef.current && !hasPendingRef.current) {
          schedule(jitterDelay(document.hidden ? 120_000 : 60_000), gen, false);
          return;
        }
        // Adaptive cadence: fast 3s poll only while a verdict is PENDING; calm 11s poll when idle.
        const nextDelay = document.hidden
          ? (hasPendingRef.current ? 10_000 : 25_000)
          : (hasPendingRef.current ? 3_000 : 11_000);
        schedule(jitterDelay(nextDelay), gen, false);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled && !authStopped) {
        schedule(Math.round(Math.random() * 400), ++loopGen, false);
      }
    };

    kickStatePollRef.current = (delayMs = 1_500, force = true) => {
      if (!cancelled && !authStopped) {
        schedule(delayMs, ++loopGen, force);
      }
    };

    schedule(0, ++loopGen, true);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      kickStatePollRef.current = null;
      loopGen++;
      seqRef.current++;
      unsubStateSync();
      stateSync.close();
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [slug, pushAlertEvents]);

  // Background poll /clarifications with ETag/304 so teams never miss judge broadcasts or replies
  useEffect(() => {
    if (!isStaff && !liveAllowClarifications) return;
    seenClarIdsRef.current = null;
    let cancelled = false;
    let authStopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    let lastClarEtag: string | null = null;
    const resetUnread = setTimeout(() => setUnreadClars(0), 0);

    const loadClars = async () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/clarifications`, {
          headers: lastClarEtag ? { "If-None-Match": lastClarEtag } : undefined,
        });
        if (cancelled) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          authStopped = true;
          return;
        }
        if (res.status === 304) {
          if (clarsTabOpenRef.current) setClarError(null);
          return;
        }
        if (!res.ok) {
          if (clarsTabOpenRef.current) setClarError("Could not refresh clarifications. Retrying…");
          return;
        }
        const nextEtag = res.headers.get("etag");
        if (nextEtag) lastClarEtag = nextEtag;
        const d = (await res.json()) as {
          ok?: boolean;
          degraded?: boolean;
          clarifications?: HubClarification[];
        };
        if (cancelled || !d?.ok) return;
        if (d.degraded) {
          if (clarsTabOpenRef.current) setClarError("Judge backend temporarily busy — retrying…");
          return;
        }
        const rows: HubClarification[] = Array.isArray(d.clarifications) ? d.clarifications : [];
        setClars(rows);
        if (clarsTabOpenRef.current) setClarError(null);

        if (seenClarIdsRef.current === null) {
          seenClarIdsRef.current = new Set(rows.map((r) => r.id));
        } else {
          const newEvents = detectHubJudgeClarifications(seenClarIdsRef.current, rows);
          for (const r of rows) seenClarIdsRef.current.add(r.id);
          if (newEvents.length > 0) {
            pushAlertEvents(newEvents);
            if (!clarsTabOpenRef.current) {
              setUnreadClars((n) => n + newEvents.length);
            }
          }
        }
      } catch {
        if (!cancelled && clarsTabOpenRef.current) {
          setClarError("Could not refresh clarifications. Retrying…");
        }
      }
    };

    const schedule = (delayMs: number) => {
      if (cancelled || authStopped) return;
      timerId = setTimeout(async () => {
        await loadClars();
        if (cancelled || authStopped) return;
        if (contestEndedRef.current) {
          schedule(Math.round((document.hidden ? 120_000 : 60_000) * (0.85 + Math.random() * 0.3)));
          return;
        }
        const baseDelay = document.hidden ? 30_000 : clarsTabOpenRef.current ? 10_000 : 20_000;
        schedule(Math.round(baseDelay * (0.85 + Math.random() * 0.3)));
      }, delayMs);
    };

    schedule(1_500 + Math.round(Math.random() * 1_500));
    return () => {
      cancelled = true;
      clearTimeout(resetUnread);
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [slug, pushAlertEvents, isStaff, liveAllowClarifications]);

  useEffect(() => {
    if (tab !== "scoreboard" || (!isStaff && !liveAllowScoreboard)) return;
    let cancelled = false;
    let lastSbEtag: string | null = null;
    const sbCacheKey = `pxl:icpc:hub-sb:${slug}:${isStaff ? "staff" : "pub"}:${scoreboardScope}`;

    const load = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const seq = ++tabPollSeqRef.current;
      void fetch(`/api/icpc/${encodeURIComponent(slug)}/scoreboard?scope=${encodeURIComponent(scoreboardScope)}`, {
        headers: lastSbEtag ? { "If-None-Match": lastSbEtag } : undefined,
      })
        .then(async (r) => {
          if (r.status === 304) return { notModified: true as const, nextEtag: r.headers.get("etag") };
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const nextEtag = r.headers.get("etag");
          const d = await r.json();
          return { notModified: false as const, nextEtag, d };
        })
        .then((result) => {
          if (cancelled || seq !== tabPollSeqRef.current) return;
          if (result.nextEtag) lastSbEtag = result.nextEtag;
          if (result.notModified) {
            setScoreboardError(null);
            return;
          }
          const d = result.d;
          if (d?.ok) {
            if (d.standingsPolicy) {
              setLiveStandingsPolicy(d.standingsPolicy);
              if (!isStaff && !d.standingsPolicy.hubAllowToggle && d.scope) {
                setScoreboardScope(d.scope);
              }
            }
            if (d.degraded) {
              setScoreboardError("Judge backend temporarily busy — showing last standings…");
            } else {
              setBoard(d);
              const resolvedScope = d.scope ?? scoreboardScope;
              const resolvedCacheKey = `pxl:icpc:hub-sb:${slug}:${isStaff ? "staff" : "pub"}:${resolvedScope}`;
              writeSessionSnapshot(resolvedCacheKey, d);
              setScoreboardError(null);
            }
          }
        })
        .catch(() => {
          if (!cancelled && seq === tabPollSeqRef.current) {
            setScoreboardError("Could not refresh live scoreboard. Retrying…");
          }
        });
    };
    const t = setTimeout(() => {
      const cachedBoard = readSessionSnapshot<NonNullable<typeof board>>(sbCacheKey, 60_000);
      if (cachedBoard && !cancelled) {
        setBoard(cachedBoard);
      }
      load();
    }, 0);
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, 10_000 + Math.round(Math.random() * 2_000));
    const onVisibilityChange = () => {
      if (!document.hidden && !cancelled) load();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      clearTimeout(t);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [tab, slug, isStaff, liveAllowScoreboard, scoreboardScope]);

  async function handleAskClar() {
    if (!clarText.trim() || clarSending) return;
    setClarSending(true);
    setClarStatus("Sending…");
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/clarifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clarText.trim(), problemId: clarProbId || null }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: "Failed." }))) as {
        ok: boolean;
        error?: string;
      };
      if (data.ok) {
        setClarText("");
        setClarStatus("Sent to judges.");
        const r2 = await fetch(`/api/icpc/${encodeURIComponent(slug)}/clarifications`);
        if (r2.ok) {
          const d2 = await r2.json();
          if (d2?.ok) setClars(d2.clarifications ?? []);
        }
      } else {
        setClarStatus(data.error ?? "Failed to send.");
      }
    } catch {
      setClarStatus("Network error.");
    } finally {
      setClarSending(false);
    }
  }

  async function handleLoadSubmissionFile(picked: File) {
    setSubBanner(null);
    const MAX_BYTES = 128_000;
    if (picked.size > MAX_BYTES) {
      setSubBanner({
        ok: false,
        tone: "error",
        text: `File "${picked.name}" is too large (${Math.ceil(picked.size / 1024)} KB). Maximum size is 125 KB.`,
      });
      return;
    }
    const ext = picked.name.split(".").pop()?.toLowerCase() ?? "";
    const detectedLang: "cpp" | "java" | "python" | null =
      ext === "cpp" || ext === "cc" || ext === "cxx" || ext === "c" || ext === "hpp" || ext === "h"
        ? "cpp"
        : ext === "java"
          ? "java"
          : ext === "py" || ext === "py3"
            ? "python"
            : null;
    if (!detectedLang) {
      setSubBanner({
        ok: false,
        tone: "error",
        text: `Unsupported file type ".${ext || "unknown"}". Please upload a .cpp, .cc, .java, or .py source file.`,
      });
      return;
    }

    try {
      const text = await picked.text();
      if (!text.trim()) {
        setSubBanner({ ok: false, tone: "error", text: `File "${picked.name}" is empty.` });
        return;
      }
      if (text.length > MAX_BYTES) {
        setSubBanner({ ok: false, tone: "error", text: `File "${picked.name}" exceeds the 128,000-character limit.` });
        return;
      }

      setSubCode(text);
      setSubFileName(picked.name);
      setSubFileSize(picked.size);
      setSubLang(detectedLang);
      setSubPreviewOpen(false);

      // Convenience: if the base filename matches a problem letter (e.g. "A.cpp", "problem_L.py"), pre-select it.
      const base = picked.name.replace(/\.[^.]+$/, "").trim();
      const letterMatch = base.match(/^(?:prob(?:lem)?[_-\s]*)?([A-Za-z])$/i);
      if (letterMatch) {
        const wanted = letterMatch[1].toUpperCase();
        const found = problems.find((p) => p.letter.toUpperCase() === wanted);
        if (found) setSubProbId(found.id);
      }
    } catch {
      setSubBanner({ ok: false, tone: "error", text: `Could not read "${picked.name}". Please try again.` });
    }
  }

  function clearSubmissionFile() {
    setSubCode("");
    setSubFileName(null);
    setSubFileSize(null);
    setSubPreviewOpen(false);
    if (subFileInputRef.current) subFileInputRef.current.value = "";
  }

  const [queuedOutbox, setQueuedOutbox] = useState<OfflineQueuedSubmission[]>([]);

  // Auto-flush offline-queued submissions when connectivity returns (guarded by cross-tab lock),
  // and keep queuedOutbox synced across tabs via storage events.
  useEffect(() => {
    let cancelled = false;
    const scopeId = myTeamId;
    const syncLocalOutbox = () => {
      if (!cancelled) setQueuedOutbox(readSubmissionOutbox(slug, scopeId));
    };
    const initTimer = window.setTimeout(syncLocalOutbox, 0);

    const flushOutbox = async () => {
      if (cancelled || !canSubmit || readSubmissionOutbox(slug, scopeId).length === 0) return;
      await withCrossTabLock(`outbox:${slug}:${scopeId ?? "anon"}`, 20_000, async () => {
        const queued = readSubmissionOutbox(slug, scopeId);
        if (queued.length === 0 || cancelled) return;
        for (const item of queued) {
          if (cancelled) break;
          try {
            const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/submit`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                problemId: item.problemId,
                language: item.language,
                code: item.code,
                ...(item.filename ? { filename: item.filename } : {}),
                ...(item.allowDuplicate ? { allowDuplicate: true } : {}),
                clientDedupKey: item.clientDedupKey,
              }),
            });
            // Server cooldown, auth expiry, timeout, or gateway/5xx outage: stop flushing and retry later.
            if (res.status === 401 || res.status === 408 || res.status === 429 || res.status >= 500) {
              break;
            }
            const data = (await res.json().catch(() => ({ ok: false, error: `Server returned ${res.status}.` }))) as {
              ok?: boolean;
              error?: string;
              submission?: { id: string; problemLetter: string };
            };
            if (data.ok) {
              const remaining = removeSubmissionOutboxItem(slug, item.clientDedupKey, scopeId);
              if (cancelled) break;
              setQueuedOutbox(remaining);
              setLastSubmittedByProb((prev) => ({
                ...prev,
                [item.problemId]: { code: item.code, lang: item.language },
              }));
              if (knownVerdictsRef.current && data.submission?.id) {
                knownVerdictsRef.current.set(data.submission.id, "PENDING");
              }
              hasPendingRef.current = true;
              setSubBanner({
                ok: true,
                tone: "pending",
                submissionId: data.submission?.id,
                problemLetter: data.submission?.problemLetter ?? item.problemLetter,
                language: item.language.toUpperCase(),
                text: `Reconnected! Submitted queued Problem ${item.problemLetter} (${item.language.toUpperCase()}) — judging…`,
              });
              sseControlRef.current?.reconnectNow();
              kickStatePollRef.current?.(800, true);
            } else if (res.status >= 400 && res.status < 500) {
              const remaining = removeSubmissionOutboxItem(slug, item.clientDedupKey, scopeId);
              if (cancelled) break;
              setQueuedOutbox(remaining);
              setSubBanner({
                ok: false,
                tone: "error",
                text: `Queued Problem ${item.problemLetter} rejected: ${data.error ?? `HTTP ${res.status}`}`,
              });
            }
          } catch {
            // Still offline — keep remaining items in outbox for the next reconnect.
            break;
          }
        }
      });
    };

    void flushOutbox();
    const onOnline = () => {
      void flushOutbox();
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === outboxStorageKey(slug, scopeId)) syncLocalOutbox();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", onStorage);
    const retryTimer = window.setInterval(() => {
      if (typeof navigator === "undefined" || navigator.onLine) {
        void flushOutbox();
      }
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", onStorage);
      window.clearInterval(retryTimer);
    };
  }, [slug, canSubmit, myTeamId]);

  useEffect(() => {
    if (!canSubmit) return;
    const unsub = subscribeSharedSse<{
      type?: string;
      submissionId?: string;
      problemLetter?: string;
      stage?: string | null;
      progressBucket?: 0 | 25 | 50 | 75 | 100;
      verdict?: string;
    }>({
      channelName: `pxl:icpc:sse:${slug}`,
      url: `/api/icpc/${encodeURIComponent(slug)}/stream`,
      eventNames: ["submission_progress", "submission_verdict", "clarification", "contest_update"],
      shouldPauseWhenHidden: () => !hasPendingRef.current,
      onControl: (ctrl) => {
        sseControlRef.current = ctrl;
      },
      onEvent: (eventName, payload) => {
        if (eventName === "submission_verdict") {
          // Keep team-scoped verdict refreshes instant.
          kickStatePollRef.current?.(150, true);
        } else if (
          eventName === "clarification" ||
          eventName === "contest_update" ||
          eventName === "resync"
        ) {
          // Spread broadcast refreshes across 200-3700ms so 300 teams never stampede /state simultaneously.
          kickStatePollRef.current?.(200 + Math.floor(Math.random() * 3_500), true);
        } else if (eventName === "submission_progress" && payload?.submissionId) {
          const stage = payload.stage ?? "judging";
          const bucket = payload.progressBucket;
          const statusLabel =
            stage === "compiling"
              ? "compiling…"
              : stage === "verifying"
                ? "verifying…"
                : typeof bucket === "number"
                  ? `judging ${bucket}%…`
                  : "judging…";
          setSubBanner((prev) => {
            if (!prev || prev.tone !== "pending" || prev.submissionId !== payload.submissionId) {
              return prev;
            }
            const prefix = prev.problemLetter
              ? `Submitted Problem ${prev.problemLetter}${prev.language ? ` (${prev.language})` : ""}`
              : "Submission";
            return { ...prev, text: `${prefix} — ${statusLabel}` };
          });
        }
      },
    });
    return () => {
      sseControlRef.current = null;
      unsub();
    };
  }, [slug, canSubmit]);

  function handleRestoreQueued(item: OfflineQueuedSubmission) {
    setSubProbId(item.problemId);
    setSubLang(item.language);
    setSubCode(item.code);
    setSubFileName(item.filename ?? null);
    setQueuedOutbox(removeSubmissionOutboxItem(slug, item.clientDedupKey, myTeamId));
    setSubBanner({
      ok: true,
      tone: "pending",
      text: `Restored queued Problem ${item.problemLetter} back into the editor.`,
    });
  }

  function handleCancelQueued(item: OfflineQueuedSubmission) {
    setQueuedOutbox(removeSubmissionOutboxItem(slug, item.clientDedupKey, myTeamId));
    setSubBanner({
      ok: true,
      tone: "pending",
      text: `Canceled queued offline submission for Problem ${item.problemLetter}.`,
    });
  }

  async function handleOpenIdeSubmit(opts?: { allowDuplicate?: boolean }) {
    if (!effectiveSubProbId || !subCode.trim() || submitting) return;
    const submittedCode = subCode;
    const submittedLang = subLang;
    const submittedProbId = effectiveSubProbId;
    const probLetterFallback = problems.find((p) => p.id === submittedProbId)?.letter ?? "?";
    const clientDedupKey = generateClientDedupKey();
    setSubmitting(true);
    setConfirmPreSubmitKey(null);
    setSubBanner(null);

    const queueOffline = (reasonText: string) => {
      const saved = enqueueSubmissionOutbox(
        {
          clientDedupKey,
          slug,
          problemId: submittedProbId,
          problemLetter: probLetterFallback,
          language: submittedLang,
          code: submittedCode,
          filename: subFileName ?? undefined,
          allowDuplicate: opts?.allowDuplicate,
          queuedAtMs: Date.now(),
        },
        myTeamId,
      );
      if (saved.ok) {
        setQueuedOutbox(saved.items);
        clearSubmissionFile();
        setSubBanner({
          ok: true,
          tone: "pending",
          problemLetter: probLetterFallback,
          language: submittedLang.toUpperCase(),
          text: `${reasonText} Problem ${probLetterFallback} queued locally and will auto-submit on reconnect.`,
        });
      } else {
        setSubBanner({
          ok: false,
          tone: "error",
          text: `${reasonText} Could not save to browser storage — keep this tab open and click Submit again once connected.`,
        });
      }
    };

    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          problemId: submittedProbId,
          language: submittedLang,
          code: submittedCode,
          ...(subFileName ? { filename: subFileName } : {}),
          ...(opts?.allowDuplicate ? { allowDuplicate: true } : {}),
          clientDedupKey,
        }),
      });
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        queueOffline("Server switching over —");
        return;
      }
      const data = (await res.json().catch(() => ({ ok: false, error: "Invalid response." }))) as {
        ok: boolean;
        error?: string;
        submission?: { id: string; problemLetter: string; language: string };
      };
      if (data.ok) {
        setLastSubmittedByProb((prev) => ({
          ...prev,
          [submittedProbId]: { code: submittedCode, lang: submittedLang },
        }));
        clearSubmissionFile();
        const probLetter = data.submission?.problemLetter ?? probLetterFallback;
        if (knownVerdictsRef.current && data.submission?.id) {
          knownVerdictsRef.current.set(data.submission.id, "PENDING");
        }
        hasPendingRef.current = true;
        setSubBanner({
          ok: true,
          tone: "pending",
          submissionId: data.submission?.id,
          problemLetter: probLetter,
          language: submittedLang.toUpperCase(),
          text: `Submitted Problem ${probLetter} (${submittedLang.toUpperCase()}) — judging…`,
        });
        sseControlRef.current?.reconnectNow();
        kickStatePollRef.current?.(1_500, true);
      } else {
        setSubBanner({ ok: false, tone: "error", text: data.error ?? "Submission failed." });
      }
    } catch {
      queueOffline("Offline —");
    } finally {
      setSubmitting(false);
    }
  }

  const clarThreads = useMemo(() => groupTeamClarifications(clars), [clars]);
  const canSeeSolveCounts = isStaff || liveAllowScoreboard;
  const canUseClarifications = isStaff || liveAllowClarifications;
  const hasAnySolveStats = useMemo(
    () => canSeeSolveCounts && problems.some((p) => typeof p.solvedCount === "number"),
    [canSeeSolveCounts, problems],
  );
  const isFrozenCounts = liveFrozen && !isStaff;
  const canShowSubmitTab =
    canSubmit &&
    (liveStatus === "running" || liveUpsolving.active) &&
    (idePolicy === "open_ide" || liveUpsolving.active || isStaff);
  const canShowCodeTab = canSubmit && liveCodeArchive.ownTeamCodeAvailable;
  const canShowSolutionsTab =
    liveCodeArchive.publicAcceptedAvailable ||
    (isStaff && (liveStatus === "ended" || liveStatus === "archived"));
  const effectiveTab =
    tab === "scoreboard" && !canSeeSolveCounts
      ? "problems"
      : tab === "clarifications" && !canUseClarifications
        ? "problems"
        : tab === "submit" && !canShowSubmitTab
          ? "problems"
          : tab === "code" && !canShowCodeTab
            ? "problems"
            : tab === "solutions" && !canShowSolutionsTab
              ? "problems"
              : tab;
  const effectiveLayout: ProblemLayoutMode =
    probLayout === "split" && !isLgViewport ? "vertical" : probLayout;
  const activeProbSort = useMemo(
    () => effectiveProblemSort(probSort, hasAnySolveStats),
    [probSort, hasAnySolveStats],
  );
  const clarBroadcastCounts = useMemo(
    () => (canUseClarifications ? countProblemClarBroadcasts(clars) : {}),
    [canUseClarifications, clars],
  );
  const problemCounts = useMemo(() => {
    let solved = 0;
    let attempted = 0;
    for (const p of problems) {
      const v = problemVerdicts[p.id];
      if (v === "AC") solved += 1;
      else if (v === "ATTEMPTED" || v === "PENDING") attempted += 1;
    }
    return {
      total: problems.length,
      solved,
      attempted,
      unsolved: problems.length - solved,
    };
  }, [problems, problemVerdicts]);
  const effectiveFilter: ProblemFilterMode =
    (probFilter === "attempted" && problemCounts.attempted === 0) ||
    (probFilter === "solved" && problemCounts.solved === 0)
      ? "all"
      : probFilter;
  const visibleProblems = useMemo(
    () =>
      filterAndSortHubProblems(problems, {
        verdicts: problemVerdicts,
        filter: effectiveFilter,
        sort: activeProbSort,
        allowSolveCounts: hasAnySolveStats,
        query: probSearch,
      }),
    [problems, problemVerdicts, effectiveFilter, activeProbSort, hasAnySolveStats, probSearch],
  );
  const activeReaderProb = useMemo(
    () => (readerProb ? problems.find((p) => p.id === readerProb.id) ?? readerProb : null),
    [readerProb, problems],
  );
  const readerBroadcasts = useMemo(() => {
    if (!canUseClarifications || !activeReaderProb) return [];
    const target = activeReaderProb.letter.toUpperCase();
    return clars.filter(
      (c) => c.fromJudge && c.isBroadcast && c.problemLetter?.toUpperCase() === target,
    );
  }, [canUseClarifications, activeReaderProb, clars]);
  const liveContestStarted = liveStatus === "running" || liveStatus === "ended" || liveStatus === "archived";
  const liveStatementsOpen = isStaff || liveContestStarted;

  // Auto-open the first visible problem when Split View is active (including after reload from localStorage).
  const firstSplitProblem =
    liveStatementsOpen && effectiveTab === "problems" && effectiveLayout === "split" && !activeReaderProb
      ? (visibleProblems[0] ?? null)
      : null;
  useEffect(() => {
    if (!firstSplitProblem) return;
    const t = setTimeout(() => {
      void openProblemReader(firstSplitProblem);
    }, 0);
    return () => clearTimeout(t);
  }, [firstSplitProblem, openProblemReader]);

  if (!liveStatementsOpen) {
    return (
      <div className="space-y-4">
        {liveAnnouncements.length > 0 && (
          <div className="space-y-2">
            {liveAnnouncements.map((a) => (
              <div
                key={a.id}
                className={`border-2 px-4 py-2.5 font-term text-base ${
                  a.severity === "urgent"
                    ? "border-signal bg-signal/10 text-signal"
                    : a.severity === "warning"
                      ? "border-amber bg-amber/15 text-ink"
                      : "border-acm bg-acm/10 text-ink"
                }`}
              >
                <span className="mr-2 font-mono text-xs font-bold uppercase">
                  {a.severity === "urgent" ? "🚨 URGENT" : a.severity === "warning" ? "⚠ NOTICE" : "📢 ANNOUNCEMENT"}
                </span>
                <span>{a.text}</span>
              </div>
            ))}
          </div>
        )}
        <div className="border-2 border-line bg-panel p-8 text-center space-y-3">
          <div className="flex justify-center">
            {clockBounds ? (
              <ContestCountdown
                contestStatus={liveStatus}
                startsAtMs={clockBounds.startsAtMs}
                endsAtMs={clockBounds.endsAtMs}
                offsetMsRef={clockOffsetRef}
                onStarted={() => kickStatePollRef.current?.(Math.round(Math.random() * 4_000))}
                onEnded={() => {
                  setLiveStatus("ended");
                  kickStatePollRef.current?.(Math.round(Math.random() * 4_000));
                }}
              />
            ) : (
              <span className="border-2 border-line bg-surface px-2.5 py-1 font-mono text-xs font-bold text-ink/70">
                ⏱ Syncing contest clock…
              </span>
            )}
          </div>
          <p className="font-pixel text-sm text-title">CONTEST HAS NOT STARTED YET</p>
          <p className="font-term text-base text-ink/70">
            Problem statements and sample test cases will unlock automatically here the moment the contest begins — no refresh needed.
          </p>
        </div>
      </div>
    );
  }

  const activeReaderBalloonStatus =
    activeReaderProb && problemVerdicts[activeReaderProb.id] === "AC"
      ? balloonStatuses[activeReaderProb.id]
      : undefined;

  const readerPanel = activeReaderProb ? (
    <div
      ref={readerContainerRef}
      className="border-2 border-line bg-panel p-5 sm:p-6 space-y-4 shadow-pixel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/30 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-line font-pixel text-xs text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]"
            style={{ backgroundColor: activeReaderProb.balloonColor }}
          >
            {activeReaderProb.letter}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-pixel text-sm text-title truncate">{activeReaderProb.title}</h3>
              <SolveCountBadge
                problem={activeReaderProb}
                canSeeSolveCounts={canSeeSolveCounts}
                isFrozenCounts={isFrozenCounts}
                size="sm"
              />
              {(activeReaderProb.judgingMode === "auto_manual" || activeReaderProb.judgingMode === "manual") && (
                <span
                  title={
                    activeReaderProb.judgingMode === "manual"
                      ? "Manual Only: judges review submissions directly and publish the final verdict"
                      : "Manual Judge Review: judges inspect submissions and publish the final verdict"
                  }
                  className="border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200"
                >
                  {activeReaderProb.judgingMode === "manual" ? "MANUAL ONLY" : "MANUAL REVIEW"}
                </span>
              )}
              {activeReaderBalloonStatus && (
                <span
                  title={BALLOON_STATUS_META[activeReaderBalloonStatus].title}
                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${BALLOON_STATUS_META[activeReaderBalloonStatus].cls}`}
                >
                  {BALLOON_STATUS_META[activeReaderBalloonStatus].label}
                </span>
              )}
            </div>
            <p className="font-mono text-xs text-ink/70">
              Time: {(activeReaderProb.timeLimitMs / 1000).toFixed(2)}s · Memory: {activeReaderProb.memoryLimitMb} MB · Balloon: {activeReaderProb.balloonLabel}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canSubmit && (liveStatus === "running" || liveUpsolving.active) && (
            idePolicy === "open_ide" || liveUpsolving.active || isStaff ? (
              <button
                type="button"
                onClick={() => {
                  setSubProbId(activeReaderProb.id);
                  setConfirmResubmit(false);
                  setTab("submit");
                }}
                className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
              >
                SUBMIT
              </button>
            ) : (
              <a
                href={`/api/ide/launch?icpc=${encodeURIComponent(slug)}&problem=${encodeURIComponent(activeReaderProb.letter)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
              >
                SUBMIT IN IDE ↗
              </a>
            )
          )}
          {canUseClarifications && canSubmit && liveStatus === "running" && (
            <button
              type="button"
              onClick={() => jumpToClarificationsForProblem(activeReaderProb.id)}
              className="inline-flex items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line hover:bg-panel"
              title={`Ask judges a question about Problem ${activeReaderProb.letter}`}
            >
              ❓ ASK CLAR
            </button>
          )}
          {activeReaderProb.hasStatementPdf && (
            <a
              href={
                activeReaderProb.statementPdfUrl ||
                `/api/icpc/${encodeURIComponent(slug)}/problems/${activeReaderProb.id}/statement${typeof activeReaderProb.statementVersion === "number" ? `?v=${activeReaderProb.statementVersion}` : ""}`
              }
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line hover:bg-panel"
            >
              OPEN PDF ↗
            </a>
          )}
          {effectiveLayout !== "split" && (
            <button
              type="button"
              onClick={closeProblemReader}
              className="inline-flex items-center border-2 border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line hover:bg-panel"
            >
              CLOSE ✕
            </button>
          )}
        </div>
      </div>

      {/* Problem-specific Judge Broadcast Clarifications */}
      {readerBroadcasts.length > 0 && (
        <div className="space-y-1.5 border-2 border-amber bg-amber/10 p-3">
          <p className="font-mono text-[11px] font-bold uppercase text-title">
            📢 Judge Clarifications for Problem {activeReaderProb.letter}
          </p>
          {readerBroadcasts.map((c) => (
            <p key={c.id} className="font-term text-sm text-ink whitespace-pre-wrap">
              <span className="mr-1.5 font-mono text-[11px] text-ink/60">[{c.contestTime}]</span>
              {c.text}
            </p>
          ))}
        </div>
      )}

      {readerLoading ? (
        <p className="font-mono text-xs text-ink/70">Loading problem statement…</p>
      ) : readerError ? (
        <p className="font-mono text-xs text-signal">{readerError}</p>
      ) : !activeReaderProb.hasStatementText ? (
        <div className="border-2 border-dashed border-line/50 bg-surface p-4 font-term text-base text-ink/80 space-y-2">
          <p>
            {activeReaderProb.hasStatementPdf
              ? "This problem uses a PDF statement only."
              : "No statement has been uploaded for this problem yet."}
          </p>
          {activeReaderProb.hasStatementPdf && (
            <a
              href={
                activeReaderProb.statementPdfUrl ||
                `/api/icpc/${encodeURIComponent(slug)}/problems/${activeReaderProb.id}/statement${typeof activeReaderProb.statementVersion === "number" ? `?v=${activeReaderProb.statementVersion}` : ""}`
              }
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
            >
              OPEN STATEMENT PDF ↗
            </a>
          )}
        </div>
      ) : readerData ? (
        readerData.format === "html" && readerData.html ? (
          <div
            className="space-y-3 font-sans text-sm leading-relaxed"
            dangerouslySetInnerHTML={{ __html: readerData.html }}
          />
        ) : (
          <div className="space-y-4 font-sans text-sm leading-relaxed">
            {readerData.legend && (
              <div
                className="space-y-2"
                dangerouslySetInnerHTML={{
                  __html: renderStatementLatexToHtml(readerData.legend, readerData.images),
                }}
              />
            )}
            {readerData.input && (
              <div className="space-y-1">
                <h4 className="font-pixel text-xs text-title uppercase">Input</h4>
                <div
                  className="space-y-2"
                  dangerouslySetInnerHTML={{
                    __html: renderStatementLatexToHtml(readerData.input, readerData.images),
                  }}
                />
              </div>
            )}
            {readerData.output && (
              <div className="space-y-1">
                <h4 className="font-pixel text-xs text-title uppercase">Output</h4>
                <div
                  className="space-y-2"
                  dangerouslySetInnerHTML={{
                    __html: renderStatementLatexToHtml(readerData.output, readerData.images),
                  }}
                />
              </div>
            )}
            {readerData.interaction && (
              <div className="space-y-1">
                <h4 className="font-pixel text-xs text-title uppercase">Interaction</h4>
                <div
                  className="space-y-2"
                  dangerouslySetInnerHTML={{
                    __html: renderStatementLatexToHtml(readerData.interaction, readerData.images),
                  }}
                />
              </div>
            )}
            {readerData.scoring && (
              <div className="space-y-1">
                <h4 className="font-pixel text-xs text-title uppercase">Scoring</h4>
                <div
                  className="space-y-2"
                  dangerouslySetInnerHTML={{
                    __html: renderStatementLatexToHtml(readerData.scoring, readerData.images),
                  }}
                />
              </div>
            )}
            {readerData.notes && (
              <div className="space-y-1">
                <h4 className="font-pixel text-xs text-title uppercase">Note</h4>
                <div
                  className="space-y-2"
                  dangerouslySetInnerHTML={{
                    __html: renderStatementLatexToHtml(readerData.notes, readerData.images),
                  }}
                />
              </div>
            )}
          </div>
        )
      ) : null}

      {activeReaderProb.samples && activeReaderProb.samples.length > 0 && (
        <div className="space-y-3 border-t-2 border-line/30 pt-4">
          <h4 className="font-pixel text-xs text-title uppercase">
            Sample Testcases ({activeReaderProb.samples.length})
          </h4>
          <div className="space-y-3">
            {(() => {
              const copySample = (key: string, text: string) => {
                if (sampleCopyTimerRef.current !== null) clearTimeout(sampleCopyTimerRef.current);
                const finish = (ok: boolean) => {
                  setSampleCopyState({ key, ok });
                  sampleCopyTimerRef.current = setTimeout(() => {
                    sampleCopyTimerRef.current = null;
                    setSampleCopyState((cur) => (cur?.key === key ? null : cur));
                  }, ok ? 1500 : 2000);
                };
                if (!navigator.clipboard?.writeText) {
                  finish(false);
                  return;
                }
                void navigator.clipboard.writeText(text).then(() => finish(true), () => finish(false));
              };
              return activeReaderProb.samples.map((sample, idx) => {
                const inKey = `${activeReaderProb.id}:in:${idx}`;
                const outKey = `${activeReaderProb.id}:out:${idx}`;
                const inStatus = sampleCopyState?.key === inKey ? sampleCopyState : null;
                const outStatus = sampleCopyState?.key === outKey ? sampleCopyState : null;
                return (
                  <div key={sample.name || idx} className="grid gap-3 md:grid-cols-2">
                    <div className="border-2 border-line/40 bg-surface">
                      <div className="flex items-center justify-between border-b border-line/30 px-2.5 py-1">
                        <span className="font-mono text-[11px] font-bold uppercase text-ink/70">
                          Sample Input {idx + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Copy Sample Input ${idx + 1}`}
                          onClick={() => copySample(inKey, sample.input)}
                          className={`font-mono text-[10px] font-bold hover:underline ${
                            inStatus && !inStatus.ok ? "text-rose-800 dark:text-rose-200" : "text-acm-dark"
                          }`}
                        >
                          {inStatus ? (inStatus.ok ? "✓ COPIED" : "✕ FAILED") : "COPY"}
                        </button>
                      </div>
                      <pre className="max-h-60 overflow-auto p-2.5 font-mono text-xs text-ink whitespace-pre-wrap break-words">
                        {sample.input || "(empty)"}
                      </pre>
                    </div>
                    <div className="border-2 border-line/40 bg-surface">
                      <div className="flex items-center justify-between border-b border-line/30 px-2.5 py-1">
                        <span className="font-mono text-[11px] font-bold uppercase text-ink/70">
                          Sample Output {idx + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Copy Sample Output ${idx + 1}`}
                          onClick={() => copySample(outKey, sample.output)}
                          className={`font-mono text-[10px] font-bold hover:underline ${
                            outStatus && !outStatus.ok ? "text-rose-800 dark:text-rose-200" : "text-acm-dark"
                          }`}
                        >
                          {outStatus ? (outStatus.ok ? "✓ COPIED" : "✕ FAILED") : "COPY"}
                        </button>
                      </div>
                      <pre className="max-h-60 overflow-auto p-2.5 font-mono text-xs text-ink whitespace-pre-wrap break-words">
                        {sample.output || "(empty)"}
                      </pre>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      {/* Live Pinned Announcements */}
      {liveAnnouncements.length > 0 && (
        <div className="space-y-2">
          {liveAnnouncements.map((a) => (
            <div
              key={a.id}
              className={`border-2 px-4 py-2.5 font-term text-base ${
                a.severity === "urgent"
                  ? "border-signal bg-signal/10 text-signal"
                  : a.severity === "warning"
                    ? "border-amber bg-amber/15 text-ink"
                    : "border-acm bg-acm/10 text-ink"
              }`}
            >
              <span className="mr-2 font-mono text-xs font-bold uppercase">
                {a.severity === "urgent" ? "🚨 URGENT" : a.severity === "warning" ? "⚠ NOTICE" : "📢 ANNOUNCEMENT"}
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
          className="fixed right-4 top-20 z-50 flex w-96 max-w-[94vw] flex-col gap-2.5 pointer-events-none"
        >
          {toasts.map((t) => {
            const dur = hubToastDurationMs(t);
            const isClar = t.kind === "clar";
            const canOpenClarToast = isClar && canUseClarifications;
            const openClarsFromToast = () => {
              setUnreadClars(0);
              if (canUseClarifications) setTab("clarifications");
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
                className={`icpc-toast-in pointer-events-auto relative overflow-hidden border-2 border-l-[6px] bg-console px-3.5 py-3 text-paper shadow-pixel ${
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
                  <p className="mt-1.5 font-mono text-[10px] font-semibold text-amber-300">
                    {effectiveTab === "clarifications"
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

      {/* Offline / Reconnecting Resilience Banner */}
      {netState !== "online" && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500/80 bg-amber-500/15 px-4 py-2 font-mono text-xs font-bold text-amber-950 dark:text-amber-200"
        >
          <span>
            {netState === "offline"
              ? "📡 Offline — waiting to reconnect… your loaded problems and verdicts stay visible."
              : "📡 Reconnecting to contest server… your loaded problems and verdicts are preserved."}
          </span>
          <button
            type="button"
            onClick={() => kickStatePollRef.current?.(0, true)}
            className="border border-amber-600/60 bg-surface px-2 py-0.5 text-[11px] font-bold text-ink hover:bg-amber-500/20"
          >
            RETRY NOW
          </button>
        </div>
      )}

      {/* Post-Contest Upsolving / Practice Banner */}
      {liveUpsolving.active && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-emerald-600 bg-emerald-500/10 px-4 py-3">
          <div className="space-y-0.5">
            <p className="font-mono text-xs font-bold uppercase text-emerald-700 dark:text-emerald-300">
              🎓 POST-CONTEST UPSOLVING / PRACTICE MODE OPEN
            </p>
            <p className="font-term text-sm text-ink/85">
              {liveUpsolving.note ||
                "The contest has ended, but problems remain open for practice submissions (official standings are locked)."}
            </p>
          </div>
          {liveUpsolving.codeforcesUrl && (
            <a
              href={liveUpsolving.codeforcesUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn text-xs shrink-0"
            >
              UPSOLVE ON CODEFORCES ↗
            </a>
          )}
        </div>
      )}

      {/* Contest Ended Banner (auto-triggered when clock reaches 00:00:00) */}
      {(liveStatus === "ended" || liveStatus === "archived") && (
        <div
          role="status"
          className="border-2 border-rose-500/70 bg-rose-500/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-0.5">
            <p className="font-mono text-xs font-black uppercase text-rose-800 dark:text-rose-200">
              🏁 CONTEST ENDED
            </p>
            <p className="font-term text-base text-ink">
              {liveUpsolving.active
                ? "Official contest time has ended — contest clarifications and printing are closed, and post-contest upsolving is open."
                : "Contest time is over — submissions, clarifications, and contest operations are now disabled."}
            </p>
          </div>
          {liveFrozen && (
            <span className="border border-sky-400/70 bg-sky-500/20 px-2.5 py-1 font-mono text-xs font-bold text-sky-800 dark:text-sky-200">
              ❄ STANDINGS FROZEN · AWAITING RESOLVER
            </span>
          )}
        </div>
      )}

      {/* Campus LAN Browser-Side Fallback Status (#832 / #643) */}
      {lanProbe.status === "blocked" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber/60 bg-amber/15 px-3.5 py-2 font-mono text-xs text-ink"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="warning" size="sm">CLOUD FALLBACK</Badge>
            <span>{lanProbe.label}</span>
          </div>
          <button
            type="button"
            onClick={lanProbe.reprobe}
            className="shrink-0 font-bold text-title underline hover:opacity-80"
          >
            Re-probe LAN
          </button>
        </div>
      )}

      {/* Contestant Notification Prompt */}
      {!isStaff && contestantAlertsEnabled && (
        <IcpcNotificationPrompt
          role="contestant"
          contestSlug={slug}
          pushPublicKey={pushPublicKey}
          canSubscribePush={isSignedInUser}
        />
      )}

      {/* Tabs + Synced Clock & Alert Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <ClientTabs
            label="Contest sections"
            activeId={effectiveTab}
            onChange={(id) => {
              if (id === "clarifications") setUnreadClars(0);
              if (id === "code") setVisitedCodeTab(true);
              if (id === "solutions") setVisitedSolutionsTab(true);
              setTab(id as typeof tab);
            }}
            panels={[
              { id: "problems", label: "Problems", count: problems.length, content: null },
              {
                id: "submissions",
                label: hasPending ? "My Submissions · …" : "My Submissions",
                count: submissions.length,
                content: null,
              },
              ...(canSeeSolveCounts
                ? [{ id: "scoreboard", label: liveFrozen ? "Scoreboard (Frozen)" : "Scoreboard", content: null }]
                : []),
              ...(canUseClarifications
                ? [
                    {
                      id: "clarifications",
                      label: unreadClars > 0 ? `Clarifications (${unreadClars}!)` : "Clarifications",
                      count: unreadClars > 0 ? undefined : clarThreads.length,
                      content: null,
                    },
                  ]
                : []),
              ...(canShowSubmitTab
                ? [{ id: "submit", label: liveUpsolving.active ? "Submit Code (Upsolving)" : "Submit Code", content: null }]
                : []),
              ...(canShowCodeTab ? [{ id: "code", label: "Our Code", content: null }] : []),
              ...(canShowSolutionsTab ? [{ id: "solutions", label: "Accepted Solutions", content: null }] : []),
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {clockBounds && (
            <ContestCountdown
              contestStatus={liveStatus}
              startsAtMs={clockBounds.startsAtMs}
              endsAtMs={clockBounds.endsAtMs}
              offsetMsRef={clockOffsetRef}
              onEnded={() => {
                setLiveStatus("ended");
                kickStatePollRef.current?.(Math.round(Math.random() * 4_000));
                if (effectiveTab === "submit" && !liveUpsolving.active) {
                  setTab(canSeeSolveCounts ? "scoreboard" : "problems");
                }
              }}
            />
          )}
          {(isStaff || contestantAlertsEnabled) && (
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                soundEnabledRef.current = next;
                setSoundEnabled(next);
                if (next) playHubChime("test");
                try {
                  localStorage.setItem(HUB_SOUND_KEY, next ? "1" : "0");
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
              className="btn btn-ghost text-xs px-2"
            >
              {soundEnabled ? "🔊" : "🔇"}
            </button>
          )}
        </div>
      </div>

      {canShowCodeTab && (visitedCodeTab || effectiveTab === "code") && (
        <div className={effectiveTab === "code" ? "" : "hidden"}>
          <TeamCodeArchivePanel slug={slug} isSignedInUser={isSignedInUser} />
        </div>
      )}

      {canShowSolutionsTab && (visitedSolutionsTab || effectiveTab === "solutions") && (
        <div className={effectiveTab === "solutions" ? "" : "hidden"}>
          <PublicSolutionsPanel
            slug={slug}
            isPubliclyPublished={liveCodeArchive.publicAcceptedAvailable}
          />
        </div>
      )}

      {effectiveTab === "submissions" && (
        <div className="border-2 border-line bg-panel p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-pixel text-sm text-title">MY SUBMISSIONS</h2>
            <span className="font-mono text-xs text-ink/60">
              {hasPending ? "Auto-updating every 4s…" : "Live status"}
            </span>
          </div>
          {submissions.length === 0 ? (
            <p className="font-term text-base text-ink/70">No submissions yet. Submit from PXL IDE or Open IDE tab.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b-2 border-line/40 text-left text-ink/70">
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Problem</th>
                    <th className="py-2 pr-3">Lang</th>
                    <th className="py-2 pr-3">Verdict</th>
                    <th className="py-2 pr-3">Runtime</th>
                    {canViewSubDetails && <th className="py-2 text-right">Details</th>}
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    // Find earliest AC time per problem so later non-AC attempts are clearly marked post-AC (no penalty).
                    const firstAcMsByProb = new Map<string, number>();
                    for (const sub of submissions) {
                      if (sub.verdict.toUpperCase() === "AC") {
                        const ms = Date.parse(sub.time) || 0;
                        const prev = firstAcMsByProb.get(sub.problemId);
                        if (prev === undefined || ms < prev) firstAcMsByProb.set(sub.problemId, ms);
                      }
                    }
                    return submissions.map((s) => {
                      const isSolvedProb = problemVerdicts[s.problemId] === "AC" || firstAcMsByProb.has(s.problemId);
                      const firstAcMs = firstAcMsByProb.get(s.problemId);
                      const subMs = Date.parse(s.time) || 0;
                      const isPostAcNonAc =
                        s.verdict.toUpperCase() !== "AC" &&
                        !isHubPendingVerdict(s.verdict) &&
                        firstAcMs !== undefined &&
                        subMs > firstAcMs;
                      const badgeCls = judgeVerdictBadgeClass(s.verdict);
                      return (
                        <tr key={s.id} className="border-b border-line/20">
                          <td className="py-2 pr-3">{s.contestTime}</td>
                          <td className="py-2 pr-3 font-bold">
                            <span>Problem {s.problemLetter}</span>
                            {isSolvedProb && (
                              <span className="ml-1.5 border border-emerald-500/70 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
                                SOLVED ✓
                              </span>
                            )}
                          </td>
                          <td className="py-2 pr-3 uppercase">{s.language}</td>
                          <td className="py-2 pr-3 font-bold">
                            <span className={`inline-block border px-1.5 py-0.5 text-[11px] font-bold ${badgeCls}`}>
                              {s.verdict === "AWAITING_REVIEW"
                                ? "⏳ AWAITING JUDGE"
                                : isHubPendingVerdict(s.verdict)
                                  ? "⟳ JUDGING…"
                                  : s.verdict}
                            </span>
                            {isPostAcNonAc && (
                              <span
                                className="ml-1.5 border border-line/40 bg-surface px-1.5 py-0.5 text-[10px] font-normal text-ink/70"
                                title="You already solved this problem earlier — this submission does not revoke your AC or add penalty."
                              >
                                post-AC · no penalty
                              </span>
                            )}
                          </td>
                          <td className="py-2 pr-3">{s.maxRunTimeMs !== null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                          {canViewSubDetails && (
                            <td className="py-2 text-right">
                              <a
                                href={`/icpc/${encodeURIComponent(slug)}/submissions/${encodeURIComponent(s.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-block border border-line/60 bg-surface px-2 py-0.5 text-[11px] font-bold text-title hover:border-line hover:bg-acm hover:text-white"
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
            </div>
          )}
        </div>
      )}

      {effectiveTab === "problems" && (
        problems.length === 0 ? (
          <div className="border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
            No problems have been published for this contest yet.
          </div>
        ) : (
          <div className="space-y-3.5">
              {/* Problems Toolbar: Progress, Filters, Sort, and Layout Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-2 border-line/40 bg-panel px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${
                      problemCounts.solved > 0
                        ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                        : "border-line/40 bg-surface text-ink/80"
                    }`}
                  >
                    Solved {problemCounts.solved}/{problemCounts.total}
                  </span>
                  {isFrozenCounts && hasAnySolveStats && (
                    <span
                      title="Scoreboard is frozen — solve counts exclude blind-hour solves and sort strictly by pre-freeze standings."
                      className="border border-sky-500/70 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-sky-900 dark:text-sky-200"
                    >
                      ❄ Frozen counts
                    </span>
                  )}
                  {liveFrozen && isStaff && hasAnySolveStats && (
                    <span
                      title="Staff preview shows live (unfrozen) solve counts while contestants see frozen counts."
                      className="border border-amber-500/70 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-900 dark:text-amber-200"
                    >
                      Live counts (staff)
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-1 pl-1" role="group" aria-label="Filter problems">
                    {(
                      [
                        ["all", `All (${problemCounts.total})`],
                        ["unsolved", `Unsolved (${problemCounts.unsolved})`],
                        ...(problemCounts.attempted > 0
                          ? ([["attempted", `Attempted (${problemCounts.attempted})`]] as const)
                          : []),
                        ...(problemCounts.solved > 0
                          ? ([["solved", `Solved (${problemCounts.solved})`]] as const)
                          : []),
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={effectiveFilter === id}
                        onClick={() => setProbFilter(id)}
                        className={`border px-2 py-0.5 font-mono text-[11px] font-bold transition-colors ${
                          effectiveFilter === id
                            ? "border-line bg-acm text-white"
                            : "border-line/35 bg-surface text-ink/80 hover:border-line hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {liveProblemsetPdfUrl && (
                    <a
                      href={liveProblemsetPdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Download all problem statements merged into a single PDF"
                      className="inline-flex items-center gap-1 border-2 border-line/70 bg-surface px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-title hover:border-line hover:bg-panel focus-visible:outline-2 focus-visible:outline-amber focus-visible:outline-offset-2"
                    >
                      <span aria-hidden="true">📄</span>
                      <span>Problemset PDF ↗</span>
                    </a>
                  )}
                  {problems.length >= 8 && (
                    <input
                      type="search"
                      value={probSearch}
                      onChange={(e) => setProbSearch(e.target.value)}
                      placeholder="Filter A, title…"
                      aria-label="Filter problems by letter or title"
                      className="w-36 border-2 border-line/50 bg-surface px-2 py-1 font-mono text-xs text-ink outline-none focus:border-acm"
                    />
                  )}

                  <label className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-ink/70">
                    <span className="uppercase">Sort</span>
                    <select
                      aria-label="Sort problems"
                      value={activeProbSort}
                      onChange={(e) => setSortPreference(parseProblemSort(e.target.value))}
                      className="border-2 border-line/60 bg-surface px-2 py-1 font-mono text-xs font-bold text-ink outline-none focus:border-acm"
                    >
                      <option value="letter">Letter (A–Z)</option>
                      {hasAnySolveStats && (
                        <>
                          <option value="solves_desc">
                            {isFrozenCounts ? "Most Solved (Frozen ↓)" : "Most Solved (↓)"}
                          </option>
                          <option value="solves_asc">
                            {isFrozenCounts ? "Least Solved (Frozen ↑)" : "Least Solved (↑)"}
                          </option>
                        </>
                      )}
                      <option value="unsolved_first">Unsolved First</option>
                    </select>
                  </label>

                  <div
                    className="inline-flex border-2 border-line bg-surface"
                    role="group"
                    aria-label="Problem list layout"
                  >
                    <button
                      type="button"
                      aria-pressed={effectiveLayout === "vertical"}
                      onClick={() => setLayoutPreference("vertical")}
                      title="Vertical list view"
                      className={`px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                        effectiveLayout === "vertical" ? "bg-acm text-white" : "text-ink/80 hover:bg-panel"
                      }`}
                    >
                      ☰ List
                    </button>
                    <button
                      type="button"
                      aria-pressed={effectiveLayout === "cards"}
                      onClick={() => setLayoutPreference("cards")}
                      title="Horizontal card grid view"
                      className={`border-l-2 border-line px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                        effectiveLayout === "cards" ? "bg-acm text-white" : "text-ink/80 hover:bg-panel"
                      }`}
                    >
                      ⊞ Cards
                    </button>
                    <button
                      type="button"
                      aria-pressed={effectiveLayout === "split"}
                      onClick={() => {
                        setLayoutPreference("split");
                        if (!activeReaderProb && visibleProblems[0]) {
                          void openProblemReader(visibleProblems[0]);
                        }
                      }}
                      title="Split view: vertical list + side-by-side statement reader"
                      className={`hidden lg:inline-flex border-l-2 border-line px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                        effectiveLayout === "split" ? "bg-acm text-white" : "text-ink/80 hover:bg-panel"
                      }`}
                    >
                      ◫ Split
                    </button>
                  </div>
                </div>
              </div>

              {visibleProblems.length === 0 ? (
                <div className="border-2 border-line/50 bg-panel p-6 text-center space-y-2">
                  <p className="font-term text-base text-ink/75">No problems match the current filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setProbFilter("all");
                      setProbSearch("");
                    }}
                    className="btn btn-ghost text-xs"
                  >
                    RESET FILTERS
                  </button>
                </div>
              ) : effectiveLayout === "split" ? (
                <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)] items-start">
                  {/* Left compact sticky vertical rail */}
                  <div className="border-2 border-line bg-panel divide-y divide-line/25 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
                    {visibleProblems.map((p) => {
                      const status = problemVerdicts[p.id];
                      const isSelected = activeReaderProb?.id === p.id;
                      const clarCount = canUseClarifications
                        ? (clarBroadcastCounts[p.letter.toUpperCase()] ?? 0)
                        : 0;
                      const rowTone = isSelected
                        ? "bg-acm/15 border-l-4 border-l-acm"
                        : status === "AC"
                          ? "border-l-4 border-l-transparent bg-emerald-500/10 hover:bg-emerald-500/15"
                          : status === "PENDING"
                            ? "border-l-4 border-l-transparent bg-violet-500/10 hover:bg-violet-500/15"
                            : status === "ATTEMPTED"
                              ? "border-l-4 border-l-transparent bg-rose-500/10 hover:bg-rose-500/15"
                              : "border-l-4 border-l-transparent hover:bg-surface";
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void openProblemReader(p)}
                          className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors ${rowTone}`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`relative flex h-8 w-8 shrink-0 items-center justify-center border-2 font-pixel text-xs text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] ${
                                status === "AC"
                                  ? "border-emerald-600"
                                  : status === "PENDING"
                                    ? "border-violet-500"
                                    : status === "ATTEMPTED"
                                      ? "border-rose-500"
                                      : "border-line"
                              }`}
                              style={{ backgroundColor: p.balloonColor }}
                            >
                              {p.letter}
                              {status === "AC" && (
                                <span
                                  aria-label="Accepted"
                                  className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-white bg-emerald-600 font-mono text-[9px] font-bold text-white"
                                >
                                  ✓
                                </span>
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="font-term text-base font-bold text-title truncate leading-tight">
                                {p.title}
                              </p>
                              <p className="font-mono text-[10px] text-ink/65">
                                {(p.timeLimitMs / 1000).toFixed(1)}s · {p.memoryLimitMb} MB
                                {(p.judgingMode === "auto_manual" || p.judgingMode === "manual") ? (
                                  <span
                                    title={
                                      p.judgingMode === "manual"
                                        ? "Manual Only: judges review submissions directly and publish the final verdict"
                                        : "Manual Judge Review: judges inspect submissions and publish the final verdict"
                                    }
                                    className="ml-1 inline-block border border-amber-500/70 bg-amber-500/15 px-1 font-bold text-amber-900 dark:text-amber-200"
                                  >
                                    {p.judgingMode === "manual" ? "MANUAL ONLY" : "MANUAL"}
                                  </span>
                                ) : null}
                                {clarCount > 0 ? ` · 📢 ${clarCount}` : ""}
                              </p>
                            </div>
                          </div>
                          <SolveCountBadge
                            problem={p}
                            canSeeSolveCounts={canSeeSolveCounts}
                            isFrozenCounts={isFrozenCounts}
                            size="sm"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Right side-by-side statement reader */}
                  <div>
                    {readerPanel ?? (
                      <div className="border-2 border-line/50 bg-panel p-8 text-center font-term text-base text-ink/70">
                        Select a problem from the list on the left to read its statement and samples.
                      </div>
                    )}
                  </div>
                </div>
              ) : effectiveLayout === "vertical" ? (
                /* Vertical List View (Default) */
                <div className="border-2 border-line bg-panel divide-y-2 divide-line/20">
                  {visibleProblems.map((p) => {
                    const status = problemVerdicts[p.id];
                    const bStatus = status === "AC" ? balloonStatuses[p.id] : undefined;
                    const clarCount = canUseClarifications
                      ? (clarBroadcastCounts[p.letter.toUpperCase()] ?? 0)
                      : 0;
                    const canOpenReader = Boolean(p.hasStatementText || p.sampleCount > 0);
                    const rowCls =
                      status === "AC"
                        ? "bg-emerald-500/10 hover:bg-emerald-500/15"
                        : status === "PENDING"
                          ? "bg-violet-500/10 hover:bg-violet-500/15"
                          : status === "ATTEMPTED"
                            ? "bg-rose-500/10 hover:bg-rose-500/15"
                            : "bg-panel hover:bg-surface/70";
                    return (
                      <div
                        key={p.id}
                        className={`px-4 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between transition-colors ${rowCls}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => {
                              if (canOpenReader) void openProblemReader(p, { scrollIntoView: true });
                            }}
                            disabled={!canOpenReader}
                            className={`relative flex h-9 w-9 shrink-0 items-center justify-center border-2 font-pixel text-xs text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] ${
                              status === "AC"
                                ? "border-emerald-600 ring-2 ring-emerald-500/40"
                                : status === "PENDING"
                                  ? "border-violet-500 ring-2 ring-violet-500/40"
                                  : status === "ATTEMPTED"
                                    ? "border-rose-500 ring-2 ring-rose-500/35"
                                    : "border-line"
                            } ${canOpenReader ? "cursor-pointer hover:brightness-110" : "cursor-default"}`}
                            style={{ backgroundColor: p.balloonColor }}
                            title={`Problem ${p.letter} · ${p.balloonLabel} balloon`}
                          >
                            {p.letter}
                            {status === "AC" && (
                              <span
                                aria-label="Accepted"
                                className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-emerald-600 font-mono text-[10px] font-bold text-white"
                              >
                                ✓
                              </span>
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {canOpenReader ? (
                                <button
                                  type="button"
                                  onClick={() => void openProblemReader(p, { scrollIntoView: true })}
                                  className="text-left font-pixel text-xs sm:text-sm text-title hover:text-acm hover:underline truncate"
                                >
                                  {p.title}
                                </button>
                              ) : (
                                <h2 className="font-pixel text-xs sm:text-sm text-title truncate">{p.title}</h2>
                              )}
                              {status === "AC" && (
                                <span className="border border-emerald-500/70 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
                                  ✓ AC
                                </span>
                              )}
                              {status === "PENDING" && (
                                <span className="border border-violet-500/70 bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-800 dark:text-violet-200">
                                  ⟳ JUDGING
                                </span>
                              )}
                              {status === "ATTEMPTED" && (
                                <span className="border border-rose-500/70 bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700 dark:text-rose-200">
                                  ✕ ATTEMPTED
                                </span>
                              )}
                              {(p.judgingMode === "auto_manual" || p.judgingMode === "manual") && (
                                <span
                                  title={
                                    p.judgingMode === "manual"
                                      ? "Manual Only: judges review submissions directly and publish the final verdict"
                                      : "Manual Judge Review: judges inspect submissions and publish the final verdict"
                                  }
                                  className="border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200"
                                >
                                  {p.judgingMode === "manual" ? "MANUAL ONLY" : "MANUAL REVIEW"}
                                </span>
                              )}
                              {bStatus && (
                                <span
                                  title={BALLOON_STATUS_META[bStatus].title}
                                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${BALLOON_STATUS_META[bStatus].cls}`}
                                >
                                  {BALLOON_STATUS_META[bStatus].label}
                                </span>
                              )}
                              {clarCount > 0 && canUseClarifications && (
                                <button
                                  type="button"
                                  onClick={() => jumpToClarificationsForProblem(p.id)}
                                  title={`${clarCount} judge broadcast clarification${clarCount === 1 ? "" : "s"} for Problem ${p.letter}`}
                                  className="border border-amber-500/80 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25"
                                >
                                  📢 {clarCount}
                                </button>
                              )}
                            </div>
                            <p className="font-mono text-[11px] text-ink/65">
                              {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.sampleCount} sample
                              {p.sampleCount === 1 ? "" : "s"}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 shrink-0">
                          <SolveCountBadge
                            problem={p}
                            canSeeSolveCounts={canSeeSolveCounts}
                            isFrozenCounts={isFrozenCounts}
                            size="md"
                          />
                          <ProblemActionButtons
                            problem={p}
                            slug={slug}
                            canSubmit={canSubmit}
                            liveStatus={liveStatus}
                            upsolvingActive={liveUpsolving.active}
                            idePolicy={idePolicy}
                            isStaff={isStaff}
                            isActiveReader={activeReaderProb?.id === p.id}
                            compact
                            onOpenSubmit={(problemId) => {
                              setSubProbId(problemId);
                              setConfirmResubmit(false);
                              setTab("submit");
                            }}
                            onOpenReader={(prob) => void openProblemReader(prob, { scrollIntoView: true })}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* Horizontal Cards Grid View */
                <div className="grid gap-3.5 md:grid-cols-2">
                  {visibleProblems.map((p) => {
                    const status = problemVerdicts[p.id];
                    const bStatus = status === "AC" ? balloonStatuses[p.id] : undefined;
                    const clarCount = canUseClarifications
                      ? (clarBroadcastCounts[p.letter.toUpperCase()] ?? 0)
                      : 0;
                    const canOpenReader = Boolean(p.hasStatementText || p.sampleCount > 0);
                    const cardCls =
                      status === "AC"
                        ? "border-emerald-500/80 bg-emerald-500/10"
                        : status === "PENDING"
                          ? "border-violet-500/80 bg-violet-500/10"
                          : status === "ATTEMPTED"
                            ? "border-rose-500/70 bg-rose-500/10"
                            : "border-line bg-panel";
                    return (
                      <div
                        key={p.id}
                        className={`border-2 p-4 flex flex-col justify-between gap-3 transition-colors ${cardCls}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (canOpenReader) void openProblemReader(p, { scrollIntoView: true });
                              }}
                              disabled={!canOpenReader}
                              title={`Problem ${p.letter} · ${p.balloonLabel} balloon`}
                              className={`relative flex h-10 w-10 shrink-0 items-center justify-center border-2 font-pixel text-sm text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.85)] ${
                                status === "AC"
                                  ? "border-emerald-600 ring-2 ring-emerald-500/50"
                                  : status === "PENDING"
                                    ? "border-violet-500 ring-2 ring-violet-500/50"
                                    : status === "ATTEMPTED"
                                      ? "border-rose-500 ring-2 ring-rose-500/40"
                                      : "border-line"
                              } ${canOpenReader ? "cursor-pointer hover:brightness-110" : "cursor-default"}`}
                              style={{ backgroundColor: p.balloonColor }}
                            >
                              {p.letter}
                              {status === "AC" && (
                                <span
                                  aria-label="Accepted"
                                  className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-emerald-600 font-mono text-[10px] font-bold text-white"
                                >
                                  ✓
                                </span>
                              )}
                            </button>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {canOpenReader ? (
                                  <button
                                    type="button"
                                    onClick={() => void openProblemReader(p, { scrollIntoView: true })}
                                    className="text-left font-pixel text-sm text-title hover:text-acm hover:underline truncate"
                                  >
                                    {p.title}
                                  </button>
                                ) : (
                                  <h2 className="font-pixel text-sm text-title truncate">{p.title}</h2>
                                )}
                                {status === "AC" && (
                                  <span className="border border-emerald-500/70 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
                                    ✓ AC
                                  </span>
                                )}
                                {status === "PENDING" && (
                                  <span className="border border-violet-500/70 bg-violet-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-800 dark:text-violet-200">
                                    ⟳ JUDGING
                                  </span>
                                )}
                                {status === "ATTEMPTED" && (
                                  <span className="border border-rose-500/70 bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700 dark:text-rose-200">
                                    ✕ ATTEMPTED
                                  </span>
                                )}
                                {(p.judgingMode === "auto_manual" || p.judgingMode === "manual") && (
                                  <span
                                    title={
                                      p.judgingMode === "manual"
                                        ? "Manual Only: judges review submissions directly and publish the final verdict"
                                        : "Manual Judge Review: judges inspect submissions and publish the final verdict"
                                    }
                                    className="border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200"
                                  >
                                    {p.judgingMode === "manual" ? "MANUAL ONLY" : "MANUAL REVIEW"}
                                  </span>
                                )}
                              </div>
                              <p className="font-mono text-xs text-ink/70">
                                {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.sampleCount} sample
                                {p.sampleCount === 1 ? "" : "s"}
                              </p>
                            </div>
                          </div>
                          <SolveCountBadge
                            problem={p}
                            canSeeSolveCounts={canSeeSolveCounts}
                            isFrozenCounts={isFrozenCounts}
                            size="sm"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/20 pt-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {bStatus && (
                              <span
                                title={BALLOON_STATUS_META[bStatus].title}
                                className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${BALLOON_STATUS_META[bStatus].cls}`}
                              >
                                {BALLOON_STATUS_META[bStatus].label}
                              </span>
                            )}
                            {clarCount > 0 && canUseClarifications && (
                              <button
                                type="button"
                                onClick={() => jumpToClarificationsForProblem(p.id)}
                                className="border border-amber-500/80 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25"
                              >
                                📢 {clarCount} clar{clarCount === 1 ? "" : "s"}
                              </button>
                            )}
                          </div>
                          <ProblemActionButtons
                            problem={p}
                            slug={slug}
                            canSubmit={canSubmit}
                            liveStatus={liveStatus}
                            upsolvingActive={liveUpsolving.active}
                            idePolicy={idePolicy}
                            isStaff={isStaff}
                            isActiveReader={activeReaderProb?.id === p.id}
                            compact={false}
                            onOpenSubmit={(problemId) => {
                              setSubProbId(problemId);
                              setConfirmResubmit(false);
                              setTab("submit");
                            }}
                            onOpenReader={(prob) => void openProblemReader(prob, { scrollIntoView: true })}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Statement Reader below list/cards (in Split view it lives in the right column) */}
              {effectiveLayout !== "split" && readerPanel}
          </div>
        )
      )}

      {effectiveTab === "scoreboard" && canSeeSolveCounts && (() => {
        const isBoardFrozen = Boolean(board?.isFrozen || liveFrozen);
        const showScopeToggle = Boolean(
          board?.hasUnofficialTeams && (isStaff || liveStandingsPolicy.hubAllowToggle),
        );
        return (
          <IcpcScoreboardTable
            problems={board?.problems ?? []}
            rows={board?.rows ?? []}
            isFrozen={isBoardFrozen}
            variant="hub"
            myTeamId={myTeamId}
            emptyText={
              scoreboardScope === "official" && board?.hasUnofficialTeams
                ? "No official teams on the scoreboard yet."
                : "No scoreboard rows yet."
            }
            errorText={scoreboardError}
            scope={scoreboardScope}
            onScopeChange={(nextScope) => {
              if (nextScope === "official") {
                setBoard((prev) =>
                  prev
                    ? { ...prev, rows: prev.rows.filter((r) => !isUnofficialCategory(r.category)) }
                    : prev,
                );
              }
              setScoreboardScope(nextScope);
            }}
            showScopeToggle={showScopeToggle}
          />
        );
      })()}

      {effectiveTab === "clarifications" && canUseClarifications && (
        <div className="border-2 border-line bg-panel p-5 space-y-4">
          {clarError && <p className="font-mono text-xs text-signal">{clarError}</p>}
          {canSubmit && liveStatus === "running" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskClar();
              }}
              className="space-y-2 border-b border-line/30 pb-4"
            >
              <div className="flex flex-wrap gap-2">
                <select
                  value={clarProbId}
                  onChange={(e) => setClarProbId(e.target.value)}
                  className="border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                >
                  <option value="">General Question</option>
                  {problems.map((p) => (
                    <option key={p.id} value={p.id}>
                      Problem {p.letter}: {p.title}
                    </option>
                  ))}
                </select>
                <input
                  value={clarText}
                  onChange={(e) => setClarText(e.target.value)}
                  placeholder="Ask judges a question…"
                  className="min-w-48 flex-1 border-2 border-line bg-surface px-3 py-1.5 font-term text-base"
                />
                <button
                  type="submit"
                  disabled={clarSending || !clarText.trim()}
                  className="btn text-xs"
                >
                  {clarSending ? "SENDING…" : "ASK JUDGES"}
                </button>
              </div>
              {clarStatus && <p className="font-mono text-xs text-ink/70">{clarStatus}</p>}
            </form>
          )}
          {clarThreads.length === 0 ? (
            <p className="font-term text-base text-ink/70">No clarifications or judge broadcasts yet.</p>
          ) : (
            <div className="space-y-3">
              {clarThreads.map((t) => (
                <div
                  key={t.id}
                  className={`border-2 p-3.5 font-term text-base space-y-2.5 ${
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
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink/65">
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
                    <p className="font-mono text-[11px] text-ink/55">⏳ Waiting for judge answer…</p>
                  )}

                  {t.replies.length > 0 && (
                    <div className="space-y-2 border-l-4 border-acm bg-acm/10 pl-3 py-2 pr-2.5">
                      {t.replies.map((r) => (
                        <div key={r.id}>
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-acm-dark">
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

      {effectiveTab === "submit" &&
        canShowSubmitTab &&
        (() => {
        const activeProb = problems.find((p) => p.id === effectiveSubProbId) ?? problems[0] ?? null;
        const lineCount = subCode ? subCode.split(/\r?\n/).length : 0;
        const sizeLabel =
          subFileSize != null
            ? subFileSize >= 1024
              ? `${(subFileSize / 1024).toFixed(1)} KB`
              : `${subFileSize} B`
            : `${subCode.length.toLocaleString()} chars`;
        const langLabel = subLang === "cpp" ? "C++" : subLang === "python" ? "Python 3" : "Java";

        return (
          <div className="border-2 border-line bg-panel p-5 shadow-pixel space-y-5">
            {/* Header + Upload/Paste Mode Switcher */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/30 pb-4">
              <div>
                <h2 className="font-pixel text-sm text-title">SUBMIT SOLUTION</h2>
                <p className="font-term text-sm text-ink/75">
                  Wrote your code in an offline editor? Drop your source file below — language and problem letter are auto-detected.
                </p>
              </div>
              <div className="inline-flex border-2 border-line bg-surface">
                <button
                  type="button"
                  onClick={() => setSubMode("upload")}
                  className={`px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
                    subMode === "upload" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                  }`}
                >
                  📄 UPLOAD FILE
                </button>
                <button
                  type="button"
                  onClick={() => setSubMode("paste")}
                  className={`border-l-2 border-line px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
                    subMode === "paste" ? "bg-acm text-white" : "text-ink/75 hover:bg-panel"
                  }`}
                >
                  ⌨ PASTE CODE
                </button>
              </div>
            </div>

            {/* Problem & Language Quick Selectors */}
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="space-y-2 lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">
                    1. Problem
                  </span>
                  {activeProb && (
                    <span className="inline-flex items-center gap-1.5 font-term text-sm text-ink/80 truncate">
                      <span className="truncate">
                        <strong>Problem {activeProb.letter}:</strong> {activeProb.title}
                      </span>
                      {(activeProb.judgingMode === "auto_manual" || activeProb.judgingMode === "manual") && (
                        <span
                          title={
                            activeProb.judgingMode === "manual"
                              ? "Manual Only: judges review submissions directly and publish the final verdict"
                              : "Manual Judge Review: judges inspect submissions and publish the final verdict"
                          }
                          className="shrink-0 border border-amber-500/70 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200"
                        >
                          {activeProb.judgingMode === "manual" ? "MANUAL ONLY" : "MANUAL REVIEW"}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {problems.map((p) => {
                    const selected = p.id === effectiveSubProbId;
                    const pStatus = problemVerdicts[p.id];
                    const statusCls = selected
                      ? "border-line bg-acm text-white shadow-pixel"
                      : pStatus === "AC"
                        ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25"
                        : pStatus === "PENDING"
                          ? "border-violet-500/70 bg-violet-500/15 text-violet-800 dark:text-violet-200 hover:bg-violet-500/25"
                          : pStatus === "ATTEMPTED"
                            ? "border-rose-500/70 bg-rose-500/15 text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
                            : "border-line/40 bg-surface text-ink hover:border-line";
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSubProbId(p.id);
                          setConfirmResubmit(false);
                        }}
                        title={`Problem ${p.letter}: ${p.title}${pStatus ? ` (${pStatus})` : ""}`}
                        className={`inline-flex items-center gap-1.5 border-2 px-2.5 py-1 font-mono text-xs font-bold transition-all ${statusCls}`}
                      >
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full border border-black/40"
                          style={{ backgroundColor: p.balloonColor }}
                        />
                        <span>{p.letter}</span>
                        {pStatus === "AC" && <span aria-label="Accepted">✓</span>}
                        {pStatus === "PENDING" && <span aria-label="Pending">⟳</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">
                  2. Language
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ["cpp", "C++", ".cpp"],
                      ["python", "Python 3", ".py"],
                      ["java", "Java", ".java"],
                    ] as const
                  ).map(([id, label, ext]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSubLang(id)}
                      className={`border-2 px-2 py-1.5 font-mono text-xs font-bold transition-all ${
                        subLang === id
                          ? "border-line bg-navy text-paper shadow-pixel"
                          : "border-line/40 bg-surface text-ink hover:border-line"
                      }`}
                    >
                      <span className="block">{label}</span>
                      <span className="block text-[10px] opacity-70">{ext}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Hidden Native File Input */}
            <input
              ref={subFileInputRef}
              type="file"
              accept=".cpp,.cc,.cxx,.c,.h,.hpp,.java,.py,.py3"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) void handleLoadSubmissionFile(picked);
                e.target.value = "";
              }}
            />

            {/* Step 3: File Upload Dropzone OR Paste Code Editor */}
            <div className="space-y-2">
              <span className="block font-mono text-[11px] font-bold uppercase tracking-wider text-ink/70">
                3. {subMode === "upload" ? "Source File" : "Source Code"}
              </span>

              {subMode === "upload" ? (
                subFileName ? (
                  <div className="border-2 border-acm bg-surface p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="grid h-10 w-10 shrink-0 place-items-center border-2 border-line bg-acm/15 font-mono text-sm font-bold text-acm-dark">
                          {subLang === "cpp" ? "C++" : subLang === "java" ? "JV" : "PY"}
                        </span>
                        <div className="min-w-0">
                          <p className="font-mono text-sm font-bold text-title truncate">{subFileName}</p>
                          <p className="font-mono text-xs text-ink/70">
                            {langLabel} · {sizeLabel} · {lineCount} line{lineCount === 1 ? "" : "s"}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSubPreviewOpen((v) => !v)}
                          className="btn btn-ghost text-xs"
                        >
                          {subPreviewOpen ? "HIDE PREVIEW" : "PREVIEW CODE"}
                        </button>
                        <button
                          type="button"
                          onClick={() => subFileInputRef.current?.click()}
                          className="btn btn-ghost text-xs"
                        >
                          REPLACE FILE
                        </button>
                        <button
                          type="button"
                          onClick={clearSubmissionFile}
                          className="border-2 border-signal/50 bg-signal/10 px-2.5 py-1 font-mono text-xs font-bold text-signal hover:bg-signal/20"
                        >
                          ✕ REMOVE
                        </button>
                      </div>
                    </div>
                    {subPreviewOpen && (
                      <pre className="max-h-72 overflow-auto border-2 border-line/40 bg-console p-3 font-mono text-xs leading-relaxed text-paper whitespace-pre">
                        {subCode}
                      </pre>
                    )}
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => subFileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        subFileInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setSubDragOver(true);
                    }}
                    onDragLeave={() => setSubDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setSubDragOver(false);
                      const picked = e.dataTransfer.files?.[0];
                      if (picked) void handleLoadSubmissionFile(picked);
                    }}
                    className={`cursor-pointer border-2 border-dashed p-8 text-center transition-colors ${
                      subDragOver
                        ? "border-acm bg-acm/15"
                        : "border-line/60 bg-surface hover:border-acm hover:bg-acm/5"
                    }`}
                  >
                    <div className="mx-auto max-w-md space-y-2">
                      <p className="font-mono text-2xl">⬆</p>
                      <p className="font-pixel text-xs text-title">
                        {subDragOver ? "DROP SOURCE FILE HERE" : "DROP YOUR SOLUTION FILE OR CLICK TO BROWSE"}
                      </p>
                      <p className="font-term text-sm text-ink/75">
                        Supports <span className="font-mono font-bold">.cpp</span>,{" "}
                        <span className="font-mono font-bold">.cc</span>,{" "}
                        <span className="font-mono font-bold">.java</span>, and{" "}
                        <span className="font-mono font-bold">.py</span> (up to 125 KB).
                        Naming your file <span className="font-mono">A.cpp</span> or <span className="font-mono">L.py</span> auto-selects the problem!
                      </p>
                      <span className="mt-2 inline-block border-2 border-line bg-panel px-3 py-1 font-mono text-xs font-bold">
                        CHOOSE FILE…
                      </span>
                    </div>
                  </div>
                )
              ) : (
                <div className="space-y-1.5">
                  <textarea
                    value={subCode}
                    onChange={(e) => {
                      setSubCode(e.target.value);
                      if (subFileName) {
                        setSubFileName(null);
                        setSubFileSize(null);
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setSubDragOver(true);
                    }}
                    onDragLeave={() => setSubDragOver(false)}
                    onDrop={(e) => {
                      const picked = e.dataTransfer.files?.[0];
                      if (!picked) return;
                      e.preventDefault();
                      setSubDragOver(false);
                      void handleLoadSubmissionFile(picked);
                    }}
                    rows={14}
                    spellCheck={false}
                    placeholder="Paste your solution source code here (or drag & drop a .cpp / .java / .py file)…"
                    className={`w-full border-2 bg-surface p-3 font-mono text-xs leading-relaxed ${
                      subDragOver ? "border-acm bg-acm/5" : "border-line"
                    }`}
                  />
                  <div className="flex items-center justify-between font-mono text-[11px] text-ink/65">
                    <span>
                      {lineCount} line{lineCount === 1 ? "" : "s"} · {subCode.length.toLocaleString()} / 128,000 chars
                    </span>
                    {subCode && (
                      <button type="button" onClick={clearSubmissionFile} className="underline hover:text-signal">
                        Clear code
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Already-Accepted Warning / Lock Notice */}
            {activeProb && problemVerdicts[activeProb.id] === "AC" && (
              <div
                className={`border-2 px-4 py-2.5 font-term text-sm text-ink space-y-1 ${
                  blockPostAc && !isStaff && !liveUpsolving.active
                    ? "border-acm bg-acm/10"
                    : "border-amber bg-amber/15"
                }`}
              >
                <p className="font-mono text-xs font-bold text-title">
                  {blockPostAc && !isStaff && !liveUpsolving.active
                    ? `✓ PROBLEM ${activeProb.letter} ALREADY ACCEPTED — RE-SUBMISSIONS DISABLED`
                    : `⚠ ALREADY ACCEPTED ON PROBLEM ${activeProb.letter}`}
                </p>
                <p>
                  {blockPostAc && !isStaff && !liveUpsolving.active
                    ? `Your team already has an ACCEPTED verdict on Problem ${activeProb.letter}. Further submissions on solved problems are disabled for this contest.`
                    : `You already have an ACCEPTED submission for Problem ${activeProb.letter}. Double-check that you picked the right problem! (Re-submitting will not revoke your AC or add penalty.)`}
                </p>
              </div>
            )}

            {/* 0ms Pre-Submit Sanity Guard (language mismatch, Java package, duplicate code) */}
            {preSubmitWarnings.length > 0 && (
              <div
                role="status"
                className="border-2 border-amber-500/80 bg-amber-500/10 px-4 py-2.5 space-y-1 text-ink"
              >
                <p className="font-mono text-xs font-bold text-amber-900 dark:text-amber-200">
                  ⚠ PRE-SUBMIT CHECK ({preSubmitWarnings.length} warning{preSubmitWarnings.length === 1 ? "" : "s"})
                </p>
                <ul className="list-disc pl-4 font-term text-sm space-y-0.5">
                  {preSubmitWarnings.map((issue) => (
                    <li key={issue.code}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Offline Queued Submissions Strip */}
            {queuedOutbox.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="border-2 border-amber bg-amber/15 px-3.5 py-2.5 space-y-2 text-ink"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs font-bold text-title">
                    QUEUED OFFLINE ({queuedOutbox.length}) — WILL AUTO-SUBMIT WHEN RECONNECTED
                  </p>
                  <span className="font-mono text-[11px] text-ink/75">
                    Saved in this browser
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {queuedOutbox.map((item) => (
                    <li
                      key={item.clientDedupKey}
                      className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface/80 px-2.5 py-1.5 font-mono text-xs"
                    >
                      <span className="text-ink">
                        <strong className="text-title">Problem {item.problemLetter}</strong> · {item.language}
                        {item.filename ? ` · ${item.filename}` : ""}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRestoreQueued(item)}
                          aria-label={`Restore queued Problem ${item.problemLetter}`}
                          className="inline-flex min-h-8 items-center border border-control/70 bg-panel px-2.5 py-1 font-mono text-[11px] font-bold text-acm-dark hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCancelQueued(item)}
                          aria-label={`Cancel queued Problem ${item.problemLetter}`}
                          className="inline-flex min-h-8 items-center border border-signal/70 bg-panel px-2.5 py-1 font-mono text-[11px] font-bold text-signal hover:bg-signal/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                        >
                          Cancel
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Live Submit / Verdict Banner */}
            {subBanner && (
              <div
                role={subBanner.tone === "error" ? "alert" : "status"}
                aria-live={subBanner.tone === "error" ? "assertive" : "polite"}
                className={`flex items-center justify-between gap-2 border-2 px-3 py-2 font-mono text-xs font-bold ${
                  subBanner.tone === "ac"
                    ? "border-acm bg-acm/15 text-acm-dark"
                    : subBanner.tone === "pending"
                      ? "border-amber bg-amber/15 text-ink"
                      : "border-signal bg-signal/10 text-signal"
                }`}
              >
                <span>{subBanner.text}</span>
                <button type="button" onClick={() => setSubBanner(null)} className="underline font-normal">
                  dismiss
                </button>
              </div>
            )}

            {/* Submit Bar (locked when blockPostAc is on, or 2-step confirmation when already AC / pre-submit warning) */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <p className="font-mono text-xs text-ink/70">
                {activeProb
                  ? `Submitting to Problem ${activeProb.letter} (${langLabel})${subFileName ? ` · ${subFileName}` : ""}`
                  : "Select a problem to submit."}
              </p>
              {activeProb &&
              problemVerdicts[activeProb.id] === "AC" &&
              blockPostAc &&
              !isStaff &&
              !liveUpsolving.active ? (
                <button type="button" disabled className="btn btn-ghost text-xs opacity-60">
                  ✓ PROBLEM {activeProb.letter} SOLVED (LOCKED)
                </button>
              ) : confirmResubmit && activeProb && problemVerdicts[activeProb.id] === "AC" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-amber-900 dark:text-amber-200">
                    Submit to already-solved Problem {activeProb.letter}?
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmResubmit(false)}
                    className="btn btn-ghost text-xs"
                  >
                    CANCEL
                  </button>
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      !effectiveSubProbId ||
                      !subCode.trim() ||
                      (subMode === "upload" && !subFileName)
                    }
                    onClick={() => {
                      setConfirmResubmit(false);
                      if (preSubmitWarnings.length > 0 && !confirmPreSubmit) {
                        setConfirmPreSubmitKey(currentPreSubmitKey);
                        return;
                      }
                      void handleOpenIdeSubmit({ allowDuplicate: true });
                    }}
                    className="btn text-xs"
                  >
                    {submitting ? "SUBMITTING…" : `YES, SUBMIT ${activeProb.letter} ANYWAY`}
                  </button>
                </div>
              ) : confirmPreSubmit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-amber-900 dark:text-amber-200">
                    Submit despite pre-submit warning?
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmPreSubmitKey(null)}
                    className="btn btn-ghost text-xs"
                  >
                    CANCEL
                  </button>
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      !effectiveSubProbId ||
                      !subCode.trim() ||
                      (subMode === "upload" && !subFileName)
                    }
                    onClick={() => void handleOpenIdeSubmit({ allowDuplicate: true })}
                    className="btn text-xs"
                  >
                    {submitting ? "SUBMITTING…" : "SUBMIT ANYWAY"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={
                    submitting ||
                    !effectiveSubProbId ||
                    !subCode.trim() ||
                    (subMode === "upload" && !subFileName)
                  }
                  onClick={() => {
                    if (activeProb && problemVerdicts[activeProb.id] === "AC") {
                      setConfirmResubmit(true);
                      return;
                    }
                    if (preSubmitWarnings.length > 0) {
                      setConfirmPreSubmitKey(currentPreSubmitKey);
                      return;
                    }
                    void handleOpenIdeSubmit();
                  }}
                  className="btn"
                >
                  {submitting
                    ? "SUBMITTING…"
                    : activeProb
                      ? `▶ SUBMIT PROBLEM ${activeProb.letter} (${langLabel.toUpperCase()})`
                      : "▶ SUBMIT SOLUTION"}
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
