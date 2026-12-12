"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { DomjudgeOpsAlertsBanner } from "@/components/DomjudgeOpsAlertsBanner";
import { IcpcTeamDetailsModal } from "@/components/IcpcTeamDetailsModal";
import { PushToggle } from "@/components/PushToggle";
import type { JudgeClarThread } from "@/lib/icpc-clarifications";
import type { JudgeDomjudgeHealth, JudgeSubRow, JudgeTeamOption } from "@/lib/icpc-judge";
import { playHubChime, sendStaffOsNotification, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import { MANUAL_VERDICTS, type IcpcJudgingMode, type IcpcManualVerdict } from "@/lib/icpc-rules";
import { IDE_RESTRICTION_OPTIONS, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import {
  CANNED_CLAR_REPLIES,
  formatDeskLabel,
  formatWaitingAge,
  type ProblemHealthRow,
} from "@/lib/icpc-ops-alerts";
import {
  claimClarificationAction,
  inspectSubmissionAction,
  releaseClarificationAction,
  runSubmissionOnTestcaseAction,
  sendJudgeClarificationAction,
  submitManualVerdictAction,
  updateJudgeIdeRestrictionsAction,
  type SubmissionInspection,
  type TestcaseRunOutput,
} from "./actions";

const JUDGE_SOUND_KEY = "pxl-arena:icpc-judge-sound";

export function JudgeConsoleClient({
  contest,
  currentUserId,
  canManage,
  canBalloons,
  pushPublicKey,
  initialServerNowMs,
  initialDomjudgeError,
  problems,
  teams,
  initialThreads,
  initialSubmissions,
  initialProblemHealth,
  initialDomjudgeHealth,
  initialUnclaimedBalloonsCount,
}: {
  contest: {
    slug: string;
    title: string;
    status: string;
    judgingMode: IcpcJudgingMode;
    ideRestrictions: IdeContestRestrictions;
  };
  currentUserId: string;
  canManage: boolean;
  canBalloons: boolean;
  pushPublicKey: string | null;
  initialServerNowMs: number;
  initialDomjudgeError: string | null;
  problems: Array<{ id: string; letter: string; title: string }>;
  teams: JudgeTeamOption[];
  initialThreads: JudgeClarThread[];
  initialSubmissions: JudgeSubRow[];
  initialProblemHealth: ProblemHealthRow[];
  initialDomjudgeHealth: JudgeDomjudgeHealth;
  initialUnclaimedBalloonsCount: number;
}) {
  const isHybrid = contest.judgingMode === "auto_manual";
  const [threads, setThreads] = useState<JudgeClarThread[]>(initialThreads);
  const [submissions, setSubmissions] = useState<JudgeSubRow[]>(initialSubmissions);
  const [problemHealth, setProblemHealth] = useState<ProblemHealthRow[]>(initialProblemHealth);
  const [domjudgeHealth, setDomjudgeHealth] = useState<JudgeDomjudgeHealth>(initialDomjudgeHealth);
  const [serverNowMs, setServerNowMs] = useState<number>(initialServerNowMs);
  const [unclaimedBalloons, setUnclaimedBalloons] = useState<number>(initialUnclaimedBalloonsCount);
  const [domjudgeError, setDomjudgeError] = useState<string | null>(initialDomjudgeError);
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("live");

  const [tab, setTab] = useState<"clarifications" | "submissions">(isHybrid ? "submissions" : "clarifications");
  const [clarFilter, setClarFilter] = useState<"unanswered" | "all" | "broadcasts">("unanswered");
  const [clarProbFilter, setClarProbFilter] = useState<string>("ALL");
  const [clarQuery, setClarQuery] = useState<string>("");
  const [composerMode, setComposerMode] = useState<"broadcast" | "direct">("broadcast");
  const [directTeamDjId, setDirectTeamDjId] = useState<string>(
    teams.find((t) => t.domjudgeTeamId)?.domjudgeTeamId ?? "",
  );
  const [subProbFilter, setSubProbFilter] = useState<string>("ALL");
  const [subVerdictFilter, setSubVerdictFilter] = useState<string>("ALL");
  const [subTeamQuery, setSubTeamQuery] = useState<string>("");
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string>("");
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [inspectingRow, setInspectingRow] = useState<JudgeSubRow | null>(null);
  const [inspection, setInspection] = useState<SubmissionInspection | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [selectedOrdinal, setSelectedOrdinal] = useState<number | null>(null);
  const [runOutputsByOrdinal, setRunOutputsByOrdinal] = useState<Record<number, TestcaseRunOutput>>({});
  const [runningOrdinal, setRunningOrdinal] = useState<number | null>(null);
  const [manualNote, setManualNote] = useState("");
  const [savingVerdict, setSavingVerdict] = useState(false);
  const [showRestrictions, setShowRestrictions] = useState(false);
  const [ideRestrictions, setIdeRestrictions] = useState<IdeContestRestrictions>(contest.ideRestrictions);
  const [savingRestrictions, setSavingRestrictions] = useState(false);
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);
  const [showPushSettings, setShowPushSettings] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const inspectSeqRef = useRef(0);
  const pollSeqRef = useRef(0);
  const seenUnclaimedIdsRef = useRef<Set<string>>(
    new Set(
      initialThreads.filter((t) => t.kind === "question" && !t.answered && !t.claimedByUserId).map((t) => t.id),
    ),
  );
  const seenCriticalDjRef = useRef<Set<string>>(
    new Set(initialDomjudgeHealth.alerts.filter((a) => a.severity === "critical").map((a) => a.code)),
  );
  const visualFlashCleanupRef = useRef<(() => void) | null>(null);
  const baseTitleRef = useRef<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const pref = localStorage.getItem(JUDGE_SOUND_KEY) !== "0";
        soundEnabledRef.current = pref;
        setSoundEnabled(pref);
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => {
      clearTimeout(t);
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = null;
    };
  }, []);

  const fetchLive = useCallback(async () => {
    const seq = ++pollSeqRef.current;
    setLiveStatus("syncing");
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/judge/live`, {
        cache: "no-store",
      });
      if (seq !== pollSeqRef.current) return;
      if (!res.ok) {
        setLiveStatus("error");
        return;
      }
      const d = (await res.json()) as {
        ok?: boolean;
        serverNowMs?: number;
        threads?: JudgeClarThread[];
        submissions?: JudgeSubRow[];
        problemHealth?: ProblemHealthRow[];
        domjudgeHealth?: JudgeDomjudgeHealth;
        unclaimedBalloonsCount?: number;
        domjudgeError?: string | null;
        clarificationsOk?: boolean;
        submissionsOk?: boolean;
      };
      if (seq !== pollSeqRef.current || !d?.ok) return;

      if (typeof d.serverNowMs === "number") {
        setServerNowMs(d.serverNowMs);
      }

      if (d.clarificationsOk !== false && Array.isArray(d.threads)) {
        const nextThreads = d.threads;
        const nextUnclaimed = nextThreads.filter(
          (t) => t.kind === "question" && !t.answered && !t.claimedByUserId,
        );
        const newlyUnclaimed = nextUnclaimed.filter((t) => !seenUnclaimedIdsRef.current.has(t.id));
        seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((t) => t.id));
        if (newlyUnclaimed.length > 0) {
          visualFlashCleanupRef.current?.();
          visualFlashCleanupRef.current = triggerHubVisualFlash("clar");
          if (soundEnabledRef.current) playHubChime("clar");
          const first = newlyUnclaimed[0];
          const topic = first.problemLetter ? `Problem ${first.problemLetter}` : "General";
          const desk = formatDeskLabel(first.fromTeamLab, first.fromTeamSeat);
          const teamTitle = desk ? `${first.fromTeamName ?? "Team"} (${desk})` : (first.fromTeamName ?? "Team");
          sendStaffOsNotification(
            newlyUnclaimed.length === 1
              ? `❓ New Clarification (${topic}) — ${teamTitle}`
              : `❓ ${newlyUnclaimed.length} New Unclaimed Clarifications`,
            first.text.length > 140 ? `${first.text.slice(0, 140)}…` : first.text,
            `icpc-clar-${first.id}`,
          );
        }
        setThreads(nextThreads);
      }

      if (d.submissionsOk !== false && Array.isArray(d.submissions)) {
        setSubmissions(d.submissions);
      }
      if (Array.isArray(d.problemHealth)) {
        setProblemHealth(d.problemHealth);
      }
      if (d.domjudgeHealth) {
        const crit = d.domjudgeHealth.alerts.filter((a) => a.severity === "critical");
        const newlyCrit = crit.filter((a) => !seenCriticalDjRef.current.has(a.code));
        seenCriticalDjRef.current = new Set(crit.map((a) => a.code));
        if (newlyCrit.length > 0) {
          visualFlashCleanupRef.current?.();
          visualFlashCleanupRef.current = triggerHubVisualFlash("wrong");
          if (soundEnabledRef.current) playHubChime("wrong");
          sendStaffOsNotification(
            `🚨 DOMjudge Alert — ${newlyCrit[0].title}`,
            newlyCrit[0].detail,
            `icpc-dj-alert-${contest.slug}`,
          );
        }
        setDomjudgeHealth(d.domjudgeHealth);
      }
      if (typeof d.unclaimedBalloonsCount === "number") {
        setUnclaimedBalloons(d.unclaimedBalloonsCount);
      }
      setDomjudgeError(d.domjudgeError ?? null);
      setLiveStatus("live");
    } catch {
      if (seq === pollSeqRef.current) setLiveStatus("error");
    }
  }, [contest.slug]);

  // Continuous live polling (4s active, 12s hidden) — never pauses while replying or inspecting!
  useEffect(() => {
    const seqRef = pollSeqRef;
    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        await fetchLive();
        if (cancelled || gen !== loopGen) return;
        schedule(document.hidden ? 12_000 : 4_000, gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        schedule(0, ++loopGen);
      }
    };

    schedule(4_000, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      seqRef.current++;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [fetchLive]);

  const unclaimedThreads = useMemo(
    () => threads.filter((t) => t.kind === "question" && !t.answered && !t.claimedByUserId),
    [threads],
  );

  // Persistent tab-title notification while unclaimed clarifications exist; clears automatically when taken!
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title;
    }
    const base = baseTitleRef.current;
    if (unclaimedThreads.length === 0) {
      document.title = base;
      return;
    }
    let toggle = false;
    const alertTitle = `⚠ (${unclaimedThreads.length}) UNCLAIMED · Judge Console`;
    document.title = alertTitle;
    const id = setInterval(() => {
      toggle = !toggle;
      document.title = toggle ? base : alertTitle;
    }, 1_500);
    return () => {
      clearInterval(id);
      document.title = base;
    };
  }, [unclaimedThreads.length]);

  async function openInspector(row: JudgeSubRow) {
    const seq = ++inspectSeqRef.current;
    setInspectingRow(row);
    setInspection(null);
    setInspectError(null);
    setSelectedOrdinal(null);
    setRunOutputsByOrdinal({});
    setRunningOrdinal(null);
    setManualNote(row.manualNote ?? "");
    setInspectLoading(true);
    try {
      const res = await inspectSubmissionAction(contest.slug, row.id);
      if (seq !== inspectSeqRef.current) return;
      if (res.ok) {
        setInspection(res.data);
        const defaultOrd =
          res.data.firstFailingOrdinal ??
          res.data.runs[0]?.ordinal ??
          res.data.packageTestcases[0]?.ordinal ??
          null;
        setSelectedOrdinal(defaultOrd);
        if (res.data.initialRunOutput) {
          setRunOutputsByOrdinal({ [res.data.initialRunOutput.ordinal]: res.data.initialRunOutput });
        } else if (res.data.firstFailingOrdinal != null) {
          // Run failing testcase asynchronously so source code & testcase I/O render immediately.
          void runOnTestcase(res.data.submissionId, res.data.firstFailingOrdinal, seq);
        }
        if (res.data.manualReview?.note !== undefined) {
          setManualNote(res.data.manualReview.note ?? "");
        }
      } else {
        setInspectError(res.error);
      }
    } catch (err) {
      if (seq !== inspectSeqRef.current) return;
      setInspectError(err instanceof Error ? err.message : "Could not load submission.");
    } finally {
      if (seq === inspectSeqRef.current) setInspectLoading(false);
    }
  }

  async function runOnTestcase(submissionId: string, ordinal: number, expectedSeq?: number) {
    const seq = expectedSeq ?? inspectSeqRef.current;
    setRunningOrdinal(ordinal);
    try {
      const res = await runSubmissionOnTestcaseAction(contest.slug, submissionId, ordinal);
      if (seq !== inspectSeqRef.current) return;
      if (res.ok) {
        setRunOutputsByOrdinal((prev) => ({ ...prev, [ordinal]: res.data }));
      } else {
        setRunOutputsByOrdinal((prev) => ({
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
      if (seq === inspectSeqRef.current) {
        setRunningOrdinal((prev) => (prev === ordinal ? null : prev));
      }
    }
  }

  async function handleManualVerdict(submissionId: string, verdict: IcpcManualVerdict) {
    setSavingVerdict(true);
    try {
      const res = await submitManualVerdictAction(contest.slug, {
        submissionId,
        verdict,
        note: manualNote,
      });
      if (res.ok) {
        setFlash({ ok: true, text: res.message });
        setInspection((prev) =>
          prev && prev.submissionId === submissionId ? { ...prev, manualReview: res.review } : prev,
        );
        setInspectingRow((prev) =>
          prev && prev.id === submissionId
            ? {
                ...prev,
                manualVerdict: res.review.verdict,
                manualNote: res.review.note,
                reviewedByName: res.review.reviewedByName,
                verdict: res.review.verdict,
              }
            : prev,
        );
        void fetchLive();
      } else {
        setFlash({ ok: false, text: res.error });
      }
    } finally {
      setSavingVerdict(false);
    }
  }

  function closeInspector() {
    inspectSeqRef.current++;
    setInspectingRow(null);
    setInspection(null);
    setInspectError(null);
    setInspectLoading(false);
    setSelectedOrdinal(null);
    setRunOutputsByOrdinal({});
  }

  const unansweredCount = useMemo(
    () => threads.filter((t) => t.kind === "question" && !t.answered).length,
    [threads],
  );

  const awaitingReviewCount = useMemo(
    () => (isHybrid ? submissions.filter((s) => s.verdict === "AWAITING_REVIEW").length : 0),
    [isHybrid, submissions],
  );

  const broadcastCount = useMemo(
    () => threads.filter((t) => t.hasBroadcastReply).length,
    [threads],
  );

  const visibleThreads = useMemo(() => {
    const q = clarQuery.trim().toLowerCase();
    return threads.filter((t) => {
      if (clarFilter === "unanswered" && !(t.kind === "question" && !t.answered)) return false;
      if (clarFilter === "broadcasts" && !t.hasBroadcastReply) return false;
      if (clarProbFilter === "GENERAL" && t.problemLetter !== null) return false;
      if (clarProbFilter !== "ALL" && clarProbFilter !== "GENERAL" && t.problemLetter !== clarProbFilter) return false;
      if (q) {
        const hay = [
          t.fromTeamName,
          t.fromTeamLab,
          t.fromTeamSeat,
          t.toTeamName,
          t.toTeamLab,
          t.toTeamSeat,
          t.text,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [threads, clarFilter, clarProbFilter, clarQuery]);

  const visibleSubs = useMemo(() => {
    const q = subTeamQuery.trim().toLowerCase();
    return submissions.filter((s) => {
      if (subProbFilter !== "ALL" && s.problemLetter !== subProbFilter) return false;
      if (subVerdictFilter !== "ALL" && s.verdict !== subVerdictFilter) return false;
      if (q) {
        const hay = [s.teamName, s.lab, s.seat].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [submissions, subProbFilter, subVerdictFilter, subTeamQuery]);

  const syncedTeams = useMemo(() => teams.filter((t) => Boolean(t.domjudgeTeamId)), [teams]);

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Done.") : (res.error ?? "Failed.") });
  }

  function handleClaim(clarificationId: string, openReply = false) {
    start(async () => {
      try {
        const res = await claimClarificationAction(contest.slug, clarificationId);
        notify(res);
        if (res.ok && openReply) setReplyingId(clarificationId);
        await fetchLive();
      } catch (err) {
        notify({ ok: false, error: err instanceof Error ? err.message : "Failed to claim clarification." });
      }
    });
  }

  function handleRelease(clarificationId: string) {
    start(async () => {
      try {
        const res = await releaseClarificationAction(contest.slug, clarificationId);
        notify(res);
        if (res.ok && replyingId === clarificationId) setReplyingId(null);
        await fetchLive();
      } catch (err) {
        notify({ ok: false, error: err instanceof Error ? err.message : "Failed to release clarification." });
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-term text-xs uppercase tracking-wider text-acm-dark">ICPC JUDGE CONSOLE</p>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                liveStatus === "error" || domjudgeHealth.pressure === "critical"
                  ? "border-signal bg-signal/15 text-signal"
                  : domjudgeHealth.pressure === "tight"
                    ? "border-amber bg-amber/20 text-ink"
                    : "border-acm/60 bg-acm/10 text-acm-dark"
              }`}
            >
              {liveStatus === "error" ? "● RETRYING" : "● LIVE"}
            </span>
            {isHybrid && (
              <span className="border border-amber bg-amber/20 px-2 py-0.5 font-mono text-[11px] font-bold text-ink">
                HYBRID: AUTOTEST + MANUAL VERDICT
              </span>
            )}
            {domjudgeHealth.configured && (
              <>
                <span
                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    domjudgeHealth.hostsOk && domjudgeHealth.activeJudgehosts === 0
                      ? "border-signal bg-signal/15 text-signal"
                      : "border-line/40 bg-surface text-ink/80"
                  }`}
                >
                  HOSTS: {domjudgeHealth.activeJudgehosts}/{domjudgeHealth.totalJudgehosts}
                </span>
                <span
                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    domjudgeHealth.pendingSubmissions >= 20 || domjudgeHealth.oldestPendingSec >= 60
                      ? "border-signal bg-signal/15 text-signal animate-pulse"
                      : domjudgeHealth.pendingSubmissions >= 8 || domjudgeHealth.oldestPendingSec >= 20
                        ? "border-amber bg-amber/20 text-ink"
                        : "border-line/40 bg-surface text-ink/80"
                  }`}
                >
                  QUEUE: {domjudgeHealth.pendingSubmissions}
                  {domjudgeHealth.pendingSubmissions > 0 && domjudgeHealth.oldestPendingSec > 0
                    ? ` (${domjudgeHealth.oldestPendingSec}s)`
                    : ""}
                </span>
              </>
            )}
          </div>
          <h1 className="font-pixel text-lg text-title sm:text-xl">{contest.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRestrictions((v) => !v)}
            className={`btn text-xs ${showRestrictions ? "btn-primary" : "btn-ghost"}`}
          >
            ⚙ IDE LOCKS ({IDE_RESTRICTION_OPTIONS.filter((o) => ideRestrictions[o.key]).length})
          </button>
          <button
            type="button"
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
            title={soundEnabled ? "Mute judge chime" : "Enable judge chime"}
            className="btn btn-ghost text-xs px-2"
          >
            {soundEnabled ? "🔊" : "🔇"}
          </button>
          {pushPublicKey && (
            <button
              type="button"
              onClick={() => setShowPushSettings((v) => !v)}
              className="btn btn-ghost text-xs"
            >
              🔔 PUSH ALERTS
            </button>
          )}
          <button type="button" onClick={() => void fetchLive()} className="btn btn-ghost text-xs">
            ⟳ SYNC
          </button>
          {canBalloons && (
            <Link
              href={`/icpc/${contest.slug}/balloons`}
              className={`btn text-xs ${
                unclaimedBalloons > 0 ? "border-amber bg-amber/20 text-ink font-bold animate-pulse" : "btn-ghost"
              }`}
            >
              BALLOONS{unclaimedBalloons > 0 ? ` (${unclaimedBalloons}!)` : ""}
            </Link>
          )}
          {canManage && (
            <Link href={`/icpc/${contest.slug}/admin`} className="btn btn-ghost text-xs">
              ADMIN STUDIO
            </Link>
          )}
        </div>
      </div>

      {showRestrictions && (
        <div className="border-2 border-line bg-panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-bold uppercase text-title">
                PXL IDE CONTEST MODE RESTRICTIONS
              </p>
              <p className="font-term text-sm text-ink/75">
                Choose which features are disabled for contestants in PXL IDE. Changes take effect on their next poll.
              </p>
            </div>
            <button
              type="button"
              disabled={savingRestrictions}
              onClick={async () => {
                setSavingRestrictions(true);
                try {
                  const res = await updateJudgeIdeRestrictionsAction(contest.slug, ideRestrictions);
                  if (res.ok) {
                    setIdeRestrictions(res.restrictions);
                    setFlash({ ok: true, text: res.message });
                    void fetchLive();
                  } else {
                    setFlash({ ok: false, text: res.error });
                  }
                } finally {
                  setSavingRestrictions(false);
                }
              }}
              className="btn btn-primary text-xs"
            >
              {savingRestrictions ? "SAVING…" : "SAVE IDE LOCKS"}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {IDE_RESTRICTION_OPTIONS.map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-2 border border-line/35 bg-surface p-2 text-xs cursor-pointer"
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
      )}

      {showPushSettings && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}

      {/* Live DOMjudge Health / Stuck Queue / Capacity Alert Banner */}
      <DomjudgeOpsAlertsBanner
        alerts={domjudgeHealth.alerts}
        adminHref={canManage ? `/icpc/${contest.slug}/admin` : undefined}
      />

      {/* Problem Health & Anomaly Strip */}
      {problemHealth.length > 0 && (
        <div className="border-2 border-line/40 bg-panel px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
              PROBLEM HEALTH (AC / ATTEMPTS) · CLICK TO FILTER SUBMISSIONS
            </p>
            {problemHealth.some((p) => p.anomaly) && (
              <span className="border border-signal bg-signal/15 px-2 py-0.5 font-mono text-[10px] font-bold text-signal">
                ⚠ {problemHealth.filter((p) => p.anomaly).length} ANOMALY DETECTED
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {problemHealth.map((p) => (
              <button
                key={p.letter}
                type="button"
                onClick={() => {
                  setTab("submissions");
                  setSubProbFilter(p.letter);
                  setSubVerdictFilter("ALL");
                  setSubTeamQuery("");
                }}
                title={
                  p.anomaly
                    ? `Problem ${p.letter} (${p.title}): ${p.anomaly}`
                    : `Problem ${p.letter} (${p.title}): ${p.acCount} AC / ${p.totalSubmissions} subs (${p.acRatePct}%) · ${p.uniqueTeamsSolved}/${p.uniqueTeamsAttempted} teams solved`
                }
                className={`border px-2 py-1 font-mono text-xs transition-colors ${
                  p.anomaly
                    ? "border-signal bg-signal/15 text-signal font-bold"
                    : p.acCount > 0
                      ? "border-acm/50 bg-acm/10 text-ink hover:border-line"
                      : "border-line/40 bg-surface text-ink/75 hover:border-line"
                }`}
              >
                <span className="font-bold">{p.letter}</span>:{" "}
                <span>
                  {p.acCount}/{p.totalSubmissions}
                </span>
                {p.pendingCount > 0 && <span className="ml-1 text-amber">({p.pendingCount}⏳)</span>}
                {p.anomaly && <span className="ml-1">⚠</span>}
              </button>
            ))}
          </div>
          {problemHealth.some((p) => p.anomaly) && (
            <div className="space-y-1 pt-1">
              {problemHealth
                .filter((p) => p.anomaly)
                .map((p) => (
                  <p key={p.letter} className="font-mono text-[11px] text-signal">
                    ⚠ <strong>Problem {p.letter}:</strong> {p.anomaly}
                  </p>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Persistent Unclaimed Clarification Alert — stays visible until someone takes every waiting question */}
      {unclaimedThreads.length > 0 && (
        <div
          role="alert"
          className="border-2 border-amber bg-amber/15 px-4 py-3 shadow-hard space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-xs font-black uppercase text-title">
              🚨 {unclaimedThreads.length} UNCLAIMED CLARIFICATION{unclaimedThreads.length === 1 ? "" : "S"} WAITING FOR A JUDGE
            </p>
            {tab !== "clarifications" && (
              <button
                type="button"
                onClick={() => {
                  setTab("clarifications");
                  setClarFilter("unanswered");
                  setClarProbFilter("ALL");
                  setClarQuery("");
                }}
                className="btn btn-primary text-xs"
              >
                VIEW CLARIFICATIONS
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {unclaimedThreads.slice(0, 3).map((t) => {
              const desk = formatDeskLabel(t.fromTeamLab, t.fromTeamSeat);
              const wait = formatWaitingAge(t.time, serverNowMs);
              return (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3 py-1.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-term text-sm min-w-0 max-w-2xl">
                    {t.fromTeamId ? (
                      <button
                        type="button"
                        onClick={() => setSelectedTeamId(t.fromTeamId)}
                        className="font-bold text-title hover:text-acm-dark hover:underline shrink-0"
                      >
                        {t.fromTeamName}
                      </button>
                    ) : (
                      <strong className="shrink-0">{t.fromTeamName}</strong>
                    )}
                    {desk && (
                      <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink shrink-0">
                        📍 {desk}
                      </span>
                    )}
                    {wait && (
                      <span
                        className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold shrink-0 ${
                          wait.severity === "urgent"
                            ? "border-signal bg-signal/15 text-signal"
                            : wait.severity === "warn"
                              ? "border-amber bg-amber/20 text-ink"
                              : "border-line/30 bg-surface text-ink/70"
                        }`}
                      >
                        ⏱ {wait.label}
                      </span>
                    )}
                    <span className="truncate">
                      {t.problemLetter ? `(Prob ${t.problemLetter})` : "(General)"}: {t.text}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setTab("clarifications");
                      setClarFilter("unanswered");
                      setClarProbFilter("ALL");
                      setClarQuery("");
                      setReplyDraft("");
                      handleClaim(t.id, true);
                    }}
                    className="border-2 border-line bg-acm px-2.5 py-0.5 font-mono text-[11px] font-bold text-white hover:brightness-110 shrink-0"
                  >
                    ✋ TAKE &amp; REPLY
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {domjudgeError && domjudgeHealth.alerts.length === 0 && (
        <div className="border-2 border-signal bg-signal/10 px-4 py-3 font-term text-base text-signal">
          <strong>DOMjudge unavailable:</strong> {domjudgeError}
        </div>
      )}

      {flash && (
        <div
          className={`flex items-center justify-between border-2 px-4 py-2.5 font-term text-base ${
            flash.ok ? "border-acm bg-acm/10 text-acm-dark" : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="font-mono text-xs underline">
            OK
          </button>
        </div>
      )}

      {/* Main Console Tabs */}
      <div className="flex flex-wrap gap-2 border-b-2 border-line/40 pb-2">
        <button
          type="button"
          onClick={() => setTab("clarifications")}
          className={`border-2 px-4 py-2 font-term text-base font-semibold ${
            tab === "clarifications"
              ? "border-line bg-acm text-white shadow-hard"
              : unclaimedThreads.length > 0
                ? "border-amber bg-amber/20 text-ink animate-pulse"
                : "border-line/40 bg-panel"
          }`}
        >
          Clarifications &amp; Broadcasts ({unansweredCount} pending
          {unclaimedThreads.length > 0 ? ` · ${unclaimedThreads.length} unclaimed` : ""})
        </button>
        <button
          type="button"
          onClick={() => setTab("submissions")}
          className={`border-2 px-4 py-2 font-term text-base font-semibold ${
            tab === "submissions" ? "border-line bg-acm text-white shadow-hard" : "border-line/40 bg-panel"
          }`}
        >
          Live Submissions ({submissions.length}
          {isHybrid && awaitingReviewCount > 0 ? ` · ${awaitingReviewCount} to review` : ""})
        </button>
      </div>

      {tab === "clarifications" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Broadcast / Direct Team Message Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              if (composerMode === "broadcast") {
                fd.set("broadcast", "1");
                fd.delete("toTeamDjId");
              } else {
                fd.delete("broadcast");
                fd.set("toTeamDjId", directTeamDjId);
              }
              start(async () => {
                try {
                  const res = await sendJudgeClarificationAction(contest.slug, fd);
                  notify(res);
                  if (res.ok) {
                    form.reset();
                    await fetchLive();
                  }
                } catch (err) {
                  notify({ ok: false, error: err instanceof Error ? err.message : "Failed to send message." });
                }
              });
            }}
            className={`border-2 p-5 space-y-3 h-fit ${
              composerMode === "broadcast" ? "border-amber bg-amber/10" : "border-acm bg-acm/5"
            }`}
          >
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setComposerMode("broadcast")}
                className={`border px-2 py-1 font-mono text-[11px] font-bold ${
                  composerMode === "broadcast"
                    ? "border-line bg-amber text-console"
                    : "border-line/40 bg-surface text-ink/75"
                }`}
              >
                📢 BROADCAST ALL
              </button>
              <button
                type="button"
                onClick={() => setComposerMode("direct")}
                className={`border px-2 py-1 font-mono text-[11px] font-bold ${
                  composerMode === "direct"
                    ? "border-line bg-acm text-white"
                    : "border-line/40 bg-surface text-ink/75"
                }`}
              >
                💬 DIRECT TEAM
              </button>
            </div>

            <h2 className="font-pixel text-xs text-title">
              {composerMode === "broadcast" ? "📢 BROADCAST TO ALL TEAMS" : "💬 DIRECT MESSAGE 1 TEAM"}
            </h2>
            <p className="font-term text-sm text-ink/75">
              {composerMode === "broadcast"
                ? "Appears immediately in every team's PXL IDE Clarifications drawer and Contest Hub."
                : "Send a private clarification directly to a specific team's desk without waiting for them to ask."}
            </p>

            {composerMode === "direct" && (
              <select
                value={directTeamDjId}
                onChange={(e) => setDirectTeamDjId(e.target.value)}
                required
                className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
              >
                <option value="">Select recipient team…</option>
                {syncedTeams.map((t) => {
                  const desk = formatDeskLabel(t.lab, t.seat);
                  return (
                    <option key={t.id} value={t.domjudgeTeamId!}>
                      {t.name}
                      {desk ? ` (${desk})` : ""}
                    </option>
                  );
                })}
              </select>
            )}

            <select name="problemId" className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base">
              <option value="">General Contest Announcement</option>
              {problems.map((p) => (
                <option key={p.id} value={p.id}>
                  Problem {p.letter}: {p.title}
                </option>
              ))}
            </select>
            <textarea
              name="text"
              required
              rows={4}
              placeholder={
                composerMode === "broadcast"
                  ? "e.g. Problem C constraints clarified: N <= 2e5."
                  : "e.g. Please check your compiler settings or raise your hand for a proctor."
              }
              className="w-full border-2 border-line bg-surface p-3 font-term text-base"
            />
            <button
              type="submit"
              disabled={pending || (composerMode === "direct" && !directTeamDjId)}
              className="btn btn-primary w-full"
            >
              {pending
                ? "SENDING…"
                : composerMode === "broadcast"
                  ? "SEND BROADCAST"
                  : "SEND TO TEAM"}
            </button>
          </form>

          {/* Inbox (Q&A paired threads) */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["unanswered", `Unanswered (${unansweredCount})`],
                  ["all", `All (${threads.length})`],
                  ["broadcasts", `Broadcasts (${broadcastCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setClarFilter(id)}
                  className={`border px-3 py-1 font-mono text-xs font-bold ${
                    clarFilter === id ? "border-line bg-acm text-white" : "border-line/40 bg-panel"
                  }`}
                >
                  {label}
                </button>
              ))}
              <select
                value={clarProbFilter}
                onChange={(e) => setClarProbFilter(e.target.value)}
                className="border border-line/50 bg-surface px-2.5 py-1 font-mono text-xs"
              >
                <option value="ALL">All Problems</option>
                <option value="GENERAL">General Only</option>
                {problems.map((p) => (
                  <option key={p.id} value={p.letter}>
                    Problem {p.letter}
                  </option>
                ))}
              </select>
              <input
                value={clarQuery}
                onChange={(e) => setClarQuery(e.target.value)}
                placeholder="Filter team, lab, seat, text…"
                className="min-w-44 flex-1 border border-line/50 bg-surface px-2.5 py-1 font-term text-sm"
              />
            </div>

            {visibleThreads.length === 0 ? (
              <div className="border-2 border-line bg-panel p-6 text-center font-term text-base text-ink/70">
                No clarifications in this view.
              </div>
            ) : (
              <div className="space-y-3">
                {visibleThreads.map((t) => {
                  const isClaimedByMe = t.claimedByUserId === currentUserId;
                  const isUnclaimedQuestion = t.kind === "question" && !t.answered && !t.claimedByUserId;
                  const desk =
                    t.kind === "question"
                      ? formatDeskLabel(t.fromTeamLab, t.fromTeamSeat)
                      : formatDeskLabel(t.toTeamLab, t.toTeamSeat);
                  const linkedTeamId = t.kind === "question" ? t.fromTeamId : t.toTeamId;
                  const wait = t.kind === "question" && !t.answered ? formatWaitingAge(t.time, serverNowMs) : null;
                  return (
                    <div
                      key={t.id}
                      className={`border-2 p-4 space-y-3 ${
                        isUnclaimedQuestion
                          ? "border-amber bg-amber/5"
                          : t.kind === "broadcast"
                            ? "border-amber/70 bg-panel"
                            : "border-line bg-panel"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink/70">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-ink">
                            {t.kind === "question" ? (
                              <>
                                TEAM:{" "}
                                {linkedTeamId ? (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTeamId(linkedTeamId)}
                                    className="text-title underline decoration-acm/60 hover:text-acm-dark"
                                  >
                                    {t.fromTeamName ?? "Team"}
                                  </button>
                                ) : (
                                  (t.fromTeamName ?? "Team")
                                )}
                              </>
                            ) : t.toTeamName ? (
                              <>
                                💬 JUDGE →{" "}
                                {linkedTeamId ? (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedTeamId(linkedTeamId)}
                                    className="text-title underline decoration-acm/60 hover:text-acm-dark"
                                  >
                                    {t.toTeamName}
                                  </button>
                                ) : (
                                  t.toTeamName
                                )}
                              </>
                            ) : (
                              "📢 JUDGE BROADCAST"
                            )}
                            {t.problemLetter ? ` · Problem ${t.problemLetter}` : " · General"}
                          </span>
                          {desk && (
                            <span className="border border-line/50 bg-surface px-1.5 py-0.5 text-[10px] font-bold text-ink">
                              📍 {desk}
                            </span>
                          )}
                          {wait && (
                            <span
                              className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                                wait.severity === "urgent"
                                  ? "border-signal bg-signal/15 text-signal"
                                  : wait.severity === "warn"
                                    ? "border-amber bg-amber/20 text-ink"
                                    : "border-line/40 bg-surface text-ink/75"
                              }`}
                            >
                              ⏱ {wait.label} waiting
                            </span>
                          )}
                          {t.kind === "question" && !t.answered && !t.claimedByUserId && (
                            <span className="border border-amber bg-amber/20 px-1.5 py-0.5 text-[10px] font-black text-ink">
                              UNCLAIMED
                            </span>
                          )}
                          {t.kind === "question" && !t.answered && t.claimedByName && (
                            <span
                              className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                                isClaimedByMe
                                  ? "border-acm bg-acm/15 text-acm-dark"
                                  : "border-sky bg-sky/20 text-ink"
                              }`}
                            >
                              👤 {isClaimedByMe ? "You are handling this" : `Handling: ${t.claimedByName}`}
                            </span>
                          )}
                          {t.kind === "question" && t.answered && (
                            <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 text-[10px] font-bold text-acm-dark">
                              ✓ ANSWERED{t.claimedByName ? ` · ${t.claimedByName}` : ""}
                            </span>
                          )}
                        </div>
                        <span>{t.contestTime}</span>
                      </div>

                      <p className="whitespace-pre-wrap font-term text-base">{t.text}</p>

                      {/* Paired Judge Answer(s) inside the same card */}
                      {t.replies.length > 0 && (
                        <div className="space-y-2 border-l-4 border-acm bg-surface pl-3 py-2 pr-3">
                          {t.replies.map((r) => (
                            <div key={r.id} className="space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink/70">
                                <span className="font-bold text-acm-dark">
                                  {r.isBroadcast
                                    ? "📢 JUDGE ANSWER (BROADCAST TO ALL)"
                                    : `💬 JUDGE ANSWER → ${r.toTeamName ?? t.fromTeamName ?? "Team"}`}
                                </span>
                                <span>{r.contestTime}</span>
                              </div>
                              <p className="whitespace-pre-wrap font-term text-base">{r.text}</p>
                            </div>
                          ))}
                        </div>
                      )}

                      {t.kind === "question" && t.fromTeamDjId && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {!t.answered && !t.claimedByUserId && (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => {
                                setReplyDraft("");
                                handleClaim(t.id, true);
                              }}
                              className="btn btn-primary text-xs"
                            >
                              ✋ TAKE &amp; REPLY
                            </button>
                          )}
                          {!t.answered && !t.claimedByUserId && (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => handleClaim(t.id, false)}
                              className="btn btn-ghost text-xs"
                            >
                              ✋ TAKE ONLY
                            </button>
                          )}
                          {!t.answered && t.claimedByUserId && (isClaimedByMe || canManage) && (
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => handleRelease(t.id)}
                              className="btn btn-ghost text-xs"
                            >
                              ↩ RELEASE
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                              if (replyingId === t.id) {
                                setReplyingId(null);
                                setReplyDraft("");
                              } else if (!t.answered && !t.claimedByUserId) {
                                setReplyDraft("");
                                handleClaim(t.id, true);
                              } else {
                                setReplyDraft("");
                                setReplyingId(t.id);
                              }
                            }}
                            className="btn btn-ghost text-xs"
                          >
                            {replyingId === t.id
                              ? "CLOSE REPLY"
                              : t.answered
                                ? "ADD FOLLOW-UP REPLY"
                                : "REPLY TO TEAM"}
                          </button>
                        </div>
                      )}

                      {replyingId === t.id && t.fromTeamDjId && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const form = e.currentTarget;
                            const fd = new FormData(form);
                            start(async () => {
                              try {
                                const res = await sendJudgeClarificationAction(contest.slug, fd);
                                notify(res);
                                if (res.ok) {
                                  form.reset();
                                  setReplyDraft("");
                                  setReplyingId(null);
                                  await fetchLive();
                                }
                              } catch (err) {
                                notify({ ok: false, error: err instanceof Error ? err.message : "Failed to send reply." });
                              }
                            });
                          }}
                          className="border-t border-line/30 pt-3 space-y-2"
                        >
                          <input type="hidden" name="replyToId" value={t.id} />
                          <input type="hidden" name="toTeamDjId" value={t.fromTeamDjId} />
                          {t.problemId && <input type="hidden" name="problemId" value={t.problemId} />}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] uppercase text-ink/60">Quick fill:</span>
                            {CANNED_CLAR_REPLIES.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => setReplyDraft(preset.text)}
                                className="border border-line/40 bg-surface px-2 py-0.5 font-mono text-[10px] hover:border-line"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <textarea
                            name="text"
                            required
                            rows={2}
                            value={replyDraft}
                            onChange={(e) => setReplyDraft(e.target.value)}
                            placeholder="Write judge answer (e.g. No response, read the statement carefully.)"
                            className="w-full border-2 border-line bg-surface p-2 font-term text-base"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-2 font-term text-sm cursor-pointer">
                              <input type="checkbox" name="broadcast" value="1" />
                              <span>Broadcast answer to ALL teams</span>
                            </label>
                            <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                              SEND REPLY
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "submissions" && (
        <div className="border-2 border-line bg-panel p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {isHybrid && (
              <button
                type="button"
                onClick={() =>
                  setSubVerdictFilter((prev) => (prev === "AWAITING_REVIEW" ? "ALL" : "AWAITING_REVIEW"))
                }
                className={`border-2 px-3 py-1 font-mono text-xs font-bold ${
                  subVerdictFilter === "AWAITING_REVIEW"
                    ? "border-line bg-amber text-navy"
                    : awaitingReviewCount > 0
                      ? "border-amber bg-amber/15 text-ink hover:bg-amber/25"
                      : "border-line/40 bg-surface text-ink/70"
                }`}
              >
                Awaiting Review ({awaitingReviewCount})
              </button>
            )}
            <select
              value={subProbFilter}
              onChange={(e) => setSubProbFilter(e.target.value)}
              className="border-2 border-line bg-surface px-3 py-1.5 font-mono text-xs"
            >
              <option value="ALL">All Problems</option>
              {problems.map((p) => (
                <option key={p.id} value={p.letter}>
                  Problem {p.letter}
                </option>
              ))}
            </select>
            <select
              value={subVerdictFilter}
              onChange={(e) => setSubVerdictFilter(e.target.value)}
              className="border-2 border-line bg-surface px-3 py-1.5 font-mono text-xs"
            >
              <option value="ALL">All Verdicts</option>
              {isHybrid && <option value="AWAITING_REVIEW">AWAITING REVIEW</option>}
              {["AC", "WA", "TLE", "MLE", "RTE", "CE", "PENDING"].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <input
              value={subTeamQuery}
              onChange={(e) => setSubTeamQuery(e.target.value)}
              placeholder="Search team, lab, seat…"
              className="min-w-48 flex-1 border-2 border-line bg-surface px-3 py-1 font-term text-sm"
            />
          </div>

          {inspectingRow && (() => {
            const autoVerdict = inspection?.judgement?.verdict ?? inspectingRow.autoVerdict;
            const activeRuntime = inspection?.judgement?.maxRunTimeMs ?? inspectingRow.maxRunTimeMs;
            const activeManual = inspection?.manualReview?.verdict ?? inspectingRow.manualVerdict;
            const activeFinalVerdict = isHybrid ? (activeManual ?? "AWAITING_REVIEW") : autoVerdict;
            const runs = inspection?.runs ?? [];
            const packageTestcases = inspection?.packageTestcases ?? [];
            const tcByOrdinal = new Map(packageTestcases.map((tc) => [tc.ordinal, tc]));
            const selectedRun = runs.find((r) => r.ordinal === selectedOrdinal) ?? null;
            const selectedTc = selectedOrdinal != null ? (tcByOrdinal.get(selectedOrdinal) ?? null) : null;
            const activeRunOut = selectedOrdinal != null ? (runOutputsByOrdinal[selectedOrdinal] ?? null) : null;
            const autoConfirmable = MANUAL_VERDICTS.includes(autoVerdict as IcpcManualVerdict)
              ? (autoVerdict as IcpcManualVerdict)
              : null;
            const desk = formatDeskLabel(inspectingRow.lab, inspectingRow.seat);
            return (
              <div className="border-2 border-acm bg-surface p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/30 pb-3">
                  <div className="space-y-1">
                    <p className="font-mono text-xs uppercase text-acm-dark">
                      SUBMISSION #{inspectingRow.id} · PROBLEM {inspectingRow.problemLetter} · {inspectingRow.language}
                    </p>
                    <p className="font-term text-base font-semibold">
                      {inspectingRow.teamId ? (
                        <button
                          type="button"
                          onClick={() => setSelectedTeamId(inspectingRow.teamId)}
                          className="text-title underline decoration-acm/60 hover:text-acm-dark"
                        >
                          {inspectingRow.teamName}
                        </button>
                      ) : (
                        inspectingRow.teamName
                      )}
                      {desk ? ` (${desk})` : ""}
                      {" · "}
                      <span className="text-ink/70 text-sm font-mono">Auto:</span>{" "}
                      <span
                        className={
                          autoVerdict === "AC"
                            ? "text-acm-dark"
                            : autoVerdict === "PENDING"
                              ? "text-amber"
                              : "text-signal"
                        }
                      >
                        {autoVerdict}
                      </span>
                      {activeRuntime != null ? ` · ${activeRuntime}ms` : ""}
                      {isHybrid && (
                        <>
                          {" · "}
                          <span className="text-ink/70 text-sm font-mono">Final:</span>{" "}
                          <span
                            className={
                              activeFinalVerdict === "AC"
                                ? "text-acm-dark"
                                : activeFinalVerdict === "AWAITING_REVIEW"
                                  ? "text-amber"
                                  : "text-signal"
                            }
                          >
                            {activeFinalVerdict === "AWAITING_REVIEW" ? "AWAITING REVIEW" : activeFinalVerdict}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={inspectLoading}
                      onClick={() => void openInspector(inspectingRow)}
                      className="btn btn-ghost text-xs"
                    >
                      ⟳ RELOAD
                    </button>
                    <button
                      type="button"
                      onClick={closeInspector}
                      className="btn btn-ghost text-xs"
                    >
                      ✕ CLOSE
                    </button>
                  </div>
                </div>

                {/* Hybrid Manual Verdict Decision Bar */}
                {isHybrid && (
                  <div className="border-2 border-amber bg-amber/10 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-bold uppercase text-title">
                          MANUAL JUDGE VERDICT
                        </p>
                        <p className="font-term text-sm text-ink/80">
                          {inspection?.manualReview ? (
                            <>
                              Reviewed as <strong>{inspection.manualReview.verdict}</strong>
                              {inspection.manualReview.reviewedByName ? ` by ${inspection.manualReview.reviewedByName}` : ""}.
                              You can update the verdict below at any time.
                            </>
                          ) : (
                            "Inspect the testcase input/output and source code below, then issue the final verdict."
                          )}
                        </p>
                      </div>
                      {autoConfirmable && (
                        <button
                          type="button"
                          disabled={savingVerdict}
                          onClick={() => void handleManualVerdict(inspectingRow.id, autoConfirmable)}
                          className="btn btn-primary text-xs"
                        >
                          {savingVerdict ? "SAVING…" : `✓ CONFIRM AUTO (${autoConfirmable})`}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {MANUAL_VERDICTS.map((v) => {
                        const isSelected = activeManual === v;
                        return (
                          <button
                            key={v}
                            type="button"
                            disabled={savingVerdict}
                            onClick={() => void handleManualVerdict(inspectingRow.id, v)}
                            className={`border-2 px-2.5 py-1 font-mono text-xs font-bold ${
                              isSelected
                                ? v === "AC"
                                  ? "border-line bg-acm text-white"
                                  : "border-line bg-signal text-white"
                                : v === "AC"
                                  ? "border-acm/60 bg-surface text-acm-dark hover:bg-acm/10"
                                  : "border-line/50 bg-surface text-ink hover:border-line"
                            }`}
                          >
                            {v}
                          </button>
                        );
                      })}
                      <input
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                        placeholder="Optional judge note (internal)…"
                        className="min-w-48 flex-1 border-2 border-line/60 bg-surface px-2.5 py-1 font-term text-sm"
                      />
                    </div>
                  </div>
                )}

                {inspectLoading && (
                  <p className="font-mono text-xs text-ink/70">
                    Loading source code, testcase inputs/outputs, and failing case output…
                  </p>
                )}

                {inspectError && (
                  <div className="border border-signal bg-signal/10 px-3 py-2 font-term text-sm text-signal">
                    {inspectError}
                  </div>
                )}

                {inspection && (
                  <div className="space-y-4">
                    {/* Per-Testcase Runs Selector */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-xs font-bold uppercase text-ink/70">
                          Testcase Runs ({runs.length > 0 ? runs.length : packageTestcases.length})
                          {inspection.firstFailingOrdinal != null && (
                            <span className="ml-2 text-signal">
                              · First failing: Test #{inspection.firstFailingOrdinal}
                            </span>
                          )}
                        </p>
                        {selectedOrdinal != null && (
                          <button
                            type="button"
                            disabled={runningOrdinal === selectedOrdinal}
                            onClick={() => void runOnTestcase(inspection.submissionId, selectedOrdinal)}
                            className="border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] font-bold hover:border-acm"
                          >
                            {runningOrdinal === selectedOrdinal
                              ? `RUNNING TEST #${selectedOrdinal}…`
                              : activeRunOut
                                ? `⟳ RE-RUN CODE ON TEST #${selectedOrdinal}`
                                : `▶ RUN CODE ON TEST #${selectedOrdinal}`}
                          </button>
                        )}
                      </div>

                      {runs.length === 0 && packageTestcases.length === 0 ? (
                        <p className="font-term text-sm text-ink/60">
                          No testcase runs or cached package testcases available yet.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {(runs.length > 0
                            ? runs.map((r) => {
                                const tc = tcByOrdinal.get(r.ordinal);
                                return {
                                  key: r.id,
                                  ordinal: r.ordinal,
                                  verdict: r.verdict,
                                  runTimeMs: r.runTimeMs,
                                  label: tc ? `${tc.group}/${tc.name}` : null,
                                };
                              })
                            : packageTestcases.map((tc) => ({
                                key: `pkg-${tc.ordinal}`,
                                ordinal: tc.ordinal,
                                verdict: autoVerdict === "CE" ? "CE" : "CASE",
                                runTimeMs: null,
                                label: `${tc.group}/${tc.name}`,
                              }))
                          ).map((item) => {
                            const isSelected = selectedOrdinal === item.ordinal;
                            const isFirstFail = inspection.firstFailingOrdinal === item.ordinal;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => setSelectedOrdinal(item.ordinal)}
                                title={item.label ? `Test #${item.ordinal}: ${item.label}` : `Test #${item.ordinal}`}
                                className={`border px-2 py-0.5 font-mono text-[11px] font-bold transition-all ${
                                  item.verdict === "AC"
                                    ? "border-acm/60 bg-acm/10 text-acm-dark"
                                    : item.verdict === "PENDING" || item.verdict === "CASE"
                                      ? "border-amber bg-amber/10 text-amber"
                                      : "border-signal/60 bg-signal/15 text-signal"
                                } ${isSelected ? "ring-2 ring-navy" : "opacity-85 hover:opacity-100"}`}
                              >
                                #{item.ordinal} {item.verdict}
                                {item.runTimeMs != null ? ` ${item.runTimeMs}ms` : ""}
                                {isFirstFail ? " ✖" : ""}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Selected Testcase Input / Expected Output / Actual Output Viewer */}
                      {selectedOrdinal != null && (selectedTc || activeRunOut) && (
                        <div className="border-2 border-line/50 bg-panel p-3 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/30 pb-2 font-mono text-xs">
                            <span className="font-bold">
                              Test #{selectedOrdinal}
                              {selectedTc ? ` (${selectedTc.group}/${selectedTc.name})` : ""}
                              {selectedRun ? ` · DOMjudge: ${selectedRun.verdict}` : ""}
                              {selectedRun?.runTimeMs != null ? ` (${selectedRun.runTimeMs}ms)` : ""}
                            </span>
                            {activeRunOut && (
                              <span
                                className={`px-2 py-0.5 text-[11px] font-bold ${
                                  !activeRunOut.ok
                                    ? "bg-amber/20 text-ink"
                                    : activeRunOut.verdict === "accepted" || activeRunOut.verdict === "ok"
                                      ? "bg-acm/20 text-acm-dark"
                                      : "bg-signal/20 text-signal"
                                }`}
                              >
                                {activeRunOut.ok
                                  ? `Sandbox: ${activeRunOut.verdict.toUpperCase()}${activeRunOut.runtimeMs != null ? ` (${activeRunOut.runtimeMs}ms)` : ""}`
                                  : `Sandbox: ${activeRunOut.error ?? "unavailable"}`}
                              </span>
                            )}
                          </div>

                          {activeRunOut?.compileOutput && (
                            <div className="space-y-1">
                              <p className="font-mono text-[11px] font-bold uppercase text-signal">
                                Compiler Output
                              </p>
                              <pre className="max-h-40 overflow-auto border border-signal/50 bg-console p-2 font-mono text-xs text-paper whitespace-pre-wrap">
                                {activeRunOut.compileOutput}
                              </pre>
                            </div>
                          )}

                          {activeRunOut?.stderr && (
                            <div className="space-y-1">
                              <p className="font-mono text-[11px] font-bold uppercase text-signal">
                                Standard Error (stderr)
                              </p>
                              <pre className="max-h-32 overflow-auto border border-signal/50 bg-console p-2 font-mono text-xs text-paper whitespace-pre-wrap">
                                {activeRunOut.stderr}
                              </pre>
                            </div>
                          )}

                          <div className="grid gap-3 md:grid-cols-3">
                            <div className="space-y-1">
                              <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
                                Input
                                {selectedTc
                                  ? ` (${selectedTc.inputBytes} B${selectedTc.inputTruncated ? ", truncated" : ""})`
                                  : ""}
                              </p>
                              <pre className="max-h-52 overflow-auto border border-line/40 bg-surface p-2 font-mono text-xs whitespace-pre-wrap">
                                {selectedTc ? selectedTc.input : "Input not available (problem package not cached)."}
                              </pre>
                            </div>

                            <div className="space-y-1">
                              <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
                                Expected Output
                                {selectedTc
                                  ? ` (${selectedTc.outputBytes} B${selectedTc.outputTruncated ? ", truncated" : ""})`
                                  : ""}
                              </p>
                              <pre className="max-h-52 overflow-auto border border-line/40 bg-surface p-2 font-mono text-xs whitespace-pre-wrap">
                                {selectedTc
                                  ? selectedTc.expectedOutput
                                  : "Expected output not available (problem package not cached)."}
                              </pre>
                            </div>

                            <div className="space-y-1">
                              <p className="font-mono text-[11px] font-bold uppercase text-ink/70">
                                Actual Team Output
                                {activeRunOut?.truncated ? " (truncated)" : ""}
                              </p>
                              {runningOrdinal === selectedOrdinal ? (
                                <div className="border border-line/40 bg-surface p-3 font-mono text-xs text-ink/70">
                                  Running submission on Test #{selectedOrdinal}…
                                </div>
                              ) : activeRunOut?.ok ? (
                                <pre className="max-h-52 overflow-auto border border-line/40 bg-surface p-2 font-mono text-xs whitespace-pre-wrap">
                                  {activeRunOut.stdout || "(empty output)"}
                                </pre>
                              ) : (
                                <div className="border border-line/40 bg-surface p-3 space-y-2 font-mono text-xs text-ink/70">
                                  <p>
                                    {activeRunOut?.error ??
                                      `Click "Run Code on Test #${selectedOrdinal}" to execute the submission and view its actual output.`}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => void runOnTestcase(inspection.submissionId, selectedOrdinal)}
                                    className="border border-line bg-panel px-2 py-1 font-mono text-[11px] font-bold text-ink hover:border-acm"
                                  >
                                    ▶ RUN ON TEST #{selectedOrdinal}
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Source Code Files */}
                    <div className="space-y-3">
                      {inspection.files.length === 0 ? (
                        <p className="font-term text-sm text-ink/60">No source files returned by DOMjudge.</p>
                      ) : (
                        inspection.files.map((f) => (
                          <div key={f.id} className="border border-line/50 bg-console text-paper">
                            <div className="flex items-center justify-between gap-2 border-b border-line/40 px-3 py-1.5 font-mono text-xs">
                              <span>{f.filename}</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(f.source);
                                    setCopiedFileId(f.id);
                                    setTimeout(() => setCopiedFileId((prev) => (prev === f.id ? null : prev)), 2000);
                                  } catch {
                                    // ignore clipboard failure
                                  }
                                }}
                                className="underline text-phosphor"
                              >
                                {copiedFileId === f.id ? "COPIED" : "COPY"}
                              </button>
                            </div>
                            <pre className="max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre">
                              {f.source}
                            </pre>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b-2 border-line/40 text-left text-ink/70">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Team</th>
                  <th className="py-2 pr-3">Desk</th>
                  <th className="py-2 pr-3">Prob</th>
                  <th className="py-2 pr-3">Lang</th>
                  {isHybrid && <th className="py-2 pr-3">Auto</th>}
                  <th className="py-2 pr-3">{isHybrid ? "Final Verdict" : "Verdict"}</th>
                  <th className="py-2 pr-3">Runtime</th>
                  <th className="py-2 text-right">Code &amp; Cases</th>
                </tr>
              </thead>
              <tbody>
                {visibleSubs.map((s) => (
                  <tr
                    key={s.id}
                    className={`border-b border-line/20 ${
                      inspectingRow?.id === s.id
                        ? "bg-acm/10"
                        : isHybrid && s.verdict === "AWAITING_REVIEW"
                          ? "bg-amber/10"
                          : ""
                    }`}
                  >
                    <td className="py-2 pr-3">{s.contestTime}</td>
                    <td className="py-2 pr-3 font-semibold">
                      {s.teamId ? (
                        <button
                          type="button"
                          onClick={() => setSelectedTeamId(s.teamId)}
                          className="text-left text-title hover:text-acm-dark hover:underline"
                        >
                          {s.teamName}
                        </button>
                      ) : (
                        s.teamName
                      )}
                    </td>
                    <td className="py-2 pr-3 text-ink/70">
                      {formatDeskLabel(s.lab, s.seat) ?? "—"}
                    </td>
                    <td className="py-2 pr-3 font-bold">{s.problemLetter}</td>
                    <td className="py-2 pr-3">{s.language}</td>
                    {isHybrid && (
                      <td
                        className={`py-2 pr-3 font-bold ${
                          s.autoVerdict === "AC"
                            ? "text-acm-dark"
                            : s.autoVerdict === "PENDING"
                              ? "text-amber"
                              : "text-signal"
                        }`}
                      >
                        {s.autoVerdict}
                      </td>
                    )}
                    <td
                      className={`py-2 pr-3 font-bold ${
                        s.verdict === "AC"
                          ? "text-acm-dark"
                          : s.verdict === "PENDING" || s.verdict === "AWAITING_REVIEW"
                            ? "text-amber"
                            : "text-signal"
                      }`}
                    >
                      {s.verdict === "AWAITING_REVIEW" ? "AWAITING REVIEW" : s.verdict}
                    </td>
                    <td className="py-2 pr-3">{s.maxRunTimeMs != null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void openInspector(s)}
                        className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${
                          isHybrid && s.verdict === "AWAITING_REVIEW"
                            ? "border-amber bg-amber/20 text-ink hover:bg-amber/30"
                            : "border-line/50 bg-surface hover:border-line"
                        }`}
                      >
                        {isHybrid && s.verdict === "AWAITING_REVIEW" ? "REVIEW" : "INSPECT"}
                      </button>
                    </td>
                  </tr>
                ))}
                {visibleSubs.length === 0 && (
                  <tr>
                    <td colSpan={isHybrid ? 9 : 8} className="py-6 text-center text-ink/60">
                      No submissions match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selectedTeamId && (
        <IcpcTeamDetailsModal
          key={selectedTeamId}
          slug={contest.slug}
          teamId={selectedTeamId}
          onClose={() => setSelectedTeamId(null)}
        />
      )}
    </div>
  );
}
