"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { IcpcAnnouncement } from "@/db/schema";
import { summarizeTeamAttendance, type AttendanceTeamInput } from "@/lib/icpc-admin-attendance";
import { formatHubCountdown } from "@/lib/icpc-hub-alerts";
import type { StudioTab } from "@/lib/icpc-studio-flow";
import { ContestAnalyticsPanel } from "../_components/ContestAnalyticsPanel";
import type { AdminLiveTelemetry } from "./AdminLiveBar";

function ControlRoomClock({
  status,
  startsAtIso,
  endsAtIso,
  serverNowMs,
  onBoundaryCrossed,
}: {
  status: string;
  startsAtIso: string;
  endsAtIso: string;
  serverNowMs: number;
  onBoundaryCrossed: () => void;
}) {
  const [tick, setTick] = useState<{ baseMs: number; elapsedMs: number }>({
    baseMs: serverNowMs,
    elapsedMs: 0,
  });
  const onBoundaryRef = useRef(onBoundaryCrossed);
  const refreshedKeyRef = useRef<string | null>(null);
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);

  useEffect(() => {
    onBoundaryRef.current = onBoundaryCrossed;
  }, [onBoundaryCrossed]);

  useEffect(() => {
    if (status !== "scheduled" && status !== "running") return;
    const mountedAt = Date.now();
    const boundaryKey = `${status}:${startsAtIso}:${endsAtIso}`;
    const id = setInterval(() => {
      const elapsed = Date.now() - mountedAt;
      setTick({ baseMs: serverNowMs, elapsedMs: elapsed });
      const now = serverNowMs + elapsed;
      if (
        refreshedKeyRef.current !== boundaryKey &&
        ((status === "scheduled" && Number.isFinite(startMs) && now >= startMs) ||
          (status === "running" && Number.isFinite(endMs) && now >= endMs))
      ) {
        refreshedKeyRef.current = boundaryKey;
        onBoundaryRef.current();
      }
    }, 1_000);
    return () => clearInterval(id);
  }, [status, serverNowMs, startsAtIso, endsAtIso, startMs, endMs]);

  const nowMs = tick.baseMs === serverNowMs ? serverNowMs + tick.elapsedMs : serverNowMs;
  const label =
    status === "scheduled"
      ? "STARTS IN"
      : status === "running"
        ? "TIME LEFT"
        : status === "ended"
          ? "FINISHED"
          : status.toUpperCase();
  const value =
    status === "scheduled" && Number.isFinite(startMs)
      ? formatHubCountdown(Math.max(0, startMs - nowMs))
      : status === "running" && Number.isFinite(endMs)
        ? formatHubCountdown(Math.max(0, endMs - nowMs))
        : "00:00:00";

  return (
    <div className="border-2 border-line bg-surface px-4 py-2.5 text-right shadow-pixel-sm">
      <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-ink/65">{label}</p>
      <p className="font-mono text-2xl font-black tracking-wider text-title tabular-nums">{value}</p>
    </div>
  );
}

