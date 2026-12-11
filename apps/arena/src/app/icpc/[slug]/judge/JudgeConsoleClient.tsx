"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { PushToggle } from "@/components/PushToggle";
import type { JudgeClarThread } from "@/lib/icpc-clarifications";
import type { JudgeSubRow } from "@/lib/icpc-judge";
import { playHubChime, triggerHubVisualFlash } from "@/lib/icpc-hub-alerts";
import {
  claimClarificationAction,
  inspectSubmissionAction,
  releaseClarificationAction,
  sendJudgeClarificationAction,
  type SubmissionInspection,
} from "./actions";

const JUDGE_SOUND_KEY = "pxl-arena:icpc-judge-sound";

function sendJudgeOsNotification(title: string, body: string, tag: string) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, {
      body,
      tag,
      requireInteraction: true,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      n.close();
    };
  } catch {
    // ignore OS notification errors
  }
}

export function JudgeConsoleClient({
  contest,
  currentUserId,
  canManage,
  canBalloons,
  pushPublicKey,
  initialDomjudgeError,
  problems,
  initialThreads,
  initialSubmissions,
  initialUnclaimedBalloonsCount,
}: {
  contest: { slug: string; title: string; status: string };
  currentUserId: string;
  canManage: boolean;
  canBalloons: boolean;
  pushPublicKey: string | null;
  initialDomjudgeError: string | null;
  problems: Array<{ id: string; letter: string; title: string }>;
  initialThreads: JudgeClarThread[];
  initialSubmissions: JudgeSubRow[];
  initialUnclaimedBalloonsCount: number;
}) {
  const [threads, setThreads] = useState<JudgeClarThread[]>(initialThreads);
  const [submissions, setSubmissions] = useState<JudgeSubRow[]>(initialSubmissions);
  const [unclaimedBalloons, setUnclaimedBalloons] = useState<number>(initialUnclaimedBalloonsCount);
  const [domjudgeError, setDomjudgeError] = useState<string | null>(initialDomjudgeError);
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("live");

  const [tab, setTab] = useState<"clarifications" | "submissions">("clarifications");
  const [clarFilter, setClarFilter] = useState<"unanswered" | "all" | "broadcasts">("unanswered");
  const [subProbFilter, setSubProbFilter] = useState<string>("ALL");
  const [subVerdictFilter, setSubVerdictFilter] = useState<string>("ALL");
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [inspectingRow, setInspectingRow] = useState<JudgeSubRow | null>(null);
  const [inspection, setInspection] = useState<SubmissionInspection | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [copiedFileId, setCopiedFileId] = useState<string | null>(null);
  const [showPushSettings, setShowPushSettings] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const inspectSeqRef = useRef(0);
  const pollSeqRef = useRef(0);
  const seenUnclaimedIdsRef = useRef<Set<string> | null>(null);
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
        threads?: JudgeClarThread[];
        submissions?: JudgeSubRow[];
        unclaimedBalloonsCount?: number;
        domjudgeError?: string | null;
      };
      if (seq !== pollSeqRef.current || !d?.ok) return;

      const nextThreads = Array.isArray(d.threads) ? d.threads : [];
      const nextUnclaimed = nextThreads.filter(
        (t) => t.kind === "question" && !t.answered && !t.claimedByUserId,
      );

      if (seenUnclaimedIdsRef.current === null) {
        seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((t) => t.id));
      } else {
        const newlyUnclaimed = nextUnclaimed.filter((t) => !seenUnclaimedIdsRef.current!.has(t.id));
        // Update known set to current unclaimed IDs so a released item alerts again!
        seenUnclaimedIdsRef.current = new Set(nextUnclaimed.map((t) => t.id));
        if (newlyUnclaimed.length > 0) {
          visualFlashCleanupRef.current?.();
          visualFlashCleanupRef.current = triggerHubVisualFlash("clar");
          if (soundEnabledRef.current) playHubChime("clar");
          const first = newlyUnclaimed[0];
          const topic = first.problemLetter ? `Problem ${first.problemLetter}` : "General";
          sendJudgeOsNotification(
            newlyUnclaimed.length === 1
              ? `❓ New Clarification (${topic}) — ${first.fromTeamName ?? "Team"}`
              : `❓ ${newlyUnclaimed.length} New Unclaimed Clarifications`,
            first.text.length > 140 ? `${first.text.slice(0, 140)}…` : first.text,
            `judge-clar-${first.id}`,
          );
        }
      }

      setThreads(nextThreads);
      setSubmissions(Array.isArray(d.submissions) ? d.submissions : []);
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
    seenUnclaimedIdsRef.current = new Set(
      initialThreads.filter((t) => t.kind === "question" && !t.answered && !t.claimedByUserId).map((t) => t.id),
    );
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        await fetchLive();
        if (cancelled) return;
        schedule(document.hidden ? 12_000 : 4_000);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled) {
        if (timerId !== undefined) clearTimeout(timerId);
        schedule(0);
      }
    };

    schedule(4_000);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      pollSeqRef.current++;
      if (timerId !== undefined) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [fetchLive, initialThreads]);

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
    setInspectLoading(true);
    try {
      const res = await inspectSubmissionAction(contest.slug, row.id);
      if (seq !== inspectSeqRef.current) return;
      if (res.ok) setInspection(res.data);
      else setInspectError(res.error);
    } catch (err) {
      if (seq !== inspectSeqRef.current) return;
      setInspectError(err instanceof Error ? err.message : "Could not load submission.");
    } finally {
      if (seq === inspectSeqRef.current) setInspectLoading(false);
    }
  }

  function closeInspector() {
    inspectSeqRef.current++;
    setInspectingRow(null);
    setInspection(null);
    setInspectError(null);
    setInspectLoading(false);
  }

  const unansweredCount = useMemo(
    () => threads.filter((t) => t.kind === "question" && !t.answered).length,
    [threads],
  );

  const broadcastCount = useMemo(
    () => threads.filter((t) => t.kind === "broadcast" || t.hasBroadcastReply).length,
    [threads],
  );

  const visibleThreads = useMemo(() => {
    if (clarFilter === "unanswered") return threads.filter((t) => t.kind === "question" && !t.answered);
    if (clarFilter === "broadcasts") return threads.filter((t) => t.kind === "broadcast" || t.hasBroadcastReply);
    return threads;
  }, [threads, clarFilter]);

  const visibleSubs = useMemo(
    () =>
      submissions.filter((s) => {
        if (subProbFilter !== "ALL" && s.problemLetter !== subProbFilter) return false;
        if (subVerdictFilter !== "ALL" && s.verdict !== subVerdictFilter) return false;
        return true;
      }),
    [submissions, subProbFilter, subVerdictFilter],
  );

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
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-term text-xs uppercase tracking-wider text-acm-dark">ICPC JUDGE CONSOLE</p>
            <span
              className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                liveStatus === "error"
                  ? "border-signal bg-signal/15 text-signal"
                  : "border-acm/60 bg-acm/10 text-acm-dark"
              }`}
            >
              {liveStatus === "error" ? "● RETRYING" : "● LIVE"}
            </span>
          </div>
          <h1 className="font-pixel text-lg text-title sm:text-xl">{contest.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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

      {showPushSettings && pushPublicKey && <PushToggle publicKey={pushPublicKey} />}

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
                }}
                className="btn btn-primary text-xs"
              >
                VIEW CLARIFICATIONS
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {unclaimedThreads.slice(0, 3).map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-paper px-3 py-1.5"
              >
                <span className="font-term text-sm truncate max-w-xl">
                  <strong>{t.fromTeamName}</strong>
                  {t.problemLetter ? ` (Prob ${t.problemLetter})` : " (General)"}: {t.text}
                </span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setTab("clarifications");
                    setClarFilter("unanswered");
                    handleClaim(t.id, true);
                  }}
                  className="border-2 border-line bg-acm px-2.5 py-0.5 font-mono text-[11px] font-bold text-white hover:brightness-110"
                >
                  ✋ TAKE &amp; REPLY
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {domjudgeError && (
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
          Live Submissions ({submissions.length})
        </button>
      </div>

      {tab === "clarifications" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Broadcast Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              fd.set("broadcast", "1");
              start(async () => {
                try {
                  const res = await sendJudgeClarificationAction(contest.slug, fd);
                  notify(res);
                  if (res.ok) {
                    form.reset();
                    await fetchLive();
                  }
                } catch (err) {
                  notify({ ok: false, error: err instanceof Error ? err.message : "Failed to send broadcast." });
                }
              });
            }}
            className="border-2 border-amber bg-amber/10 p-5 space-y-3 h-fit"
          >
            <h2 className="font-pixel text-xs text-title">📢 BROADCAST TO ALL TEAMS</h2>
            <p className="font-term text-sm text-ink/75">
              Appears immediately in every team&apos;s PXL IDE Clarifications drawer and Contest Hub.
            </p>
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
              placeholder="e.g. Problem C constraints clarified: N <= 2e5."
              className="w-full border-2 border-line bg-surface p-3 font-term text-base"
            />
            <button type="submit" disabled={pending} className="btn btn-primary w-full">
              {pending ? "SENDING…" : "SEND BROADCAST"}
            </button>
          </form>

          {/* Inbox (Q&A paired threads) */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex flex-wrap gap-2">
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
                            {t.kind === "question"
                              ? `TEAM: ${t.fromTeamName ?? "Team"}`
                              : "📢 JUDGE BROADCAST"}
                            {t.problemLetter ? ` · Problem ${t.problemLetter}` : " · General"}
                          </span>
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
                        <div className="space-y-2 border-l-4 border-acm bg-paper/80 pl-3 py-2 pr-3">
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
                              onClick={() => handleClaim(t.id, true)}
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
                              } else if (!t.answered && !t.claimedByUserId) {
                                handleClaim(t.id, true);
                              } else {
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
                          <textarea
                            name="text"
                            required
                            rows={2}
                            placeholder="Write judge answer (e.g. No response, read the statement carefully.)"
                            className="w-full border-2 border-line bg-paper p-2 font-term text-base"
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
              {["AC", "WA", "TLE", "MLE", "RTE", "CE", "PENDING"].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          {inspectingRow && (() => {
            const activeVerdict = inspection?.judgement?.verdict ?? inspectingRow.verdict;
            const activeRuntime = inspection?.judgement?.maxRunTimeMs ?? inspectingRow.maxRunTimeMs;
            return (
              <div className="border-2 border-acm bg-surface p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/30 pb-3">
                  <div className="space-y-1">
                    <p className="font-mono text-xs uppercase text-acm-dark">
                      SUBMISSION #{inspectingRow.id} · PROBLEM {inspectingRow.problemLetter} · {inspectingRow.language}
                    </p>
                    <p className="font-term text-base font-semibold">
                      {inspectingRow.teamName}
                      {inspectingRow.lab ? ` (${inspectingRow.lab}${inspectingRow.seat ? ` / ${inspectingRow.seat}` : ""})` : ""}
                      {" · "}
                      <span
                        className={
                          activeVerdict === "AC"
                            ? "text-acm-dark"
                            : activeVerdict === "PENDING"
                              ? "text-amber"
                              : "text-signal"
                        }
                      >
                        {activeVerdict}
                      </span>
                      {activeRuntime != null ? ` · ${activeRuntime}ms` : ""}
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

                {inspectLoading && (
                  <p className="font-mono text-xs text-ink/70">Loading source code and testcase runs from DOMjudge…</p>
                )}

                {inspectError && (
                  <div className="border border-signal bg-signal/10 px-3 py-2 font-term text-sm text-signal">
                    {inspectError}
                  </div>
                )}

                {inspection && (
                  <div className="space-y-4">
                    {/* Per-Testcase Runs */}
                    <div className="space-y-1.5">
                      <p className="font-mono text-xs font-bold uppercase text-ink/70">
                        Testcase Runs ({inspection.runs.length})
                      </p>
                      {inspection.runs.length === 0 ? (
                        <p className="font-term text-sm text-ink/60">
                          No testcase runs recorded (e.g. Compile Error or still pending).
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {inspection.runs.map((r) => (
                            <span
                              key={r.id}
                              className={`border px-2 py-0.5 font-mono text-[11px] font-bold ${
                                r.verdict === "AC"
                                  ? "border-acm/60 bg-acm/10 text-acm-dark"
                                  : r.verdict === "PENDING"
                                    ? "border-amber bg-amber/10 text-amber"
                                    : "border-signal/60 bg-signal/10 text-signal"
                              }`}
                            >
                              #{r.ordinal} {r.verdict}
                              {r.runTimeMs != null ? ` ${r.runTimeMs}ms` : ""}
                            </span>
                          ))}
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
                  <th className="py-2 pr-3">Verdict</th>
                  <th className="py-2 pr-3">Runtime</th>
                  <th className="py-2 text-right">Code &amp; Runs</th>
                </tr>
              </thead>
              <tbody>
                {visibleSubs.map((s) => (
                  <tr
                    key={s.id}
                    className={`border-b border-line/20 ${inspectingRow?.id === s.id ? "bg-acm/10" : ""}`}
                  >
                    <td className="py-2 pr-3">{s.contestTime}</td>
                    <td className="py-2 pr-3 font-semibold">{s.teamName}</td>
                    <td className="py-2 pr-3 text-ink/70">
                      {s.lab ?? "—"} {s.seat ? `/ ${s.seat}` : ""}
                    </td>
                    <td className="py-2 pr-3 font-bold">{s.problemLetter}</td>
                    <td className="py-2 pr-3">{s.language}</td>
                    <td
                      className={`py-2 pr-3 font-bold ${
                        s.verdict === "AC"
                          ? "text-acm-dark"
                          : s.verdict === "PENDING"
                            ? "text-amber"
                            : "text-signal"
                      }`}
                    >
                      {s.verdict}
                    </td>
                    <td className="py-2 pr-3">{s.maxRunTimeMs != null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void openInspector(s)}
                        className="border border-line/50 bg-surface px-2 py-0.5 font-mono text-[11px] font-bold hover:border-line"
                      >
                        INSPECT
                      </button>
                    </td>
                  </tr>
                ))}
                {visibleSubs.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-ink/60">
                      No submissions match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
