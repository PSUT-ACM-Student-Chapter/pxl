"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchIcpcClarifications,
  fetchIcpcScoreboard,
  fetchIcpcState,
  fetchIcpcStatementBlobUrl,
  formatCountdownMs,
  postIcpcClarification,
  problemVerdictMap,
  saveIcpcSession,
  submitIcpcSolution,
  type IcpcClarificationItem,
  type IcpcContestState,
  type IcpcScoreboardData,
  type IcpcSessionCreds,
} from "@/lib/icpc-cockpit";
import type { Language } from "@/lib/ide";

type DrawerTab = "statement" | "samples" | "submissions" | "clarifications" | "scoreboard";

export function IcpcCockpit({
  arenaOrigin,
  creds,
  currentCode,
  currentLanguage,
  currentFileName,
  onLoadSample,
  onDisconnect,
}: {
  arenaOrigin: string;
  creds: IcpcSessionCreds;
  currentCode: string | null;
  currentLanguage: Language | null;
  currentFileName: string | null;
  onLoadSample: (input: string, expected: string, runNow?: boolean) => void;
  onDisconnect: () => void;
}) {
  const [state, setState] = useState<IcpcContestState | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [selectedProblemId, setSelectedProblemId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerTab | null>(null);
  const clockOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(0);

  // Monotonic poll sequences to drop out-of-order responses
  const pollSeqRef = useRef(0);
  const drawerSeqRef = useRef(0);

  // Statement PDF blob cache (revoked cleanly on change/unmount)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const pdfUrlRef = useRef<string | null>(null);
  const loadedPdfKeyRef = useRef<string>("");

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<{ ok: boolean; text: string } | null>(null);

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
    setState(next);
    const localNow = Date.now();
    clockOffsetRef.current = next.serverNowMs - localNow;
    setNowMs(next.serverNowMs);
    setSelectedProblemId((prev) => {
      if (prev && next.problems.some((p) => p.id === prev)) return prev;
      return next.problems[0]?.id ?? null;
    });
  }, [arenaOrigin, creds]);

  // Initial load + 8s polling when visible (stops automatically if token expired)
  useEffect(() => {
    if (sessionExpired) return;
    const t = setTimeout(() => void pollState(), 0);
    const id = setInterval(() => {
      if (!document.hidden) void pollState();
    }, 8_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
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

  // Load PDF statement blob when Statement drawer is open and primitive problem keys change
  useEffect(() => {
    if (drawer !== "statement") return;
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
  }, [drawer, activeProbId, activeProbVersion, activeProbHasPdf, arenaOrigin, creds]);

  // Cleanup PDF blob URL on unmount
  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    };
  }, []);

  // Load & refresh Clarifications / Scoreboard when their drawer tab is open (with seq guard so transient errors never wipe data)
  useEffect(() => {
    if (drawer !== "clarifications" && drawer !== "scoreboard") return;
    let cancelled = false;

    const load = () => {
      const seq = ++drawerSeqRef.current;
      if (drawer === "clarifications") {
        void fetchIcpcClarifications(arenaOrigin, creds).then((res) => {
          if (cancelled || seq !== drawerSeqRef.current) return;
          if (res.ok) {
            setClarifications(res.data);
            setDrawerError(null);
          } else {
            setDrawerError("Could not refresh clarifications. Retrying…");
          }
        });
      } else if (drawer === "scoreboard") {
        void fetchIcpcScoreboard(arenaOrigin, creds).then((res) => {
          if (cancelled || seq !== drawerSeqRef.current) return;
          if (res.ok) {
            setScoreboard(res.data);
            setDrawerError(null);
          } else {
            setDrawerError("Could not refresh scoreboard. Retrying…");
          }
        });
      }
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
  }, [drawer, arenaOrigin, creds]);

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

  const canSubmitNow = Boolean(
    activeProblem &&
      currentLanguage &&
      currentCode !== null &&
      state.actor.teamId &&
      (state.contest.status === "running" || state.actor.isStaff),
  );

  const endMs = new Date(state.contest.endsAt).getTime();
  const startMs = new Date(state.contest.startsAt).getTime();
  const countdown =
    nowMs === 0
      ? "--:--:--"
      : nowMs < startMs
        ? `T-${formatCountdownMs(startMs - nowMs)}`
        : formatCountdownMs(endMs - nowMs);

  async function handleSubmit() {
    if (!activeProblem || submitting || !currentLanguage || currentCode === null) return;
    if (!currentCode.trim()) {
      setSubmitBanner({ ok: false, text: "Editor is empty — write your solution before submitting." });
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
        setSubmitBanner({
          ok: true,
          text: `Submitted Problem ${activeProblem.letter} (${currentLanguage.toUpperCase()}) — judging…`,
        });
        void pollState();
      } else {
        setSubmitBanner({ ok: false, text: res.error });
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
            <span className="border border-sky/60 bg-sky/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky">
              FROZEN
            </span>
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
                  onClick={() => setSelectedProblemId(p.id)}
                  title={`${p.letter}: ${p.title} (${(p.timeLimitMs / 1000).toFixed(1)}s)`}
                  className={`inline-flex h-7 items-center gap-1 border px-2 font-mono text-xs font-bold transition-colors ${statusRing} ${
                    isActive ? "ring-2 ring-paper" : "opacity-80 hover:opacity-100"
                  }`}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full border border-black/40"
                    style={{ backgroundColor: p.balloonColor }}
                  />
                  <span>{p.letter}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["statement", "PDF"],
              ["samples", `SAMPLES${activeProblem ? ` (${activeProblem.samples.length})` : ""}`],
              ["submissions", `SUBS (${state.submissions.length})`],
              ["clarifications", "CLARS"],
              ["scoreboard", "BOARD"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setDrawer((prev) => (prev === id ? null : id))}
              className={`h-7 border px-2 font-mono text-[11px] font-bold ${
                drawer === id
                  ? "border-phosphor bg-phosphor text-navy"
                  : "border-paper/35 text-paper hover:border-paper"
              }`}
            >
              {label}
            </button>
          ))}

          <button
            type="button"
            disabled={!canSubmitNow || submitting}
            onClick={() => void handleSubmit()}
            title={!canSubmitNow ? "Submissions open while the contest is running with a linked team" : undefined}
            className="h-7 border-2 border-line bg-acm px-2.5 font-mono text-xs font-bold text-white hover:brightness-110 disabled:opacity-50"
          >
            {submitting ? "SUBMITTING…" : `SUBMIT ${activeProblem?.letter ?? ""}`}
          </button>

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

      {/* Submit Verdict Banner */}
      {submitBanner && (
        <div
          className={`flex items-center justify-between px-3 py-1 font-mono text-xs ${
            submitBanner.ok ? "bg-phosphor/20 text-ink" : "bg-signal/15 text-signal"
          }`}
        >
          <span>{submitBanner.text}</span>
          <button type="button" onClick={() => setSubmitBanner(null)} className="underline">
            dismiss
          </button>
        </div>
      )}

      {/* Collapsible Cockpit Drawer */}
      {drawer && (
        <div className="max-h-[46vh] overflow-y-auto border-t-2 border-line bg-paper p-3 text-sm">
          {/* STATEMENT PDF VIEWER */}
          {drawer === "statement" && (
            !activeProblem ? (
              <p className="font-mono text-xs text-ink/70">No problems published yet.</p>
            ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-xs font-bold">
                  Problem {activeProblem.letter}: {activeProblem.title} · {(activeProblem.timeLimitMs / 1000).toFixed(2)}s ·{" "}
                  {activeProblem.memoryLimitMb} MB · PDF v{activeProblem.statementVersion}
                </p>
                {activeProblem.hasStatementPdf && !pdfLoading && pdfUrl && (
                  <a href={pdfUrl} target="_blank" rel="noreferrer" className="font-mono text-xs underline text-acm-dark">
                    Open PDF in new tab ↗
                  </a>
                )}
              </div>
              {!activeProblem.hasStatementPdf ? (
                <p className="font-mono text-xs text-ink/70">No PDF statement uploaded for Problem {activeProblem.letter}.</p>
              ) : pdfLoading ? (
                <p className="font-mono text-xs text-ink/70">Loading cached statement PDF…</p>
              ) : pdfUrl ? (
                <iframe
                  src={pdfUrl}
                  title={`Problem ${activeProblem.letter} Statement`}
                  className="h-[38vh] w-full border-2 border-line bg-white"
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
                    <div key={s.name} className="border-2 border-line/50 bg-panel p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-bold">Sample {s.name}</span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => onLoadSample(s.input, s.output, false)}
                            className="border border-line/60 bg-paper px-2 py-0.5 font-mono text-[11px] hover:border-acm"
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
                        <pre className="max-h-24 overflow-auto border border-line/30 bg-paper p-1.5">{s.input}</pre>
                        <pre className="max-h-24 overflow-auto border border-line/30 bg-paper p-1.5">{s.output}</pre>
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
                      <th className="py-1">Runtime</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.submissions.map((s) => (
                      <tr key={s.id} className="border-b border-line/20">
                        <td className="py-1 pr-3">{s.contestTime}</td>
                        <td className="py-1 pr-3 font-bold">{s.problemLetter}</td>
                        <td className="py-1 pr-3">{s.language}</td>
                        <td
                          className={`py-1 pr-3 font-bold ${
                            s.verdict === "AC"
                              ? "text-acm-dark"
                              : s.verdict === "PENDING"
                                ? "text-amber"
                                : "text-signal"
                          }`}
                        >
                          {s.verdict}
                        </td>
                        <td className="py-1">{s.maxRunTimeMs != null ? `${s.maxRunTimeMs}ms` : "—"}</td>
                      </tr>
                    ))}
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
                  className="border-2 border-line bg-panel px-2 py-1.5 font-mono text-xs"
                >
                  {activeProblem && <option value="problem">Problem {activeProblem.letter}</option>}
                  <option value="general">General</option>
                </select>
                <input
                  value={clarText}
                  onChange={(e) => setClarText(e.target.value)}
                  placeholder={`Ask judges about ${clarGeneral || !activeProblem ? "General Contest" : `Problem ${activeProblem.letter}`}…`}
                  className="min-w-48 flex-1 border-2 border-line bg-panel px-2.5 py-1.5 font-mono text-xs"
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
                  {clarifications.map((c) => (
                    <div
                      key={c.id}
                      className={`border-2 p-2 font-mono text-xs ${
                        c.isBroadcast
                          ? "border-amber bg-amber/10"
                          : c.fromJudge
                            ? "border-acm bg-acm/10"
                            : "border-line/40 bg-panel"
                      }`}
                    >
                      <div className="flex justify-between text-[11px] text-ink/60">
                        <span>
                          {c.isBroadcast ? "📢 JUDGE BROADCAST" : c.fromJudge ? "JUDGE REPLY" : "YOUR QUESTION"}
                          {c.problemLetter ? ` · Problem ${c.problemLetter}` : ""}
                        </span>
                        <span>{c.contestTime}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap">{c.text}</p>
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