export function LiveOpsTelemetrySection({
  contest,
  teams,
  initialBalloonSummary,
  initialDomjudge,
  liveTelemetry,
  onOpenAuditLog,
}: {
  contest: {
    slug: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    domjudgeContestId?: string | null;
  };
  teams: AttendanceTeamInput[];
  initialBalloonSummary: { unclaimed: number; claimed: number; delivered: number };
  initialDomjudge: {
    ok: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
  };
  liveTelemetry: AdminLiveTelemetry | null;
  onOpenAuditLog: () => void;
}) {
  const [showMissingTeams, setShowMissingTeams] = useState(contest.status === "scheduled");
  const [missingLabFilter, setMissingLabFilter] = useState<string>("ALL");

  const liveSeenSet = useMemo(
    () => (liveTelemetry?.seenTeamIds ? new Set(liveTelemetry.seenTeamIds) : null),
    [liveTelemetry],
  );
  const attendance = useMemo(
    () => summarizeTeamAttendance(teams, liveSeenSet),
    [teams, liveSeenSet],
  );
  const visibleMissingTeams = useMemo(
    () =>
      missingLabFilter === "ALL"
        ? attendance.missingTeams
        : attendance.missingTeams.filter((t) => (t.lab ?? "Unassigned") === missingLabFilter),
    [attendance.missingTeams, missingLabFilter],
  );

  const encodedSlug = encodeURIComponent(contest.slug);
  const unansweredClars = liveTelemetry?.unansweredClars ?? 0;
  const unclaimedClars = liveTelemetry?.unclaimedClars ?? 0;
  const unclaimedBalloons = liveTelemetry?.balloonSummary.unclaimed ?? initialBalloonSummary.unclaimed;
  const claimedBalloons = liveTelemetry?.balloonSummary.claimed ?? initialBalloonSummary.claimed;
  const pendingPrints = liveTelemetry?.pendingPrintJobs ?? 0;
  const lockoutAlerts = liveTelemetry?.lockoutAttemptsRecent ?? 0;
  const activeHosts = liveTelemetry?.domjudge.activeJudgehosts ?? initialDomjudge.activeJudgehosts;
  const totalHosts = liveTelemetry?.domjudge.totalJudgehosts ?? initialDomjudge.totalJudgehosts;
  const pendingSubs = liveTelemetry?.domjudge.pendingSubmissions ?? initialDomjudge.pendingSubmissions;
  const teamsOnline = liveTelemetry?.teamsOnlineCount ?? null;
  const isLiveOrScheduled = contest.status === "running" || contest.status === "scheduled";
  const hostsCritical = isLiveOrScheduled && Boolean(contest.domjudgeContestId) && activeHosts === 0;

  return (
    <div className="space-y-5">
      {/* Live Queue KPI Cards */}
      <section aria-label="Live operational queues" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          href={`/icpc/${encodedSlug}/judge`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            unclaimedClars > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>⚖️ Judge Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {unansweredClars}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">
              open clar{unansweredClars === 1 ? "" : "s"}
            </span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {unclaimedClars > 0 ? (
              <strong className="text-amber-800 dark:text-amber-300">{unclaimedClars} unclaimed</strong>
            ) : (
              "All questions handled"
            )}
            {" · "}
            {pendingSubs} judging
          </p>
        </Link>

        <Link
          href={`/icpc/${encodedSlug}/balloons`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            unclaimedBalloons > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🎈 Balloon Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {unclaimedBalloons}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">waiting</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {claimedBalloons} in hand · {liveTelemetry?.balloonSummary.delivered ?? initialBalloonSummary.delivered}{" "}
            delivered
          </p>
        </Link>

        <Link
          href={`/icpc/${encodedSlug}/print-queue`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            pendingPrints > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🖨️ Print Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {pendingPrints}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">pending</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {pendingPrints > 0 ? "Lab printouts awaiting delivery" : "No print jobs waiting"}
          </p>
        </Link>

        <button
          type="button"
          onClick={onOpenAuditLog}
          className={`block w-full text-left border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            lockoutAlerts > 0 || hostsCritical ? "border-signal" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🛡 Hosts &amp; Lockouts</span>
            <span className="text-acm-dark">Audit →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {activeHosts}/{totalHosts}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">hosts</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {lockoutAlerts > 0 ? (
              <strong className="text-signal">
                {lockoutAlerts} lockout alert{lockoutAlerts === 1 ? "" : "s"} (30m)
              </strong>
            ) : (
              "0 lockout attempts (30m)"
            )}
          </p>
        </button>
      </section>

      {/* Pre-Start & Live Team Attendance Summary */}
      {attendance.total > 0 && (
        <section
          aria-label="Team attendance summary"
          className="border-2 border-line bg-panel p-5 shadow-pixel-sm space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
                👥 Team Attendance &amp; Lab Sign-In
              </h2>
              <p className="font-term text-base text-ink/85">
                <strong>
                  {attendance.signedInCount} / {attendance.total}
                </strong>{" "}
                teams signed in ({attendance.pctSignedIn}%)
                {" · "}
                <span
                  className={
                    attendance.missingCount > 0
                      ? "font-bold text-amber-800 dark:text-amber-300"
                      : "font-bold text-emerald-700 dark:text-emerald-300"
                  }
                >
                  {attendance.missingCount} not seen yet
                </span>
                {teamsOnline !== null && (
                  <span className="text-ink/70"> · {teamsOnline} active right now</span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {attendance.missingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMissingTeams((v) => !v)}
                  className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
                >
                  {showMissingTeams ? "Hide Missing Teams ▲" : `Show Missing (${attendance.missingCount}) ▼`}
                </button>
              )}
              <Link
                href={`/icpc/${encodedSlug}/seat-map`}
                className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
              >
                🗺 Seat Map →
              </Link>
            </div>
          </div>

          {/* Attendance Progress Bar */}
          <div className="h-2.5 w-full overflow-hidden border border-line/50 bg-surface">
            <div
              className="h-full bg-acm transition-all duration-300"
              style={{ width: `${attendance.pctSignedIn}%` }}
            />
          </div>

          {/* Lab-by-lab attendance pills */}
          {attendance.byLab.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attendance.byLab.map((row) => {
                const allHere = row.missing === 0;
                return (
                  <button
                    key={row.lab}
                    type="button"
                    onClick={() => {
                      if (row.missing > 0) {
                        setMissingLabFilter((prev) => (prev === row.lab ? "ALL" : row.lab));
                        setShowMissingTeams(true);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold ${
                      allHere
                        ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                        : missingLabFilter === row.lab && showMissingTeams
                          ? "border-line bg-acm text-white"
                          : "border-amber-500/70 bg-amber-500/10 text-ink hover:border-line"
                    }`}
                  >
                    <span>{row.lab}:</span>
                    <span>
                      {row.signedIn}/{row.total} {allHere ? "✓" : `(${row.missing} missing)`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Collapsible Missing Teams List */}
          {showMissingTeams && attendance.missingCount > 0 && (
            <div className="border-t border-line/25 pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink/70">
                <span>
                  Not seen yet ({visibleMissingTeams.length}
                  {missingLabFilter !== "ALL" ? ` in ${missingLabFilter}` : ""}) — sorted by Lab &amp; Seat:
                </span>
                {missingLabFilter !== "ALL" && (
                  <button
                    type="button"
                    onClick={() => setMissingLabFilter("ALL")}
                    className="font-bold text-acm-dark underline"
                  >
                    Show all labs
                  </button>
                )}
              </div>
              <div className="grid max-h-60 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {visibleMissingTeams.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 border border-line/35 bg-surface px-3 py-2 font-mono text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-title">{t.name}</p>
                      <p className="text-[11px] text-ink/65">
                        {t.lab ?? "Unassigned"} · {t.seat ?? "No seat"}
                      </p>
                    </div>
                    <Link
                      href={`/icpc/${encodedSlug}/print?team=${encodeURIComponent(t.id)}`}
                      target="_blank"
                      className="shrink-0 border border-line/40 bg-panel px-2 py-0.5 text-[10px] font-bold text-ink hover:border-acm"
                    >
                      Print ↗
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Collapsible Live Contest Analytics (zero polling until expanded) */}
      <ContestAnalyticsPanel
        slug={contest.slug}
        contestStatus={contest.status}
        defaultExpanded={false}
      />
    </div>
  );
}

export function AdminControlRoom({
  contest,
  teams,
  serverNowMs,
  initialBalloonSummary,
  initialDomjudge,
  liveTelemetry,
  pending,
  onSetFrozen,
  onExtendMinutes,
  onDelayStartMinutes,
  onPinAnnouncement,
  onRemoveAnnouncement,
  onOpenWalkIn,
  onOpenAuditLog,
  onOpenSetupTab,
  onBoundaryCrossed,
}: {
  contest: {
    slug: string;
    title: string;
    shortCode: string;
    status: "draft" | "scheduled" | "running" | "ended" | "archived";
    isFrozen: boolean;
    isEffectivelyFrozen?: boolean;
    domjudgeContestId?: string | null;
    startsAtIso: string;
    endsAtIso: string;
    startsAtLabel: string;
    endsAtLabel: string;
    announcements: IcpcAnnouncement[];
    projectorKey: string | null;
  };
  teams: AttendanceTeamInput[];
  serverNowMs: number;
  initialBalloonSummary: { unclaimed: number; claimed: number; delivered: number };
  initialDomjudge: {
    ok: boolean;
    activeJudgehosts: number;
    totalJudgehosts: number;
    pendingSubmissions: number;
  };
  liveTelemetry: AdminLiveTelemetry | null;
  pending: boolean;
  onSetFrozen: (nextFrozen: boolean) => void;
  onExtendMinutes: (minutes: number) => void;
  onDelayStartMinutes: (minutes: number) => void;
  onPinAnnouncement: (
    text: string,
    severity: "info" | "warning" | "urgent",
    onSuccess: () => void,
  ) => void;
  onRemoveAnnouncement: (id: string) => void;
  onOpenWalkIn: () => void;
  onOpenAuditLog: () => void;
  onOpenSetupTab: (tab: StudioTab) => void;
  onBoundaryCrossed: () => void;
}) {
  const [showMissingTeams, setShowMissingTeams] = useState(contest.status === "scheduled");
  const [missingLabFilter, setMissingLabFilter] = useState<string>("ALL");
  const [announcementText, setAnnouncementText] = useState("");
  const [announcementSeverity, setAnnouncementSeverity] = useState<"info" | "warning" | "urgent">("info");
  const [confirmUnfreeze, setConfirmUnfreeze] = useState(false);

  const liveSeenSet = useMemo(
    () => (liveTelemetry?.seenTeamIds ? new Set(liveTelemetry.seenTeamIds) : null),
    [liveTelemetry],
  );
  const attendance = useMemo(
    () => summarizeTeamAttendance(teams, liveSeenSet),
    [teams, liveSeenSet],
  );

  const visibleMissingTeams = useMemo(
    () =>
      missingLabFilter === "ALL"
        ? attendance.missingTeams
        : attendance.missingTeams.filter((t) => (t.lab ?? "Unassigned") === missingLabFilter),
    [attendance.missingTeams, missingLabFilter],
  );

  const encodedSlug = encodeURIComponent(contest.slug);
  const unansweredClars = liveTelemetry?.unansweredClars ?? 0;
  const unclaimedClars = liveTelemetry?.unclaimedClars ?? 0;
  const unclaimedBalloons = liveTelemetry?.balloonSummary.unclaimed ?? initialBalloonSummary.unclaimed;
  const claimedBalloons = liveTelemetry?.balloonSummary.claimed ?? initialBalloonSummary.claimed;
  const pendingPrints = liveTelemetry?.pendingPrintJobs ?? 0;
  const lockoutAlerts = liveTelemetry?.lockoutAttemptsRecent ?? 0;
  const activeHosts = liveTelemetry?.domjudge.activeJudgehosts ?? initialDomjudge.activeJudgehosts;
  const totalHosts = liveTelemetry?.domjudge.totalJudgehosts ?? initialDomjudge.totalJudgehosts;
  const pendingSubs = liveTelemetry?.domjudge.pendingSubmissions ?? initialDomjudge.pendingSubmissions;
  const teamsOnline = liveTelemetry?.teamsOnlineCount ?? null;
  const isFrozenNow = Boolean(contest.isFrozen || contest.isEffectivelyFrozen);
  const isLiveOrScheduled = contest.status === "running" || contest.status === "scheduled";
  const canToggleFreeze = contest.status === "running" || contest.status === "ended";
  const canWalkIn = contest.status === "scheduled" || contest.status === "running";
  const canAnnounce = contest.status !== "archived";
  const hostsCritical = isLiveOrScheduled && Boolean(contest.domjudgeContestId) && activeHosts === 0;

  const projectorHref = contest.projectorKey
    ? `/icpc/${encodedSlug}/scoreboard?key=${encodeURIComponent(contest.projectorKey)}`
    : `/icpc/${encodedSlug}/scoreboard`;

  return (
    <div className="space-y-5">
      {/* 1. Calm Live Clock & Quick Actions Hero */}
      <section className="border-2 border-line bg-panel p-5 shadow-pixel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-acm-dark">
                🎛 LIVE CONTROL ROOM
              </span>
              <span
                className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                  contest.status === "running"
                    ? "border-emerald-600/80 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                    : contest.status === "scheduled"
                      ? "border-sky-500/70 bg-sky-500/15 text-sky-950 dark:text-sky-100"
                      : "border-line/50 bg-surface text-ink/80"
                }`}
              >
                ● {contest.status}
              </span>
              {isFrozenNow && (
                <span className="border border-sky-500/70 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-bold uppercase text-sky-950 dark:text-sky-100">
                  ❄ FROZEN
                </span>
              )}
            </div>
            <p className="font-term text-base text-ink/75">
              {contest.startsAtLabel} → {contest.endsAtLabel} · Lab Login:{" "}
              <code className="border border-line/30 bg-surface px-1.5 py-0.5 font-mono text-xs text-title">
                /c/{contest.shortCode}
              </code>
            </p>
          </div>

          <ControlRoomClock
            status={contest.status}
            startsAtIso={contest.startsAtIso}
            endsAtIso={contest.endsAtIso}
            serverNowMs={serverNowMs}
            onBoundaryCrossed={onBoundaryCrossed}
          />
        </div>

        {/* Non-live status banner when viewing Control Room on draft/ended/archived */}
        {!isLiveOrScheduled && (
          <div className="flex flex-wrap items-center justify-between gap-2 border border-line/40 bg-surface px-3.5 py-2.5 font-mono text-xs text-ink/85">
            <span>
              {contest.status === "draft"
                ? "Contest is still in Draft. Finish problems & teams in Setup Studio before launching."
                : contest.status === "ended"
                  ? "Contest has ended. Use Resolver & Wrap-Up to reveal frozen standings and certificates."
                  : "Contest is archived (read-only)."}
            </span>
            <button
              type="button"
              onClick={() => onOpenSetupTab(contest.status === "draft" ? "overview" : "ceremony")}
              className="font-bold text-acm-dark underline"
            >
              {contest.status === "draft" ? "Open Pre-Flight →" : "Open Wrap-Up & Resolver →"}
            </button>
          </div>
        )}

        {/* Essential Live Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/25 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {canToggleFreeze && (
              isFrozenNow && confirmUnfreeze ? (
                <div className="inline-flex flex-wrap items-center gap-1.5 border-2 border-amber-500 bg-amber-500/15 px-2.5 py-1.5 font-mono text-xs">
                  <span className="font-bold text-title">Unfreeze standings for everyone?</span>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      setConfirmUnfreeze(false);
                      onSetFrozen(false);
                    }}
                    className="border border-amber-600 bg-amber-400 px-2 py-0.5 font-bold uppercase text-slate-950 disabled:opacity-50"
                  >
                    CONFIRM UNFREEZE
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmUnfreeze(false)}
                    className="underline text-ink/75"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    if (isFrozenNow) {
                      setConfirmUnfreeze(true);
                    } else {
                      onSetFrozen(true);
                    }
                  }}
                  className={`inline-flex items-center border-2 px-3.5 py-2 font-mono text-xs font-bold uppercase transition-colors disabled:opacity-50 ${
                    isFrozenNow
                      ? "border-sky-500 bg-sky-500/20 text-sky-950 dark:text-sky-100"
                      : "border-line/60 bg-surface text-ink hover:border-line"
                  }`}
                >
                  {isFrozenNow ? "☀ UNFREEZE BOARD" : "❄ FREEZE BOARD"}
                </button>
              )
            )}

            {contest.status === "scheduled" && (
              <button
                type="button"
                disabled={pending}
                onClick={() => onDelayStartMinutes(15)}
                className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-2 font-mono text-xs font-bold uppercase text-ink hover:border-line disabled:opacity-50"
                title="Delay contest start and end by 15 minutes"
              >
                ⏱ DELAY START +15m
              </button>
            )}

            {isLiveOrScheduled && (
              <button
                type="button"
                disabled={pending}
                onClick={() => onExtendMinutes(15)}
                className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-2 font-mono text-xs font-bold uppercase text-ink hover:border-line hover:bg-acm hover:text-white disabled:opacity-50"
                title="Extend contest end time by 15 minutes"
              >
                +15m EXTEND
              </button>
            )}

            {canWalkIn && (
              <button
                type="button"
                onClick={onOpenWalkIn}
                className="inline-flex items-center border-2 border-line bg-acm px-3.5 py-2 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:opacity-90"
              >
                + WALK-IN TEAM
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenSetupTab("overview")}
            className="font-mono text-xs font-bold text-acm-dark hover:underline"
          >
            Lifecycle &amp; Full Setup Studio →
          </button>
        </div>
      </section>

      {/* 2. Live Queue KPI Cards */}
      <section aria-label="Live operational queues" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href={`/icpc/${encodedSlug}/judge`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            unclaimedClars > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>⚖️ Judge Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {unansweredClars}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">open clar{unansweredClars === 1 ? "" : "s"}</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {unclaimedClars > 0 ? (
              <strong className="text-amber-800 dark:text-amber-300">{unclaimedClars} unclaimed</strong>
            ) : (
              "All questions handled"
            )}
            {" · "}
            {pendingSubs} judging
          </p>
        </Link>

        <Link
          href={`/icpc/${encodedSlug}/balloons`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            unclaimedBalloons > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🎈 Balloon Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {unclaimedBalloons}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">waiting</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {claimedBalloons} in hand · {liveTelemetry?.balloonSummary.delivered ?? initialBalloonSummary.delivered} delivered
          </p>
        </Link>

        <Link
          href={`/icpc/${encodedSlug}/print-queue`}
          className={`block border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            pendingPrints > 0 ? "border-amber-500" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🖨️ Print Queue</span>
            <span className="text-acm-dark">Open →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {pendingPrints}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">pending</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {pendingPrints > 0 ? "Lab printouts awaiting delivery" : "No print jobs waiting"}
          </p>
        </Link>

        <button
          type="button"
          onClick={onOpenAuditLog}
          className={`block w-full text-left border-2 bg-panel p-4 shadow-pixel-sm transition-transform hover:-translate-y-0.5 ${
            lockoutAlerts > 0 || hostsCritical ? "border-signal" : "border-line"
          }`}
        >
          <div className="flex items-center justify-between font-mono text-xs font-bold uppercase text-ink/70">
            <span>🛡 Hosts &amp; Lockouts</span>
            <span className="text-acm-dark">Audit →</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-title tabular-nums">
            {activeHosts}/{totalHosts}
            <span className="ml-1.5 text-xs font-semibold text-ink/65">hosts</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink/70">
            {lockoutAlerts > 0 ? (
              <strong className="text-signal">{lockoutAlerts} lockout alert{lockoutAlerts === 1 ? "" : "s"} (30m)</strong>
            ) : (
              "0 lockout attempts (30m)"
            )}
          </p>
        </button>
      </section>

      {/* 3. Pre-Start & Live Team Attendance Summary */}
      <section aria-label="Team attendance summary" className="border-2 border-line bg-panel p-5 shadow-pixel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              👥 Team Attendance &amp; Lab Sign-In
            </h2>
            <p className="font-term text-base text-ink/85">
              <strong>{attendance.signedInCount} / {attendance.total}</strong> teams signed in ({attendance.pctSignedIn}%)
              {" · "}
              <span className={attendance.missingCount > 0 ? "font-bold text-amber-800 dark:text-amber-300" : "font-bold text-emerald-700 dark:text-emerald-300"}>
                {attendance.missingCount} not seen yet
              </span>
              {teamsOnline !== null && (
                <span className="text-ink/70"> · {teamsOnline} active right now</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {attendance.missingCount > 0 && (
              <button
                type="button"
                onClick={() => setShowMissingTeams((v) => !v)}
                className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
              >
                {showMissingTeams ? "Hide Missing Teams ▲" : `Show Missing (${attendance.missingCount}) ▼`}
              </button>
            )}
            <Link
              href={`/icpc/${encodedSlug}/seat-map`}
              className="inline-flex items-center border-2 border-line/60 bg-surface px-3 py-1.5 font-mono text-xs font-bold uppercase text-ink hover:border-line"
            >
              🗺 Seat Map →
            </Link>
          </div>
        </div>

        {/* Attendance Progress Bar */}
        <div className="h-3 w-full overflow-hidden border border-line/50 bg-surface">
          <div
            className="h-full bg-acm transition-all duration-300"
            style={{ width: `${attendance.pctSignedIn}%` }}
          />
        </div>

        {/* Lab-by-lab attendance pills */}
        {attendance.byLab.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attendance.byLab.map((row) => {
              const allHere = row.missing === 0;
              return (
                <button
                  key={row.lab}
                  type="button"
                  onClick={() => {
                    if (row.missing > 0) {
                      setMissingLabFilter((prev) => (prev === row.lab ? "ALL" : row.lab));
                      setShowMissingTeams(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold ${
                    allHere
                      ? "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                      : missingLabFilter === row.lab && showMissingTeams
                        ? "border-line bg-acm text-white"
                        : "border-amber-500/70 bg-amber-500/10 text-ink hover:border-line"
                  }`}
                >
                  <span>{row.lab}:</span>
                  <span>
                    {row.signedIn}/{row.total} {allHere ? "✓" : `(${row.missing} missing)`}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Collapsible Missing Teams List */}
        {showMissingTeams && attendance.missingCount > 0 && (
          <div className="border-t border-line/25 pt-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink/70">
              <span>
                Not seen yet ({visibleMissingTeams.length}
                {missingLabFilter !== "ALL" ? ` in ${missingLabFilter}` : ""}) — sorted by Lab &amp; Seat:
              </span>
              {missingLabFilter !== "ALL" && (
                <button
                  type="button"
                  onClick={() => setMissingLabFilter("ALL")}
                  className="font-bold text-acm-dark underline"
                >
                  Show all labs
                </button>
              )}
            </div>
            <div className="grid max-h-60 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {visibleMissingTeams.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 border border-line/35 bg-surface px-3 py-2 font-mono text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-title">{t.name}</p>
                    <p className="text-[11px] text-ink/65">
                      {t.lab ?? "Unassigned"} · {t.seat ?? "No seat"}
                    </p>
                  </div>
                  <Link
                    href={`/icpc/${encodedSlug}/print?team=${encodeURIComponent(t.id)}`}
                    target="_blank"
                    className="shrink-0 border border-line/40 bg-panel px-2 py-0.5 text-[10px] font-bold text-ink hover:border-acm"
                  >
                    Print Sheet ↗
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 4. Collapsible Live Contest Analytics (zero polling until expanded) */}
      <ContestAnalyticsPanel
        slug={contest.slug}
        contestStatus={contest.status}
        defaultExpanded={false}
      />

      {/* 5. Pinned Announcements + Quick Ops Launchpad */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="lg:col-span-7 border-2 border-line bg-panel p-5 shadow-pixel space-y-3">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
            📢 Pinned Contest Announcements ({contest.announcements.length})
          </h2>
          {canAnnounce && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = announcementText.trim();
                if (pending || clean.length < 3) return;
                onPinAnnouncement(clean, announcementSeverity, () => setAnnouncementText(""));
              }}
              className="space-y-2"
            >
              <textarea
                rows={2}
                value={announcementText}
                onChange={(e) => setAnnouncementText(e.target.value)}
                maxLength={500}
                placeholder="Broadcast a pinned banner to every contestant's Contest Hub & PXL IDE…"
                className="w-full border-2 border-line/50 bg-surface px-3 py-2 font-term text-base text-ink focus:border-acm focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-xs">
                  {(["info", "warning", "urgent"] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setAnnouncementSeverity(sev)}
                      className={`border px-2.5 py-1 font-bold uppercase ${
                        announcementSeverity === sev
                          ? sev === "urgent"
                            ? "border-signal bg-signal text-white"
                            : sev === "warning"
                              ? "border-amber-600 bg-amber-400 text-slate-950"
                              : "border-line bg-acm text-white"
                          : "border-line/40 bg-surface text-ink/75"
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={pending || announcementText.trim().length < 3}
                  className="inline-flex items-center border-2 border-line bg-acm px-3.5 py-1.5 font-mono text-xs font-bold uppercase text-white shadow-[2px_2px_0_0_var(--color-shadow)] disabled:opacity-45"
                >
                  PIN ANNOUNCEMENT
                </button>
              </div>
            </form>
          )}

          {contest.announcements.length > 0 ? (
            <ul className="space-y-2 border-t border-line/20 pt-3">
              {contest.announcements.map((a) => (
                <li
                  key={a.id}
                  className="flex items-start justify-between gap-2 border border-line/35 bg-surface px-3 py-2 text-sm"
                >
                  <div className="min-w-0 space-y-0.5">
                    <span
                      className={`inline-block border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        a.severity === "urgent"
                          ? "border-signal bg-signal/15 text-signal"
                          : a.severity === "warning"
                            ? "border-amber-500/80 bg-amber-500/15 text-amber-900 dark:text-amber-200"
                            : "border-acm/60 bg-acm/10 text-acm-dark"
                      }`}
                    >
                      {a.severity}
                    </span>
                    <p className="font-term text-base text-ink break-words">{a.text}</p>
                  </div>
                  {canAnnounce && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onRemoveAnnouncement(a.id)}
                      className="shrink-0 font-mono text-xs font-bold text-ink/60 underline hover:text-signal"
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            !canAnnounce && (
              <p className="font-term text-sm text-ink/70">No announcements were pinned for this contest.</p>
            )
          )}
        </section>

        <section className="lg:col-span-5 border-2 border-line bg-panel p-5 shadow-pixel space-y-3">
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
            🚀 Quick Ops Links
          </h2>
          <div className="grid grid-cols-2 gap-2 font-mono text-xs font-bold">
            <Link
              href={`/icpc/${encodedSlug}/judge`}
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              ⚖️ Judge Console →
            </Link>
            <Link
              href={`/icpc/${encodedSlug}/balloons`}
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              🎈 Balloon Queue →
            </Link>
            <Link
              href={`/icpc/${encodedSlug}/print-queue`}
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              🖨️ Print Queue →
            </Link>
            <Link
              href={`/icpc/${encodedSlug}/seat-map`}
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              🗺 Seat Map →
            </Link>
            <Link
              href={projectorHref}
              target="_blank"
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              📺 Projector ↗
            </Link>
            <Link
              href={`/icpc/${encodedSlug}/print`}
              target="_blank"
              className="border-2 border-line/50 bg-surface px-3 py-2.5 text-ink hover:border-acm hover:text-acm-dark"
            >
              📄 Desk Packets ↗
            </Link>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-line/20 pt-3 font-mono text-[11px]">
            <button type="button" onClick={() => onOpenSetupTab("problems")} className="underline text-ink/75 hover:text-ink">
              Problems
            </button>
            <span>·</span>
            <button type="button" onClick={() => onOpenSetupTab("teams")} className="underline text-ink/75 hover:text-ink">
              Teams &amp; Seats
            </button>
            <span>·</span>
            <button type="button" onClick={() => onOpenSetupTab("roles")} className="underline text-ink/75 hover:text-ink">
              Roles &amp; Alerts
            </button>
            <span>·</span>
            <button type="button" onClick={() => onOpenSetupTab("ceremony")} className="underline text-ink/75 hover:text-ink">
              Resolver &amp; Wrap-Up
            </button>
            <span>·</span>
            <button type="button" onClick={() => onOpenSetupTab("settings")} className="underline text-ink/75 hover:text-ink">
              Settings
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
