"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ConfirmModal } from "@/components/ConfirmButton";
import { Badge, Button, ButtonLink, Inset, resolveSafeHref, type BadgeTone } from "@/components/ui";
import { Window } from "@/components/Window";
import { judgingModeBadge, vaultDifficultyBadge, type VaultDifficulty, type VaultJudgingMode } from "@/lib/problem-vault-rules";
import { declareMatchWinnerAction, submitMatchCodeAction } from "./actions";

export type MatchRoomSubmission = {
  id: string;
  handle: string;
  language: string;
  verdict: string;
  maxRuntimeMs: number | null;
  passedTests: number;
  totalTests: number;
  compileOutput: string | null;
  submittedAt: string;
};

export type MatchRoomProps = {
  tournamentId: string;
  matchId: string;
  status: string;
  judgingMode: VaultJudgingMode;
  difficulty: VaultDifficulty | null;
  difficultyLabel?: string | null;
  endsAtIso: string | null;
  playerA: { id: string; label: string } | null;
  playerB: { id: string; label: string } | null;
  winnerId: string | null;
  winnerLabel: string | null;
  problem: {
    title: string;
    vaultProblemId: string | null;
    problemUrl: string;
    timeLimitMs: number;
    memoryLimitMb: number;
    hasStatementPdf: boolean;
    samples: Array<{ input: string; output: string }>;
  } | null;
  canDownloadStatement: boolean;
  isPlayer: boolean;
  isManager: boolean;
  initialSubmissions: MatchRoomSubmission[];
};

function verdictTone(verdict: string): BadgeTone {
  if (verdict === "AC") return "success";
  if (verdict === "PENDING") return "warning";
  return "danger";
}

