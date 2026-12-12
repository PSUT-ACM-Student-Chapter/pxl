"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MANUAL_VERDICTS, type IcpcJudgingMode, type IcpcManualVerdict } from "@/lib/icpc-rules";
import { IDE_RESTRICTION_OPTIONS, type IdeContestRestrictions } from "@/lib/ide-contest-rules";
import {
  inspectSubmissionAction,
  runSubmissionOnTestcaseAction,
  sendJudgeClarificationAction,
  submitManualVerdictAction,
  updateJudgeIdeRestrictionsAction,
  type SubmissionInspection,
  type TestcaseRunOutput,
} from "./actions";

export type JudgeClarRow = {
  id: string;
  fromTeamDjId: string | null;
  fromTeamName: string | null;
  toTeamDjId: string | null;
  toTeamName: string | null;
  problemId: string | null;
  problemLetter: string | null;
  text: string;
  contestTime: string;
  answered: boolean;
};

export type JudgeSubRow = {
  id: string;
  teamName: string;
  lab: string | null;
  seat: string | null;
  problemLetter: string;
  language: string;
  autoVerdict: string;
  manualVerdict: IcpcManualVerdict | null;
  reviewNote: string | null;
  reviewedByName: string | null;
  verdict: string;
  maxRunTimeMs: number | null;
  contestTime: string;
};

