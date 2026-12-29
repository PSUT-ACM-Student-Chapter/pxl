"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { summarizeTeamAttendance, type AttendanceTeamInput } from "@/lib/icpc-admin-attendance";
import { ContestAnalyticsPanel } from "../_components/ContestAnalyticsPanel";
import type { AdminLiveTelemetry } from "./AdminLiveBar";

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
    judgeBackend?: "native" | "domjudge" | "shadow";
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
  const hostsCritical =
    contest.judgeBackend !== "native" &&
    isLiveOrScheduled &&
    Boolean(contest.domjudgeContestId) &&
    activeHosts === 0;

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
                  aria-expanded={showMissingTeams}
                  aria-controls="studio-missing-teams-list"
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
                if (allHere) {
                  return (
                    <span
                      key={row.lab}
                      className="inline-flex items-center gap-1.5 border border-emerald-600/60 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-900 dark:text-emerald-200"
                    >
                      <span>{row.lab}:</span>
                      <span>
                        {row.signedIn}/{row.total} ✓
                      </span>
                    </span>
                  );
                }
                const pressed = missingLabFilter === row.lab && showMissingTeams;
                return (
                  <button
                    key={row.lab}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => {
                      setMissingLabFilter((prev) => (prev === row.lab ? "ALL" : row.lab));
                      setShowMissingTeams(true);
                    }}
                    className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs font-bold ${
                      pressed
                        ? "border-line bg-acm text-white"
                        : "border-amber-500/70 bg-amber-500/10 text-ink hover:border-line"
                    }`}
                  >
                    <span>{row.lab}:</span>
                    <span>
                      {row.signedIn}/{row.total} ({row.missing} missing)
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Collapsible Missing Teams List */}
          {showMissingTeams && attendance.missingCount > 0 && (
            <div id="studio-missing-teams-list" className="border-t border-line/25 pt-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-ink/75">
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
                      <p className="text-[11px] text-ink/70">
                        {t.lab ?? "Unassigned"} · {t.seat ?? "No seat"}
                      </p>
                    </div>
                    <Link
                      href={`/icpc/${encodedSlug}/print?team=${encodeURIComponent(t.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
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