function formatCountdown(remainingSec: number): string {
  const clamped = Math.max(0, Math.floor(remainingSec));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function MatchRoomClient(props: MatchRoomProps) {
  const router = useRouter();
  const [status, setStatus] = useState(props.status);
  const [winnerLabel, setWinnerLabel] = useState(props.winnerLabel);
  const [subs, setSubs] = useState<MatchRoomSubmission[]>(props.initialSubmissions);
  const [code, setCode] = useState("");
  const [language, setLanguage] = useState<"cpp" | "java" | "python">("cpp");
  const [submitFeedback, setSubmitFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [organizerFeedback, setOrganizerFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmAwardPlayer, setConfirmAwardPlayer] = useState<{ id: string; label: string } | null>(null);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [pending, start] = useTransition();

  const shouldPoll = status === "live" || subs.some((s) => s.verdict === "PENDING");

  useEffect(() => {
    if (status !== "live" || !props.endsAtIso) {
      return;
    }
    const endsAtMs = Date.parse(props.endsAtIso);
    if (!Number.isFinite(endsAtMs)) return;

    const tick = () => {
      setRemainingSec(Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [status, props.endsAtIso]);

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/tournaments/${props.tournamentId}/match/${props.matchId}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          status: string;
          winnerHandle: string | null;
          submissions: MatchRoomSubmission[];
        };
        setStatus(data.status);
        if (data.winnerHandle) setWinnerLabel(data.winnerHandle);
        setSubs(data.submissions);
      } catch {
        // Non-fatal poll skip
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [shouldPoll, props.tournamentId, props.matchId]);

  const judgeBadge = judgingModeBadge(props.judgingMode);
  const diffBadge = props.difficulty ? vaultDifficultyBadge(props.difficulty) : null;
  const safeExternalUrl =
    props.problem && !props.problem.hasStatementPdf ? resolveSafeHref(props.problem.problemUrl) : null;

  return (
    <div className="space-y-6">
      {/* Match Banner */}
      <Window title="Match Status">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-lg font-semibold text-title">
              <span>{props.playerA?.label ?? "TBD"}</span>
              <span className="text-sm font-normal text-ink/60">vs</span>
              <span>{props.playerB?.label ?? "TBD"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={status === "live" ? "live" : status === "finished" ? "success" : "neutral"} className="uppercase">
                {status === "live" ? "● LIVE" : status}
              </Badge>
              <Badge tone={judgeBadge.tone}>{judgeBadge.label}</Badge>
              {diffBadge && <Badge tone={diffBadge.tone}>{props.difficultyLabel ?? diffBadge.label}</Badge>}
              {status === "live" && remainingSec !== null && (
                <Badge
                  tone={remainingSec <= 120 ? "danger" : "neutral"}
                  className="font-mono tabular-nums"
                >
                  {remainingSec > 0 ? `⏱ ${formatCountdown(remainingSec)}` : "⏱ TIME UP"}
                </Badge>
              )}
            </div>
          </div>

          {winnerLabel && (
            <Inset tone="success" className="text-sm font-semibold text-title">
              🏆 Winner: {winnerLabel}
            </Inset>
          )}
        </div>
      </Window>

      {/* Problem Details */}
      {props.problem && (
        <Window title={`Problem · ${props.problem.title}`}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-ink/75">
                {props.judgingMode === "native"
                  ? `Time limit: ${props.problem.timeLimitMs} ms · Memory limit: ${props.problem.memoryLimitMb} MB`
                  : "External problem — solve and have the organizer record the winner."}
              </div>
              <div className="flex flex-wrap gap-2">
                {props.canDownloadStatement && props.problem.hasStatementPdf && props.problem.vaultProblemId && (
                  <ButtonLink
                    href={`/api/vault/${props.problem.vaultProblemId}/statement`}
                    external
                    variant="primary"
                    size="sm"
                  >
                    Open Statement PDF ↗
                  </ButtonLink>
                )}
                {safeExternalUrl && (
                  <ButtonLink
                    href={safeExternalUrl.href}
                    external={safeExternalUrl.external}
                    variant="primary"
                    size="sm"
                  >
                    Open Problem ↗
                  </ButtonLink>
                )}
              </div>
            </div>

            {props.problem.samples.length > 0 && (
              <div className="grid gap-3 md:grid-cols-2">
                {props.problem.samples.slice(0, 3).map((s, idx) => (
                  <div key={idx} className="min-w-0 rounded-[2px] border border-line-soft bg-subtle p-3 text-xs">
                    <div className="mb-1 font-semibold text-title">Sample {idx + 1}</div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="min-w-0">
                        <div className="text-[11px] text-ink/65">Input</div>
                        <pre className="mt-0.5 max-h-32 overflow-auto rounded-[2px] bg-surface p-2 font-mono text-xs text-ink">
                          {s.input}
                        </pre>
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] text-ink/65">Output</div>
                        <pre className="mt-0.5 max-h-32 overflow-auto rounded-[2px] bg-surface p-2 font-mono text-xs text-ink">
                          {s.output}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Window>
      )}

      {/* Native Submission Box (Polygon / PXL Worker) */}
      {props.judgingMode === "native" && props.isPlayer && status === "live" && (
        <Window title="Submit Solution">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitFeedback(null);
              const fd = new FormData();
              fd.set("tournamentId", props.tournamentId);
              fd.set("matchId", props.matchId);
              fd.set("language", language);
              fd.set("sourceCode", code);
              start(async () => {
                const res = await submitMatchCodeAction(fd);
                if (!res.ok) {
                  setSubmitFeedback({ kind: "error", text: res.error });
                  return;
                }
                setCode("");
                setSubmitFeedback({ kind: "ok", text: res.message ?? "Submitted!" });
                router.refresh();
              });
            }}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-medium text-ink/85">
                <span>Language</span>
                <select
                  value={language}
                  onChange={(e) =>
                    setLanguage(e.target.value === "java" || e.target.value === "python" ? e.target.value : "cpp")
                  }
                  className="min-h-8 rounded-[2px] border-2 border-control bg-surface px-2.5 py-1 text-xs text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                >
                  <option value="cpp">C++20</option>
                  <option value="python">Python 3</option>
                  <option value="java">Java</option>
                </select>
              </label>
              <Button type="submit" variant="primary" size="sm" disabled={pending || !code.trim()}>
                {pending ? "Submitting…" : "Submit Solution"}
              </Button>
            </div>

            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={12}
              required
              aria-label="Solution source code"
              placeholder="Paste your C++, Python, or Java solution here…"
              className="w-full rounded-[2px] border-2 border-control bg-surface p-3 font-mono text-xs text-ink placeholder:text-ink/45 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
            />

            {submitFeedback && (
              <Inset
                tone={submitFeedback.kind === "error" ? "danger" : "success"}
                role={submitFeedback.kind === "error" ? "alert" : "status"}
                className="text-xs font-medium"
              >
                {submitFeedback.text}
              </Inset>
            )}
          </form>
        </Window>
      )}

      {/* Organizer Manual Decision Controls */}
      {props.isManager && status === "live" && props.playerA && props.playerB && (
        <Window title="Organizer Controls">
          <p className="mb-3 text-xs text-ink/75">
            {props.judgingMode === "manual"
              ? "Record the winner once verified on the external judge:"
              : "Override or settle the match manually if needed:"}
          </p>
          <div className="flex flex-wrap gap-2">
            {[props.playerA, props.playerB].map((player) => (
              <Button
                key={player.id}
                type="button"
                variant="secondary"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setOrganizerFeedback(null);
                  setConfirmAwardPlayer(player);
                }}
              >
                Award {player.label}
              </Button>
            ))}
          </div>
          {organizerFeedback && (
            <Inset
              tone={organizerFeedback.kind === "error" ? "danger" : "success"}
              role={organizerFeedback.kind === "error" ? "alert" : "status"}
              className="mt-3 text-xs font-medium"
            >
              {organizerFeedback.text}
            </Inset>
          )}
        </Window>
      )}

      <ConfirmModal
        open={confirmAwardPlayer !== null}
        title="Award Match Winner"
        message={
          confirmAwardPlayer
            ? `Record ${confirmAwardPlayer.label} as the winner of this match and advance the bracket? This action cannot be undone.`
            : ""
        }
        confirmLabel={confirmAwardPlayer ? `Award ${confirmAwardPlayer.label}` : "Confirm"}
        danger={true}
        onCancel={() => setConfirmAwardPlayer(null)}
        onConfirm={() => {
          const target = confirmAwardPlayer;
          setConfirmAwardPlayer(null);
          if (!target) return;
          const fd = new FormData();
          fd.set("tournamentId", props.tournamentId);
          fd.set("matchId", props.matchId);
          fd.set("winnerId", target.id);
          start(async () => {
            const res = await declareMatchWinnerAction(fd);
            if (!res.ok) {
              setOrganizerFeedback({ kind: "error", text: res.error });
              return;
            }
            setStatus("finished");
            setWinnerLabel(target.label);
            setOrganizerFeedback({ kind: "ok", text: res.message ?? "Winner recorded." });
            router.refresh();
          });
        }}
      />

      {/* Submissions Log */}
      {props.judgingMode === "native" && (
        <Window title={`Submissions (${subs.length})`}>
          {subs.length === 0 ? (
            <p className="text-sm text-ink/70">No submissions yet. First AC wins the match.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {subs.map((s) => (
                <li key={s.id} className="space-y-1.5 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={verdictTone(s.verdict)}>{s.verdict}</Badge>
                      <span className="font-semibold text-title">{s.handle}</span>
                      <span className="font-mono text-xs uppercase text-ink/65">{s.language}</span>
                    </div>
                    <div className="font-mono text-xs text-ink/75 tabular-nums">
                      {s.totalTests > 0 ? `${s.passedTests}/${s.totalTests} tests` : ""}
                      {s.maxRuntimeMs != null ? ` · ${s.maxRuntimeMs}ms` : ""}
                    </div>
                  </div>
                  {s.compileOutput && s.compileOutput.trim().length > 0 && (
                    <details className="rounded-[2px] border border-line-soft bg-subtle px-2.5 py-1.5 text-xs">
                      <summary className="cursor-pointer font-semibold text-ink/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber">
                        Compiler / Judge Output
                      </summary>
                      <pre className="mt-2 max-h-48 overflow-auto rounded-[2px] bg-surface p-2 font-mono text-[11px] whitespace-pre-wrap text-ink">
                        {s.compileOutput}
                      </pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Window>
      )}
    </div>
  );
}