export function JudgeConsoleClient({
  contest,
  canManage,
  canBalloons,
  domjudgeError,
  problems,
  clarifications,
  submissions,
}: {
  contest: { slug: string; title: string; judgingMode: IcpcJudgingMode; ideRestrictions: IdeContestRestrictions };
  canManage: boolean;
  canBalloons: boolean;
  domjudgeError: string | null;
  problems: Array<{ id: string; letter: string; title: string }>;
  clarifications: JudgeClarRow[];
  submissions: JudgeSubRow[];
}) {
  const router = useRouter();
  const isHybrid = contest.judgingMode === "auto_manual";
  const [tab, setTab] = useState<"clarifications" | "submissions">(isHybrid ? "submissions" : "clarifications");
  const [clarFilter, setClarFilter] = useState<"unanswered" | "all" | "broadcasts">("unanswered");
  const [subProbFilter, setSubProbFilter] = useState<string>("ALL");
  const [subVerdictFilter, setSubVerdictFilter] = useState<string>("ALL");
  const [replyingId, setReplyingId] = useState<string | null>(null);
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
  const inspectSeqRef = useRef(0);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (replyingId !== null || inspectingRow !== null || domjudgeError) return;
    const id = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 10_000);
    return () => clearInterval(id);
  }, [router, replyingId, inspectingRow, domjudgeError]);

  async function openInspector(row: JudgeSubRow) {
    const seq = ++inspectSeqRef.current;
    setInspectingRow(row);
    setInspection(null);
    setInspectError(null);
    setSelectedOrdinal(null);
    setRunOutputsByOrdinal({});
    setRunningOrdinal(null);
    setManualNote(row.reviewNote ?? "");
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

  async function runOnTestcase(submissionId: string, ordinal: number) {
    setRunningOrdinal(ordinal);
    try {
      const res = await runSubmissionOnTestcaseAction(contest.slug, submissionId, ordinal);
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
      setRunningOrdinal((prev) => (prev === ordinal ? null : prev));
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
                reviewNote: res.review.note,
                reviewedByName: res.review.reviewedByName,
                verdict: res.review.verdict,
              }
            : prev,
        );
        router.refresh();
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
    () => clarifications.filter((c) => c.fromTeamDjId && !c.answered).length,
    [clarifications],
  );

  const awaitingReviewCount = useMemo(
    () => (isHybrid ? submissions.filter((s) => s.verdict === "AWAITING_REVIEW").length : 0),
    [isHybrid, submissions],
  );

  const visibleClars = useMemo(() => {
    if (clarFilter === "unanswered") return clarifications.filter((c) => c.fromTeamDjId && !c.answered);
    if (clarFilter === "broadcasts") return clarifications.filter((c) => !c.fromTeamDjId && !c.toTeamDjId);
    return clarifications;
  }, [clarifications, clarFilter]);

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
    setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Sent.") : (res.error ?? "Failed.") });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-term text-xs uppercase tracking-wider text-acm-dark">ICPC JUDGE CONSOLE</p>
            {isHybrid && (
              <span className="border border-amber bg-amber/20 px-2 py-0.5 font-mono text-[11px] font-bold text-ink">
                HYBRID: AUTOTEST + MANUAL VERDICT
              </span>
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
          <button type="button" onClick={() => router.refresh()} className="btn btn-ghost text-xs">
            ⟳ REFRESH
          </button>
          {canBalloons && (
            <Link href={`/icpc/${contest.slug}/balloons`} className="btn btn-ghost text-xs">
              BALLOONS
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
                    router.refresh();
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
                className="flex items-start gap-2 border border-line/35 bg-paper p-2 text-xs cursor-pointer"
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
            tab === "clarifications" ? "border-line bg-acm text-white shadow-hard" : "border-line/40 bg-panel"
          }`}
        >
          Clarifications &amp; Broadcasts ({unansweredCount} pending)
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
                  if (res.ok) form.reset();
                } catch (err) {
                  notify({ ok: false, error: err instanceof Error ? err.message : "Failed to send broadcast." });
                }
              });
            }}
            className="border-2 border-amber bg-amber/10 p-5 space-y-3 h-fit"
          >
            <h2 className="font-pixel text-xs text-title">📢 BROADCAST TO ALL TEAMS</h2>
            <p className="font-term text-sm text-ink/75">
              Appears immediately in every team&apos;s PXL IDE Clarifications drawer.
            </p>
            <select name="problemId" className="w-full border-2 border-line bg-paper px-3 py-2 font-term text-base">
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
              className="w-full border-2 border-line bg-paper p-3 font-term text-base"
            />
            <button type="submit" disabled={pending} className="btn btn-primary w-full">
              {pending ? "SENDING…" : "SEND BROADCAST"}
            </button>
          </form>

          {/* Inbox */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["unanswered", `Unanswered (${unansweredCount})`],
                  ["all", `All (${clarifications.length})`],
                  ["broadcasts", "Broadcasts"],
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

            {visibleClars.length === 0 ? (
              <div className="border-2 border-line bg-panel p-6 text-center font-term text-base text-ink/70">
                No clarifications in this view.
              </div>
            ) : (
              <div className="space-y-3">
                {visibleClars.map((c) => (
                  <div key={c.id} className="border-2 border-line bg-panel p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink/70">
                      <span>
                        {c.fromTeamName
                          ? `TEAM: ${c.fromTeamName}`
                          : c.toTeamName
                            ? `JUDGE REPLY → ${c.toTeamName}`
                            : "📢 JUDGE BROADCAST"}
                        {c.problemLetter ? ` · Problem ${c.problemLetter}` : " · General"}
                      </span>
                      <span>{c.contestTime}</span>
                    </div>
                    <p className="whitespace-pre-wrap font-term text-base">{c.text}</p>

                    {c.fromTeamDjId && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setReplyingId(replyingId === c.id ? null : c.id)}
                          className="btn btn-ghost text-xs"
                        >
                          {replyingId === c.id ? "CLOSE REPLY" : "REPLY TO TEAM"}
                        </button>
                      </div>
                    )}

                    {replyingId === c.id && c.fromTeamDjId && (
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
                              }
                            } catch (err) {
                              notify({ ok: false, error: err instanceof Error ? err.message : "Failed to send reply." });
                            }
                          });
                        }}
                        className="border-t border-line/30 pt-3 space-y-2"
                      >
                        <input type="hidden" name="replyToId" value={c.id} />
                        <input type="hidden" name="toTeamDjId" value={c.fromTeamDjId} />
                        {c.problemId && <input type="hidden" name="problemId" value={c.problemId} />}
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
                ))}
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
                      : "border-line/40 bg-paper text-ink/70"
                }`}
              >
                Awaiting Review ({awaitingReviewCount})
              </button>
            )}
            <select
              value={subProbFilter}
              onChange={(e) => setSubProbFilter(e.target.value)}
              className="border-2 border-line bg-paper px-3 py-1.5 font-mono text-xs"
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
              className="border-2 border-line bg-paper px-3 py-1.5 font-mono text-xs"
            >
              <option value="ALL">All Verdicts</option>
              {isHybrid && <option value="AWAITING_REVIEW">AWAITING REVIEW</option>}
              {["AC", "WA", "TLE", "MLE", "RTE", "CE", "PENDING"].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </div>

          {inspectingRow && (() => {
            const autoVerdict = inspection?.judgement?.verdict ?? inspectingRow.autoVerdict;
            const activeRuntime = inspection?.judgement?.maxRunTimeMs ?? inspectingRow.maxRunTimeMs;
            const activeManual = inspection?.manualReview?.verdict ?? inspectingRow.manualVerdict;
            const activeFinalVerdict = isHybrid ? (activeManual ?? "AWAITING_REVIEW") : autoVerdict;
            const runs = inspection?.runs ?? [];
            const packageTestcases = inspection?.packageTestcases ?? [];
            const selectedRun = runs.find((r) => r.ordinal === selectedOrdinal) ?? null;
            const selectedTc =
              selectedRun?.testcase ??
              packageTestcases.find((tc) => tc.ordinal === selectedOrdinal) ??
              null;
            const activeRunOut = selectedOrdinal != null ? (runOutputsByOrdinal[selectedOrdinal] ?? null) : null;
            const autoConfirmable = MANUAL_VERDICTS.includes(autoVerdict as IcpcManualVerdict)
              ? (autoVerdict as IcpcManualVerdict)
              : null;

            return (
              <div className="border-2 border-acm bg-paper p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/30 pb-3">
                  <div className="space-y-1">
                    <p className="font-mono text-xs uppercase text-acm-dark">
                      SUBMISSION #{inspectingRow.id} · PROBLEM {inspectingRow.problemLetter} · {inspectingRow.language}
                    </p>
                    <p className="font-term text-base font-semibold">
                      {inspectingRow.teamName}
                      {inspectingRow.lab ? ` (${inspectingRow.lab}${inspectingRow.seat ? ` / ${inspectingRow.seat}` : ""})` : ""}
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
                                  ? "border-acm/60 bg-paper text-acm-dark hover:bg-acm/10"
                                  : "border-line/50 bg-paper text-ink hover:border-line"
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
                        className="min-w-48 flex-1 border-2 border-line/60 bg-paper px-2.5 py-1 font-term text-sm"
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
                            className="border border-line bg-paper px-2.5 py-0.5 font-mono text-[11px] font-bold hover:border-acm"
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
                            ? runs.map((r) => ({
                                key: r.id,
                                ordinal: r.ordinal,
                                verdict: r.verdict,
                                runTimeMs: r.runTimeMs,
                                label: r.testcase ? `${r.testcase.group}/${r.testcase.name}` : null,
                              }))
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
                              <pre className="max-h-52 overflow-auto border border-line/40 bg-paper p-2 font-mono text-xs whitespace-pre-wrap">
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
                              <pre className="max-h-52 overflow-auto border border-line/40 bg-paper p-2 font-mono text-xs whitespace-pre-wrap">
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
                                <div className="border border-line/40 bg-paper p-3 font-mono text-xs text-ink/70">
                                  Running submission on Test #{selectedOrdinal}…
                                </div>
                              ) : activeRunOut?.ok ? (
                                <pre className="max-h-52 overflow-auto border border-line/40 bg-paper p-2 font-mono text-xs whitespace-pre-wrap">
                                  {activeRunOut.stdout || "(empty output)"}
                                </pre>
                              ) : (
                                <div className="border border-line/40 bg-paper p-3 space-y-2 font-mono text-xs text-ink/70">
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
                    <td className="py-2 pr-3 font-semibold">{s.teamName}</td>
                    <td className="py-2 pr-3 text-ink/70">
                      {s.lab ?? "—"} {s.seat ? `/ ${s.seat}` : ""}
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
                            : "border-line/50 bg-paper hover:border-line"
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
    </div>
  );
}
