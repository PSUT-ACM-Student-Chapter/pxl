"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IcpcAnnouncement } from "@/db/schema";
import { groupTeamClarifications } from "@/lib/icpc-clarifications";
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

import {
  renderStatementLatexToHtml,
  type IcpcProblemStatement,
} from "@/lib/icpc-statement";

function ContestCountdown({
  contestStatus,
  startsAtMs,
  endsAtMs,
  offsetMsRef,
}: {
  contestStatus: string;
  startsAtMs: number;
  endsAtMs: number;
  offsetMsRef: React.RefObject<number>;
}) {
  const [label, setLabel] = useState<string>("");

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return;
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
        if (now < endsAtMs) setLabel(`Remaining ${formatHubCountdown(endsAtMs - now)}`);
        else setLabel("Contest Ended");
        return;
      }
      // scheduled
      if (now < startsAtMs) setLabel(`Starts in ${formatHubCountdown(startsAtMs - now)}`);
      else if (now < endsAtMs) setLabel(`Remaining ${formatHubCountdown(endsAtMs - now)}`);
      else setLabel("Contest Ended");
    };
    const t = setTimeout(tick, 0);
    const id = setInterval(tick, 1_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, [contestStatus, startsAtMs, endsAtMs, offsetMsRef]);

  if (!label) return null;
  const toneCls =
    contestStatus === "running"
      ? "bg-console text-phosphor"
      : contestStatus === "scheduled"
        ? "bg-sky/20 text-ink"
        : "bg-panel text-ink/75";
  return (
    <span className={`border-2 border-line px-2.5 py-1 font-mono text-xs font-bold ${toneCls}`}>
      ⏱ {label}
    </span>
  );
}

type HubProblem = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  sampleCount: number;
  hasStatementPdf: boolean;
  hasStatementText?: boolean;
};

