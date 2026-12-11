"use client";

import { useEffect, useRef, useState } from "react";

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

type ClarRow = {
  id: string;
  fromJudge: boolean;
  isBroadcast: boolean;
  problemLetter: string | null;
  text: string;
  contestTime: string;
};

export function ContestHubClient({
  slug,
  idePolicy,
  contestStatus,
  canSubmit,
  problems,
}: {
  slug: string;
  idePolicy: "strict_ide" | "open_ide";
  contestStatus: string;
  canSubmit: boolean;
  problems: HubProblem[];
}) {
  const [tab, setTab] = useState<"problems" | "scoreboard" | "clarifications" | "submit">("problems");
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

  // Open-IDE quick submit state
  const [subProbId, setSubProbId] = useState(problems[0]?.id ?? "");
  const effectiveSubProbId = subProbId || problems[0]?.id || "";
  const [subLang, setSubLang] = useState<"cpp" | "java" | "python">("cpp");
  const [subCode, setSubCode] = useState("");
  const [subBanner, setSubBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  const pollSeqRef = useRef(0);

  useEffect(() => {
    if (tab !== "scoreboard" && tab !== "clarifications") return;
    let cancelled = false;
    const load = () => {
      const seq = ++pollSeqRef.current;
      if (tab === "scoreboard") {
        void fetch(`/api/icpc/${encodeURIComponent(slug)}/scoreboard`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((d) => {
            if (!cancelled && seq === pollSeqRef.current && d?.ok) {
              setBoard(d);
              setPollError(null);
            }
          })
          .catch(() => {
            if (!cancelled && seq === pollSeqRef.current) {
              setPollError("Could not refresh live scoreboard. Retrying…");
            }
          });
      } else {
        void fetch(`/api/icpc/${encodeURIComponent(slug)}/clarifications`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then((d) => {
            if (!cancelled && seq === pollSeqRef.current && d?.ok) {
              setClars(d.clarifications ?? []);
              setPollError(null);
            }
          })
          .catch(() => {
            if (!cancelled && seq === pollSeqRef.current) {
              setPollError("Could not refresh clarifications. Retrying…");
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b-2 border-line/40 pb-2">
        {(
          [
            ["problems", `Problems (${problems.length})`],
            ["scoreboard", "Scoreboard"],
            ["clarifications", "Clarifications"],
            ...(idePolicy === "open_ide" && canSubmit && contestStatus === "running"
              ? ([["submit", "Submit Code (Open IDE)"]] as const)
              : []),
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-2 px-4 py-2 font-term text-base font-semibold ${
              tab === id ? "border-line bg-acm text-white shadow-hard" : "border-line/40 bg-panel"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "problems" && (
        problems.length === 0 ? (
          <div className="border-2 border-line bg-panel p-8 text-center font-term text-base text-ink/70">
            No problems have been published for this contest yet.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {problems.map((p) => (
              <div key={p.id} className="border-2 border-line bg-panel p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center border-2 border-line font-pixel text-sm text-white"
                    style={{ backgroundColor: p.balloonColor }}
                  >
                    {p.letter}
                  </span>
                  <div>
                    <h2 className="font-pixel text-sm text-title">{p.title}</h2>
                    <p className="font-term text-sm text-ink/70">
                      {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.sampleCount} sample(s)
                    </p>
                  </div>
                </div>
                {p.hasStatementPdf && (
                  <a
                    href={`/api/icpc/${encodeURIComponent(slug)}/problems/${p.id}/statement`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-ghost text-xs whitespace-nowrap"
                  >
                    STATEMENT PDF ↗
                  </a>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {tab === "scoreboard" && (
        <div className="border-2 border-line bg-panel p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-pixel text-sm text-title">
              LIVE SCOREBOARD {board?.isFrozen ? "(FROZEN)" : ""}
            </h2>
            {pollError && <span className="font-mono text-xs text-signal">{pollError}</span>}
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
          {pollError && <p className="font-mono text-xs text-signal">{pollError}</p>}
          {canSubmit && contestStatus === "running" && (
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
                  className="border-2 border-line bg-paper px-3 py-1.5 font-term text-base"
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
                  className="min-w-48 flex-1 border-2 border-line bg-paper px-3 py-1.5 font-term text-base"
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
          {clars.length === 0 ? (
            <p className="font-term text-base text-ink/70">No clarifications or judge broadcasts yet.</p>
          ) : (
            <div className="space-y-2">
              {clars.map((c) => (
                <div
                  key={c.id}
                  className={`border-2 p-3 font-term text-base ${
                    c.isBroadcast
                      ? "border-amber bg-amber/10"
                      : c.fromJudge
                        ? "border-acm bg-acm/10"
                        : "border-line/40 bg-paper"
                  }`}
                >
                  <p className="font-mono text-xs text-ink/60">
                    {c.isBroadcast ? "📢 JUDGE BROADCAST" : c.fromJudge ? "JUDGE REPLY" : "YOUR QUESTION"}
                    {c.problemLetter ? ` · Problem ${c.problemLetter}` : ""} · {c.contestTime}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">{c.text}</p>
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
              className="border-2 border-line bg-paper px-3 py-2 font-term text-base"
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
              className="border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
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
            className="w-full border-2 border-line bg-paper p-3 font-mono text-xs"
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
