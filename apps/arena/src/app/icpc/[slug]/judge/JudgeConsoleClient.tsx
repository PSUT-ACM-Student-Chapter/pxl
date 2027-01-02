"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  JudgeShareDelegatePanel,
  type JudgeRosterMember,
} from "@/components/JudgeShareDelegatePanel";
import { PendingJudgeRequestRow } from "@/components/PendingJudgeRequestRow";
import { PushToggle } from "@/components/PushToggle";
import { IcpcNotificationPrompt } from "@/components/IcpcNotificationPrompt";
import { ThemeToggle } from "@/components/nav/ThemeToggle";
import { Dialog } from "@pxl/ui/Dialog";
import { Badge, Button, ButtonLink, buttonClasses } from "@/components/ui";
import {
  CLAR_AUTO_ARCHIVE_OPTIONS,
  classifyJudgeClarThread,
  encodeCompositeCursor,
  isThreadEffectivelyArchived,
  type ClarAutoArchiveMinutes,
  type JudgeClarTab,
  type JudgeClarThread,
} from "@/lib/icpc-clarifications";
import type { IcpcAuditEntry } from "@/lib/icpc-control-plane";
import { playHubChime } from "@/lib/icpc-hub-alerts";
import {
  collectPreviousAnswersForProblem,
  compactDiffLines,
  computeLineDiff,
  computeProblemQueueCounts,
  findPreviousTeamSubmission,
} from "@/lib/icpc-judge-diff";
import {
  formatSubmissionHandlersLabel,
  type JudgeHandoffNotesMap,
  type SubmissionHandlersMap,
} from "@/lib/icpc-judge-presence";
import type {
  JudgeClarificationCounts,
  JudgeDomjudgeHealth,
  JudgeSubRow,
  JudgeTeamOption,
} from "@/lib/icpc-judge";
import {
  computeJudgeBacklog,
  judgeVerdictBadgeClass,
  manualVerdictButtonClass,
} from "@/lib/icpc-judge-alerts";
import {
  createMemoryLru,
  pickNextAutoAdvanceKey,
  shouldAutoRunJudgeSandbox,
  type MemoryLru,
} from "@/lib/icpc-judge-cache";
import type { IcpcJudgeInviteAdminView, JudgeRequestItem } from "@/lib/icpc-judge-invite-utils";
import type { ProblemHealthRow } from "@/lib/icpc-ops-alerts";
import type { ExtractedTestcasePreview } from "@/lib/icpc-package";
import {
  isManualJudgingMode,
  MANUAL_VERDICTS,
  summarizeContestJudgingModes,
  type IcpcJudgingMode,
  type IcpcManualVerdict,
} from "@/lib/icpc-rules";
import { IDE_RESTRICTION_OPTIONS, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import {
  archiveClarificationAction,
  claimClarificationAction,
  decideJudgeRequestFromConsoleAction,
  fetchSubmissionSourceForDiffAction,
  inspectSubmissionAction,
  promoteClarificationToAnnouncementAction,
  releaseClarificationAction,
  runSubmissionOnTestcaseAction,
  sendJudgeClarificationAction,
  submitManualVerdictAction,
  updateClarAutoArchiveAction,
  updateJudgeIdeRestrictionsAction,
  type SubmissionInspection,
  type TestcaseRunOutput,
} from "./actions";
import { ContestAnalyticsPanel } from "../_components/ContestAnalyticsPanel";

const LIVE_POLL_FALLBACK_MS = 5_000;
const LIVE_POLL_SSE_RECONCILE_MS = 15_000;
const LIVE_POLL_JUDGING_MS = 2_500;
const JUDGE_SOUND_KEY = "pxl:icpc:judge-sound";
const JUDGE_AUTO_ADVANCE_KEY = "pxl:icpc:judge-auto-advance";
const INSPECTION_PREFETCH_TTL_MS = 30_000;
const SANDBOX_AUTO_RUN_DEBOUNCE_MS = 350;
const MAX_CUSTOM_TEMPLATES = 12;
const CLAR_PAGE_SIZE = 50;

const QUICK_REPLIES = [
  "No comment.",
  "Read the problem statement carefully.",
  "Fixed — see broadcast.",
  "Yes.",
  "No.",
  "Check the constraints and sample I/O.",
] as const;

type CachedSourceFiles = Array<{ id: string; filename: string; source: string }>;
type CachedInspectionEntry = {
  data: SubmissionInspection;
  storedAtMs: number;
  stateSig: string;
};

function SubmissionDiffPanel({
  contestSlug,
  prevSub,
  currentFiles,
  sourceCache,
  onCacheFiles,
}: {
  contestSlug: string;
  prevSub: JudgeSubRow;
  currentFiles: CachedSourceFiles;
  sourceCache: Record<string, CachedSourceFiles>;
  onCacheFiles: (submissionId: string, files: CachedSourceFiles) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const prevFiles = sourceCache[prevSub.id] ?? null;

  async function handleToggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (prevFiles || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSubmissionSourceForDiffAction(contestSlug, prevSub.id);
      if (!res.ok) {
        setError(res.error);
      } else {
        onCacheFiles(prevSub.id, res.files);
      }
    } catch {
      setError("Network error loading previous submission.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  const fileDiffs = useMemo(() => {
    if (!open || !prevFiles) return null;
    if (currentFiles.length === 0 || prevFiles.length === 0) return [];

    // Pair every current file against its matching filename (or index fallback for single-file rename),
    // plus any removed files that only existed in the previous attempt.
    const matchedPrevIds = new Set<string>();
    const pairs: Array<{
      key: string;
      prevFilename: string | null;
      currFilename: string | null;
      prevSource: string;
      currSource: string;
    }> = [];

    for (let i = 0; i < currentFiles.length; i++) {
      const curr = currentFiles[i];
      const byName = prevFiles.find((f) => f.filename === curr.filename && !matchedPrevIds.has(f.id));
      const fallback =
        !byName && currentFiles.length === 1 && prevFiles.length === 1 ? prevFiles[0] : null;
      const match = byName ?? fallback;
      if (match) matchedPrevIds.add(match.id);
      pairs.push({
        key: `${match?.id ?? "new"}:${curr.id}`,
        prevFilename: match?.filename ?? null,
        currFilename: curr.filename,
        prevSource: match?.source ?? "",
        currSource: curr.source,
      });
    }

    for (const prev of prevFiles) {
      if (matchedPrevIds.has(prev.id)) continue;
      pairs.push({
        key: `${prev.id}:removed`,
        prevFilename: prev.filename,
        currFilename: null,
        prevSource: prev.source,
        currSource: "",
      });
    }

    return pairs.map((pair) => {
      const result = computeLineDiff(pair.prevSource, pair.currSource);
      return {
        ...pair,
        result,
        entries: showFull
          ? result.lines.map((line) => ({ kind: "line" as const, line }))
          : compactDiffLines(result.lines, 3),
      };
    });
  }, [open, prevFiles, currentFiles, showFull]);

  const totalAdded = fileDiffs ? fileDiffs.reduce((sum, f) => sum + f.result.addedCount, 0) : 0;
  const totalRemoved = fileDiffs ? fileDiffs.reduce((sum, f) => sum + f.result.removedCount, 0) : 0;
  const allIdentical = Boolean(fileDiffs && fileDiffs.length > 0 && fileDiffs.every((f) => f.result.identical));

  return (
    <section className="border border-line/25 bg-panel/30 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="font-bold text-title">
            🔀 Compare vs previous attempt (#{prevSub.id})
          </span>
          <span className={`border px-1.5 py-0.5 text-[10px] font-bold ${judgeVerdictBadgeClass(prevSub.verdict)}`}>
            {prevSub.verdict === "AWAITING_REVIEW" ? "AWAITING" : prevSub.verdict}
          </span>
          <span className="text-[11px] text-ink/65">{prevSub.contestTime}</span>
          {fileDiffs && fileDiffs.length > 0 && !allIdentical && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
              <span className="text-emerald-700 dark:text-emerald-300">+{totalAdded}</span>
              <span className="text-rose-700 dark:text-rose-300">-{totalRemoved}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {open && fileDiffs && fileDiffs.length > 0 && !allIdentical && (
            <button
              type="button"
              onClick={() => setShowFull((v) => !v)}
              className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink hover:border-acm"
            >
              {showFull ? "Context Only" : "Full Diff"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleToggle()}
            className="border border-line/40 bg-surface px-2.5 py-0.5 font-mono text-[11px] font-bold text-ink hover:border-acm"
          >
            {open ? "Hide Diff ▲" : "Show Diff ▼"}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-line/15 pt-2">
          {loading && <p className="font-mono text-xs text-ink/65">Loading previous submission #{prevSub.id}…</p>}
          {error && <p className="font-mono text-xs text-rose-800 dark:text-rose-200">{error}</p>}
          {!loading && !error && fileDiffs && fileDiffs.length === 0 && (
            <p className="font-mono text-xs text-ink/75">
              Previous submission #{prevSub.id} has no source files available to compare.
            </p>
          )}
          {!loading && !error && fileDiffs && fileDiffs.length > 0 && (
            allIdentical ? (
              <p className="font-mono text-xs text-ink/75">
                Identical source code to previous submission #{prevSub.id}.
              </p>
            ) : (
              <div className="space-y-3">
                {fileDiffs.map((fileDiff) => {
                  if (fileDiff.result.identical && fileDiffs.length > 1) return null;
                  const headerLabel =
                    fileDiff.prevFilename && fileDiff.currFilename && fileDiff.prevFilename !== fileDiff.currFilename
                      ? `${fileDiff.prevFilename} → ${fileDiff.currFilename}`
                      : fileDiff.currFilename ?? `${fileDiff.prevFilename} (removed)`;
                  return (
                    <div key={fileDiff.key} className="space-y-1">
                      {(fileDiffs.length > 1 ||
                        (fileDiff.prevFilename && fileDiff.prevFilename !== fileDiff.currFilename)) && (
                        <p className="font-mono text-[11px] font-semibold text-ink/75">{headerLabel}</p>
                      )}
                      {fileDiff.result.truncated && (
                        <p className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                          Large change block — showing bounded diff preview.
                        </p>
                      )}
                      <div className="max-h-80 overflow-auto border border-line/20 bg-surface font-mono text-[11px] leading-relaxed">
                        {fileDiff.entries.map((entry, idx) => {
                          if (entry.kind === "collapsed") {
                            return (
                              <div
                                key={`c-${idx}`}
                                className="border-y border-line/10 bg-panel/60 px-3 py-0.5 text-center text-[10px] text-ink/55"
                              >
                                ··· {entry.hiddenCount} unchanged line{entry.hiddenCount === 1 ? "" : "s"} ···
                              </div>
                            );
                          }
                          const { line } = entry;
                          const rowClass =
                            line.kind === "add"
                              ? "bg-emerald-500/15 text-emerald-950 dark:text-emerald-200"
                              : line.kind === "del"
                                ? "bg-rose-500/15 text-rose-950 dark:text-rose-200"
                                : "text-ink/80";
                          const marker = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
                          return (
                            <div key={`l-${idx}`} className={`flex whitespace-pre ${rowClass}`}>
                              <span className="w-9 shrink-0 select-none border-r border-line/10 px-1.5 text-right text-[10px] opacity-55">
                                {line.oldLine ?? ""}
                              </span>
                              <span className="w-9 shrink-0 select-none border-r border-line/10 px-1.5 text-right text-[10px] opacity-55">
                                {line.newLine ?? ""}
                              </span>
                              <span className="w-5 shrink-0 select-none text-center font-bold">{marker}</span>
                              <span className="flex-1 pr-3">{line.text}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
}

type QueueFilter = "action" | "submissions" | "clarifications" | "all";

type QueueItem =
  | {
      kind: "submission";
      key: string;
      needsAction: boolean;
      sortMs: number;
      sub: JudgeSubRow;
    }
  | {
      kind: "clarification";
      key: string;
      needsAction: boolean;
      sortMs: number;
      thread: JudgeClarThread;
    };

function clarNeedsReply(t: JudgeClarThread): boolean {
  return t.kind === "question" && !t.answered;
}

function clarTeamLabel(t: JudgeClarThread): string {
  return t.fromTeamName ?? t.toTeamName ?? "All Teams";
}

function formatDesk(lab: string | null, seat: string | null): string | null {
  const parts = [lab, seat].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatAgeShort(isoOrMs: string | number, nowMs: number): string {
  const ts = typeof isoOrMs === "number" ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts) || nowMs <= 0) return "";
  const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

export function JudgeConsoleClient({
  contest,
  baseUrl = "",
  initialTheme = "system",
  currentUserId,
  canManage,
  canDelegateJudges = false,
  canManagePolicy = false,
  canBalloons,
  canApproveJudges = false,
  canGrantDomjudge = false,
  canOpenDomjudge = false,
  isLabJudgePass = false,
  judgeDisplayName = "",
  initialOpenSharePanel = false,
  initialJudgesCanDelegatePolicy = false,
  initialJudgeInvite = null,
  initialPendingJudgeRequests = [],
  initialActiveLabPasses = [],
  initialJudgeStaff = [],
  pushPublicKey,
  initialServerNowMs,
  initialDomjudgeError,
  isNativeBackend = false,
  initialClarAutoArchiveMinutes = 0,
  initialClarificationCounts,
  initialHasMoreClarifications = false,
  initialTotalSubmissionsCount,
  problems,
  teams,
  initialThreads,
  initialSubmissions,
  initialSubmissionHandlers = {},
  initialJudgeNotes = {},
  initialProblemHealth,
  initialDomjudgeHealth,
  initialUnclaimedBalloonsCount,
}: {
  contest: {
    slug: string;
    shortCode?: string;
    title: string;
    status: string;
    judgingMode: IcpcJudgingMode;
    ideRestrictions: IdeContestRestrictions;
  };
  baseUrl?: string;
  initialTheme?: "system" | "light" | "dark";
  currentUserId: string;
  canManage: boolean;
  canDelegateJudges?: boolean;
  canManagePolicy?: boolean;
  canBalloons: boolean;
  canApproveJudges?: boolean;
  canGrantDomjudge?: boolean;
  canOpenDomjudge?: boolean;
  isLabJudgePass?: boolean;
  judgeDisplayName?: string;
  initialOpenSharePanel?: boolean;
  initialJudgesCanDelegatePolicy?: boolean;
  initialJudgeInvite?: IcpcJudgeInviteAdminView | null;
  initialPendingJudgeRequests?: JudgeRequestItem[];
  initialActiveLabPasses?: JudgeRequestItem[];
  initialJudgeStaff?: JudgeRosterMember[];
  pushPublicKey: string | null;
  initialServerNowMs: number;
  initialDomjudgeError: string | null;
  isNativeBackend?: boolean;
  initialClarAutoArchiveMinutes?: ClarAutoArchiveMinutes;
  initialClarificationCounts?: JudgeClarificationCounts;
  initialHasMoreClarifications?: boolean;
  initialTotalSubmissionsCount?: number;
  problems: Array<{
    id: string;
    letter: string;
    title: string;
    judgingMode: IcpcJudgingMode;
    statementVersion?: number;
  }>;
  teams: JudgeTeamOption[];
  initialThreads: JudgeClarThread[];
  initialSubmissions: JudgeSubRow[];
  initialSubmissionHandlers?: SubmissionHandlersMap;
  initialJudgeNotes?: JudgeHandoffNotesMap;
  initialProblemHealth: ProblemHealthRow[];
  initialDomjudgeHealth: JudgeDomjudgeHealth;
  initialUnclaimedBalloonsCount: number;
}) {
  const router = useRouter();

  // Live synced state
  const [liveProblems, setLiveProblems] = useState(problems);
  const liveProblemsRef = useRef(liveProblems);
  useEffect(() => {
    liveProblemsRef.current = liveProblems;
  }, [liveProblems]);
  const [threads, setThreads] = useState<JudgeClarThread[]>(initialThreads);
  const [submissions, setSubmissions] = useState<JudgeSubRow[]>(initialSubmissions);
  const [nativeBackendLive, setNativeBackendLive] = useState<boolean>(isNativeBackend);
  const [clarAutoArchiveMinutes, setClarAutoArchiveMinutes] = useState<ClarAutoArchiveMinutes>(
    initialClarAutoArchiveMinutes,
  );
  const [clarCountsServer, setClarCountsServer] = useState<JudgeClarificationCounts | null>(
    initialClarificationCounts ?? null,
  );
  const [hasMoreClarificationsServer, setHasMoreClarificationsServer] = useState<boolean>(
    initialHasMoreClarifications,
  );
  const [totalSubmissionsCount, setTotalSubmissionsCount] = useState<number>(
    initialTotalSubmissionsCount ?? initialSubmissions.length,
  );
  const [clarTab, setClarTab] = useState<JudgeClarTab>("open");
  const [clarVisibleLimit, setClarVisibleLimit] = useState<number>(CLAR_PAGE_SIZE);
  const [extraClarThreads, setExtraClarThreads] = useState<JudgeClarThread[]>([]);
  const [clarPageCursor, setClarPageCursor] = useState<string | null>(null);
  const [clarPageHasMore, setClarPageHasMore] = useState<boolean>(false);
  const [clarPageLoading, setClarPageLoading] = useState<boolean>(false);
  const [clarPageActive, setClarPageActive] = useState<boolean>(false);

  // Server-side filtered submission search (for inspecting any of 10,000+ contest submissions)
  const [subVerdictFilter, setSubVerdictFilter] = useState<string>("ALL");
  const [serverSubResults, setServerSubResults] = useState<JudgeSubRow[] | null>(null);
  const [serverSubNextCursor, setServerSubNextCursor] = useState<string | null>(null);
  const [serverSubHasMore, setServerSubHasMore] = useState<boolean>(false);
  const [serverSubLoading, setServerSubLoading] = useState<boolean>(false);
  const judgingSummary = useMemo(
    () => summarizeContestJudgingModes(contest.judgingMode, liveProblems),
    [contest.judgingMode, liveProblems],
  );
  const isHybrid = judgingSummary.hasManual || submissions.some((s) => isManualJudgingMode(s.judgingMode));
  const [submissionHandlers, setSubmissionHandlers] = useState<SubmissionHandlersMap>(initialSubmissionHandlers);
  const [judgeNotes, setJudgeNotes] = useState<JudgeHandoffNotesMap>(initialJudgeNotes);
  const [handoffDraft, setHandoffDraft] = useState("");
  const [savingHandoffNote, setSavingHandoffNote] = useState(false);
  const activeSubIdRef = useRef<string | null>(null);
  const [domjudgeHealth, setDomjudgeHealth] = useState<JudgeDomjudgeHealth>(initialDomjudgeHealth);
  const [domjudgeError, setDomjudgeError] = useState<string | null>(initialDomjudgeError);
  const [unclaimedBalloons, setUnclaimedBalloons] = useState(initialUnclaimedBalloonsCount);
  const [problemHealth, setProblemHealth] = useState<ProblemHealthRow[]>(initialProblemHealth);
  const [pendingJudgeReqs, setPendingJudgeReqs] = useState<JudgeRequestItem[]>(initialPendingJudgeRequests);
  const [activeLabPasses, setActiveLabPasses] = useState<JudgeRequestItem[]>(initialActiveLabPasses);
  const [judgeStaff, setJudgeStaff] = useState<JudgeRosterMember[]>(initialJudgeStaff);
  const [judgeInvite, setJudgeInvite] = useState<IcpcJudgeInviteAdminView | null>(initialJudgeInvite);
  const [judgesCanDelegatePolicy, setJudgesCanDelegatePolicy] = useState<boolean>(initialJudgesCanDelegatePolicy);
  const [canApproveLive, setCanApproveLive] = useState<boolean>(canApproveJudges);
  const [canDelegateLive, setCanDelegateLive] = useState<boolean>(canDelegateJudges);
  const [showSharePanel, setShowSharePanel] = useState<boolean>(initialOpenSharePanel);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [recentSubIds, setRecentSubIds] = useState<Set<string>>(() => new Set());
  const sseConnectedRef = useRef(false);
  const hasPendingSubsRef = useRef(
    initialSubmissions.some((s) => s.verdict === "PENDING" || s.verdict === "JUDGING"),
  );
  const reschedulePollRef = useRef<((delayMs: number) => void) | null>(null);
  const knownSubIdsRef = useRef<Set<string>>(new Set(initialSubmissions.map((s) => s.id)));
  const recentSubTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [judgeReqDomjudgeMap, setJudgeReqDomjudgeMap] = useState<Record<string, boolean>>({});
  const [judgeReqPending, startJudgeReqTransition] = useTransition();
  const [judgeReqFlash, setJudgeReqFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [endingLabSession, setEndingLabSession] = useState(false);
  const [confirmEndLab, setConfirmEndLab] = useState(false);
  const [labLogoutError, setLabLogoutError] = useState<string | null>(null);
  const [labSessionRevoked, setLabSessionRevoked] = useState(false);
  const knownJudgeReqIdsRef = useRef<Set<string>>(new Set(initialPendingJudgeRequests.map((r) => r.id)));
  const [serverNowMs, setServerNowMs] = useState(initialServerNowMs);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState(initialServerNowMs);
  const [syncing, setSyncing] = useState(false);

  // RAM-only browser caches (never persisted to localStorage/IndexedDB so shared lab PCs never retain secret testcases)
  const [testcaseLru] = useState<MemoryLru<ExtractedTestcasePreview[]>>(() => createMemoryLru(16));
  const [inspectionLru] = useState<MemoryLru<CachedInspectionEntry>>(() => createMemoryLru(16));
  const prefetchInFlightRef = useRef<
    Map<string, { sig: string; promise: Promise<SubmissionInspection | null> }>
  >(new Map());
  const cacheEpochRef = useRef(0);
  const sandboxAutoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLiveEtagRef = useRef<string | null>(null);

  // Queue & selection state
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("action");
  const [problemFilter, setProblemFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [autoAdvance, setAutoAdvance] = useState(true);
  const autoAdvanceRef = useRef(true);
  const [customTemplates, setCustomTemplates] = useState<string[]>([]);
  const [sourceCache, setSourceCache] = useState<Record<string, CachedSourceFiles>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    const firstAwaiting = isHybrid ? initialSubmissions.find((s) => s.verdict === "AWAITING_REVIEW") : null;
    if (firstAwaiting) return `sub:${firstAwaiting.id}`;
    const firstClar = initialThreads.find((t) => clarNeedsReply(t) && !t.claimedByUserId);
    if (firstClar) return `clar:${firstClar.id}`;
    if (initialSubmissions[0]) return `sub:${initialSubmissions[0].id}`;
    if (initialThreads[0]) return `clar:${initialThreads[0].id}`;
    return null;
  });

  // UI chrome state
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showIdeLocks, setShowIdeLocks] = useState(false);
  const [showPushPanel, setShowPushPanel] = useState(false);
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [ideRestrictions, setIdeRestrictions] = useState<IdeContestRestrictions>(contest.ideRestrictions);
  const [savingLocks, setSavingLocks] = useState(false);
  const [pending, startTransition] = useTransition();

  // Submission inspector state
  const [inspection, setInspection] = useState<SubmissionInspection | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [selectedOrdinal, setSelectedOrdinal] = useState<number | null>(null);
  const [runOutputs, setRunOutputs] = useState<Record<number, TestcaseRunOutput>>({});
  const [runningOrdinals, setRunningOrdinals] = useState<Set<number>>(() => new Set());
  const [stagedVerdict, setStagedVerdict] = useState<IcpcManualVerdict | null>(null);
  const [verdictNote, setVerdictNote] = useState("");
  const [savingVerdict, setSavingVerdict] = useState(false);
  const [verdictConflict, setVerdictConflict] = useState<string | null>(null);
  const [showOverrideModal, setShowOverrideModal] = useState<{
    sub: JudgeSubRow;
    verdict: IcpcManualVerdict;
    reason: string;
    impact: string;
  } | null>(null);
  const [showAuditHistory, setShowAuditHistory] = useState(false);

  // Clarification reply state
  const [replyText, setReplyText] = useState("");
  const [replyBroadcast, setReplyBroadcast] = useState(false);
  const [pendingBroadcastConfirm, setPendingBroadcastConfirm] = useState<{
    mode: "reply" | "compose" | "promote";
    text: string;
    replyToId?: string | null;
    problemId?: string | null;
    severity?: "info" | "warning" | "urgent";
  } | null>(null);

  // Compose modal state (proactive broadcast or direct team message)
  const [composeMode, setComposeMode] = useState<"broadcast" | "direct">("broadcast");
  const [composeTeamDjId, setComposeTeamDjId] = useState(
    isNativeBackend
      ? (teams[0]?.id ?? "")
      : (teams.find((t) => t.domjudgeTeamId)?.domjudgeTeamId ?? ""),
  );
  const [composeTeamSearch, setComposeTeamSearch] = useState("");
  const [composeProblemId, setComposeProblemId] = useState("");
  const [composeText, setComposeText] = useState("");

  // Refs for race-free async operations
  const soundEnabledRef = useRef(true);
  const inspectSeqRef = useRef(0);
  const savingVerdictRef = useRef(false);
  const knownAwaitingRef = useRef<Set<string>>(
    new Set(isHybrid ? initialSubmissions.filter((s) => s.verdict === "AWAITING_REVIEW").map((s) => s.id) : []),
  );
  const knownUnclaimedClarsRef = useRef<Set<string>>(
    new Set(initialThreads.filter((t) => clarNeedsReply(t) && !t.claimedByUserId).map((t) => t.id)),
  );
  const autoClaimedRef = useRef<Set<string>>(new Set());
  const baseTitleRef = useRef<string>("");

  const templatesStorageKey = `pxl:icpc:judge-templates:${contest.slug}`;

  const clearSensitiveRefs = useCallback(() => {
    cacheEpochRef.current += 1;
    inspectSeqRef.current += 1;
    testcaseLru.clear();
    inspectionLru.clear();
    prefetchInFlightRef.current.clear();
    lastLiveEtagRef.current = null;
    if (sandboxAutoTimerRef.current) {
      clearTimeout(sandboxAutoTimerRef.current);
      sandboxAutoTimerRef.current = null;
    }
    if (nextPrefetchTimerRef.current) {
      clearTimeout(nextPrefetchTimerRef.current);
      nextPrefetchTimerRef.current = null;
    }
    if (hoverPrefetchTimerRef.current) {
      clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, [testcaseLru, inspectionLru]);

  const wipeSensitiveMemoryCaches = useCallback(() => {
    clearSensitiveRefs();
    setSourceCache({});
    setInspection(null);
    setRunOutputs({});
    setRunningOrdinals(new Set());
  }, [clearSensitiveRefs]);

  // Wipe RAM-only testcase & inspection caches on contest switch or unmount
  useEffect(() => {
    lastLiveEtagRef.current = null;
    return () => {
      clearSensitiveRefs();
    };
  }, [contest.slug, clearSensitiveRefs]);

  const toggleAutoAdvance = useCallback(() => {
    setAutoAdvance((prev) => {
      const next = !prev;
      autoAdvanceRef.current = next;
      try {
        localStorage.setItem(JUDGE_AUTO_ADVANCE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Load sound/auto-advance preferences and saved custom quick-reply templates once per contest
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const stored = localStorage.getItem(JUDGE_SOUND_KEY);
        if (stored === "0") {
          soundEnabledRef.current = false;
          setSoundEnabled(false);
        }
        const storedAuto = localStorage.getItem(JUDGE_AUTO_ADVANCE_KEY);
        if (storedAuto === "0") {
          autoAdvanceRef.current = false;
          setAutoAdvance(false);
        }
        const rawTpls = localStorage.getItem(templatesStorageKey);
        if (rawTpls) {
          const parsed = JSON.parse(rawTpls) as unknown;
          if (Array.isArray(parsed)) {
            setCustomTemplates(
              parsed
                .filter((x): x is string => typeof x === "string" && x.trim().length >= 2)
                .map((x) => x.trim().slice(0, 300))
                .slice(0, MAX_CUSTOM_TEMPLATES),
            );
          } else {
            setCustomTemplates([]);
          }
        } else {
          setCustomTemplates([]);
        }
      } catch {
        setCustomTemplates([]);
      }
      baseTitleRef.current = document.title;
    }, 0);
    return () => clearTimeout(t);
  }, [templatesStorageKey]);

  const handleSaveCustomTemplate = useCallback(
    (rawText: string) => {
      const clean = rawText.trim().slice(0, 300);
      if (clean.length < 3) return;
      if (QUICK_REPLIES.some((q) => q.toLowerCase() === clean.toLowerCase())) return;
      if (customTemplates.some((t) => t.toLowerCase() === clean.toLowerCase())) return;
      const next = [clean, ...customTemplates].slice(0, MAX_CUSTOM_TEMPLATES);
      setCustomTemplates(next);
      try {
        localStorage.setItem(templatesStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [customTemplates, templatesStorageKey],
  );

  const handleRemoveCustomTemplate = useCallback(
    (tpl: string) => {
      const next = customTemplates.filter((item) => item !== tpl);
      setCustomTemplates(next);
      try {
        localStorage.setItem(templatesStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [customTemplates, templatesStorageKey],
  );

  const handleCacheSourceFiles = useCallback((submissionId: string, files: CachedSourceFiles) => {
    setSourceCache((prev) => {
      const next = { ...prev, [submissionId]: files };
      const keys = Object.keys(next);
      if (keys.length > 50) {
        delete next[keys[0]];
      }
      return next;
    });
  }, []);

  const notify = useCallback((res: { ok: boolean; message?: string; error?: string }) => {
    setFlash({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Saved.") : (res.error ?? "Action failed."),
    });
  }, []);

  const mergedThreads = useMemo(() => {
    if (extraClarThreads.length === 0) return threads;
    const byId = new Map<string, JudgeClarThread>();
    for (const t of threads) byId.set(t.id, t);
    for (const t of extraClarThreads) {
      if (!byId.has(t.id)) byId.set(t.id, t);
    }
    return Array.from(byId.values());
  }, [threads, extraClarThreads]);

  const mergedSubmissions = useMemo(() => {
    if (!serverSubResults || serverSubResults.length === 0) return submissions;
    const byId = new Map<string, JudgeSubRow>();
    for (const s of serverSubResults) byId.set(s.id, s);
    for (const s of submissions) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    return Array.from(byId.values());
  }, [submissions, serverSubResults]);

  const clarTabCounts = useMemo<JudgeClarificationCounts>(() => {
    if (clarCountsServer) return clarCountsServer;
    const c: JudgeClarificationCounts = { open: 0, answered: 0, broadcasts: 0, archived: 0, total: threads.length };
    for (const t of threads) {
      c[classifyJudgeClarThread(t, clarAutoArchiveMinutes, serverNowMs)] += 1;
    }
    return c;
  }, [clarCountsServer, threads, clarAutoArchiveMinutes, serverNowMs]);

  // Build unified queue items (overlaying fresh live rows onto any active server-paged results so mutations reflect immediately)
  const allQueueItems = useMemo<QueueItem[]>(() => {
    const liveSubById = new Map(submissions.map((s) => [s.id, s]));
    const subSource =
      queueFilter === "submissions" && serverSubResults !== null
        ? serverSubResults.map((s) => liveSubById.get(s.id) ?? s)
        : mergedSubmissions;
    const subItems: QueueItem[] = subSource.map((s) => ({
      kind: "submission",
      key: `sub:${s.id}`,
      needsAction: isHybrid && s.verdict === "AWAITING_REVIEW",
      sortMs: s.time ? Date.parse(s.time) || 0 : 0,
      sub: s,
    }));
    const liveThreadById = new Map(threads.map((t) => [t.id, t]));
    const clarSource =
      queueFilter === "clarifications" && clarPageActive
        ? extraClarThreads.map((t) => liveThreadById.get(t.id) ?? t)
        : mergedThreads;
    const clarItems: QueueItem[] = clarSource.map((t) => ({
      kind: "clarification",
      key: `clar:${t.id}`,
      needsAction: Boolean(clarNeedsReply(t) && (!t.claimedByUserId || t.claimedByUserId === currentUserId)),
      sortMs: Date.parse(t.time) || 0,
      thread: t,
    }));

    // Order: Needs-action clarifications & awaiting submissions first, then recent history
    return [...clarItems, ...subItems].sort((a, b) => {
      if (a.needsAction !== b.needsAction) return a.needsAction ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === "clarification" ? -1 : 1;
      if (a.kind === "clarification" && b.kind === "clarification") {
        // Oldest waiting clarification first so nobody gets starved; answered/archived newest first
        return a.needsAction ? a.sortMs - b.sortMs : b.sortMs - a.sortMs;
      }
      return b.sortMs - a.sortMs;
    });
  }, [
    submissions,
    threads,
    mergedSubmissions,
    mergedThreads,
    serverSubResults,
    extraClarThreads,
    queueFilter,
    clarPageActive,
    isHybrid,
    currentUserId,
  ]);

  const counts = useMemo(() => {
    const awaitingSubs = isHybrid ? submissions.filter((s) => s.verdict === "AWAITING_REVIEW").length : 0;
    const openClars = threads.filter(
      (t) => clarNeedsReply(t) && (!t.claimedByUserId || t.claimedByUserId === currentUserId),
    ).length;
    const activeClars = clarTabCounts.open + clarTabCounts.answered + clarTabCounts.broadcasts;
    return {
      action: awaitingSubs + openClars,
      awaitingSubs,
      openClars,
      submissions: totalSubmissionsCount,
      clarifications: activeClars,
      all: totalSubmissionsCount + activeClars,
    };
  }, [submissions, threads, isHybrid, currentUserId, clarTabCounts, totalSubmissionsCount]);

  const problemQueueCounts = useMemo(() => {
    const tabItems = allQueueItems
      .filter((item) => {
        if (queueFilter === "action" && !item.needsAction) return false;
        if (queueFilter === "submissions" && item.kind !== "submission") return false;
        if (queueFilter === "clarifications") {
          if (item.kind !== "clarification") return false;
          if (!clarPageActive) {
            if (classifyJudgeClarThread(item.thread, clarAutoArchiveMinutes, serverNowMs) !== clarTab) {
              return false;
            }
          }
        }
        if (queueFilter === "all" && item.kind === "clarification") {
          if (isThreadEffectivelyArchived(item.thread, clarAutoArchiveMinutes, serverNowMs)) return false;
        }
        return true;
      })
      .map((item) => ({
        problemLetter: item.kind === "submission" ? item.sub.problemLetter : item.thread.problemLetter,
        needsAction: item.needsAction,
      }));
    return computeProblemQueueCounts(
      tabItems,
      problems.map((p) => p.letter),
    );
  }, [allQueueItems, queueFilter, problems, clarTab, clarPageActive, clarAutoArchiveMinutes, serverNowMs]);

  const effectiveProblemFilter =
    problemFilter === "ALL" || problemQueueCounts.some((pc) => pc.key === problemFilter)
      ? problemFilter
      : "ALL";

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allQueueItems.filter((item) => {
      if (queueFilter === "action" && !item.needsAction) return false;
      if (queueFilter === "submissions") {
        if (item.kind !== "submission") return false;
        if (subVerdictFilter !== "ALL" && item.sub.verdict.toUpperCase() !== subVerdictFilter) {
          return false;
        }
        if (serverSubResults !== null) return true;
      }
      if (queueFilter === "clarifications") {
        if (item.kind !== "clarification") return false;
        if (clarPageActive) return true;
        if (classifyJudgeClarThread(item.thread, clarAutoArchiveMinutes, serverNowMs) !== clarTab) {
          return false;
        }
      }
      if (queueFilter === "all" && item.kind === "clarification") {
        if (isThreadEffectivelyArchived(item.thread, clarAutoArchiveMinutes, serverNowMs)) return false;
      }
      if (effectiveProblemFilter !== "ALL") {
        const letter = item.kind === "submission" ? item.sub.problemLetter : item.thread.problemLetter;
        if (effectiveProblemFilter === "GENERAL") {
          if (letter !== null) return false;
        } else if (letter !== effectiveProblemFilter) {
          return false;
        }
      }
      if (!q) return true;
      if (item.kind === "submission") {
        const s = item.sub;
        return (
          s.id.toLowerCase().includes(q) ||
          s.teamName.toLowerCase().includes(q) ||
          s.problemLetter.toLowerCase().includes(q) ||
          s.verdict.toLowerCase().includes(q) ||
          (s.lab ?? "").toLowerCase().includes(q) ||
          (s.seat ?? "").toLowerCase().includes(q)
        );
      }
      const t = item.thread;
      return (
        clarTeamLabel(t).toLowerCase().includes(q) ||
        (t.problemLetter ?? "").toLowerCase().includes(q) ||
        t.text.toLowerCase().includes(q)
      );
    });
  }, [
    allQueueItems,
    queueFilter,
    effectiveProblemFilter,
    searchQuery,
    clarTab,
    clarPageActive,
    clarAutoArchiveMinutes,
    serverNowMs,
    subVerdictFilter,
    serverSubResults,
  ]);

  const displayedQueue = useMemo(() => {
    if (queueFilter === "clarifications" && !clarPageActive && clarTab !== "open") {
      return filteredQueue.slice(0, clarVisibleLimit);
    }
    return filteredQueue;
  }, [filteredQueue, queueFilter, clarPageActive, clarTab, clarVisibleLimit]);

  const clarFetchSeqRef = useRef(0);
  const subFetchSeqRef = useRef(0);

  const resetClarPageState = useCallback(() => {
    clarFetchSeqRef.current += 1;
    setClarPageActive(false);
    setExtraClarThreads([]);
    setClarPageCursor(null);
    setClarPageHasMore(false);
    setClarPageLoading(false);
  }, []);

  const resetServerSubState = useCallback(() => {
    subFetchSeqRef.current += 1;
    setServerSubResults(null);
    setServerSubNextCursor(null);
    setServerSubHasMore(false);
    setServerSubLoading(false);
  }, []);

  const fetchClarificationsPage = useCallback(
    async (opts: {
      tab: JudgeClarTab;
      append?: boolean;
      seedThreads?: JudgeClarThread[];
      cursor?: string | null;
      query?: string;
      problem?: string;
    }) => {
      if (!nativeBackendLive) return;
      const reqSeq = ++clarFetchSeqRef.current;
      setClarPageLoading(true);
      try {
        const params = new URLSearchParams({
          tab: opts.tab,
          limit: String(CLAR_PAGE_SIZE),
        });
        const q = (opts.query ?? searchQuery).trim();
        if (q) params.set("q", q);
        const prob = opts.problem ?? effectiveProblemFilter;
        if (prob && prob !== "ALL") params.set("problem", prob);
        if (opts.cursor) params.set("cursor", opts.cursor);

        const res = await fetch(
          `/api/icpc/${encodeURIComponent(contest.slug)}/judge/clarifications?${params.toString()}`,
          { cache: "no-store" },
        );
        if (!res.ok || reqSeq !== clarFetchSeqRef.current) return;
        const d = (await res.json()) as {
          ok: boolean;
          threads?: JudgeClarThread[];
          nextCursor?: string | null;
          hasMore?: boolean;
        };
        if (!d.ok || !Array.isArray(d.threads) || reqSeq !== clarFetchSeqRef.current) return;
        setClarPageActive(true);
        setClarPageCursor(d.nextCursor ?? null);
        setClarPageHasMore(Boolean(d.hasMore));
        setExtraClarThreads((prev) => {
          const base = opts.append ? prev : (opts.seedThreads ?? []);
          if (base.length === 0) return d.threads!;
          const seen = new Set(base.map((t) => t.id));
          return [...base, ...d.threads!.filter((t) => !seen.has(t.id))];
        });
      } finally {
        if (reqSeq === clarFetchSeqRef.current) {
          setClarPageLoading(false);
        }
      }
    },
    [contest.slug, nativeBackendLive, searchQuery, effectiveProblemFilter],
  );

  const fetchSubmissionsPage = useCallback(
    async (opts?: { append?: boolean; cursor?: string | null }) => {
      if (!nativeBackendLive) return;
      const reqSeq = ++subFetchSeqRef.current;
      setServerSubLoading(true);
      try {
        const params = new URLSearchParams({ limit: String(CLAR_PAGE_SIZE) });
        const q = searchQuery.trim();
        if (q) params.set("q", q);
        if (effectiveProblemFilter !== "ALL" && effectiveProblemFilter !== "GENERAL") {
          params.set("problem", effectiveProblemFilter);
        }
        if (subVerdictFilter !== "ALL") params.set("verdict", subVerdictFilter);
        if (opts?.cursor) params.set("cursor", opts.cursor);

        const res = await fetch(
          `/api/icpc/${encodeURIComponent(contest.slug)}/judge/submissions?${params.toString()}`,
          { cache: "no-store" },
        );
        if (!res.ok || reqSeq !== subFetchSeqRef.current) return;
        const d = (await res.json()) as {
          ok: boolean;
          submissions?: JudgeSubRow[];
          nextCursor?: string | null;
          hasMore?: boolean;
        };
        if (!d.ok || !Array.isArray(d.submissions) || reqSeq !== subFetchSeqRef.current) return;
        setServerSubNextCursor(d.nextCursor ?? null);
        setServerSubHasMore(Boolean(d.hasMore));
        setServerSubResults((prev) => {
          if (!opts?.append || !prev) return d.submissions!;
          const seen = new Set(prev.map((s) => s.id));
          return [...prev, ...d.submissions!.filter((s) => !seen.has(s.id))];
        });
      } finally {
        if (reqSeq === subFetchSeqRef.current) {
          setServerSubLoading(false);
        }
      }
    },
    [contest.slug, nativeBackendLive, searchQuery, effectiveProblemFilter, subVerdictFilter],
  );

  const activeItem = useMemo(
    () => allQueueItems.find((i) => i.key === selectedKey) ?? displayedQueue[0] ?? null,
    [allQueueItems, selectedKey, displayedQueue],
  );

  const [liveAlert, setLiveAlert] = useState<{ kind: string; text: string; key?: string } | null>(null);
  const [pollError, setPollError] = useState(false);

  // Backlog badge in browser tab title
  const backlog = useMemo(
    () =>
      computeJudgeBacklog({
        awaitingReview: isHybrid
          ? submissions
              .filter((s) => s.verdict === "AWAITING_REVIEW")
              .map((s) => ({ id: s.id, time: s.time }))
          : [],
        unclaimedClars: threads
          .filter((t) => clarNeedsReply(t) && !t.claimedByUserId)
          .map((t) => ({ id: t.id, time: t.time })),
        nowMs: serverNowMs,
      }),
    [threads, submissions, isHybrid, serverNowMs],
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const base = baseTitleRef.current || `Judge · ${contest.title}`;
    document.title = backlog.totalCount > 0 ? `(${backlog.totalCount}!) ${base}` : base;
  }, [backlog.totalCount, contest.title]);

  // Live polling & real-time SSE reconciliation with single-flight coalescing
  const liveInFlightRef = useRef(false);
  const liveQueuedRef = useRef(false);
  const fetchLiveRef = useRef<() => Promise<void>>(async () => {});

  const fetchLive = useCallback(async () => {
    if (liveInFlightRef.current) {
      liveQueuedRef.current = true;
      return;
    }
    liveInFlightRef.current = true;
    setSyncing(true);
    try {
      const activeSubParam = encodeURIComponent(activeSubIdRef.current ?? "");
      const headers: HeadersInit | undefined = lastLiveEtagRef.current
        ? { "If-None-Match": lastLiveEtagRef.current }
        : undefined;
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(contest.slug)}/judge/live?activeSub=${activeSubParam}`,
        { cache: "no-store", headers },
      );
      if (res.status === 401) {
        wipeSensitiveMemoryCaches();
        if (isLabJudgePass) {
          setLabSessionRevoked(true);
        }
        setPollError(true);
        return;
      }
      if (res.status === 304) {
        const nextTag = res.headers.get("etag");
        if (nextTag) lastLiveEtagRef.current = nextTag;
        const headerNow = Number(res.headers.get("x-server-now"));
        const now = Number.isFinite(headerNow) && headerNow > 0 ? headerNow : Date.now();
        setPollError(false);
        setServerNowMs(now);
        setLastSyncedAtMs(now);
        return;
      }
      if (!res.ok) {
        setPollError(true);
        return;
      }
      const nextTag = res.headers.get("etag");
      if (nextTag) lastLiveEtagRef.current = nextTag;
      const d = (await res.json()) as {
        ok?: boolean;
        serverNowMs?: number;
        isNativeBackend?: boolean;
        clarAutoArchiveMinutes?: ClarAutoArchiveMinutes;
        clarificationCounts?: JudgeClarificationCounts;
        hasMoreClarifications?: boolean;
        totalSubmissionsCount?: number;
        problems?: Array<{
          id: string;
          letter: string;
          title: string;
          judgingMode: IcpcJudgingMode;
          statementVersion?: number;
        }>;
        threads?: JudgeClarThread[];
        submissions?: JudgeSubRow[];
        submissionHandlers?: SubmissionHandlersMap;
        judgeNotes?: JudgeHandoffNotesMap;
        problemHealth?: ProblemHealthRow[];
        domjudgeHealth?: JudgeDomjudgeHealth;
        unclaimedBalloonsCount?: number;
        domjudgeError?: string | null;
        clarificationsOk?: boolean;
        submissionsOk?: boolean;
        canApproveJudges?: boolean;
        canDelegateJudges?: boolean;
        pendingJudgeRequests?: JudgeRequestItem[];
        activeLabPasses?: JudgeRequestItem[];
        judgeInvite?: IcpcJudgeInviteAdminView | null;
        judgesCanDelegatePolicy?: boolean;
        judgeStaff?: JudgeRosterMember[];
      };
      if (!d.ok) {
        setPollError(true);
        return;
      }
      setPollError(false);
      const now = d.serverNowMs ?? Date.now();
      setServerNowMs(now);
      setLastSyncedAtMs(now);
      if (typeof d.isNativeBackend === "boolean") setNativeBackendLive(d.isNativeBackend);
      if (d.clarAutoArchiveMinutes === 0 || d.clarAutoArchiveMinutes === 30 || d.clarAutoArchiveMinutes === 60) {
        setClarAutoArchiveMinutes(d.clarAutoArchiveMinutes);
      }
      if (d.clarificationCounts) setClarCountsServer(d.clarificationCounts);
      if (typeof d.hasMoreClarifications === "boolean") {
        setHasMoreClarificationsServer(d.hasMoreClarifications);
      }
      if (typeof d.totalSubmissionsCount === "number") {
        setTotalSubmissionsCount(d.totalSubmissionsCount);
      }
      setDomjudgeError(d.domjudgeError ?? null);
      if (d.domjudgeHealth) setDomjudgeHealth(d.domjudgeHealth);
      if (Array.isArray(d.problemHealth)) setProblemHealth(d.problemHealth);
      if (d.submissionHandlers && typeof d.submissionHandlers === "object") {
        setSubmissionHandlers(d.submissionHandlers);
      }
      if (d.judgeNotes && typeof d.judgeNotes === "object") {
        setJudgeNotes(d.judgeNotes);
      }
      const nextCanApprove =
        typeof d.canApproveJudges === "boolean" ? d.canApproveJudges : canApproveLive;
      const nextCanDelegate =
        typeof d.canDelegateJudges === "boolean" ? d.canDelegateJudges : canDelegateLive;
      if (typeof d.canApproveJudges === "boolean") {
        setCanApproveLive(d.canApproveJudges);
      }
      if (typeof d.canDelegateJudges === "boolean") {
        setCanDelegateLive(d.canDelegateJudges);
      }
      if (!nextCanApprove && !nextCanDelegate) {
        setShowSharePanel(false);
      }
      if (Array.isArray(d.activeLabPasses)) {
        setActiveLabPasses(d.activeLabPasses);
      }
      if ("judgeInvite" in d) {
        setJudgeInvite(d.judgeInvite ?? null);
      }
      if (typeof d.judgesCanDelegatePolicy === "boolean") {
        setJudgesCanDelegatePolicy(d.judgesCanDelegatePolicy);
      }
      if (Array.isArray(d.judgeStaff)) {
        setJudgeStaff(d.judgeStaff);
      }

      const alerts: Array<{ kind: string; text: string; key?: string }> = [];

      if (Array.isArray(d.problems)) {
        setLiveProblems(d.problems);
      }

      if (Array.isArray(d.pendingJudgeRequests)) {
        const addedReqs = d.pendingJudgeRequests.filter((r) => !knownJudgeReqIdsRef.current.has(r.id));
        if (addedReqs.length > 0) {
          alerts.push({
            kind: "judge_req",
            text:
              addedReqs.length === 1
                ? `⚖️ Judge approval needed: ${addedReqs[0].displayName} (${addedReqs[0].pairingCode})`
                : `⚖️ ${addedReqs.length} new judge approval requests`,
          });
        }
        knownJudgeReqIdsRef.current = new Set(d.pendingJudgeRequests.map((r) => r.id));
        setPendingJudgeReqs(d.pendingJudgeRequests);
      }

      if (d.clarificationsOk !== false && Array.isArray(d.threads)) {
        const nextUnclaimed = d.threads.filter((t) => clarNeedsReply(t) && !t.claimedByUserId);
        const addedClars = nextUnclaimed.filter((t) => !knownUnclaimedClarsRef.current.has(t.id));
        if (addedClars.length > 0) {
          const first = addedClars[0];
          alerts.push({
            kind: "clar",
            key: `clar:${first.id}`,
            text:
              addedClars.length === 1
                ? `❓ New clarification from ${clarTeamLabel(first)}`
                : `❓ ${addedClars.length} new clarifications awaiting reply`,
          });
        }
        knownUnclaimedClarsRef.current = new Set(nextUnclaimed.map((t) => t.id));
        setThreads(d.threads);
      }

      if (d.submissionsOk !== false && Array.isArray(d.submissions)) {
        const newlyArrivedSubs = d.submissions.filter((s) => !knownSubIdsRef.current.has(s.id));
        knownSubIdsRef.current = new Set(d.submissions.map((s) => s.id));
        const hadPending = hasPendingSubsRef.current;
        const hasPendingNow = d.submissions.some(
          (s) => s.verdict === "PENDING" || s.verdict === "JUDGING",
        );
        hasPendingSubsRef.current = hasPendingNow;
        if (!hadPending && hasPendingNow) {
          reschedulePollRef.current?.(LIVE_POLL_JUDGING_MS);
        }

        if (newlyArrivedSubs.length > 0) {
          setRecentSubIds((prev) => {
            const next = new Set(prev);
            for (const s of newlyArrivedSubs) next.add(s.id);
            return next;
          });
          for (const s of newlyArrivedSubs) {
            const prevTimer = recentSubTimersRef.current.get(s.id);
            if (prevTimer) clearTimeout(prevTimer);
            const t = setTimeout(() => {
              recentSubTimersRef.current.delete(s.id);
              setRecentSubIds((prev) => {
                if (!prev.has(s.id)) return prev;
                const next = new Set(prev);
                next.delete(s.id);
                return next;
              });
            }, 4_500);
            recentSubTimersRef.current.set(s.id, t);
          }
        }

        const nextIsHybrid =
          isHybrid || d.submissions.some((s) => isManualJudgingMode(s.judgingMode));
        if (nextIsHybrid) {
          const nextAwaiting = d.submissions.filter((s) => s.verdict === "AWAITING_REVIEW");
          const addedSubs = nextAwaiting.filter((s) => !knownAwaitingRef.current.has(s.id));
          if (addedSubs.length > 0) {
            const first = addedSubs[0];
            alerts.push({
              kind: "review",
              key: `sub:${first.id}`,
              text:
                addedSubs.length === 1
                  ? `⚖️ New submission awaiting review — Problem ${first.problemLetter} (${first.teamName})`
                  : `⚖️ ${addedSubs.length} new submissions awaiting review`,
            });
          }
          knownAwaitingRef.current = new Set(nextAwaiting.map((s) => s.id));
        } else if (newlyArrivedSubs.length > 0) {
          const first = newlyArrivedSubs[0];
          alerts.push({
            kind: "submission",
            key: `sub:${first.id}`,
            text:
              newlyArrivedSubs.length === 1
                ? `New submission #${first.id} — Prob ${first.problemLetter} (${first.teamName})`
                : `${newlyArrivedSubs.length} new submissions arrived`,
          });
        }
        setSubmissions(d.submissions);
      }

      // Keep Tools balloon counter updated silently (balloon runners handle their own /balloons alerts)
      if (typeof d.unclaimedBalloonsCount === "number") {
        setUnclaimedBalloons(d.unclaimedBalloonsCount);
      }

      if (alerts.length > 0) {
        const primary = alerts[0];
        setLiveAlert(primary);
        if (soundEnabledRef.current) {
          playHubChime("clar");
        }
        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted" &&
          document.visibilityState !== "visible"
        ) {
          try {
            new Notification(`Judge Action Needed · ${contest.title}`, {
              body: primary.text,
              tag: `judge-action-${contest.slug}`,
            });
          } catch {
            // ignore OS notification errors
          }
        }
      }
    } catch {
      setPollError(true);
    } finally {
      liveInFlightRef.current = false;
      setSyncing(false);
      if (liveQueuedRef.current) {
        liveQueuedRef.current = false;
        void fetchLiveRef.current();
      }
    }
  }, [
    contest.slug,
    contest.title,
    isHybrid,
    isLabJudgePass,
    canApproveLive,
    canDelegateLive,
    wipeSensitiveMemoryCaches,
  ]);

  useEffect(() => {
    fetchLiveRef.current = fetchLive;
  }, [fetchLive]);

  // Real-time Server-Sent Events stream for instant submissions, verdicts, clarifications & judge requests
  useEffect(() => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;
    let closed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const es = new EventSource(`/api/icpc/${encodeURIComponent(contest.slug)}/judge/stream`);

    const markConnected = () => {
      if (closed) return;
      sseConnectedRef.current = true;
      setSseConnected(true);
    };

    const onJudgeUpdate = () => {
      if (closed || document.hidden) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      // Desynchronize 200-600ms across open judge tabs to avoid synchronized thundering-herd bursts
      const jitterMs = 200 + Math.floor(Math.random() * 400);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (!closed && !document.hidden) void fetchLiveRef.current();
      }, jitterMs);
    };

    const onEvicted = () => {
      closed = true;
      sseConnectedRef.current = false;
      setSseConnected(false);
      if (debounceTimer) clearTimeout(debounceTimer);
      es.close();
    };

    es.addEventListener("open", markConnected);
    es.addEventListener("ready", markConnected);
    es.addEventListener("judge-update", onJudgeUpdate);
    es.addEventListener("evicted", onEvicted);
    es.onerror = () => {
      if (closed) return;
      sseConnectedRef.current = false;
      setSseConnected(false);
    };

    return () => {
      closed = true;
      sseConnectedRef.current = false;
      if (debounceTimer) clearTimeout(debounceTimer);
      es.close();
    };
  }, [contest.slug]);

  // Clean up any pending highlight timers on unmount
  useEffect(() => {
    const timers = recentSubTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  // Adaptive background reconciliation loop:
  // - 2.5s while any submission is PENDING/JUDGING so DOMjudge verdicts land quickly
  // - 15s background safety reconcile when real-time SSE is connected
  // - 5s fallback polling when SSE is disconnected
  useEffect(() => {
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const nextIntervalMs = () => {
      if (hasPendingSubsRef.current) return LIVE_POLL_JUDGING_MS;
      return sseConnectedRef.current ? LIVE_POLL_SSE_RECONCILE_MS : LIVE_POLL_FALLBACK_MS;
    };

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        if (!document.hidden) await fetchLiveRef.current();
        if (cancelled || gen !== loopGen) return;
        schedule(nextIntervalMs(), gen);
      }, delayMs);
    };

    reschedulePollRef.current = (delayMs: number) => {
      if (!document.hidden && !cancelled) {
        schedule(delayMs, ++loopGen);
      }
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    const onFocus = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    schedule(nextIntervalMs(), ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      loopGen++;
      reschedulePollRef.current = null;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("focus", onFocus);
    };
  }, [contest.slug]);

  // Run Piston sandbox preview on a testcase (supports force re-run bypassing server cache)
  const runOnTestcase = useCallback(
    async (submissionId: string, ordinal: number, expectedSeq?: number, opts?: { force?: boolean }) => {
      const seq = expectedSeq ?? inspectSeqRef.current;
      const epoch = cacheEpochRef.current;
      setRunningOrdinals((prev) => {
        const next = new Set(prev);
        next.add(ordinal);
        return next;
      });
      try {
        const res = await runSubmissionOnTestcaseAction(contest.slug, submissionId, ordinal, opts);
        if (seq !== inspectSeqRef.current || epoch !== cacheEpochRef.current) return;
        if (res.ok) {
          setRunOutputs((prev) => ({ ...prev, [ordinal]: res.data }));
        } else {
          setRunOutputs((prev) => ({
            ...prev,
            [ordinal]: {
              ordinal,
              ok: false,
              verdict: "ERROR",
              stdout: "",
              stderr: "",
              compileOutput: "",
              runtimeMs: null,
              truncated: false,
              error: res.error,
            },
          }));
        }
      } finally {
        if (seq === inspectSeqRef.current && epoch === cacheEpochRef.current) {
          setRunningOrdinals((prev) => {
            if (!prev.has(ordinal)) return prev;
            const next = new Set(prev);
            next.delete(ordinal);
            return next;
          });
        }
      }
    },
    [contest.slug],
  );

  const subStateSig = useCallback((sub: JudgeSubRow) => {
    const prob = liveProblemsRef.current.find(
      (p) => (sub.problemId && p.id === sub.problemId) || p.letter === sub.problemLetter,
    );
    return `${sub.verdict}|${sub.autoVerdict}|${sub.manualVerdict ?? ""}|${sub.manualNote ?? ""}|v${prob?.statementVersion ?? ""}`;
  }, []);

  const isCacheableSubmission = useCallback(
    (sub: JudgeSubRow) => sub.verdict !== "PENDING" && sub.verdict !== "JUDGING",
    [],
  );

  const resolveCachedTestcases = useCallback(
    (sub: JudgeSubRow): { versionKey: string | null; fallback: ExtractedTestcasePreview[] | null } => {
      const prob = liveProblemsRef.current.find(
        (p) => (sub.problemId && p.id === sub.problemId) || p.letter === sub.problemLetter,
      );
      if (!prob || prob.statementVersion == null) return { versionKey: null, fallback: null };
      const vKey = `${prob.id}:v${prob.statementVersion}`;
      const hit = testcaseLru.get(vKey);
      return hit ? { versionKey: vKey, fallback: hit } : { versionKey: null, fallback: null };
    },
    [testcaseLru],
  );

  const hydrateInspectionWithTestcases = useCallback(
    (
      raw: SubmissionInspection,
      fallbackTestcases?: ExtractedTestcasePreview[] | null,
    ): { data: SubmissionInspection; missingCachedTestcases: boolean } => {
      if (raw.problemId && raw.problemStatementVersion != null) {
        const vKey = `${raw.problemId}:v${raw.problemStatementVersion}`;
        if (raw.testcasesCached) {
          const cachedTcs = testcaseLru.get(vKey) ?? fallbackTestcases ?? null;
          if (cachedTcs) {
            testcaseLru.set(vKey, cachedTcs);
            return {
              data: { ...raw, packageTestcases: cachedTcs, testcasesCached: false },
              missingCachedTestcases: false,
            };
          }
          return { data: raw, missingCachedTestcases: true };
        }
        if (raw.packageTestcases.length > 0) {
          testcaseLru.set(vKey, raw.packageTestcases);
        }
      }
      return { data: raw, missingCachedTestcases: false };
    },
    [testcaseLru],
  );

  // Quiet, read-only background prefetch for upcoming/hovered submissions (never runs Piston)
  const prefetchSubmission = useCallback(
    async (sub: JudgeSubRow): Promise<SubmissionInspection | null> => {
      if (!isCacheableSubmission(sub)) return null;
      const sig = subStateSig(sub);
      const cached = inspectionLru.get(sub.id);
      if (cached && cached.stateSig === sig && Date.now() - cached.storedAtMs < INSPECTION_PREFETCH_TTL_MS) {
        return cached.data;
      }
      const existing = prefetchInFlightRef.current.get(sub.id);
      if (existing && existing.sig === sig) return existing.promise;

      const epoch = cacheEpochRef.current;
      const entry = {
        sig,
        promise: null as unknown as Promise<SubmissionInspection | null>,
      };
      const promise = (async (): Promise<SubmissionInspection | null> => {
        try {
          const { versionKey, fallback } = resolveCachedTestcases(sub);
          const res = await inspectSubmissionAction(contest.slug, sub.id, {
            cachedTestcasesVersionKey: versionKey,
          });
          if (epoch !== cacheEpochRef.current || !res.ok) return null;
          const { data: hydrated, missingCachedTestcases } = hydrateInspectionWithTestcases(res.data, fallback);
          if (missingCachedTestcases) return null;
          inspectionLru.set(sub.id, {
            data: hydrated,
            storedAtMs: Date.now(),
            stateSig: sig,
          });
          return hydrated;
        } catch {
          // Prefetch is strictly best-effort
          return null;
        } finally {
          if (prefetchInFlightRef.current.get(sub.id) === entry) {
            prefetchInFlightRef.current.delete(sub.id);
          }
        }
      })();
      entry.promise = promise;
      prefetchInFlightRef.current.set(sub.id, entry);
      return promise;
    },
    [
      contest.slug,
      hydrateInspectionWithTestcases,
      inspectionLru,
      isCacheableSubmission,
      resolveCachedTestcases,
      subStateSig,
    ],
  );

  // Load submission details whenever active submission changes
  const loadSubmissionInspection = useCallback(
    async (sub: JudgeSubRow, opts?: { bypassCache?: boolean }) => {
      const seq = ++inspectSeqRef.current;
      const epoch = cacheEpochRef.current;
      if (sandboxAutoTimerRef.current) {
        clearTimeout(sandboxAutoTimerRef.current);
        sandboxAutoTimerRef.current = null;
      }

      const scheduleAutoSandbox = (data: SubmissionInspection) => {
        if (data.firstFailingOrdinal == null || !shouldAutoRunJudgeSandbox(sub)) return;
        const firstRun = data.runs.find((r) => r.ordinal === data.firstFailingOrdinal);
        if (firstRun && firstRun.verdict.trim().toUpperCase() === "TLE") return;
        const ord = data.firstFailingOrdinal;
        sandboxAutoTimerRef.current = setTimeout(() => {
          sandboxAutoTimerRef.current = null;
          if (seq === inspectSeqRef.current && epoch === cacheEpochRef.current) {
            void runOnTestcase(data.submissionId, ord, seq);
          }
        }, SANDBOX_AUTO_RUN_DEBOUNCE_MS);
      };

      const applyInspection = (hydrated: SubmissionInspection) => {
        setInspection(hydrated);
        handleCacheSourceFiles(hydrated.submissionId, hydrated.files);
        setStagedVerdict(hydrated.manualReview?.verdict ?? sub.manualVerdict ?? null);
        setVerdictNote(hydrated.manualReview?.note ?? sub.manualNote ?? "");
        const firstOrd =
          hydrated.initialRunOutput?.ordinal ??
          hydrated.firstFailingOrdinal ??
          hydrated.packageTestcases[0]?.ordinal ??
          null;
        setSelectedOrdinal(firstOrd);
        if (hydrated.initialRunOutput) {
          setRunOutputs({ [hydrated.initialRunOutput.ordinal]: hydrated.initialRunOutput });
        } else {
          scheduleAutoSandbox(hydrated);
        }
      };

      const sig = subStateSig(sub);
      const canUseCache = !opts?.bypassCache && isCacheableSubmission(sub);
      const cached = canUseCache ? inspectionLru.get(sub.id) : undefined;
      if (cached && cached.stateSig === sig && Date.now() - cached.storedAtMs < INSPECTION_PREFETCH_TTL_MS) {
        const { data: hydrated, missingCachedTestcases } = hydrateInspectionWithTestcases(cached.data);
        if (!missingCachedTestcases) {
          setInspectLoading(false);
          setInspectError(null);
          setVerdictConflict(null);
          setRunOutputs({});
          setRunningOrdinals(new Set());
          setShowAuditHistory(false);
          applyInspection(hydrated);
          return;
        }
      }

      setInspectLoading(true);
      setInspectError(null);
      setVerdictConflict(null);
      setInspection(null);
      setRunOutputs({});
      setRunningOrdinals(new Set());
      setSelectedOrdinal(null);
      setStagedVerdict(sub.manualVerdict ?? null);
      setVerdictNote(sub.manualNote ?? "");
      setShowAuditHistory(false);

      try {
        if (canUseCache) {
          const inflightPrefetch = prefetchInFlightRef.current.get(sub.id);
          if (inflightPrefetch && inflightPrefetch.sig === sig) {
            const prefetched = await inflightPrefetch.promise;
            if (seq !== inspectSeqRef.current || epoch !== cacheEpochRef.current) return;
            if (prefetched) {
              applyInspection(prefetched);
              return;
            }
          }
        }

        const { versionKey, fallback } = opts?.bypassCache
          ? { versionKey: null, fallback: null }
          : resolveCachedTestcases(sub);
        let res = await inspectSubmissionAction(contest.slug, sub.id, {
          cachedTestcasesVersionKey: versionKey,
        });
        if (seq !== inspectSeqRef.current || epoch !== cacheEpochRef.current) return;
        if (!res.ok) {
          setInspectError(res.error);
          return;
        }

        let { data: hydrated, missingCachedTestcases } = hydrateInspectionWithTestcases(res.data, fallback);
        // If browser LRU evicted testcases while request was in flight, retry once without cache skip
        if (missingCachedTestcases) {
          res = await inspectSubmissionAction(contest.slug, sub.id, {
            cachedTestcasesVersionKey: null,
          });
          if (seq !== inspectSeqRef.current || epoch !== cacheEpochRef.current) return;
          if (!res.ok) {
            setInspectError(res.error);
            return;
          }
          ({ data: hydrated, missingCachedTestcases } = hydrateInspectionWithTestcases(res.data));
        }

        if (isCacheableSubmission(sub) && !missingCachedTestcases) {
          inspectionLru.set(sub.id, {
            data: hydrated,
            storedAtMs: Date.now(),
            stateSig: sig,
          });
        }
        applyInspection(hydrated);
      } catch (err) {
        if (seq === inspectSeqRef.current && epoch === cacheEpochRef.current) {
          setInspectError(err instanceof Error ? err.message : "Could not load submission.");
        }
      } finally {
        if (seq === inspectSeqRef.current && epoch === cacheEpochRef.current) {
          setInspectLoading(false);
        }
      }
    },
    [
      contest.slug,
      handleCacheSourceFiles,
      hydrateInspectionWithTestcases,
      inspectionLru,
      isCacheableSubmission,
      resolveCachedTestcases,
      runOnTestcase,
      subStateSig,
    ],
  );

  const activeSubId = activeItem?.kind === "submission" ? activeItem.sub.id : null;
  const activeClarId = activeItem?.kind === "clarification" ? activeItem.thread.id : null;

  useEffect(() => {
    if (!activeSubId) {
      if (sandboxAutoTimerRef.current) {
        clearTimeout(sandboxAutoTimerRef.current);
        sandboxAutoTimerRef.current = null;
      }
      return;
    }
    const sub = submissions.find((s) => s.id === activeSubId);
    if (!sub) return;
    const t = setTimeout(() => {
      void loadSubmissionInspection(sub);
    }, 0);
    return () => clearTimeout(t);
    // Intentionally keyed only on activeSubId so live polling doesn't reset judge's staged draft
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubId]);

  // Announce which submission this judge is currently handling (supports multiple concurrent judges)
  useEffect(() => {
    activeSubIdRef.current = activeSubId;
    const t = setTimeout(() => {
      setHandoffDraft(activeSubId ? (judgeNotes[activeSubId]?.text ?? "") : "");
    }, 0);
    let cancelled = false;
    const url = `/api/icpc/${encodeURIComponent(contest.slug)}/judge/live`;
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activeSub: activeSubId }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((d: { ok?: boolean; submissionHandlers?: SubmissionHandlersMap } | null) => {
        if (!cancelled && d?.ok && d.submissionHandlers) {
          setSubmissionHandlers(d.submissionHandlers);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // Intentionally keyed on activeSubId so live polling doesn't overwrite a judge's unsaved handoff draft
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubId, contest.slug]);

  async function saveHandoffNote(submissionId: string, nextText: string) {
    setSavingHandoffNote(true);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge/live`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeSub: activeSubIdRef.current,
          handoffNote: { submissionId, text: nextText },
        }),
      });
      const d = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        judgeNotes?: JudgeHandoffNotesMap;
      } | null;
      if (res.ok && d?.ok && d.judgeNotes) {
        setJudgeNotes(d.judgeNotes);
        if (activeSubIdRef.current === submissionId) {
          setHandoffDraft(d.judgeNotes[submissionId]?.text ?? "");
        }
      } else {
        setFlash({ ok: false, text: d?.error ?? "Could not save judge handoff note." });
      }
    } catch {
      setFlash({ ok: false, text: "Network error while saving judge handoff note." });
    } finally {
      setSavingHandoffNote(false);
    }
  }

  useEffect(() => {
    const clearPresence = () => {
      const url = `/api/icpc/${encodeURIComponent(contest.slug)}/judge/live`;
      const payload = JSON.stringify({ activeSub: null });
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }));
        } else {
          void fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: payload,
            keepalive: true,
          });
        }
      } catch {
        // ignore unload errors
      }
    };
    window.addEventListener("pagehide", clearPresence);
    return () => {
      window.removeEventListener("pagehide", clearPresence);
      clearPresence();
    };
  }, [contest.slug]);

  // Advance local clock every 5s so the sync staleness indicator updates if live polling stalls
  useEffect(() => {
    const id = setInterval(() => {
      setServerNowMs((prev) => prev + 5_000);
    }, 5_000);
    return () => clearInterval(id);
  }, []);

  // Auto-claim unclaimed clarification after judge dwells on it for 800ms (avoids claiming on J/K scans or StrictMode)
  useEffect(() => {
    if (!activeClarId) return;
    const thread = threads.find((t) => t.id === activeClarId);
    if (!thread || !clarNeedsReply(thread) || thread.claimedByUserId || autoClaimedRef.current.has(thread.id)) return;
    const t = setTimeout(() => {
      autoClaimedRef.current.add(thread.id);
      startTransition(async () => {
        const res = await claimClarificationAction(contest.slug, thread.id);
        if (res.ok) void fetchLive();
      });
    }, 800);
    return () => clearTimeout(t);
  }, [activeClarId, threads, contest.slug, fetchLive]);

  // Reset reply draft when switching clarifications
  useEffect(() => {
    const t = setTimeout(() => {
      setReplyText("");
      setReplyBroadcast(false);
    }, 0);
    return () => clearTimeout(t);
  }, [activeClarId]);

  const workspaceRef = useRef<HTMLElement | null>(null);
  const filteredQueueRef = useRef(filteredQueue);
  useEffect(() => {
    filteredQueueRef.current = filteredQueue;
  }, [filteredQueue]);

  // Quietly prefetch the next submission in the visible queue (read-only, never runs Piston)
  useEffect(() => {
    if (!activeSubId) return;
    if (nextPrefetchTimerRef.current) {
      clearTimeout(nextPrefetchTimerRef.current);
    }
    nextPrefetchTimerRef.current = setTimeout(() => {
      nextPrefetchTimerRef.current = null;
      const q = filteredQueueRef.current;
      const idx = q.findIndex((item) => item.key === `sub:${activeSubId}`);
      if (idx < 0) return;
      for (let i = idx + 1; i < Math.min(q.length, idx + 4); i++) {
        const candidate = q[i];
        if (candidate?.kind === "submission") {
          void prefetchSubmission(candidate.sub);
          break;
        }
      }
    }, 300);
    return () => {
      if (nextPrefetchTimerRef.current) {
        clearTimeout(nextPrefetchTimerRef.current);
        nextPrefetchTimerRef.current = null;
      }
    };
  }, [activeSubId, prefetchSubmission]);

  const selectQueueItem = useCallback((key: string) => {
    if (hoverPrefetchTimerRef.current) {
      clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
    setSelectedKey(key);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      requestAnimationFrame(() => {
        workspaceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, []);

  // Keyboard navigation: Escape closes modals/confirms; J/K or Alt+ArrowUp/Down move through the queue (plain arrows stay free to scroll code/diffs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showSharePanel) return;
      if (e.key === "Escape") {
        if (pendingBroadcastConfirm && !pending) {
          e.preventDefault();
          setPendingBroadcastConfirm(null);
          return;
        }
        if (showOverrideModal && !savingVerdict) {
          e.preventDefault();
          setShowOverrideModal(null);
          return;
        }
        if (showComposeModal && !pending) {
          e.preventDefault();
          setShowComposeModal(false);
          return;
        }
        if (confirmEndLab && !endingLabSession) {
          e.preventDefault();
          setConfirmEndLab(false);
          return;
        }
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (showOverrideModal || pendingBroadcastConfirm || showComposeModal) return;
      const isPlainJK = !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "j" || e.key === "k");
      const isAltArrow = e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp");
      if (!isPlainJK && !isAltArrow) return;
      if (displayedQueue.length === 0) return;
      e.preventDefault();
      const idx = displayedQueue.findIndex((i) => i.key === activeItem?.key);
      const delta = e.key === "j" || e.key === "ArrowDown" ? 1 : -1;
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(displayedQueue.length - 1, idx + delta));
      setSelectedKey(displayedQueue[nextIdx].key);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [displayedQueue, activeItem, showSharePanel, showOverrideModal, pendingBroadcastConfirm, showComposeModal, pending, savingVerdict, confirmEndLab, endingLabSession]);

  // Execute manual verdict publish (with optimistic concurrency check)
  async function commitManualVerdict(sub: JudgeSubRow, verdict: IcpcManualVerdict) {
    if (savingVerdictRef.current) return;
    savingVerdictRef.current = true;
    setSavingVerdict(true);
    setVerdictConflict(null);
    const autoVerdict = inspection?.judgement?.verdict ?? sub.autoVerdict;
    const expectedReviewedAt = inspection ? (inspection.manualReview?.reviewedAt ?? null) : undefined;

    try {
      const res = await submitManualVerdictAction(contest.slug, {
        submissionId: sub.id,
        verdict,
        note: verdictNote.trim() || null,
        expectedReviewedAt,
        autoVerdict,
      });
      if (!res.ok) {
        if (res.conflict) {
          setVerdictConflict(res.error);
        } else {
          notify(res);
        }
        return;
      }
      inspectionLru.delete(sub.id);
      prefetchInFlightRef.current.delete(sub.id);
      setShowOverrideModal(null);
      setInspection((prev) =>
        prev && prev.submissionId === sub.id
          ? {
              ...prev,
              manualReview: res.review,
              auditHistory: [res.auditEntry, ...prev.auditHistory],
            }
          : prev,
      );
      setSubmissions((prev) =>
        prev.map((row) =>
          row.id === sub.id
            ? {
                ...row,
                verdict: res.review.verdict,
                manualVerdict: res.review.verdict,
                manualNote: res.review.note,
                reviewedByName: res.review.reviewedByName,
              }
            : row,
        ),
      );
      notify({ ok: true, message: res.message });
      if (autoAdvanceRef.current) {
        const completedKey = `sub:${sub.id}`;
        const nextKey = pickNextAutoAdvanceKey(filteredQueueRef.current, completedKey);
        if (nextKey) {
          setSelectedKey((cur) => (cur === completedKey ? nextKey : cur));
        }
      }
    } finally {
      savingVerdictRef.current = false;
      setSavingVerdict(false);
    }
  }

  function requestPublishVerdict(sub: JudgeSubRow) {
    if (!stagedVerdict) return;
    const autoVerdict = (inspection?.judgement?.verdict ?? sub.autoVerdict).toUpperCase();
    const publishedVerdict = inspection?.manualReview?.verdict ?? sub.manualVerdict ?? null;

    // Impact guard #1: changing an already-published verdict
    if (publishedVerdict && publishedVerdict !== stagedVerdict) {
      const impact =
        publishedVerdict === "AC"
          ? `This will downgrade ${sub.teamName} from AC to ${stagedVerdict} and revoke any undelivered balloon.`
          : stagedVerdict === "AC"
            ? `This will award Problem ${sub.problemLetter} (AC) to ${sub.teamName} and may queue a balloon.`
            : `This will change ${sub.teamName}'s published verdict from ${publishedVerdict} to ${stagedVerdict}.`;
      setShowOverrideModal({
        sub,
        verdict: stagedVerdict,
        reason: `Changing published verdict (${publishedVerdict} → ${stagedVerdict})`,
        impact,
      });
      return;
    }

    // Impact guard #2: overriding auto-judge verdict
    const autoIsManual = MANUAL_VERDICTS.includes(autoVerdict as IcpcManualVerdict);
    if (autoIsManual && autoVerdict !== stagedVerdict) {
      const engineName = nativeBackendLive ? "PXL Judge" : "DOMjudge";
      const impact =
        stagedVerdict === "AC"
          ? `${engineName} judged this ${autoVerdict}. Overriding to AC will award Problem ${sub.problemLetter} to ${sub.teamName}.`
          : autoVerdict === "AC"
            ? `${engineName} judged this AC. Overriding to ${stagedVerdict} will deny Problem ${sub.problemLetter} for ${sub.teamName}.`
            : `${engineName} judged this ${autoVerdict}. You are publishing ${stagedVerdict} instead.`;
      setShowOverrideModal({
        sub,
        verdict: stagedVerdict,
        reason: `Overriding ${engineName} auto-verdict (${autoVerdict} → ${stagedVerdict})`,
        impact,
      });
      return;
    }

    void commitManualVerdict(sub, stagedVerdict);
  }

  async function executeSendClarification(payload: {
    text: string;
    broadcast: boolean;
    replyToId?: string | null;
    toTeamDjId?: string | null;
    problemId?: string | null;
  }) {
    const fd = new FormData();
    fd.set("text", payload.text);
    if (payload.broadcast) fd.set("broadcast", "1");
    if (payload.replyToId) fd.set("replyToId", payload.replyToId);
    if (payload.toTeamDjId) fd.set("toTeamDjId", payload.toTeamDjId);
    if (payload.problemId) fd.set("problemId", payload.problemId);

    startTransition(async () => {
      const res = await sendJudgeClarificationAction(contest.slug, fd);
      notify(res);
      if (res.ok) {
        setReplyText("");
        setReplyBroadcast(false);
        setComposeText("");
        setShowComposeModal(false);
        setPendingBroadcastConfirm(null);
        // Auto-advance to the next needing-action item only if the judge is still viewing the replied thread
        if (payload.replyToId && autoAdvanceRef.current) {
          const repliedKey = `clar:${payload.replyToId}`;
          const nextKey = pickNextAutoAdvanceKey(filteredQueueRef.current, repliedKey);
          if (nextKey) {
            setSelectedKey((cur) => (cur === repliedKey ? nextKey : cur));
          }
        }
        if (clarPageActive) {
          void fetchClarificationsPage({ tab: clarTab, append: false, cursor: null });
        }
        void fetchLive();
      }
    });
  }

  async function executePromoteAnnouncement(payload: {
    text: string;
    severity: "info" | "warning" | "urgent";
    clarificationId?: string | null;
    problemId?: string | null;
  }) {
    startTransition(async () => {
      const res = await promoteClarificationToAnnouncementAction(contest.slug, payload);
      notify(res);
      if (res.ok) {
        setPendingBroadcastConfirm(null);
        setReplyText("");
        void fetchLive();
      }
    });
  }

  async function handleToggleIdeRestriction(key: keyof IdeContestRestrictions) {
    const next = { ...ideRestrictions, [key]: !ideRestrictions[key] };
    setIdeRestrictions(next);
    setSavingLocks(true);
    try {
      const res = await updateJudgeIdeRestrictionsAction(contest.slug, next);
      notify(res);
      if (res.ok) setIdeRestrictions(res.restrictions);
      else setIdeRestrictions(ideRestrictions);
    } finally {
      setSavingLocks(false);
    }
  }

  const syncedAgoSec = Math.max(0, Math.round((serverNowMs - lastSyncedAtMs) / 1000));
  const activeProblemAlerts = problemHealth.filter((p) => p.anomaly !== null);

  // Hoisted derived values for the active right-pane item (avoids IIFEs in JSX)
  const sub = activeItem?.kind === "submission" ? activeItem.sub : null;
  const prevAttempt = useMemo(
    () => (sub ? findPreviousTeamSubmission(submissions, sub) : null),
    [submissions, sub],
  );
  const subDesk = sub ? formatDesk(sub.lab, sub.seat) : null;
  const autoVerdict = sub ? (inspection?.judgement?.verdict ?? sub.autoVerdict).toUpperCase() : "";
  const publishedVerdict = sub ? (inspection?.manualReview?.verdict ?? sub.manualVerdict ?? null) : null;
  const autoSelectable = MANUAL_VERDICTS.includes(autoVerdict as IcpcManualVerdict)
    ? (autoVerdict as IcpcManualVerdict)
    : null;
  const runs = inspection?.runs ?? [];
  const tcs = inspection?.packageTestcases ?? [];
  const tcByOrd = new Map(tcs.map((tc) => [tc.ordinal, tc]));
  const selectedRun = runs.find((r) => r.ordinal === selectedOrdinal) ?? null;
  const selectedTc = selectedOrdinal != null ? (tcByOrd.get(selectedOrdinal) ?? null) : null;
  const activeOut = selectedOrdinal != null ? (runOutputs[selectedOrdinal] ?? null) : null;
  const noteUnchanged = sub
    ? verdictNote.trim() === (inspection?.manualReview?.note ?? sub.manualNote ?? "").trim()
    : true;
  const alreadyPublishedSame = Boolean(publishedVerdict && stagedVerdict === publishedVerdict && noteUnchanged);

  const thread = activeItem?.kind === "clarification" ? activeItem.thread : null;
  const previousAnswers = useMemo(
    () =>
      thread
        ? collectPreviousAnswersForProblem(threads, thread.problemLetter, thread.id, {
            excludeTexts: QUICK_REPLIES,
          })
        : [],
    [threads, thread],
  );
  const teamName = thread ? clarTeamLabel(thread) : "";
  const clarDesk = thread
    ? formatDesk(thread.fromTeamLab ?? thread.toTeamLab, thread.fromTeamSeat ?? thread.toTeamSeat)
    : null;
  const needsReply = thread ? clarNeedsReply(thread) : false;
  const claimedByMe = Boolean(thread && thread.claimedByUserId === currentUserId);
  const claimedByOther = Boolean(thread && thread.claimedByUserId && !claimedByMe);
  const matchedProblem = thread ? problems.find((p) => p.letter === thread.problemLetter) : undefined;
  const targetTeamDjId = thread ? (thread.fromTeamDjId ?? thread.toTeamDjId) : null;

  useEffect(() => {
    if (!showToolsMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowToolsMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showToolsMenu]);

  async function handleEndLabSession() {
    if (endingLabSession) return;
    setEndingLabSession(true);
    setLabLogoutError(null);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge-session/logout`, {
        method: "POST",
        cache: "no-store",
      });
      if (!res.ok) {
        setLabLogoutError("Could not end your Lab PC session cleanly. Please retry before leaving this computer.");
        setEndingLabSession(false);
        return;
      }
      wipeSensitiveMemoryCaches();
      router.push("/j");
      router.refresh();
    } catch {
      setLabLogoutError("Network error while signing out. Please retry before leaving this computer.");
      setEndingLabSession(false);
    }
  }

  function handleDecideJudgeRequest(req: JudgeRequestItem, decision: "approve" | "deny") {
    setJudgeReqFlash(null);
    const grantDomjudge =
      req.mode === "google" && canGrantDomjudge
        ? (judgeReqDomjudgeMap[req.id] ?? req.grantDomjudge)
        : false;
    startJudgeReqTransition(async () => {
      try {
        const res = await decideJudgeRequestFromConsoleAction(contest.slug, {
          requestId: req.id,
          decision,
          grantDomjudge,
        });
        if (!res.ok) {
          setJudgeReqFlash({ ok: false, text: res.error });
          return;
        }
        setPendingJudgeReqs((prev) => prev.filter((r) => r.id !== req.id));
        setJudgeReqFlash({ ok: true, text: res.message ?? (decision === "approve" ? "Approved." : "Denied.") });
      } catch {
        setJudgeReqFlash({ ok: false, text: "Network error — please try again." });
      }
    });
  }

  return (
    <div className="space-y-3">
      {/* Slim, Role-Isolated Judge Command Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-2 border-line-soft bg-panel px-4 py-2.5 shadow-pixel">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {!isLabJudgePass && (
            <a
              href={canManage ? `/icpc/${encodeURIComponent(contest.slug)}/admin` : "/icpc"}
              title={canManage ? "Back to Admin Studio" : "Back to PXL Arena"}
              className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })}
            >
              ← {canManage ? "Studio" : "Arena"}
            </a>
          )}
          <h1 className="font-pixel text-xs sm:text-sm text-title truncate">{contest.title}</h1>
          <Badge
            tone={judgingSummary.isMixed ? "info" : judgingSummary.allManual ? "warning" : "success"}
            className="uppercase"
          >
            {judgingSummary.isMixed
              ? `Mixed (${judgingSummary.autoCount} Auto · ${judgingSummary.manualCount} Manual)`
              : judgingSummary.allManual
                ? "Manual Review"
                : "Autojudge"}
          </Badge>
          {isLabJudgePass && (
            <Badge tone="info">
              🖥️ Lab Pass{judgeDisplayName ? `: ${judgeDisplayName}` : ""}
            </Badge>
          )}
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink/70">
            <span
              className={`h-2 w-2 rounded-full ${
                pollError || (!nativeBackendLive && (domjudgeError || !domjudgeHealth.ok))
                  ? "bg-signal"
                  : syncing
                    ? "bg-amber animate-pulse motion-reduce:animate-none"
                    : "bg-emerald-500"
              }`}
            />
            {pollError
              ? "Sync error — retrying"
              : !nativeBackendLive && domjudgeError
                ? "DOMjudge offline"
                : nativeBackendLive
                  ? `PXL Judge · ${
                      sseConnected ? "real-time" : syncedAgoSec < 2 ? "live" : `${syncedAgoSec}s ago`
                    }`
                  : `${domjudgeHealth.activeJudgehosts}/${domjudgeHealth.totalJudgehosts} hosts · ${
                      sseConnected ? "real-time" : syncedAgoSec < 2 ? "live" : `${syncedAgoSec}s ago`
                    }`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(canDelegateLive || canApproveLive) && !isLabJudgePass && (
            <Button variant="secondary" size="sm" onClick={() => setShowSharePanel(true)}>
              <span>Share &amp; Delegate</span>
              {pendingJudgeReqs.length > 0 && (
                <span className="rounded-[2px] bg-amber-400 px-1.5 py-0.5 text-[10px] font-black leading-none text-slate-950">
                  {pendingJudgeReqs.length}
                </span>
              )}
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={() => setShowComposeModal(true)} className="uppercase">
            + Broadcast
          </Button>
          <Button
            variant={showAnalytics ? "selected" : "secondary"}
            size="sm"
            aria-expanded={showAnalytics}
            onClick={() => setShowAnalytics((v) => !v)}
          >
            📊 Analytics
          </Button>
          {canOpenDomjudge && (
            <ButtonLink href="/api/judge-auth/login?next=/jury" external variant="secondary" size="sm">
              🏛️ DOMjudge ↗
            </ButtonLink>
          )}
          {isLabJudgePass &&
            (confirmEndLab ? (
              <div className="inline-flex items-center gap-1.5">
                <Button
                  variant="danger"
                  size="sm"
                  disabled={endingLabSession}
                  onClick={() => void handleEndLabSession()}
                  className="uppercase"
                >
                  {endingLabSession ? "Signing out…" : "Confirm Sign Out"}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={endingLabSession}
                  onClick={() => setConfirmEndLab(false)}
                  className="uppercase"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="danger-outline"
                size="sm"
                disabled={endingLabSession}
                onClick={() => setConfirmEndLab(true)}
                className="uppercase"
              >
                End Lab Session
              </Button>
            ))}
          <ThemeToggle initial={initialTheme} />
          <Button
            variant="secondary"
            size="icon"
            onClick={() => {
              const next = !soundEnabled;
              soundEnabledRef.current = next;
              setSoundEnabled(next);
              if (next) playHubChime("test");
              try {
                localStorage.setItem(JUDGE_SOUND_KEY, next ? "1" : "0");
              } catch {
                // ignore
              }
            }}
            aria-label={soundEnabled ? "Mute new-item chime" : "Enable new-item chime"}
            aria-pressed={soundEnabled}
            title={soundEnabled ? "Mute new-item chime" : "Enable new-item chime"}
          >
            {soundEnabled ? "🔊" : "🔇"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchLive()}
            disabled={syncing}
          >
            {syncing ? "Syncing…" : "⟳ Sync"}
          </Button>

          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={showToolsMenu}
              onClick={() => setShowToolsMenu((v) => !v)}
            >
              <span>Tools ▾</span>
              {(unclaimedBalloons > 0 || activeProblemAlerts.length > 0) && (
                <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
              )}
            </Button>
            {showToolsMenu && (
              <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-[2px] border-2 border-control bg-surface p-1.5 shadow-pixel space-y-0.5 font-mono text-xs">
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowIdeLocks((v) => !v);
                      setShowToolsMenu(false);
                    }}
                    className="flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-panel"
                  >
                    <span>IDE Locks</span>
                    <span className="text-ink/60">
                      {IDE_RESTRICTION_OPTIONS.filter((o) => ideRestrictions[o.key]).length}
                    </span>
                  </button>
                )}
                {pushPublicKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowPushPanel((v) => !v);
                      setShowToolsMenu(false);
                    }}
                    className="flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-panel"
                  >
                    <span>Push Alerts</span>
                  </button>
                )}
                <a
                  href="/judge"
                  className="block px-2.5 py-1.5 hover:bg-panel"
                  onClick={() => setShowToolsMenu(false)}
                >
                  Judge Hub →
                </a>
                <a
                  href={`/icpc/${encodeURIComponent(contest.slug)}/scoreboard`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block px-2.5 py-1.5 hover:bg-panel"
                  onClick={() => setShowToolsMenu(false)}
                >
                  Scoreboard ↗
                </a>
                {canBalloons && (
                  <a
                    href={`/icpc/${encodeURIComponent(contest.slug)}/balloons`}
                    className="flex items-center justify-between px-2.5 py-1.5 hover:bg-panel"
                    onClick={() => setShowToolsMenu(false)}
                  >
                    <span>Balloons</span>
                    {unclaimedBalloons > 0 && (
                      <span className="font-bold text-amber-900 dark:text-amber-200">{unclaimedBalloons}</span>
                    )}
                  </a>
                )}
                {canManage && (
                  <a
                    href={`/icpc/${encodeURIComponent(contest.slug)}/admin`}
                    className="block border-t border-line/15 pt-1.5 px-2.5 py-1.5 text-ink/75 hover:bg-panel"
                    onClick={() => setShowToolsMenu(false)}
                  >
                    Admin Studio →
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {(backlog.isBulkAlert || backlog.isStaleAlert) && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2 border-2 px-4 py-2 font-mono text-xs font-bold ${
            backlog.isStaleAlert
              ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
              : "border-amber-600 bg-amber-500/15 text-amber-950 dark:text-amber-200"
          }`}
        >
          <span>
            ⚠ JUDGE BACKLOG: {backlog.totalCount} item{backlog.totalCount === 1 ? "" : "s"} waiting
            {backlog.oldestWaitMs >= 60_000
              ? ` (oldest ${Math.floor(backlog.oldestWaitMs / 60_000)}m)`
              : ""}
          </span>
          {queueFilter !== "action" && (
            <button
              type="button"
              onClick={() => setQueueFilter("action")}
              className="border border-line bg-surface px-2.5 py-0.5 text-ink hover:border-acm"
            >
              Show Action Queue →
            </button>
          )}
        </div>
      )}

      {labLogoutError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/15 px-4 py-2.5 font-mono text-xs text-rose-800 dark:text-rose-200"
        >
          <span>{labLogoutError}</span>
          <button type="button" onClick={() => setLabLogoutError(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {labSessionRevoked && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/15 px-4 py-3 font-mono text-xs text-rose-800 dark:text-rose-200"
        >
          <span>Your temporary Lab PC Judge Pass has been revoked or expired.</span>
          <button
            type="button"
            disabled={endingLabSession}
            onClick={() => void handleEndLabSession()}
            className="min-h-9 border border-signal bg-panel px-2.5 py-1 font-bold uppercase text-rose-800 dark:text-rose-200 disabled:opacity-50"
          >
            {endingLabSession ? "Signing out…" : "Return to Judge Entry →"}
          </button>
        </div>
      )}

      {canApproveLive && (pendingJudgeReqs.length > 0 || judgeReqFlash) && (
        <div className="border-2 border-amber-500/80 bg-amber-500/10 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase text-amber-950 dark:text-amber-200">
              ⚖️ Pending Judge Approvals ({pendingJudgeReqs.length})
            </span>
            <span className="font-term text-xs text-ink/75">
              Verify the 4-character pairing code before approving.
            </span>
          </div>
          {judgeReqFlash && (
            <div
              role={judgeReqFlash.ok ? "status" : "alert"}
              className={`flex items-center justify-between gap-2 border px-2.5 py-1 font-mono text-xs ${
                judgeReqFlash.ok
                  ? "border-emerald-600/60 bg-emerald-500/10 text-ink"
                  : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
              }`}
            >
              <span>{judgeReqFlash.text}</span>
              <button type="button" onClick={() => setJudgeReqFlash(null)} className="underline">
                OK
              </button>
            </div>
          )}
          {pendingJudgeReqs.map((req) => (
            <PendingJudgeRequestRow
              key={req.id}
              req={req}
              compact
              canGrantDomjudge={canGrantDomjudge}
              includeDomjudge={judgeReqDomjudgeMap[req.id] ?? req.grantDomjudge}
              onToggleDomjudge={(checked) =>
                setJudgeReqDomjudgeMap((prev) => ({ ...prev, [req.id]: checked }))
              }
              pending={judgeReqPending}
              onApprove={() => handleDecideJudgeRequest(req, "approve")}
              onDeny={() => handleDecideJudgeRequest(req, "deny")}
            />
          ))}
        </div>
      )}

      {liveAlert && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-amber-500 bg-amber-500/15 px-3.5 py-2 font-mono text-xs font-bold text-ink"
        >
          <span className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-amber-500 animate-ping motion-reduce:animate-none" />
            <span>{liveAlert.text}</span>
          </span>
          <div className="flex items-center gap-2">
            {liveAlert.key && (
              <button
                type="button"
                onClick={() => {
                  setQueueFilter("action");
                  setProblemFilter("ALL");
                  setSearchQuery("");
                  setSelectedKey(liveAlert.key!);
                  setLiveAlert(null);
                }}
                className="border border-amber-500/70 bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold hover:bg-amber-500/30"
              >
                OPEN →
              </button>
            )}
            <button
              type="button"
              onClick={() => setLiveAlert(null)}
              className="px-1.5 text-ink/70 hover:text-ink"
              aria-label="Dismiss alert"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Secondary Panels (IDE Locks / Push / Alerts) */}
      {showIdeLocks && canManage && (
        <div className="border border-line/30 bg-surface p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase text-title">PXL IDE Contest Locks</span>
            <button type="button" onClick={() => setShowIdeLocks(false)} className="font-mono text-xs underline text-ink/70">
              Close
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {IDE_RESTRICTION_OPTIONS.map((opt) => (
              <label key={opt.key} className="flex items-center gap-2 border border-line/15 bg-panel/50 px-2.5 py-1.5 text-xs">
                <input
                  type="checkbox"
                  disabled={savingLocks}
                  checked={Boolean(ideRestrictions[opt.key])}
                  onChange={() => void handleToggleIdeRestriction(opt.key)}
                  className="h-3.5 w-3.5 accent-acm"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {showAnalytics && (
        <ContestAnalyticsPanel
          slug={contest.slug}
          compact
          defaultExpanded
          contestStatus={contest.status}
          onClose={() => setShowAnalytics(false)}
        />
      )}

      {showPushPanel && pushPublicKey && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-surface p-3">
          <PushToggle publicKey={pushPublicKey} />
          <button type="button" onClick={() => setShowPushPanel(false)} className="font-mono text-xs underline text-ink/70">
            Close
          </button>
        </div>
      )}
      {!showPushPanel && (
        <IcpcNotificationPrompt
          role="judge"
          contestSlug={contest.slug}
          pushPublicKey={pushPublicKey}
          persistent
        />
      )}

      {(domjudgeError || activeProblemAlerts.length > 0) && (
        <div className="border-2 border-signal bg-signal/10 px-3.5 py-2 font-mono text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            {domjudgeError
              ? `DOMjudge warning: ${domjudgeError}`
              : `Problem health alert: ${activeProblemAlerts.map((p) => `Problem ${p.letter} (${p.acCount}/${p.totalSubmissions} AC)`).join(" · ")}`}
          </span>
        </div>
      )}

      {flash && (
        <div
          className={`flex items-center justify-between gap-2 border px-3.5 py-2 font-mono text-xs ${
            flash.ok ? "border-emerald-600/50 bg-emerald-500/10 text-ink" : "border-signal bg-signal/10 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Master-Detail Split Pane */}
      <div className="grid gap-4 lg:grid-cols-[340px_1fr] lg:items-start">
        {/* LEFT RAIL: Unified Action Queue */}
        <aside className="flex max-h-[42vh] flex-col border-2 border-line bg-panel lg:max-h-none lg:h-[calc(100vh-170px)] lg:sticky lg:top-4">
          <div className="border-b border-line/20 p-2.5 space-y-2">
            <div className="grid grid-cols-2 gap-1 font-mono text-[11px]">
              {(
                [
                  { id: "action", label: `Needs Action (${counts.action})` },
                  { id: "submissions", label: `Submissions (${counts.submissions})` },
                  { id: "clarifications", label: `Clarifications (${counts.clarifications})` },
                  { id: "all", label: `All (${counts.all})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setQueueFilter(pill.id);
                    if (pill.id !== "clarifications") resetClarPageState();
                    if (pill.id !== "submissions") resetServerSubState();
                  }}
                  className={`border px-2 py-1 text-left font-semibold transition-colors ${
                    queueFilter === pill.id
                      ? "border-line bg-acm text-white"
                      : "border-line/20 bg-surface text-ink/80 hover:border-line/50"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {/* Clarifications Sub-Tabs: Open / Answered / Broadcasts / Archived + Auto-Archive */}
            {queueFilter === "clarifications" && (
              <div className="space-y-1.5 border-t border-line/15 pt-2">
                <div className="grid grid-cols-2 gap-1 font-mono text-[10px]" role="tablist" aria-label="Clarification views">
                  {(
                    [
                      { id: "open", label: `Open (${clarTabCounts.open})` },
                      { id: "answered", label: `Answered (${clarTabCounts.answered})` },
                      { id: "broadcasts", label: `Broadcasts (${clarTabCounts.broadcasts})` },
                      { id: "archived", label: `Archived (${clarTabCounts.archived})` },
                    ] as const
                  ).map((subTab) => {
                    const active = clarTab === subTab.id;
                    return (
                      <button
                        key={subTab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setClarTab(subTab.id);
                          setClarVisibleLimit(CLAR_PAGE_SIZE);
                          resetClarPageState();
                          if (
                            nativeBackendLive &&
                            (subTab.id === "archived" || (subTab.id === "answered" && hasMoreClarificationsServer))
                          ) {
                            void fetchClarificationsPage({ tab: subTab.id, append: false, cursor: null });
                          }
                        }}
                        className={`border px-2 py-1 text-left font-bold transition-colors ${
                          active
                            ? "border-line bg-title text-surface"
                            : subTab.id === "open" && clarTabCounts.open > 0
                              ? "border-amber-500/80 bg-amber-500/15 text-title hover:border-line"
                              : "border-line/25 bg-surface text-ink/75 hover:border-line/60"
                        }`}
                      >
                        {subTab.label}
                      </button>
                    );
                  })}
                </div>
                {nativeBackendLive && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[10px] text-ink/75">
                    <span>Auto-archive answered:</span>
                    <div className="inline-flex items-center gap-1">
                      {CLAR_AUTO_ARCHIVE_OPTIONS.map((mins) => {
                        const active = clarAutoArchiveMinutes === mins;
                        return (
                          <button
                            key={mins}
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              startTransition(async () => {
                                const res = await updateClarAutoArchiveAction(contest.slug, mins);
                                notify(res);
                                if (res.ok && res.minutes !== undefined) {
                                  setClarAutoArchiveMinutes(res.minutes);
                                  resetClarPageState();
                                  void fetchLive();
                                }
                              })
                            }
                            className={`border px-1.5 py-0.5 font-bold transition-colors disabled:opacity-50 ${
                              active
                                ? "border-line bg-acm text-white"
                                : "border-line/25 bg-surface text-ink/75 hover:border-line/60"
                            }`}
                          >
                            {mins === 0 ? "Off" : `${mins}m`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Submissions Verdict Filter */}
            {queueFilter === "submissions" && nativeBackendLive && (
              <div className="flex flex-wrap items-center gap-1 border-t border-line/15 pt-2 font-mono text-[10px]">
                {(["ALL", "AWAITING_REVIEW", "AC", "WA", "TLE", "RTE", "CE", "PENDING"] as const).map((v) => {
                  const active = subVerdictFilter === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        setSubVerdictFilter(v);
                        resetServerSubState();
                      }}
                      className={`border px-1.5 py-0.5 font-bold transition-colors ${
                        active
                          ? "border-line bg-title text-surface"
                          : "border-line/25 bg-surface text-ink/75 hover:border-line/60"
                      }`}
                    >
                      {v === "ALL" ? "All" : v === "AWAITING_REVIEW" ? "Review" : v}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Per-Problem Filter Pills (great when judges divide problems A-C, D-F, ...) */}
            {problemQueueCounts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setProblemFilter("ALL");
                    if (clarPageActive) resetClarPageState();
                    if (serverSubResults !== null) resetServerSubState();
                  }}
                  className={`border px-2 py-0.5 font-bold transition-colors ${
                    effectiveProblemFilter === "ALL"
                      ? "border-line bg-acm text-white"
                      : "border-line/25 bg-surface text-ink/80 hover:border-line/60"
                  }`}
                >
                  All
                </button>
                {problemQueueCounts.map((pc) => {
                  const active = effectiveProblemFilter === pc.key;
                  const label = pc.key === "GENERAL" ? "Gen" : pc.key;
                  return (
                    <button
                      key={pc.key}
                      type="button"
                      onClick={() => {
                        setProblemFilter(active ? "ALL" : pc.key);
                        if (clarPageActive) resetClarPageState();
                        if (serverSubResults !== null) resetServerSubState();
                      }}
                      title={
                        pc.key === "GENERAL"
                          ? `General clarifications (${pc.needsAction} needing action)`
                          : `Problem ${pc.key} (${pc.needsAction} needing action, ${pc.total} total)`
                      }
                      className={`inline-flex items-center gap-1 border px-2 py-0.5 font-bold transition-colors ${
                        active
                          ? "border-line bg-acm text-white"
                          : pc.needsAction > 0
                            ? "border-amber-500/80 bg-amber-500/15 text-title hover:border-line"
                            : "border-line/25 bg-surface text-ink/75 hover:border-line/60"
                      }`}
                    >
                      <span>{label}</span>
                      {pc.needsAction > 0 && (
                        <span
                          className={`rounded-sm px-1 text-[9px] font-black leading-tight ${
                            active ? "bg-white/25 text-white" : "bg-amber-400 text-slate-950"
                          }`}
                        >
                          {pc.needsAction}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (clarPageActive) resetClarPageState();
                  if (serverSubResults !== null) resetServerSubState();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && nativeBackendLive) {
                    if (queueFilter === "clarifications") {
                      e.preventDefault();
                      void fetchClarificationsPage({ tab: clarTab, append: false, cursor: null });
                    } else if (queueFilter === "submissions") {
                      e.preventDefault();
                      void fetchSubmissionsPage({ append: false, cursor: null });
                    }
                  }
                }}
                placeholder={
                  queueFilter === "clarifications"
                    ? "Search team, problem, keyword…"
                    : "Filter team, problem, #id…"
                }
                className="min-w-0 flex-1 border border-line/30 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
              />
              {nativeBackendLive && queueFilter === "clarifications" && (searchQuery.trim() || hasMoreClarificationsServer) && (
                <button
                  type="button"
                  disabled={clarPageLoading}
                  onClick={() => void fetchClarificationsPage({ tab: clarTab, append: false, cursor: null })}
                  title="Search full contest clarification history on server"
                  className="shrink-0 border border-line/40 bg-surface px-2 py-1.5 font-mono text-[10px] font-bold text-ink hover:border-line disabled:opacity-50"
                >
                  {clarPageLoading ? "…" : "Search All"}
                </button>
              )}
              {nativeBackendLive && queueFilter === "submissions" && (searchQuery.trim() || totalSubmissionsCount > submissions.length || subVerdictFilter !== "ALL") && (
                <button
                  type="button"
                  disabled={serverSubLoading}
                  onClick={() => void fetchSubmissionsPage({ append: false, cursor: null })}
                  title={`Search across all ${totalSubmissionsCount} contest submissions`}
                  className="shrink-0 border border-line/40 bg-surface px-2 py-1.5 font-mono text-[10px] font-bold text-ink hover:border-line disabled:opacity-50"
                >
                  {serverSubLoading ? "…" : "Search All"}
                </button>
              )}
            </div>

            {queueFilter === "clarifications" && clarPageActive && (
              <div className="flex items-center justify-between gap-2 border border-acm/40 bg-acm/10 px-2 py-1 font-mono text-[10px] text-ink">
                <span>Showing server page ({extraClarThreads.length})</span>
                <button
                  type="button"
                  onClick={resetClarPageState}
                  className="font-bold underline hover:text-title"
                >
                  Back to Live
                </button>
              </div>
            )}

            {queueFilter === "submissions" && serverSubResults !== null && (
              <div className="flex items-center justify-between gap-2 border border-acm/40 bg-acm/10 px-2 py-1 font-mono text-[10px] text-ink">
                <span>Showing server results ({serverSubResults.length})</span>
                <button
                  type="button"
                  onClick={resetServerSubState}
                  className="font-bold underline hover:text-title"
                >
                  Back to Live
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink/70">
              <button
                type="button"
                aria-pressed={autoAdvance}
                onClick={toggleAutoAdvance}
                title="Automatically jump to the next item needing action after saving a verdict or replying"
                className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-bold transition-colors ${
                  autoAdvance
                    ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                    : "border-line/30 bg-surface text-ink/70 hover:border-line/60"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    autoAdvance ? "bg-emerald-500" : "bg-ink/35"
                  }`}
                />
                <span>Auto-next: {autoAdvance ? "ON" : "OFF"}</span>
              </button>
              <span className="text-ink/55">J/K or Alt+↑/↓</span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-line/15">
            {displayedQueue.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="font-mono text-xs font-bold text-title">
                  {queueFilter === "action" && effectiveProblemFilter === "ALL"
                    ? "Queue clear ✓"
                    : queueFilter === "clarifications" && clarTab === "open"
                      ? "No open clarifications ✓"
                      : "No matching items"}
                </p>
                <p className="text-xs text-ink/65">
                  {queueFilter === "action" && effectiveProblemFilter === "ALL"
                    ? "No submissions awaiting review or open clarifications right now."
                    : queueFilter === "clarifications" && clarTab === "archived"
                      ? "Archived threads appear here once manually archived or auto-archived."
                      : "Try clearing the search or switching filters."}
                </p>
              </div>
            ) : (
              displayedQueue.map((item) => {
                const isSelected = activeItem?.key === item.key;
                if (item.kind === "submission") {
                  const s = item.sub;
                  const desk = formatDesk(s.lab, s.seat);
                  const handlers = submissionHandlers[s.id];
                  const handlerLabel = formatSubmissionHandlersLabel(handlers, currentUserId);
                  const hasOtherHandler = Boolean(handlers?.some((h) => h.userId !== currentUserId));
                  const isNewlyArrived = recentSubIds.has(s.id);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => selectQueueItem(item.key)}
                      onMouseEnter={() => {
                        if (isSelected) return;
                        if (hoverPrefetchTimerRef.current) clearTimeout(hoverPrefetchTimerRef.current);
                        hoverPrefetchTimerRef.current = setTimeout(() => {
                          hoverPrefetchTimerRef.current = null;
                          if (activeSubIdRef.current !== s.id) {
                            void prefetchSubmission(s);
                          }
                        }, 120);
                      }}
                      onMouseLeave={() => {
                        if (hoverPrefetchTimerRef.current) {
                          clearTimeout(hoverPrefetchTimerRef.current);
                          hoverPrefetchTimerRef.current = null;
                        }
                      }}
                      className={`w-full px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? "bg-acm/12 border-l-4 border-l-acm"
                          : isNewlyArrived
                            ? "bg-emerald-500/10 border-l-4 border-l-emerald-500 hover:bg-emerald-500/15"
                            : "bg-surface/60 hover:bg-surface"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs font-bold text-title">
                          <span className="truncate">
                            #{s.id} · Prob {s.problemLetter}
                          </span>
                          {isNewlyArrived && (
                            <span className="shrink-0 bg-emerald-600 px-1 py-0.5 text-[9px] font-black uppercase leading-none text-white">
                              NEW
                            </span>
                          )}
                        </span>
                        <span
                          className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${judgeVerdictBadgeClass(s.verdict)}`}
                        >
                          {s.verdict === "AWAITING_REVIEW" ? "AWAITING" : s.verdict}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px] text-ink/75">
                        <span className="truncate">{s.teamName}</span>
                        <span className="shrink-0 text-ink/55">{s.contestTime}</span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 font-mono text-[10px] text-ink/55">
                        <span>{desk ?? s.language}</span>
                        {s.judgingMode === "manual" ? (
                          <span>Manual review</span>
                        ) : s.judgingMode === "auto_manual" ? (
                          <span>Auto: {s.autoVerdict}</span>
                        ) : judgingSummary.isMixed ? (
                          <span className="text-emerald-800 dark:text-emerald-200">Auto-judged</span>
                        ) : null}
                      </div>
                      {(handlerLabel || judgeNotes[s.id]) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {handlerLabel && (
                            <span
                              className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                hasOtherHandler
                                  ? "border-sky-600/50 bg-sky-500/15 text-sky-800 dark:text-sky-200"
                                  : "border-acm/50 bg-acm/10 text-acm"
                              }`}
                            >
                              <span aria-hidden="true">👀</span>
                              <span className="truncate">{handlerLabel}</span>
                            </span>
                          )}
                          {judgeNotes[s.id] && (
                            <span
                              className="inline-flex items-center gap-1 border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300"
                              title={`${judgeNotes[s.id].authorName}: ${judgeNotes[s.id].text}`}
                            >
                              📝 Note
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                }

                const t = item.thread;
                const desk = formatDesk(t.fromTeamLab ?? t.toTeamLab, t.fromTeamSeat ?? t.toTeamSeat);
                const needsReply = clarNeedsReply(t);
                const claimedByMe = t.claimedByUserId === currentUserId;
                const isArchived = isThreadEffectivelyArchived(t, clarAutoArchiveMinutes, serverNowMs);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => selectQueueItem(item.key)}
                    className={`w-full px-3 py-2.5 text-left transition-colors ${
                      isSelected
                        ? "bg-acm/12 border-l-4 border-l-acm"
                        : "bg-surface/60 hover:bg-surface"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-title truncate">
                        {t.problemLetter ? `Clar · Prob ${t.problemLetter}` : "Clar · General"}
                      </span>
                      <span
                        className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          !needsReply
                            ? isArchived
                              ? "border-line/30 bg-surface text-ink/55"
                              : "border-line/30 bg-panel text-ink/65"
                            : claimedByMe
                              ? "border-acm bg-acm/15 text-acm-dark"
                              : t.claimedByUserId
                                ? "border-line/40 bg-surface text-ink/75"
                                : "border-amber-600 bg-amber-400 text-slate-950"
                        }`}
                      >
                        {!needsReply
                          ? t.kind === "broadcast" || t.hasBroadcastReply
                            ? "BROADCAST"
                            : isArchived
                              ? "ARCHIVED"
                              : "ANSWERED"
                          : claimedByMe
                            ? "YOURS"
                            : t.claimedByUserId
                              ? "CLAIMED"
                              : "UNCLAIMED"}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-ink/85">{t.text}</p>
                    <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-ink/55">
                      <span className="truncate">
                        {clarTeamLabel(t)}
                        {desk ? ` (${desk})` : ""}
                      </span>
                      <span className="shrink-0">{formatAgeShort(t.time, serverNowMs)}</span>
                    </div>
                  </button>
                );
              })
            )}

            {/* 50/page Pagination Footer for Clarifications & Server Submissions */}
            {queueFilter === "clarifications" && !clarPageActive && displayedQueue.length < filteredQueue.length && (
              <div className="p-2.5 text-center">
                <button
                  type="button"
                  onClick={() => setClarVisibleLimit((n) => n + CLAR_PAGE_SIZE)}
                  className="w-full border border-line/40 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-line"
                >
                  Show more ({filteredQueue.length - displayedQueue.length} more loaded)
                </button>
              </div>
            )}
            {queueFilter === "clarifications" &&
              nativeBackendLive &&
              ((clarPageActive && clarPageHasMore) ||
                (!clarPageActive &&
                  displayedQueue.length >= filteredQueue.length &&
                  hasMoreClarificationsServer &&
                  clarTab !== "open")) && (
                <div className="p-2.5 text-center">
                  <button
                    type="button"
                    disabled={clarPageLoading}
                    onClick={() => {
                      const last = displayedQueue[displayedQueue.length - 1];
                      const fallbackCursor =
                        last && last.kind === "clarification"
                          ? encodeCompositeCursor(last.thread.time, last.thread.id)
                          : null;
                      const seedThreads = clarPageActive
                        ? undefined
                        : displayedQueue
                            .filter(
                              (q): q is Extract<QueueItem, { kind: "clarification" }> =>
                                q.kind === "clarification",
                            )
                            .map((q) => q.thread);
                      void fetchClarificationsPage({
                        tab: clarTab,
                        append: clarPageActive,
                        seedThreads,
                        cursor: clarPageActive ? clarPageCursor : fallbackCursor,
                      });
                    }}
                    className="w-full border border-line/40 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-line disabled:opacity-50"
                  >
                    {clarPageLoading ? "Loading older threads…" : `Load older (${CLAR_PAGE_SIZE}/page)`}
                  </button>
                </div>
              )}
            {queueFilter === "submissions" && nativeBackendLive && (
              serverSubResults !== null ? (
                serverSubHasMore && (
                  <div className="p-2.5 text-center">
                    <button
                      type="button"
                      disabled={serverSubLoading}
                      onClick={() => void fetchSubmissionsPage({ append: true, cursor: serverSubNextCursor })}
                      className="w-full border border-line/40 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-line disabled:opacity-50"
                    >
                      {serverSubLoading ? "Loading…" : `Load older (${CLAR_PAGE_SIZE}/page)`}
                    </button>
                  </div>
                )
              ) : totalSubmissionsCount > submissions.length ? (
                <div className="p-2.5 text-center">
                  <button
                    type="button"
                    disabled={serverSubLoading}
                    onClick={() => void fetchSubmissionsPage({ append: false, cursor: null })}
                    className="w-full border border-line/40 bg-surface px-3 py-1.5 font-mono text-xs font-bold text-ink hover:border-line disabled:opacity-50"
                  >
                    {serverSubLoading
                      ? "Loading…"
                      : `Browse all ${totalSubmissionsCount} submissions (${CLAR_PAGE_SIZE}/page)`}
                  </button>
                </div>
              ) : null
            )}
          </div>
        </aside>

        {/* RIGHT WORKSPACE: Active Submission or Clarification */}
        <main ref={workspaceRef} className="flex flex-col border-2 border-line bg-surface lg:min-h-[calc(100vh-170px)]">
          {!activeItem ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center space-y-2">
              <p className="font-mono text-sm font-bold text-title">Select an item from the queue</p>
              <p className="text-xs text-ink/65">
                Use <kbd className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono">J</kbd> /{" "}
                <kbd className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono">K</kbd> or{" "}
                <kbd className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono">Alt+↑</kbd> /{" "}
                <kbd className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono">Alt+↓</kbd> to step through items.
              </p>
            </div>
          ) : sub ? (
            <div className="flex flex-1 flex-col">
              {/* Case Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/20 bg-panel/60 px-4 py-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-sm font-bold text-title">
                      Submission #{sub.id} · Problem {sub.problemLetter}
                    </h2>
                    <span className={`border px-1.5 py-0.5 font-mono text-[11px] font-bold ${judgeVerdictBadgeClass(sub.verdict)}`}>
                      {sub.verdict === "AWAITING_REVIEW" ? "AWAITING REVIEW" : sub.verdict}
                    </span>
                    <span className="border border-line/25 bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink/75">
                      {nativeBackendLive ? "Auto" : "DOMjudge"}: <strong>{autoVerdict}</strong>
                      {inspection?.judgement?.maxRunTimeMs != null ? ` · ${inspection.judgement.maxRunTimeMs}ms` : ""}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-ink/70">
                    {sub.teamName}
                    {subDesk ? ` (${subDesk})` : ""} · {sub.language} · {sub.contestTime}
                  </p>
                  {(submissionHandlers[sub.id]?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="font-mono text-[10px] font-bold uppercase text-ink/60">
                        Handling now:
                      </span>
                      {submissionHandlers[sub.id].map((h) => {
                        const isMe = h.userId === currentUserId;
                        return (
                          <span
                            key={h.userId}
                            className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[11px] font-bold ${
                              isMe
                                ? "border-acm/60 bg-acm/15 text-acm"
                                : "border-sky-600/50 bg-sky-500/15 text-sky-800 dark:text-sky-200"
                            }`}
                          >
                            <span aria-hidden="true">👀</span>
                            <span>{isMe ? `${h.name} (You)` : h.name}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
                    <button
                      type="button"
                      disabled={inspectLoading}
                      onClick={() => void loadSubmissionInspection(sub, { bypassCache: true })}
                      className="btn btn-ghost text-xs"
                    >
                      {inspectLoading ? "Loading…" : "⟳ Reload"}
                    </button>
                  </div>

                  {/* Judge-Only Internal Handoff Note Bar */}
                  <div className="border-b border-line/20 bg-amber-500/5 px-4 py-2 space-y-1.5">
                    {judgeNotes[sub.id] && (
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink">
                        <span>
                          <strong className="text-amber-800 dark:text-amber-300">
                            📝 {judgeNotes[sub.id].authorName}:
                          </strong>{" "}
                          {judgeNotes[sub.id].text}
                        </span>
                        <span className="text-[10px] text-ink/55">
                          {formatAgeShort(judgeNotes[sub.id].updatedAtIso, serverNowMs)} ago · judges only
                        </span>
                      </div>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveHandoffNote(sub.id, handoffDraft);
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        type="text"
                        value={handoffDraft}
                        onChange={(e) => setHandoffDraft(e.target.value)}
                        maxLength={300}
                        placeholder="Add internal judge handoff note (visible only to judges, e.g. 'checking test 14 edge case')…"
                        className="min-w-48 flex-1 border border-line/35 bg-surface px-2.5 py-1 font-mono text-xs text-ink"
                      />
                      <button
                        type="submit"
                        disabled={savingHandoffNote || handoffDraft.trim() === (judgeNotes[sub.id]?.text ?? "")}
                        className="btn btn-ghost text-[11px] px-2.5 py-1"
                      >
                        {savingHandoffNote ? "Saving…" : "Save Note"}
                      </button>
                      {judgeNotes[sub.id] && (
                        <button
                          type="button"
                          disabled={savingHandoffNote}
                          onClick={() => void saveHandoffNote(sub.id, "")}
                          className="font-mono text-[11px] text-ink/60 hover:text-signal underline"
                        >
                          Clear
                        </button>
                      )}
                    </form>
                  </div>

                  {/* Scrollable Inspection Body */}
                  <div className="flex-1 space-y-4 overflow-y-auto p-4">
                    {verdictConflict && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/10 p-3 font-mono text-xs text-rose-800 dark:text-rose-200">
                        <span>⚠ Conflict: {verdictConflict}</span>
                        <button
                          type="button"
                          onClick={() => void loadSubmissionInspection(sub, { bypassCache: true })}
                          className="border border-signal bg-signal px-2.5 py-1 font-bold text-white"
                        >
                          Reload Latest
                        </button>
                      </div>
                    )}

                    {inspectError && (
                      <div className="border border-signal bg-signal/10 p-3 font-mono text-xs text-rose-800 dark:text-rose-200">
                        {inspectError}
                      </div>
                    )}

                    {inspectLoading && !inspection ? (
                      <p className="py-8 text-center font-mono text-xs text-ink/65">Loading source code &amp; testcase runs…</p>
                    ) : inspection ? (
                      <>
                        {/* Testcase Strip + Side-by-Side I/O Preview */}
                        {(runs.length > 0 || tcs.length > 0) && (
                          <section className="space-y-2.5 border border-line/20 bg-panel/30 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-xs font-bold uppercase text-title">
                                Testcases ({runs.length || tcs.length})
                              </span>
                              {selectedOrdinal != null && (
                                <button
                                  type="button"
                                  disabled={runningOrdinals.has(selectedOrdinal)}
                                  onClick={() =>
                                    void runOnTestcase(inspection.submissionId, selectedOrdinal, undefined, {
                                      force: Boolean(activeOut),
                                    })
                                  }
                                  className="border border-line/40 bg-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold hover:border-acm disabled:opacity-50"
                                >
                                  {runningOrdinals.has(selectedOrdinal)
                                    ? `Running #${selectedOrdinal}…`
                                    : activeOut
                                      ? `Re-run Sandbox on #${selectedOrdinal}`
                                      : `▶ Run Sandbox on #${selectedOrdinal}`}
                                </button>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {(runs.length > 0
                                ? runs.map((r) => ({ ordinal: r.ordinal, verdict: r.verdict }))
                                : tcs.map((tc) => ({ ordinal: tc.ordinal, verdict: autoVerdict === "CE" ? "CE" : "CASE" }))
                              ).map((item) => (
                                <button
                                  key={item.ordinal}
                                  type="button"
                                  aria-pressed={selectedOrdinal === item.ordinal}
                                  onClick={() => setSelectedOrdinal(item.ordinal)}
                                  className={`border px-2 py-0.5 font-mono text-[11px] font-bold transition-colors ${judgeVerdictBadgeClass(item.verdict)} ${
                                    selectedOrdinal === item.ordinal ? "ring-2 ring-acm" : "opacity-85 hover:opacity-100"
                                  }`}
                                >
                                  #{item.ordinal} {item.verdict}
                                </button>
                              ))}
                            </div>

                            {selectedOrdinal != null && (
                              <div className="space-y-2 pt-1">
                                <p className="border border-amber/50 bg-amber/10 px-2.5 py-1.5 font-mono text-[11px] text-ink/85">
                                  <strong>Sandbox Preview Only:</strong> Runs on Piston with exact text diff — does not use {nativeBackendLive ? "the official checker" : "DOMjudge's custom checker"} or exact TL/ML. Trust the official auto-judge verdict ({selectedRun?.verdict ?? autoVerdict}) for special-judge or tight-TL problems.
                                </p>
                                {activeOut?.compileOutput && (
                                  <div>
                                    <p className="font-mono text-[11px] font-bold text-rose-800 dark:text-rose-200">Compiler Output</p>
                                    <pre className="mt-1 max-h-40 overflow-auto border border-line/20 bg-surface p-2 font-mono text-[11px] whitespace-pre-wrap">
                                      {activeOut.compileOutput}
                                    </pre>
                                  </div>
                                )}
                                <div className="grid gap-2 md:grid-cols-3">
                                  <div>
                                    <p className="font-mono text-[11px] font-semibold text-ink/70">Input (#{selectedOrdinal})</p>
                                    <pre className="mt-1 max-h-48 overflow-auto border border-line/20 bg-surface p-2 font-mono text-[11px] whitespace-pre-wrap">
                                      {selectedTc?.input ?? "(not cached)"}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="font-mono text-[11px] font-semibold text-ink/70">Expected Output</p>
                                    <pre className="mt-1 max-h-48 overflow-auto border border-line/20 bg-surface p-2 font-mono text-[11px] whitespace-pre-wrap">
                                      {selectedTc?.expectedOutput ?? "(not cached)"}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="font-mono text-[11px] font-semibold text-ink/70">
                                      Sandbox Actual{activeOut?.runtimeMs != null ? ` (${activeOut.runtimeMs}ms)` : ""}
                                    </p>
                                    <pre className="mt-1 max-h-48 overflow-auto border border-line/20 bg-surface p-2 font-mono text-[11px] whitespace-pre-wrap">
                                      {runningOrdinals.has(selectedOrdinal)
                                        ? "Running…"
                                        : !activeOut
                                          ? `Not run yet — click “▶ Run Sandbox on #${selectedOrdinal}” above.`
                                          : activeOut.error
                                            ? `Error: ${activeOut.error}`
                                            : activeOut.stdout || activeOut.stderr || "(empty)"}
                                    </pre>
                                  </div>
                                </div>
                              </div>
                            )}
                          </section>
                        )}

                        {/* Collapsible Diff vs Previous Submission by Same Team on Same Problem */}
                        {prevAttempt && inspection.files.length > 0 && (
                          <SubmissionDiffPanel
                            key={`${sub.id}:${prevAttempt.id}`}
                            contestSlug={contest.slug}
                            prevSub={prevAttempt}
                            currentFiles={inspection.files}
                            sourceCache={sourceCache}
                            onCacheFiles={handleCacheSourceFiles}
                          />
                        )}

                        {/* Source Code */}
                        <section className="space-y-2">
                          <span className="font-mono text-xs font-bold uppercase text-title">
                            Source Code ({inspection.files.length} file{inspection.files.length === 1 ? "" : "s"})
                          </span>
                          {inspection.files.map((f) => (
                            <div key={f.id} className="border border-line/20 bg-panel/25">
                              <div className="border-b border-line/15 px-3 py-1.5 font-mono text-[11px] text-ink/70">
                                {f.filename}
                              </div>
                              <pre className="max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre text-ink">
                                {f.source}
                              </pre>
                            </div>
                          ))}
                        </section>

                        {/* Append-only Verdict Audit History */}
                        {inspection.auditHistory.length > 0 && (
                          <section className="border border-line/20 bg-panel/25 p-3">
                            <button
                              type="button"
                              onClick={() => setShowAuditHistory((v) => !v)}
                              className="flex w-full items-center justify-between font-mono text-xs font-bold text-title"
                            >
                              <span>Audit Trail ({inspection.auditHistory.length})</span>
                              <span className="text-ink/60">{showAuditHistory ? "Hide ▲" : "Show ▼"}</span>
                            </button>
                            {showAuditHistory && (
                              <ul className="mt-2 space-y-1.5 border-t border-line/15 pt-2 font-mono text-[11px]">
                                {inspection.auditHistory.map((ev: IcpcAuditEntry) => (
                                  <li key={ev.id} className="flex flex-wrap items-baseline justify-between gap-2 text-ink/80">
                                    <span>
                                      <strong className="text-title">{ev.actorName}</strong> · {ev.summary}
                                    </span>
                                    <span className="text-ink/55">{formatAgeShort(ev.createdAt, serverNowMs)} ago</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </section>
                        )}
                      </>
                    ) : null}
                  </div>

                  {/* Sticky 3-Step Verdict Decision Footer (Manual & Hybrid Review Problems Only) */}
                  {isManualJudgingMode(sub.judgingMode) ? (
                    <div className="sticky bottom-0 border-t-2 border-line bg-panel p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-mono text-xs">
                          <span className="font-bold uppercase text-title">Judge Decision</span>
                          <span className="ml-2 text-ink/70">
                            {publishedVerdict
                              ? `Published: ${publishedVerdict}${inspection?.manualReview?.reviewedByName ? ` by ${inspection.manualReview.reviewedByName}` : ""}`
                              : "Step 1: Select verdict · Step 2: Confirm & Publish"}
                          </span>
                        </div>
                        {autoSelectable && stagedVerdict !== autoSelectable && (
                          <button
                            type="button"
                            disabled={savingVerdict}
                            onClick={() => setStagedVerdict(autoSelectable)}
                            className="border border-line/40 bg-surface px-2.5 py-1 font-mono text-[11px] font-semibold hover:border-acm"
                          >
                            Select Auto ({autoSelectable})
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {MANUAL_VERDICTS.map((v) => {
                          const isSelected = stagedVerdict === v;
                          return (
                            <button
                              key={v}
                              type="button"
                              aria-pressed={isSelected}
                              disabled={savingVerdict}
                              onClick={() => setStagedVerdict(v)}
                              className={`border-2 px-3 py-1.5 font-mono text-xs font-bold transition-colors disabled:opacity-50 ${manualVerdictButtonClass(v, isSelected)}`}
                            >
                              {isSelected ? `● ${v}` : v}
                            </button>
                          );
                        })}
                        <input
                          value={verdictNote}
                          onChange={(e) => setVerdictNote(e.target.value)}
                          onKeyDown={(e) => {
                            if (
                              (e.metaKey || e.ctrlKey) &&
                              e.key === "Enter" &&
                              !savingVerdict &&
                              !inspectLoading &&
                              inspection &&
                              stagedVerdict &&
                              !alreadyPublishedSame
                            ) {
                              e.preventDefault();
                              requestPublishVerdict(sub);
                            }
                          }}
                          placeholder="Optional internal judge note… (Ctrl/⌘+Enter to publish)"
                          maxLength={500}
                          className="min-w-48 flex-1 border border-line/40 bg-surface px-2.5 py-1.5 font-mono text-xs"
                        />
                        <button
                          type="button"
                          disabled={savingVerdict || inspectLoading || !inspection || !stagedVerdict || alreadyPublishedSame}
                          onClick={() => requestPublishVerdict(sub)}
                          className="btn text-xs disabled:opacity-45"
                        >
                          {savingVerdict
                            ? "Publishing…"
                            : inspectLoading || !inspection
                              ? "Loading…"
                              : alreadyPublishedSame
                                ? `Published (${publishedVerdict})`
                                : stagedVerdict
                                  ? `Publish ${stagedVerdict} → ${sub.teamName}`
                                  : "Select Verdict"}
                        </button>
                      </div>
                    </div>
                  ) : isHybrid ? (
                    <div className="sticky bottom-0 border-t-2 border-line bg-panel px-4 py-2.5 font-mono text-xs text-ink/70">
                      Problem {sub.problemLetter} is set to <span className="font-bold text-emerald-800 dark:text-emerald-200">Autojudge</span> — automatic verdict ({sub.verdict}) is already live.
                    </div>
                  ) : null}
                </div>
          ) : thread ? (
                <div className="flex flex-1 flex-col">
                  {/* Clarification Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/20 bg-panel/60 px-4 py-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-mono text-sm font-bold text-title">
                          {thread.problemLetter ? `Problem ${thread.problemLetter}` : "General"} · {teamName}
                        </h2>
                        {clarDesk && <span className="font-mono text-xs text-ink/65">({clarDesk})</span>}
                      </div>
                      <p className="font-mono text-xs text-ink/65">
                        {needsReply
                          ? claimedByMe
                            ? "Claimed by you — other judges see you are replying."
                            : claimedByOther
                              ? `Currently claimed by ${thread.claimedByName ?? "another judge"}.`
                              : "Unclaimed clarification"
                          : thread.kind === "broadcast" || thread.hasBroadcastReply
                            ? "Broadcast sent to all teams"
                            : isThreadEffectivelyArchived(thread, clarAutoArchiveMinutes, serverNowMs)
                              ? thread.archivedAt
                                ? "Archived manually"
                                : `Auto-archived (>${clarAutoArchiveMinutes}m since answer)`
                              : "Answered"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {nativeBackendLive &&
                        thread.kind === "question" &&
                        thread.answered &&
                        !thread.hasBroadcastReply &&
                        (isThreadEffectivelyArchived(thread, clarAutoArchiveMinutes, serverNowMs) &&
                        !thread.archivedAt ? (
                          <span
                            title={`Auto-archived because it was answered more than ${clarAutoArchiveMinutes}m ago. Change Auto-archive to Off to restore.`}
                            className="border border-line/35 bg-surface px-2 py-1 font-mono text-[11px] font-bold text-ink/70"
                          >
                            Auto-archived
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              startTransition(async () => {
                                const nextArchived = !thread.archivedAt;
                                const res = await archiveClarificationAction(
                                  contest.slug,
                                  thread.id,
                                  nextArchived,
                                );
                                notify(res);
                                if (res.ok) {
                                  const nextArchivedAt = nextArchived ? new Date().toISOString() : null;
                                  setThreads((prev) =>
                                    prev.map((item) =>
                                      item.id === thread.id
                                        ? { ...item, archivedAt: nextArchivedAt }
                                        : item,
                                    ),
                                  );
                                  setExtraClarThreads((prev) => {
                                    const updated = prev.map((item) =>
                                      item.id === thread.id
                                        ? { ...item, archivedAt: nextArchivedAt }
                                        : item,
                                    );
                                    if (clarPageActive && (clarTab === "answered" || clarTab === "archived")) {
                                      return updated.filter(
                                        (item) =>
                                          classifyJudgeClarThread(item, clarAutoArchiveMinutes, serverNowMs) ===
                                          clarTab,
                                      );
                                    }
                                    return updated;
                                  });
                                  void fetchLive();
                                }
                              })
                            }
                            className="btn btn-ghost text-xs"
                          >
                            {thread.archivedAt ? "Unarchive" : "Archive"}
                          </button>
                        ))}
                      {needsReply && !thread.claimedByUserId && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            startTransition(async () => {
                              const res = await claimClarificationAction(contest.slug, thread.id);
                              notify(res);
                              if (res.ok) void fetchLive();
                            })
                          }
                          className="btn btn-ghost text-xs"
                        >
                          Claim
                        </button>
                      )}
                      {thread.claimedByUserId && (claimedByMe || canManage) && (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            startTransition(async () => {
                              const res = await releaseClarificationAction(contest.slug, thread.id);
                              notify(res);
                              if (res.ok) {
                                // Keep thread.id in autoClaimedRef so releasing does not immediately re-claim it.
                                autoClaimedRef.current.add(thread.id);
                                void fetchLive();
                              }
                            })
                          }
                          className="btn btn-ghost text-xs"
                        >
                          Release Claim
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Conversation Thread */}
                  <div className="flex-1 space-y-3 overflow-y-auto p-4">
                    <div className="border border-line/25 bg-panel/40 p-3.5 space-y-1">
                      <div className="flex items-center justify-between font-mono text-[11px] text-ink/65">
                        <strong className="text-title">
                          {thread.kind === "broadcast" ? "Judge Broadcast" : `${teamName} asked`}
                        </strong>
                        <span>{thread.contestTime || formatAgeShort(thread.time, serverNowMs)}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-ink">{thread.text}</p>
                    </div>

                    {thread.replies.map((r) => (
                      <div
                        key={r.id}
                        className="ml-4 border-l-4 border-acm border-y border-r border-line/20 bg-surface p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between font-mono text-[11px] text-ink/65">
                          <strong className="text-acm-dark">
                            Judge {r.isBroadcast ? "· BROADCAST TO ALL" : "· Direct Reply"}
                          </strong>
                          <span>{r.contestTime || formatAgeShort(r.time, serverNowMs)}</span>
                        </div>
                        <p className="whitespace-pre-wrap text-sm text-ink">{r.text}</p>
                      </div>
                    ))}
                  </div>

                  {/* Sticky Clarification Reply Footer */}
                  <div className="sticky bottom-0 border-t-2 border-line bg-panel p-3 space-y-2.5">
                    {claimedByOther && (
                      <p className="border border-amber bg-amber/15 px-2.5 py-1.5 font-mono text-xs text-ink">
                        ⚠ {thread.claimedByName ?? "Another judge"} is currently handling this clarification.
                      </p>
                    )}

                    {/* Reuse Previous Judge Answers on the Same Problem */}
                    {previousAnswers.length > 0 && (
                      <div className="space-y-1">
                        <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-ink/65">
                          ♻ Reuse previous answer ({thread.problemLetter ? `Problem ${thread.problemLetter}` : "General"})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {previousAnswers.map((ans) => (
                            <button
                              key={ans.text}
                              type="button"
                              onClick={() => setReplyText(ans.text)}
                              title={ans.text}
                              className="inline-flex max-w-full items-center gap-1.5 border border-acm/50 bg-acm/10 px-2 py-0.5 font-mono text-[11px] text-title hover:border-acm"
                            >
                              <span className="truncate max-w-[260px]">{ans.text}</span>
                              {ans.sourceCount > 1 && (
                                <span className="shrink-0 text-[10px] font-bold text-acm-dark">×{ans.sourceCount}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 1-Click ICPC Quick-Reply Presets + Judge Custom Templates */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {QUICK_REPLIES.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setReplyText(preset)}
                          className="border border-line/30 bg-surface px-2 py-0.5 font-mono text-[11px] text-ink/80 hover:border-acm hover:text-title"
                        >
                          {preset}
                        </button>
                      ))}
                      {customTemplates.map((tpl) => (
                        <span
                          key={tpl}
                          className="inline-flex max-w-[240px] items-center border border-emerald-600/50 bg-emerald-500/10 font-mono text-[11px] text-emerald-950 dark:text-emerald-200"
                        >
                          <button
                            type="button"
                            onClick={() => setReplyText(tpl)}
                            title={tpl}
                            className="truncate px-2 py-0.5 hover:underline"
                          >
                            {tpl}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomTemplate(tpl)}
                            aria-label={`Remove saved template: ${tpl}`}
                            className="border-l border-emerald-600/30 px-1.5 py-0.5 text-[10px] opacity-70 hover:opacity-100"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {replyText.trim().length >= 3 &&
                        !QUICK_REPLIES.some(
                          (q) => q.toLowerCase() === replyText.trim().slice(0, 300).toLowerCase(),
                        ) &&
                        !customTemplates.some(
                          (t) => t.toLowerCase() === replyText.trim().slice(0, 300).toLowerCase(),
                        ) && (
                          <button
                            type="button"
                            onClick={() => handleSaveCustomTemplate(replyText)}
                            className="border border-dashed border-acm/70 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-acm-dark hover:border-acm"
                          >
                            + Save as template
                          </button>
                        )}
                    </div>

                    <textarea
                      rows={3}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !pending && replyText.trim().length >= 2) {
                          e.preventDefault();
                          const text = replyText.trim();
                          if (replyBroadcast || !targetTeamDjId) {
                            setPendingBroadcastConfirm({
                              mode: "reply",
                              text,
                              replyToId: thread.id,
                              problemId: matchedProblem?.id ?? null,
                            });
                          } else {
                            void executeSendClarification({
                              text,
                              broadcast: false,
                              replyToId: thread.id,
                              toTeamDjId: targetTeamDjId,
                              problemId: matchedProblem?.id ?? null,
                            });
                          }
                        }
                      }}
                      placeholder={`Write reply to ${teamName}… (Ctrl/⌘+Enter to send)`}
                      maxLength={2000}
                      className="w-full border border-line/40 bg-surface p-2.5 font-mono text-xs text-ink"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 font-mono text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={replyBroadcast || !targetTeamDjId}
                          disabled={!targetTeamDjId}
                          onChange={(e) => setReplyBroadcast(e.target.checked)}
                          className="h-3.5 w-3.5 accent-signal"
                        />
                        <span className={replyBroadcast || !targetTeamDjId ? "font-bold text-rose-800 dark:text-rose-200" : ""}>
                          Broadcast reply to ALL {teams.length} teams
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={pending || replyText.trim().length < 3 || replyText.trim().length > 500}
                          title={replyText.trim().length > 500 ? "Announcements are limited to 500 characters." : undefined}
                          onClick={() =>
                            setPendingBroadcastConfirm({
                              mode: "promote",
                              text: replyText.trim(),
                              replyToId: thread.id,
                              problemId: matchedProblem?.id ?? null,
                              severity: "info",
                            })
                          }
                          className="btn btn-ghost text-xs disabled:opacity-45"
                        >
                          Pin as Announcement
                        </button>
                        <button
                          type="button"
                          disabled={pending || replyText.trim().length < 2}
                          onClick={() => {
                            const text = replyText.trim();
                            if (replyBroadcast || !targetTeamDjId) {
                              setPendingBroadcastConfirm({
                                mode: "reply",
                                text,
                                replyToId: thread.id,
                                problemId: matchedProblem?.id ?? null,
                              });
                            } else {
                              void executeSendClarification({
                                text,
                                broadcast: false,
                                replyToId: thread.id,
                                toTeamDjId: targetTeamDjId,
                                problemId: matchedProblem?.id ?? null,
                              });
                            }
                          }}
                          className={`border-2 border-line px-3.5 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-45 ${
                            replyBroadcast || !targetTeamDjId ? "bg-signal hover:brightness-110" : "bg-acm hover:brightness-110"
                          }`}
                        >
                          {pending
                            ? "Sending…"
                            : replyBroadcast || !targetTeamDjId
                              ? `Broadcast to All (${teams.length})…`
                              : `Send to ${teamName}`}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
          ) : null}
        </main>
      </div>

      {/* Override / Re-Verdict Impact Confirmation Modal */}
      <Dialog
        open={Boolean(showOverrideModal)}
        onClose={() => {
          if (!savingVerdict) setShowOverrideModal(null);
        }}
        disableClose={savingVerdict}
        size="sm"
        title="Confirm Critical Verdict Action"
        footer={
          showOverrideModal && (
            <>
              <button
                type="button"
                disabled={savingVerdict}
                onClick={() => setShowOverrideModal(null)}
                className="btn btn-ghost text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingVerdict}
                onClick={() => void commitManualVerdict(showOverrideModal.sub, showOverrideModal.verdict)}
                className="border-2 border-line bg-signal px-4 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
              >
                {savingVerdict ? "Publishing…" : `Confirm & Publish ${showOverrideModal.verdict}`}
              </button>
            </>
          )
        }
      >
        {showOverrideModal && (
          <div className="space-y-2.5">
            <h3 className="font-mono text-sm font-bold text-title">{showOverrideModal.reason}</h3>
            <p className="text-sm text-ink/85">{showOverrideModal.impact}</p>
          </div>
        )}
      </Dialog>

      {/* Broadcast / Promote Announcement Confirmation Modal */}
      <Dialog
        open={Boolean(pendingBroadcastConfirm)}
        onClose={() => {
          if (!pending) setPendingBroadcastConfirm(null);
        }}
        disableClose={pending}
        size="sm"
        title={
          pendingBroadcastConfirm?.mode === "promote"
            ? "Confirm Pinned Announcement + Broadcast"
            : `Confirm Broadcast to All ${teams.length} Teams`
        }
        footer={
          pendingBroadcastConfirm && (
            <>
              <button
                type="button"
                disabled={pending}
                onClick={() => setPendingBroadcastConfirm(null)}
                className="btn btn-ghost text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (pendingBroadcastConfirm.mode === "promote") {
                    void executePromoteAnnouncement({
                      text: pendingBroadcastConfirm.text,
                      severity: pendingBroadcastConfirm.severity ?? "info",
                      clarificationId: pendingBroadcastConfirm.replyToId ?? null,
                      problemId: pendingBroadcastConfirm.problemId ?? null,
                    });
                  } else {
                    void executeSendClarification({
                      text: pendingBroadcastConfirm.text,
                      broadcast: true,
                      replyToId: pendingBroadcastConfirm.replyToId ?? null,
                      problemId: pendingBroadcastConfirm.problemId ?? null,
                    });
                  }
                }}
                className="border-2 border-line bg-signal px-4 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
              >
                {pending
                  ? "Sending…"
                  : pendingBroadcastConfirm.mode === "promote"
                    ? "Confirm & Pin Announcement"
                    : `Confirm Broadcast (${teams.length} teams)`}
              </button>
            </>
          )
        }
      >
        {pendingBroadcastConfirm && (
          <div className="space-y-3">
            <p className="text-xs text-ink/75">
              {pendingBroadcastConfirm.mode === "promote"
                ? `This will pin a live banner on every team's hub & IDE AND broadcast it to all ${teams.length} teams.`
                : `Every team (${teams.length}) in ${contest.title} will immediately see this message.`}
            </p>
            <blockquote className="border-l-4 border-amber bg-panel p-2.5 font-mono text-xs whitespace-pre-wrap text-ink">
              {pendingBroadcastConfirm.text}
            </blockquote>
          </div>
        )}
      </Dialog>

      {/* Proactive Compose Modal (New Broadcast or Direct Team Message) */}
      <Dialog
        open={showComposeModal}
        onClose={() => setShowComposeModal(false)}
        size="md"
        title="New Judge Message"
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 font-mono text-xs">
            <button
              type="button"
              onClick={() => setComposeMode("broadcast")}
              className={`border-2 py-1.5 font-bold ${
                composeMode === "broadcast" ? "border-signal bg-signal text-white" : "border-line/30 bg-panel text-ink"
              }`}
            >
              Broadcast to All ({teams.length})
            </button>
            <button
              type="button"
              onClick={() => setComposeMode("direct")}
              className={`border-2 py-1.5 font-bold ${
                composeMode === "direct" ? "border-acm bg-acm text-white" : "border-line/30 bg-panel text-ink"
              }`}
            >
              Direct to 1 Team
            </button>
          </div>

          {(() => {
            const allComposeTeamOptions = nativeBackendLive
              ? teams.map((t) => ({ key: t.id, value: t.id, label: `${t.name}${t.lab ? ` (${t.lab})` : ""}` }))
              : teams
                  .filter((t) => t.domjudgeTeamId)
                  .map((t) => ({
                    key: t.id,
                    value: t.domjudgeTeamId!,
                    label: `${t.name}${t.lab ? ` (${t.lab})` : ""}`,
                  }));
            const q = composeTeamSearch.trim().toLowerCase();
            const filteredComposeTeamOptions = q
              ? allComposeTeamOptions.filter((o) => o.label.toLowerCase().includes(q))
              : allComposeTeamOptions;
            const effectiveComposeTeamId = filteredComposeTeamOptions.some((o) => o.value === composeTeamDjId)
              ? composeTeamDjId
              : (filteredComposeTeamOptions[0]?.value ?? "");
            return (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  {composeMode === "direct" && (
                    <div className="space-y-1.5">
                      <label className="block font-mono text-[11px] font-semibold text-ink/70">
                        Recipient Team ({filteredComposeTeamOptions.length}/{allComposeTeamOptions.length})
                      </label>
                      <input
                        type="search"
                        value={composeTeamSearch}
                        onChange={(e) => setComposeTeamSearch(e.target.value)}
                        placeholder="Filter team or lab…"
                        aria-label="Filter recipient team"
                        className="w-full border border-line/40 bg-panel px-2 py-1 font-mono text-xs"
                      />
                      <select
                        value={effectiveComposeTeamId}
                        onChange={(e) => setComposeTeamDjId(e.target.value)}
                        className="w-full border border-line/40 bg-panel px-2 py-1.5 font-mono text-xs"
                      >
                        {filteredComposeTeamOptions.length === 0 ? (
                          <option value="" disabled>
                            {q ? "No matching teams" : "No eligible teams"}
                          </option>
                        ) : (
                          filteredComposeTeamOptions.map((o) => (
                            <option key={o.key} value={o.value}>
                              {o.label}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  )}
                  <div className={composeMode === "broadcast" ? "sm:col-span-2" : ""}>
                    <label className="block font-mono text-[11px] font-semibold text-ink/70">Related Problem (optional)</label>
                    <select
                      value={composeProblemId}
                      onChange={(e) => setComposeProblemId(e.target.value)}
                      className="mt-1 w-full border border-line/40 bg-panel px-2 py-1.5 font-mono text-xs"
                    >
                      <option value="">General / All problems</option>
                      {problems.map((p) => (
                        <option key={p.id} value={p.id}>
                          Problem {p.letter}: {p.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={composeText}
                  onChange={(e) => setComposeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      (e.metaKey || e.ctrlKey) &&
                      e.key === "Enter" &&
                      !pending &&
                      composeText.trim().length >= 2 &&
                      (composeMode !== "direct" || Boolean(effectiveComposeTeamId))
                    ) {
                      e.preventDefault();
                      const text = composeText.trim();
                      if (composeMode === "broadcast") {
                        setPendingBroadcastConfirm({
                          mode: "compose",
                          text,
                          problemId: composeProblemId || null,
                        });
                      } else {
                        void executeSendClarification({
                          text,
                          broadcast: false,
                          toTeamDjId: effectiveComposeTeamId,
                          problemId: composeProblemId || null,
                        });
                      }
                    }
                  }}
                  placeholder={
                    composeMode === "broadcast"
                      ? "Write clarification broadcast to all teams… (Ctrl/⌘+Enter to review)"
                      : "Write private message to selected team… (Ctrl/⌘+Enter to send)"
                  }
                  maxLength={2000}
                  className="w-full border border-line/40 bg-panel p-2.5 font-mono text-xs"
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowComposeModal(false)}
                    className="btn btn-ghost text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={pending || composeText.trim().length < 2 || (composeMode === "direct" && !effectiveComposeTeamId)}
                    onClick={() => {
                      const text = composeText.trim();
                      if (composeMode === "broadcast") {
                        setPendingBroadcastConfirm({
                          mode: "compose",
                          text,
                          problemId: composeProblemId || null,
                        });
                      } else {
                        void executeSendClarification({
                          text,
                          broadcast: false,
                          toTeamDjId: effectiveComposeTeamId,
                          problemId: composeProblemId || null,
                        });
                      }
                    }}
                    className={`border-2 border-line px-4 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-45 ${
                      composeMode === "broadcast" ? "bg-signal" : "bg-acm"
                    }`}
                  >
                    {composeMode === "broadcast" ? `Review Broadcast (${teams.length})…` : "Send Direct Message"}
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      </Dialog>

      {!isLabJudgePass && (canDelegateLive || canApproveLive) && (
        <JudgeShareDelegatePanel
          open={showSharePanel}
          onClose={() => setShowSharePanel(false)}
          contestSlug={contest.slug}
          contestTitle={contest.title}
          baseUrl={baseUrl}
          serverNowMs={serverNowMs}
          canManage={canManage}
          canDelegateJudges={canDelegateLive}
          canManagePolicy={canManagePolicy}
          canApproveJudges={canApproveLive}
          canGrantDomjudge={canGrantDomjudge}
          judgesCanDelegatePolicy={judgesCanDelegatePolicy}
          onJudgesCanDelegatePolicyChange={setJudgesCanDelegatePolicy}
          invite={judgeInvite}
          onInviteChange={setJudgeInvite}
          pendingRequests={pendingJudgeReqs}
          onPendingRequestsChange={setPendingJudgeReqs}
          activeLabPasses={activeLabPasses}
          onActiveLabPassesChange={setActiveLabPasses}
          judgeStaff={judgeStaff}
          onJudgeStaffChange={setJudgeStaff}
        />
      )}
    </div>
  );
}
