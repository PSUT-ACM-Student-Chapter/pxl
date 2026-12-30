"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { TeamDetailsPayload } from "@/app/api/icpc/[slug]/teams/[teamId]/route";
import { updateTeamAdjustmentAction, updateTeamSeatAction } from "@/app/icpc/actions";
import {
  inspectSubmissionAction,
  sendJudgeClarificationAction,
  type SubmissionInspection,
} from "@/app/icpc/[slug]/judge/actions";
import { CANNED_CLAR_REPLIES, formatDeskLabel, formatWaitingAge } from "@/lib/icpc-ops-alerts";

const ONLINE_WINDOW_MS = 5 * 60_000;

export function IcpcTeamDetailsModal({
  slug,
  teamId,
  onClose,
  onTeamUpdated,
}: {
  slug: string;
  teamId: string;
  onClose: () => void;
  onTeamUpdated?: () => void;
}) {
  const [data, setData] = useState<TeamDetailsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "submissions" | "clarifications">("overview");
  const [showPasscode, setShowPasscode] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Submission inspector inside modal
  const [inspectSubId, setInspectSubId] = useState<string | null>(null);
  const [inspection, setInspection] = useState<SubmissionInspection | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const inspectSeqRef = useRef(0);

  // Clarification reply state
  const [replyingClarId, setReplyingClarId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [directMsgText, setDirectMsgText] = useState("");
  const [directMsgProblemId, setDirectMsgProblemId] = useState("");

  const fetchSeqRef = useRef(0);

  const loadDetails = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(slug)}/teams/${encodeURIComponent(teamId)}`,
        { cache: "no-store" },
      );
      if (seq !== fetchSeqRef.current) return;
      const body = (await res.json().catch(() => null)) as
        | TeamDetailsPayload
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !body || !body.ok) {
        setError((body && "error" in body && body.error) || `Failed to load team details (HTTP ${res.status}).`);
        return;
      }
      setData(body);
    } catch (err) {
      if (seq === fetchSeqRef.current) {
        setError(err instanceof Error ? err.message : "Network error loading team details.");
      }
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [slug, teamId]);

  useEffect(() => {
    const seqRef = fetchSeqRef;
    const t = setTimeout(() => {
      void loadDetails();
    }, 0);
    return () => {
      clearTimeout(t);
      seqRef.current++;
    };
  }, [loadDetails]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function openSubInspector(subId: string) {
    const seq = ++inspectSeqRef.current;
    setInspectSubId(subId);
    setInspection(null);
    setInspectError(null);
    setInspectLoading(true);
    try {
      const res = await inspectSubmissionAction(slug, subId);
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

  function closeSubInspector() {
    inspectSeqRef.current++;
    setInspectSubId(null);
    setInspection(null);
    setInspectError(null);
    setInspectLoading(false);
  }

  const team = data?.team ?? null;
  const desk = team ? formatDeskLabel(team.lab, team.seat) : null;
  const seenMs = team?.lastSeenAt ? Date.parse(team.lastSeenAt) : Number.NaN;
  const presenceState: "online" | "seen" | "missing" =
    !data || !Number.isFinite(seenMs)
      ? "missing"
      : data.serverNowMs - seenMs <= ONLINE_WINDOW_MS
        ? "online"
        : "seen";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={team ? `Team details: ${team.name}` : "Team details"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col border-2 border-line bg-panel shadow-hard">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-line/40 bg-panel px-5 py-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11px] font-bold uppercase text-acm-dark">TEAM INSPECTOR</p>
              {team && (
                <>
                  <span
                    className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                      presenceState === "online"
                        ? "border-phosphor/60 bg-phosphor/15 text-ink"
                        : presenceState === "seen"
                          ? "border-amber/60 bg-amber/15 text-ink"
                          : "border-line/40 bg-surface text-ink/70"
                    }`}
                  >
                    {presenceState === "online"
                      ? "● ONLINE"
                      : presenceState === "seen"
                        ? "● SEEN EARLIER"
                        : "○ NOT CHECKED IN"}
                  </span>
                  {desk && (
                    <span className="border border-line/50 bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                      📍 {desk}
                    </span>
                  )}
                  <span className="border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink/80">
                    {team.category}
                  </span>
                  {team.isDisqualified && (
                    <span className="border border-signal bg-signal/15 px-1.5 py-0.5 font-mono text-[10px] font-black text-signal">
                      DISQUALIFIED
                    </span>
                  )}
                  {team.penaltyAdjustmentMin !== 0 && (
                    <span className="border border-amber bg-amber/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                      {team.penaltyAdjustmentMin > 0 ? `+${team.penaltyAdjustmentMin}` : team.penaltyAdjustmentMin}m PENALTY
                    </span>
                  )}
                </>
              )}
            </div>
            <h2 className="truncate font-pixel text-base text-title sm:text-lg">
              {team ? team.name : loading ? "Loading team…" : "Team Details"}
            </h2>
            {team?.affiliation && <p className="font-term text-sm text-ink/70">{team.affiliation}</p>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDetails()}
              className="btn btn-ghost text-xs"
            >
              ⟳ REFRESH
            </button>
            <button type="button" onClick={onClose} className="btn btn-ghost text-xs">
              ✕ CLOSE
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {flash && (
            <div
              className={`flex items-center justify-between border-2 px-3 py-2 font-term text-sm ${
                flash.ok ? "border-acm bg-acm/10 text-acm-dark" : "border-signal bg-signal/10 text-signal"
              }`}
            >
              <span>{flash.text}</span>
              <button type="button" onClick={() => setFlash(null)} className="font-mono text-xs underline">
                OK
              </button>
            </div>
          )}

          {error && (
            <div className="border-2 border-signal bg-signal/10 px-4 py-3 font-term text-base text-signal">
              {error}
            </div>
          )}

          {loading && !data && (
            <p className="py-8 text-center font-mono text-xs text-ink/70">Loading team profile, submissions, and questions…</p>
          )}

          {data && team && (
            <>
              {data.domjudgeError && (
                <div className="border border-amber bg-amber/10 px-3 py-2 font-term text-sm text-ink">
                  {data.domjudgeError}
                </div>
              )}

              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="border border-line/40 bg-panel px-3 py-2">
                  <p className="font-mono text-[10px] uppercase text-ink/60">Solved</p>
                  <p className="font-pixel text-base text-acm-dark">{data.summary.solvedCount}</p>
                </div>
                <div className="border border-line/40 bg-panel px-3 py-2">
                  <p className="font-mono text-[10px] uppercase text-ink/60">Submissions</p>
                  <p className="font-pixel text-base text-title">
                    {data.summary.totalSubmissions}
                    {data.summary.pendingCount > 0 && (
                      <span className="ml-1 font-mono text-xs text-amber">({data.summary.pendingCount} pending)</span>
                    )}
                  </p>
                </div>
                <div className="border border-line/40 bg-panel px-3 py-2">
                  <p className="font-mono text-[10px] uppercase text-ink/60">Questions</p>
                  <p className="font-pixel text-base text-title">
                    {data.clarifications.length}
                    {data.summary.unansweredClarsCount > 0 && (
                      <span className="ml-1 font-mono text-xs text-signal">({data.summary.unansweredClarsCount} open)</span>
                    )}
                  </p>
                </div>
                <div className="border border-line/40 bg-panel px-3 py-2">
                  <p className="font-mono text-[10px] uppercase text-ink/60">Balloons</p>
                  <p className="font-pixel text-base text-title">
                    {data.balloons.length}
                    {data.summary.balloonsPendingCount > 0 && (
                      <span className="ml-1 font-mono text-xs text-amber">({data.summary.balloonsPendingCount} due)</span>
                    )}
                  </p>
                </div>
                <div className="border border-line/40 bg-panel px-3 py-2">
                  <p className="font-mono text-[10px] uppercase text-ink/60">Members</p>
                  <p className="font-pixel text-base text-title">{data.members.length}</p>
                </div>
              </div>

              {/* Sub-tabs */}
              <div className="flex flex-wrap gap-2 border-b-2 border-line/30 pb-2">
                {(
                  [
                    ["overview", `Overview & Members (${data.members.length})`],
                    ["submissions", `Submissions (${data.submissions.length})`],
                    ["clarifications", `Questions & Messages (${data.clarifications.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`border-2 px-3 py-1.5 font-mono text-xs font-bold ${
                      tab === id ? "border-line bg-acm text-white" : "border-line/40 bg-panel hover:border-line"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* TAB 1: OVERVIEW & MEMBERS */}
              {tab === "overview" && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {/* Desk, Credentials & Sync */}
                  <div className="border-2 border-line/60 bg-panel p-4 space-y-3">
                    <h3 className="font-pixel text-xs text-title">
                      {data.contest.judgeBackend === "native" ? "DESK & ACCESS" : "DESK, ACCESS & SYNC"}
                    </h3>
                    <div className="space-y-1.5 font-mono text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink/65">Username:</span>
                        <span className="flex items-center gap-2 font-bold">
                          {team.loginUsername}
                          <button
                            type="button"
                            onClick={() => void copyText("user", team.loginUsername)}
                            className="underline text-[11px] text-acm-dark"
                          >
                            {copiedKey === "user" ? "COPIED" : "COPY"}
                          </button>
                        </span>
                      </div>
                      {data.canManage && team.passcode && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-ink/65">Passcode:</span>
                          <span className="flex items-center gap-2 font-bold">
                            {showPasscode ? team.passcode : "••••-••••"}
                            <button
                              type="button"
                              onClick={() => setShowPasscode((v) => !v)}
                              className="underline text-[11px]"
                            >
                              {showPasscode ? "HIDE" : "SHOW"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void copyText("pass", team.passcode!)}
                              className="underline text-[11px] text-acm-dark"
                            >
                              {copiedKey === "pass" ? "COPIED" : "COPY"}
                            </button>
                          </span>
                        </div>
                      )}
                      {data.contest.judgeBackend !== "native" && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-ink/65">DOMjudge Team ID:</span>
                          <span className={team.domjudgeTeamId ? "font-bold text-acm-dark" : "text-signal"}>
                            {team.domjudgeTeamId ? `#${team.domjudgeTeamId}` : "Not synced"}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-ink/65">Last Seen:</span>
                        <span>
                          {Number.isFinite(seenMs) ? new Date(seenMs).toLocaleTimeString() : "Never checked in"}
                        </span>
                      </div>
                    </div>

                    {data.canManage ? (
                      <form
                        key={`${team.id}:${team.lab ?? ""}:${team.seat ?? ""}`}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          start(async () => {
                            try {
                              const res = await updateTeamSeatAction(
                                slug,
                                team.id,
                                String(fd.get("lab") ?? ""),
                                String(fd.get("seat") ?? ""),
                              );
                              setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Desk updated.") : res.error });
                              if (res.ok) {
                                onTeamUpdated?.();
                                await loadDetails();
                              }
                            } catch (err) {
                              setFlash({
                                ok: false,
                                text: err instanceof Error ? err.message : "Failed to update desk.",
                              });
                            }
                          });
                        }}
                        className="border-t border-line/30 pt-3 space-y-2"
                      >
                        <p className="font-mono text-[11px] font-bold uppercase text-ink/70">Update Lab / Seat</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            name="lab"
                            defaultValue={team.lab ?? ""}
                            placeholder="Lab (e.g. Lab 301)"
                            className="min-w-28 flex-1 border border-line bg-surface px-2.5 py-1 font-term text-sm"
                          />
                          <input
                            name="seat"
                            defaultValue={team.seat ?? ""}
                            placeholder="Seat (e.g. PC-04)"
                            className="w-28 border border-line bg-surface px-2.5 py-1 font-mono text-xs"
                          />
                          <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                            SAVE
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="border-t border-line/30 pt-2 font-mono text-xs">
                        <span className="text-ink/65">Desk: </span>
                        <span className="font-bold">{desk ?? "Unassigned"}</span>
                      </div>
                    )}

                    {data.canManage && (
                      <div className="flex flex-wrap gap-2 border-t border-line/30 pt-3">
                        <Link
                          href={`/icpc/${slug}/print?team=${team.id}`}
                          target="_blank"
                          className="btn btn-ghost text-xs"
                        >
                          PRINT DESK PACKET ↗
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* Members (Participants) */}
                  <div className="border-2 border-line/60 bg-panel p-4 space-y-3">
                    <h3 className="font-pixel text-xs text-title">PARTICIPANTS ({data.members.length})</h3>
                    {data.members.length === 0 ? (
                      <p className="font-term text-sm text-ink/65">
                        No individual members listed on this team (standalone desk credentials only).
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {data.members.map((m) => (
                          <div
                            key={m.id}
                            className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-surface px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="font-term text-base font-semibold truncate">{m.displayName}</p>
                              {m.email && <p className="font-mono text-[11px] text-ink/65 truncate">{m.email}</p>}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {m.cfHandle && (
                                <Link
                                  href={`/u/${encodeURIComponent(m.cfHandle)}`}
                                  target="_blank"
                                  className="border border-acm/60 bg-acm/10 px-2 py-0.5 font-mono text-[11px] font-bold text-acm-dark hover:underline"
                                >
                                  @{m.cfHandle}
                                  {m.cfRating != null ? ` (${m.cfRating})` : ""} ↗
                                </Link>
                              )}
                              {!m.cfHandle && m.userId && (
                                <span className="border border-line/40 px-2 py-0.5 font-mono text-[10px] text-ink/70">
                                  Arena Account Linked
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Balloons */}
                  <div className="border-2 border-line/60 bg-panel p-4 space-y-3">
                    <h3 className="font-pixel text-xs text-title">BALLOONS ({data.balloons.length})</h3>
                    {data.balloons.length === 0 ? (
                      <p className="font-term text-sm text-ink/65">No balloons queued for this team yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {data.balloons.map((b) => (
                          <div
                            key={b.id}
                            className="flex flex-wrap items-center justify-between gap-2 border border-line/30 bg-surface px-3 py-1.5 font-mono text-xs"
                          >
                            <span className="flex items-center gap-2">
                              {b.balloonColor && (
                                <span
                                  className="inline-block h-3 w-3 rounded-full border border-line/50"
                                  style={{ backgroundColor: b.balloonColor }}
                                />
                              )}
                              <strong>
                                {b.problemLetter ? `Problem ${b.problemLetter}` : (b.prizeLabel ?? "Manual Prize")}
                              </strong>
                              {b.balloonLabel && <span className="text-ink/65">({b.balloonLabel})</span>}
                            </span>
                            <span
                              className={`border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                b.status === "delivered"
                                  ? "border-acm/60 bg-acm/10 text-acm-dark"
                                  : b.status === "claimed"
                                    ? "border-sky bg-sky/15 text-ink"
                                    : "border-amber bg-amber/20 text-ink"
                              }`}
                            >
                              {b.status}
                              {b.claimedByName && b.status !== "unclaimed" ? ` · ${b.claimedByName}` : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Quick Admin Adjustments */}
                  {data.canManage && (
                    <form
                      key={`adj:${team.id}:${team.penaltyAdjustmentMin}:${team.category}:${String(team.isDisqualified)}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        const rawPen = Number(fd.get("penaltyAdjustmentMin") ?? 0);
                        const rawCat = String(fd.get("category") ?? "official");
                        const category: "official" | "unofficial" | "guest" =
                          rawCat === "unofficial" || rawCat === "guest" ? rawCat : "official";
                        const isDisqualified = fd.get("isDisqualified") === "1";
                        start(async () => {
                          try {
                            const res = await updateTeamAdjustmentAction(slug, team.id, {
                              penaltyAdjustmentMin: Number.isFinite(rawPen) ? Math.trunc(rawPen) : 0,
                              category,
                              isDisqualified,
                            });
                            setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Adjustment saved.") : res.error });
                            if (res.ok) {
                              onTeamUpdated?.();
                              await loadDetails();
                            }
                          } catch (err) {
                            setFlash({
                              ok: false,
                              text: err instanceof Error ? err.message : "Failed to save adjustment.",
                            });
                          }
                        });
                      }}
                      className="border-2 border-line/60 bg-panel p-4 space-y-3"
                    >
                      <h3 className="font-pixel text-xs text-title">ADMIN ADJUSTMENTS</h3>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <label className="space-y-1 font-mono text-[11px]">
                          <span className="text-ink/70">Penalty Adjustment (min)</span>
                          <input
                            type="number"
                            name="penaltyAdjustmentMin"
                            defaultValue={team.penaltyAdjustmentMin}
                            className="w-full border border-line bg-surface px-2.5 py-1 font-mono text-xs"
                          />
                        </label>
                        <label className="space-y-1 font-mono text-[11px]">
                          <span className="text-ink/70">Category</span>
                          <select
                            name="category"
                            defaultValue={team.category}
                            className="w-full border border-line bg-surface px-2.5 py-1 font-mono text-xs"
                          >
                            <option value="official">official</option>
                            <option value="unofficial">unofficial</option>
                            <option value="guest">guest</option>
                          </select>
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 font-term text-sm cursor-pointer">
                          <input
                            type="checkbox"
                            name="isDisqualified"
                            value="1"
                            defaultChecked={team.isDisqualified}
                          />
                          <span className="text-signal font-semibold">Disqualified</span>
                        </label>
                        <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                          SAVE ADJUSTMENT
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* TAB 2: SUBMISSIONS */}
              {tab === "submissions" && (
                <div className="space-y-4">
                  {inspectSubId && (
                    <div className="border-2 border-acm bg-surface p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2 border-b border-line/30 pb-2">
                        <p className="font-mono text-xs font-bold text-acm-dark">
                          INSPECTING SUBMISSION #{inspectSubId}
                        </p>
                        <button type="button" onClick={closeSubInspector} className="btn btn-ghost text-xs">
                          ✕ CLOSE CODE
                        </button>
                      </div>
                      {inspectLoading && <p className="font-mono text-xs text-ink/70">Loading source &amp; runs…</p>}
                      {inspectError && <p className="font-term text-sm text-signal">{inspectError}</p>}
                      {inspection && (
                        <div className="space-y-3">
                          {inspection.runs.length > 0 && (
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
                          {inspection.files.map((f) => (
                            <div key={f.id} className="border border-line/50 bg-console text-paper">
                              <div className="flex items-center justify-between border-b border-line/40 px-3 py-1 font-mono text-xs">
                                <span>{f.filename}</span>
                                <button
                                  type="button"
                                  onClick={() => void copyText(`file:${f.id}`, f.source)}
                                  className="underline text-phosphor"
                                >
                                  {copiedKey === `file:${f.id}` ? "COPIED" : "COPY"}
                                </button>
                              </div>
                              <pre className="max-h-72 overflow-auto p-3 font-mono text-xs leading-relaxed whitespace-pre">
                                {f.source}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {data.submissions.length === 0 ? (
                    <div className="border-2 border-line/40 bg-panel p-6 text-center font-term text-base text-ink/65">
                      No submissions from this team yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto border-2 border-line/50 bg-panel p-3">
                      <table className="w-full border-collapse font-mono text-xs">
                        <thead>
                          <tr className="border-b-2 border-line/40 text-left text-ink/70">
                            <th className="py-2 pr-3">Time</th>
                            <th className="py-2 pr-3">Prob</th>
                            <th className="py-2 pr-3">Lang</th>
                            <th className="py-2 pr-3">Verdict</th>
                            <th className="py-2 pr-3">Runtime</th>
                            {data.canJudge && <th className="py-2 text-right">Code</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {data.submissions.map((s) => (
                            <tr
                              key={s.id}
                              className={`border-b border-line/20 ${inspectSubId === s.id ? "bg-acm/10" : ""}`}
                            >
                              <td className="py-2 pr-3">{s.contestTime}</td>
                              <td className="py-2 pr-3 font-bold">
                                {s.problemLetter}
                                {s.problemTitle ? (
                                  <span className="ml-1 font-normal text-ink/60">· {s.problemTitle}</span>
                                ) : null}
                              </td>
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
                              {data.canJudge && (
                                <td className="py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => void openSubInspector(s.id)}
                                    className="border border-line/50 bg-surface px-2 py-0.5 text-[11px] font-bold hover:border-line"
                                  >
                                    INSPECT
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: CLARIFICATIONS & DIRECT MESSAGE */}
              {tab === "clarifications" && (
                <div className="space-y-4">
                  {(() => {
                    const isNativeBacked =
                      data.contest.judgeBackend === "native" || data.contest.judgeBackend === "shadow";
                    const directTargetId = isNativeBacked ? team.id : team.domjudgeTeamId;
                    if (!data.canJudge || !directTargetId) return null;
                    return (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData();
                        fd.set("toTeamDjId", directTargetId);
                        if (directMsgProblemId) fd.set("problemId", directMsgProblemId);
                        fd.set("text", directMsgText);
                        start(async () => {
                          try {
                            const res = await sendJudgeClarificationAction(slug, fd);
                            setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Direct message sent.") : res.error });
                            if (res.ok) {
                              setDirectMsgText("");
                              setDirectMsgProblemId("");
                              await loadDetails();
                            }
                          } catch (err) {
                            setFlash({
                              ok: false,
                              text: err instanceof Error ? err.message : "Failed to send direct message.",
                            });
                          }
                        });
                      }}
                      className="border-2 border-acm/70 bg-acm/5 p-4 space-y-2.5"
                    >
                      <p className="font-pixel text-xs text-title">💬 SEND DIRECT MESSAGE TO {team.name}</p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <select
                          value={directMsgProblemId}
                          onChange={(e) => setDirectMsgProblemId(e.target.value)}
                          className="border border-line bg-surface px-2.5 py-1.5 font-term text-sm"
                        >
                          <option value="">General</option>
                          {data.problems.map((p) => (
                            <option key={p.id} value={p.id}>
                              Problem {p.letter}: {p.title}
                            </option>
                          ))}
                        </select>
                        <input
                          value={directMsgText}
                          onChange={(e) => setDirectMsgText(e.target.value)}
                          required
                          minLength={2}
                          maxLength={2000}
                          placeholder="Write a direct message to this team's desk…"
                          className="sm:col-span-2 border border-line bg-surface px-3 py-1.5 font-term text-sm"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                          {pending ? "SENDING…" : "SEND DIRECT MESSAGE"}
                        </button>
                      </div>
                    </form>
                    );
                  })()}

                  {data.clarifications.length === 0 ? (
                    <div className="border-2 border-line/40 bg-panel p-6 text-center font-term text-base text-ink/65">
                      No clarifications or direct messages for this team yet.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {data.clarifications.map((c) => {
                        const wait = c.kind === "question" && !c.answered ? formatWaitingAge(c.time, data.serverNowMs) : null;
                        return (
                          <div key={c.id} className="border-2 border-line/60 bg-panel p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink/70">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-ink">
                                  {c.kind === "question" ? "❓ TEAM QUESTION" : "💬 JUDGE → TEAM"}
                                  {c.problemLetter ? ` · Problem ${c.problemLetter}` : " · General"}
                                </span>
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
                                {c.kind === "question" && c.answered && (
                                  <span className="border border-acm/60 bg-acm/10 px-1.5 py-0.5 text-[10px] font-bold text-acm-dark">
                                    ✓ ANSWERED{c.claimedByName ? ` · ${c.claimedByName}` : ""}
                                  </span>
                                )}
                              </div>
                              <span>{c.contestTime}</span>
                            </div>

                            <p className="whitespace-pre-wrap font-term text-base">{c.text}</p>

                            {c.replies.length > 0 && (
                              <div className="space-y-2 border-l-4 border-acm bg-surface py-2 pl-3 pr-3">
                                {c.replies.map((r) => (
                                  <div key={r.id} className="space-y-0.5">
                                    <div className="flex items-center justify-between font-mono text-[11px] text-ink/70">
                                      <span className="font-bold text-acm-dark">
                                        {r.isBroadcast ? "📢 JUDGE BROADCAST REPLY" : "💬 JUDGE REPLY"}
                                      </span>
                                      <span>{r.contestTime}</span>
                                    </div>
                                    <p className="whitespace-pre-wrap font-term text-sm">{r.text}</p>
                                  </div>
                                ))}
                              </div>
                            )}

                            {data.canJudge && c.kind === "question" && c.fromTeamDjId && (
                              <div className="pt-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (replyingClarId === c.id) {
                                      setReplyingClarId(null);
                                      setReplyDraft("");
                                    } else {
                                      setReplyingClarId(c.id);
                                      setReplyDraft("");
                                    }
                                  }}
                                  className="btn btn-ghost text-xs"
                                >
                                  {replyingClarId === c.id ? "CLOSE REPLY" : c.answered ? "ADD FOLLOW-UP" : "REPLY"}
                                </button>

                                {replyingClarId === c.id && (
                                  <form
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const fd = new FormData(e.currentTarget);
                                      start(async () => {
                                        try {
                                          const res = await sendJudgeClarificationAction(slug, fd);
                                          setFlash({ ok: res.ok, text: res.ok ? (res.message ?? "Reply sent.") : res.error });
                                          if (res.ok) {
                                            setReplyingClarId(null);
                                            setReplyDraft("");
                                            await loadDetails();
                                          }
                                        } catch (err) {
                                          setFlash({
                                            ok: false,
                                            text: err instanceof Error ? err.message : "Failed to send reply.",
                                          });
                                        }
                                      });
                                    }}
                                    className="mt-2.5 space-y-2 border-t border-line/30 pt-2.5"
                                  >
                                    <input type="hidden" name="replyToId" value={c.id} />
                                    <input type="hidden" name="toTeamDjId" value={c.fromTeamDjId} />
                                    {c.problemId && <input type="hidden" name="problemId" value={c.problemId} />}
                                    <div className="flex flex-wrap gap-1.5">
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
                                      placeholder="Write judge answer…"
                                      className="w-full border-2 border-line bg-surface p-2 font-term text-sm"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <label className="flex items-center gap-2 font-term text-xs cursor-pointer">
                                        <input type="checkbox" name="broadcast" value="1" />
                                        <span>Broadcast to ALL teams</span>
                                      </label>
                                      <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                                        SEND REPLY
                                      </button>
                                    </div>
                                  </form>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
