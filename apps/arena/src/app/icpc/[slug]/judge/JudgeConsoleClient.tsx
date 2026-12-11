"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  inspectSubmissionAction,
  sendJudgeClarificationAction,
  type SubmissionInspection,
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
  contest: { slug: string; title: string };
  canManage: boolean;
  canBalloons: boolean;
  domjudgeError: string | null;
  problems: Array<{ id: string; letter: string; title: string }>;
  clarifications: JudgeClarRow[];
  submissions: JudgeSubRow[];
}) {
  const router = useRouter();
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
    () => clarifications.filter((c) => c.fromTeamDjId && !c.answered).length,
    [clarifications],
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
        <div>
          <p className="font-term text-xs uppercase tracking-wider text-acm-dark">ICPC JUDGE CONSOLE</p>
          <h1 className="font-pixel text-lg text-title sm:text-xl">{contest.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
                ))}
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
                                  ? "border-amber bg-amber/15 text-ink"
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