type ScoreboardRow = {
  rank: number;
  teamId: string;
  teamName: string;
  affiliation: string | null;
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

export function ContestHubClient({
  slug,
  idePolicy,
  contestStatus,
  initialFrozen = false,
  initialAnnouncements = [],
  isStaff = false,
  canSubmit,
  problems: initialProblems,
}: {
  slug: string;
  idePolicy: "strict_ide" | "open_ide";
  contestStatus: string;
  initialFrozen?: boolean;
  initialAnnouncements?: IcpcAnnouncement[];
  isStaff?: boolean;
  canSubmit: boolean;
  problems: HubProblem[];
}) {
  const [liveStatus, setLiveStatus] = useState(contestStatus);
  const [liveFrozen, setLiveFrozen] = useState(initialFrozen);
  const [liveAnnouncements, setLiveAnnouncements] = useState<IcpcAnnouncement[]>(initialAnnouncements);
  const [problems, setProblems] = useState<HubProblem[]>(initialProblems);
  const [tab, setTab] = useState<"problems" | "submissions" | "scoreboard" | "clarifications" | "submit">("problems");
  const [readerProb, setReaderProb] = useState<HubProblem | null>(null);
  const [readerData, setReaderData] = useState<IcpcProblemStatement | null>(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const readerSeqRef = useRef(0);
  const [board, setBoard] = useState<{
    isFrozen: boolean;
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
  const [clockBounds, setClockBounds] = useState<{ startsAtMs: number; endsAtMs: number } | null>(null);
  const clockOffsetRef = useRef(0);
  const [toasts, setToasts] = useState<HubToastEvent[]>([]);
  const [unreadClars, setUnreadClars] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">("unsupported");
  const soundEnabledRef = useRef(true);
  const knownVerdictsRef = useRef<Map<string, string> | null>(null);
  const knownSolvedRef = useRef<Set<string>>(new Set());
  const seenClarIdsRef = useRef<Set<string> | null>(null);
  const clarsTabOpenRef = useRef(false);
  useEffect(() => {
    clarsTabOpenRef.current = tab === "clarifications";
  }, [tab]);
  const pollSeqRef = useRef(0);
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

  useEffect(() => {
    const timers = toastTimersRef.current;
    const t = setTimeout(() => {
      try {
        const pref = localStorage.getItem(HUB_SOUND_KEY) !== "0";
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

  const pushAlertEvents = useCallback((events: HubToastEvent[]) => {
    if (events.length === 0) return;
    const retainedIds = new Set<string>();
    setToasts((prev) => {
      const { next, evictedIds } = mergeHubToasts(prev, events, 5);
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

    const primary = pickPrimaryHubAlert(events);
    if (primary) {
      visualFlashCleanupRef.current?.();
      visualFlashCleanupRef.current = triggerHubVisualFlash(primary.kind, primary.balloonColor);

      titleFlashCleanupRef.current?.();
      titleFlashCleanupRef.current = flashHubDocumentTitle(formatHubAlertTabTitle(primary));

      if (soundEnabledRef.current) {
        playHubChime(primary.kind, { isFirstAc: primary.isFirstAc });
      }
    }

    const firstAc = events.find((e) => e.isFirstAc);
    if (firstAc) {
      confettiCleanupRef.current?.();
      confettiCleanupRef.current = launchHubConfetti(firstAc.balloonColor);
    }

    for (const ev of events) {
      sendHubNotification(ev.title, ev.body, ev.id);
      const existing = toastTimersRef.current.get(ev.id);
      if (existing !== undefined) {
        clearTimeout(existing);
        toastTimersRef.current.delete(ev.id);
      }
      const dur = hubToastDurationMs(ev);
      if (dur !== null && (retainedIds.size === 0 || retainedIds.has(ev.id))) {
        const tid = setTimeout(() => {
          toastTimersRef.current.delete(ev.id);
          setToasts((prev) => prev.filter((t) => t.id !== ev.id));
        }, dur);
        toastTimersRef.current.set(ev.id, tid);
      }
    }
  }, []);

  // Open-IDE quick submit state
  const [subProbId, setSubProbId] = useState(problems[0]?.id ?? "");
  const effectiveSubProbId = subProbId || problems[0]?.id || "";
  const [subLang, setSubLang] = useState<"cpp" | "java" | "python">("cpp");
  const [subCode, setSubCode] = useState("");
  const [subBanner, setSubBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scoreboardError, setScoreboardError] = useState<string | null>(null);
  const [clarError, setClarError] = useState<string | null>(null);
  const tabPollSeqRef = useRef(0);

  const hasPending = submissions.some((s) => isHubPendingVerdict(s.verdict));

  // Background poll /state with monotonic sequence guard, auth stop, and hidden-tab background cadence
  useEffect(() => {
    knownVerdictsRef.current = null;
    knownSolvedRef.current.clear();
    let cancelled = false;
    let authStopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const loadState = async () => {
      const seq = ++pollSeqRef.current;
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/state`);
        if (cancelled || seq !== pollSeqRef.current) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          authStopped = true;
          return;
        }
        if (!res.ok) return;
        const d = (await res.json()) as {
          ok?: boolean;
          serverNowMs?: number;
          contest?: {
            status?: string;
            isFrozen?: boolean;
            announcements?: IcpcAnnouncement[];
            startsAt?: string;
            endsAt?: string;
          };
          problems?: Array<{
            id: string;
            letter: string;
            title?: string;
            balloonColor?: string;
            balloonLabel?: string;
            timeLimitMs?: number;
            memoryLimitMb?: number;
            samples?: unknown[];
            hasStatementPdf?: boolean;
            hasStatementText?: boolean;
          }>;
          problemVerdicts?: Record<string, string>;
          submissions?: HubSubmission[];
        };
        if (cancelled || seq !== pollSeqRef.current || !d?.ok) return;

        if (d.contest?.status) setLiveStatus(d.contest.status);
        if (typeof d.contest?.isFrozen === "boolean") setLiveFrozen(d.contest.isFrozen);
        if (Array.isArray(d.contest?.announcements)) setLiveAnnouncements(d.contest.announcements);
        if (Array.isArray(d.problems)) {
          const nextProblems: HubProblem[] = d.problems.map((p) => ({
            id: p.id,
            letter: p.letter,
            title: p.title ?? `Problem ${p.letter}`,
            balloonColor: p.balloonColor ?? "#3B82F6",
            balloonLabel: p.balloonLabel ?? "Blue",
            timeLimitMs: p.timeLimitMs ?? 2000,
            memoryLimitMb: p.memoryLimitMb ?? 256,
            sampleCount: Array.isArray(p.samples) ? p.samples.length : 0,
            hasStatementPdf: Boolean(p.hasStatementPdf),
            hasStatementText: Boolean(p.hasStatementText),
          }));
          setProblems((prev) =>
            prev.length === nextProblems.length &&
            prev.every(
              (x, i) =>
                x.id === nextProblems[i].id &&
                x.title === nextProblems[i].title &&
                x.hasStatementPdf === nextProblems[i].hasStatementPdf &&
                x.hasStatementText === nextProblems[i].hasStatementText,
            )
              ? prev
              : nextProblems,
          );
        }

        const nextSubs: HubSubmission[] = Array.isArray(d.submissions) ? d.submissions : [];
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

        hasPendingRef.current = nextSubs.some((s) => isHubPendingVerdict(s.verdict));
        contestEndedRef.current = d.contest?.status === "ended" || d.contest?.status === "archived";
        if (d.contest?.status) setLiveStatus(d.contest.status);
        setSubmissions(nextSubs);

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
      } catch {
        // ignore transient network errors
      }
    };

    const seqRef = pollSeqRef;
    let loopGen = 0;
    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || authStopped || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        await loadState();
        if (cancelled || authStopped || gen !== loopGen) return;
        if (contestEndedRef.current && !hasPendingRef.current) return;
        const nextDelay = document.hidden
          ? (hasPendingRef.current ? 10_000 : 25_000)
          : (hasPendingRef.current ? 4_000 : 10_000);
        schedule(nextDelay, gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled && !authStopped) {
        schedule(0, ++loopGen);
      }
    };

    schedule(0, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      seqRef.current++;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [slug, pushAlertEvents]);

  // Background poll /clarifications so teams on the Hub never miss judge broadcasts or replies
  useEffect(() => {
    seenClarIdsRef.current = null;
    let cancelled = false;
    let authStopped = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const resetUnread = setTimeout(() => setUnreadClars(0), 0);

    const loadClars = async () => {
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/clarifications`);
        if (cancelled) return;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          authStopped = true;
          return;
        }
        if (!res.ok) {
          if (clarsTabOpenRef.current) setClarError("Could not refresh clarifications. Retrying…");
          return;
        }
        const d = (await res.json()) as { ok?: boolean; clarifications?: HubClarification[] };
        if (cancelled || !d?.ok) return;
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
        if (contestEndedRef.current) return;
        const nextDelay = document.hidden ? 30_000 : clarsTabOpenRef.current ? 10_000 : 20_000;
        schedule(nextDelay);
      }, delayMs);
    };

    schedule(1_500);
    return () => {
      cancelled = true;
      clearTimeout(resetUnread);
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [slug, pushAlertEvents]);

  useEffect(() => {
    if (tab !== "scoreboard") return;
    let cancelled = false;
    const load = () => {
      const seq = ++tabPollSeqRef.current;
      void fetch(`/api/icpc/${encodeURIComponent(slug)}/scoreboard`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d) => {
          if (!cancelled && seq === tabPollSeqRef.current && d?.ok) {
            setBoard(d);
            setScoreboardError(null);
          }
        })
        .catch(() => {
          if (!cancelled && seq === tabPollSeqRef.current) {
            setScoreboardError("Could not refresh live scoreboard. Retrying…");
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
  }, [tab, slug]);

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

  async function handleOpenIdeSubmit() {
    if (!effectiveSubProbId || !subCode.trim() || submitting) return;
    setSubmitting(true);
    setSubBanner(null);
    try {
      const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ problemId: effectiveSubProbId, language: subLang, code: subCode }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: "Invalid response." }))) as {
        ok: boolean;
        error?: string;
      };
      if (data.ok) {
        setSubCode("");
        setSubBanner({ ok: true, text: "Submitted to DOMjudge — check verdicts in PXL IDE or Scoreboard." });
      } else {
        setSubBanner({ ok: false, text: data.error ?? "Submission failed." });
      }
    } catch {
      setSubBanner({ ok: false, text: "Network error." });
    } finally {
      setSubmitting(false);
    }
  }

  const clarThreads = useMemo(() => groupTeamClarifications(clars), [clars]);
  const liveContestStarted = liveStatus === "running" || liveStatus === "ended" || liveStatus === "archived";
  const liveStatementsOpen = isStaff || liveContestStarted;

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
            {clockBounds && (
              <ContestCountdown
                contestStatus={liveStatus}
                startsAtMs={clockBounds.startsAtMs}
                endsAtMs={clockBounds.endsAtMs}
                offsetMsRef={clockOffsetRef}
              />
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

  return (
    <div className="space-y-5">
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
            const openClarsFromToast = () => {
              setUnreadClars(0);
              setTab("clarifications");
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
                    {tab === "clarifications"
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

      {/* Tabs + Synced Clock & Alert Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-line/40 pb-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["problems", `Problems (${problems.length})`],
              ["submissions", `My Submissions (${submissions.length}${hasPending ? " · …" : ""})`],
              ["scoreboard", liveFrozen ? "Scoreboard (Frozen)" : "Scoreboard"],
              ["clarifications", unreadClars > 0 ? `Clarifications (${unreadClars}!)` : `Clarifications (${clarThreads.length})`],
              ...(idePolicy === "open_ide" && canSubmit && liveStatus === "running"
                ? ([["submit", "Submit Code (Open IDE)"]] as const)
                : []),
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === "clarifications") setUnreadClars(0);
                setTab(id);
              }}
              className={`border-2 px-4 py-2 font-term text-base font-semibold ${
                tab === id
                  ? "border-line bg-acm text-white shadow-hard"
                  : id === "clarifications" && unreadClars > 0
                    ? "border-amber bg-amber/20 text-ink animate-pulse"
                    : "border-line/40 bg-panel"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {clockBounds && (
            <ContestCountdown
              contestStatus={liveStatus}
              startsAtMs={clockBounds.startsAtMs}
              endsAtMs={clockBounds.endsAtMs}
              offsetMsRef={clockOffsetRef}
            />
          )}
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
            title={
              soundEnabled
                ? "Mute sound chimes (visual alerts stay on)"
                : "Enable sound chimes (visual alerts always on)"
            }
            className="btn btn-ghost text-xs px-2"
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
              className={`btn text-xs ${notifPerm === "granted" ? "btn-primary" : "btn-ghost"}`}
            >
              {notifPerm === "granted" ? "🔔 ALERTS ON" : "🔔 ENABLE ALERTS"}
            </button>
          )}
        </div>
      </div>

      {tab === "submissions" && (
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
                    <th className="py-2">Runtime</th>
                  </tr>
                </thead>
                <tbody>
                  {submissions.map((s) => (
                    <tr key={s.id} className="border-b border-line/20">
                      <td className="py-2 pr-3">{s.contestTime}</td>
                      <td className="py-2 pr-3 font-bold">Problem {s.problemLetter}</td>
                      <td className="py-2 pr-3 uppercase">{s.language}</td>
                      <td
                        className={`py-2 pr-3 font-bold ${
                          s.verdict === "AC"
                            ? "text-acm-dark"
                            : s.verdict === "PENDING"
                              ? "text-amber"
                              : "text-signal"
                        }`}
                      >
                        {s.verdict === "PENDING" ? "⟳ JUDGING…" : s.verdict}
                      </td>
                      <td className="py-2">{s.maxRunTimeMs !== null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "problems" && (
        problems.length === 0 ? (
          <div className="border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
            No problems have been published for this contest yet.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              {problems.map((p) => (
                <div key={p.id} className="border-2 border-line bg-panel p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center border-2 border-line font-pixel text-sm text-white"
                      style={{ backgroundColor: p.balloonColor }}
                    >
                      {p.letter}
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-pixel text-sm text-title truncate">{p.title}</h2>
                      <p className="font-term text-sm text-ink/70">
                        {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.sampleCount} sample(s)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                    {p.hasStatementText && (
                      <button
                        type="button"
                        onClick={async () => {
                          const reqSeq = ++readerSeqRef.current;
                          setReaderProb(p);
                          setReaderData(null);
                          setReaderError(null);
                          setReaderLoading(true);
                          try {
                            const res = await fetch(
                              `/api/icpc/${encodeURIComponent(slug)}/problems/${p.id}/statement?format=json`,
                            );
                            const data = (await res.json().catch(() => null)) as
                              | { ok: true; statement: IcpcProblemStatement }
                              | { ok: false; error?: string }
                              | null;
                            if (reqSeq !== readerSeqRef.current) return;
                            if (res.ok && data?.ok) setReaderData(data.statement);
                            else setReaderError((data && !data.ok && data.error) || "Could not load statement.");
                          } catch {
                            if (reqSeq !== readerSeqRef.current) return;
                            setReaderError("Network error loading statement.");
                          } finally {
                            if (reqSeq === readerSeqRef.current) setReaderLoading(false);
                          }
                        }}
                        className="btn btn-primary text-xs whitespace-nowrap"
                      >
                        READ
                      </button>
                    )}
                    {p.hasStatementPdf && (
                      <a
                        href={`/api/icpc/${encodeURIComponent(slug)}/problems/${p.id}/statement`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost text-xs whitespace-nowrap"
                      >
                        PDF ↗
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {readerProb && (
              <div className="border-2 border-line bg-panel p-6 space-y-4 shadow-hard">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/30 pb-3">
                  <div className="flex items-center gap-3">
                    <span
                      className="flex h-8 w-8 items-center justify-center border-2 border-line font-pixel text-xs text-white"
                      style={{ backgroundColor: readerProb.balloonColor }}
                    >
                      {readerProb.letter}
                    </span>
                    <div>
                      <h3 className="font-pixel text-sm text-title">{readerProb.title}</h3>
                      <p className="font-mono text-xs text-ink/70">
                        Time: {(readerProb.timeLimitMs / 1000).toFixed(2)}s · Memory: {readerProb.memoryLimitMb} MB
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {readerProb.hasStatementPdf && (
                      <a
                        href={`/api/icpc/${encodeURIComponent(slug)}/problems/${readerProb.id}/statement`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost text-xs"
                      >
                        OPEN PDF ↗
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => setReaderProb(null)}
                      className="btn btn-ghost text-xs"
                    >
                      CLOSE ✕
                    </button>
                  </div>
                </div>

                {readerLoading ? (
                  <p className="font-mono text-xs text-ink/70">Loading problem statement…</p>
                ) : readerError ? (
                  <p className="font-mono text-xs text-signal">{readerError}</p>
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
              </div>
            )}
          </div>
        )
      )}

      {tab === "scoreboard" && (
        <div className="border-2 border-line bg-panel p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-pixel text-sm text-title">
              LIVE SCOREBOARD {board?.isFrozen ? "(FROZEN)" : ""}
            </h2>
            {scoreboardError && <span className="font-mono text-xs text-signal">{scoreboardError}</span>}
          </div>
          {!board || board.rows.length === 0 ? (
            <p className="font-term text-base text-ink/70">No scoreboard rows yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-xs">
                <thead>
                  <tr className="border-b-2 border-line/40 text-left text-ink/70">
                    <th className="py-2 pr-2">#</th>
                    <th className="py-2 pr-3">Team</th>
                    <th className="py-2 pr-2">Solved</th>
                    <th className="py-2 pr-3">Penalty</th>
                    {board.problems.map((p) => (
                      <th key={p.id} className="px-2 py-2 text-center">
                        {p.letter}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {board.rows.map((r) => {
                    const cellByLetter = new Map(r.problems.map((cell) => [cell.letter, cell]));
                    return (
                      <tr key={r.teamId} className={`border-b border-line/20 ${r.isMe ? "bg-acm/15 font-bold" : ""}`}>
                        <td className="py-2 pr-2">{r.rank}</td>
                        <td className="py-2 pr-3">{r.teamName}</td>
                        <td className="py-2 pr-2 font-bold">{r.solved}</td>
                        <td className="py-2 pr-3">{r.penalty}</td>
                        {board.problems.map((hdr) => {
                          const p = cellByLetter.get(hdr.letter);
                          return (
                            <td
                              key={hdr.id}
                              className={`px-2 py-2 text-center ${
                                p?.solved
                                  ? p.firstToSolve
                                    ? "bg-phosphor/30 font-bold"
                                    : "bg-acm/15 font-bold"
                                  : (p?.pending ?? 0) > 0
                                    ? "bg-amber/20"
                                    : (p?.attempts ?? 0) > 0
                                      ? "bg-signal/15 text-signal"
                                      : ""
                              }`}
                            >
                              {p?.solved
                                ? `+${p.attempts > 1 ? p.attempts - 1 : ""}`
                                : (p?.pending ?? 0) > 0
                                  ? "?"
                                  : (p?.attempts ?? 0) > 0
                                    ? `-${p!.attempts}`
                                    : ""}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "clarifications" && (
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
                  className="btn btn-primary text-xs"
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

      {tab === "submit" && idePolicy === "open_ide" && (
        <div className="border-2 border-line bg-panel p-5 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              value={effectiveSubProbId}
              onChange={(e) => setSubProbId(e.target.value)}
              className="border-2 border-line bg-surface px-3 py-2 font-term text-base"
            >
              {problems.map((p) => (
                <option key={p.id} value={p.id}>
                  Problem {p.letter}: {p.title}
                </option>
              ))}
            </select>
            <select
              value={subLang}
              onChange={(e) => setSubLang(e.target.value as "cpp" | "java" | "python")}
              className="border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
            >
              <option value="cpp">C++</option>
              <option value="python">Python 3</option>
              <option value="java">Java</option>
            </select>
          </div>
          <textarea
            value={subCode}
            onChange={(e) => setSubCode(e.target.value)}
            rows={12}
            placeholder="Paste your solution source code here…"
            className="w-full border-2 border-line bg-surface p-3 font-mono text-xs"
          />
          {subBanner && (
            <p
              className={`border-2 px-3 py-2 font-term text-base ${
                subBanner.ok ? "border-acm bg-acm/10 text-acm-dark" : "border-signal bg-signal/10 text-signal"
              }`}
            >
              {subBanner.text}
            </p>
          )}
          <button
            type="button"
            disabled={submitting || !effectiveSubProbId || !subCode.trim()}
            onClick={() => void handleOpenIdeSubmit()}
            className="btn btn-primary"
          >
            {submitting ? "SUBMITTING…" : "SUBMIT SOLUTION"}
          </button>
        </div>
      )}
    </div>
  );
}
