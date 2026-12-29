"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { IcpcBalloonRules } from "@/db/schema";
import type { IcpcCeremonyConfig } from "@/lib/icpc-ceremony";
import type { IcpcCodeArchivePolicy } from "@/lib/icpc-code-policy";
import type { IcpcExportFormat, IcpcExportPolicy } from "@/lib/icpc-export-formats";
import type { IcpcStandingsPolicy } from "@/lib/icpc-standings-policy";
import type { IcpcUpsolvingPolicy } from "@/lib/icpc-upsolving";
import {
  updateIcpcCodeArchivePolicyAction,
  updateIcpcContestSettingsAction,
  updateIcpcExportPolicyAction,
  updateIcpcStandingsPolicyAction,
  updateIcpcUpsolvingPolicyAction,
} from "../../../actions";
import { CeremonyAwardsPanel } from "../CeremonyAwardsPanel";
import type { StudioActionResult, StudioContest, StudioFlash, StudioProblem, StudioTeam } from "../_types";

export type CeremonyTabProps = {
  contest: StudioContest;
  problems: StudioProblem[];
  teams: StudioTeam[];
  ceremonyConfig: IcpcCeremonyConfig;
  initialExportPolicy: IcpcExportPolicy;
  standingsPolicy: IcpcStandingsPolicy;
  upsolvingPolicy: IcpcUpsolvingPolicy;
  codeArchivePolicy: IcpcCodeArchivePolicy;
  codeArchiveStats: {
    teamsWithFiles: number;
    totalWorkspaceFiles: number;
    archivedSubmissions: number;
  };
  ceremonyLoading?: boolean;
  ceremonyLoaded?: boolean;
  ceremonyError?: string | null;
  onRetryCeremony?: () => void;
  pending: boolean;
  onRunAction: (fn: () => Promise<StudioActionResult>) => void;
  onNotify: (res: StudioActionResult) => void;
  onSetFlash: (flash: StudioFlash | null) => void;
  onRefresh: () => void;
};

export function CeremonyTab({
  contest,
  problems,
  teams,
  ceremonyConfig,
  initialExportPolicy,
  standingsPolicy,
  upsolvingPolicy,
  codeArchivePolicy,
  codeArchiveStats,
  ceremonyLoading = false,
  ceremonyLoaded = true,
  ceremonyError = null,
  onRetryCeremony,
  pending,
  onRunAction,
  onNotify,
  onSetFlash,
  onRefresh,
}: CeremonyTabProps) {
  const [rules, setRules] = useState<IcpcBalloonRules>(contest.balloonRules);
  useEffect(() => {
    const t = setTimeout(() => setRules(contest.balloonRules), 0);
    return () => clearTimeout(t);
  }, [contest.balloonRules]);
  const [exportFormat, setExportFormat] = useState<IcpcExportFormat>("ghost");
  const [expIncludeUnofficial, setExpIncludeUnofficial] = useState(
    initialExportPolicy.defaultIncludeUnofficial,
  );
  const [expIncludeGuests, setExpIncludeGuests] = useState(initialExportPolicy.defaultIncludeGuests);
  const [expIncludeDisqualified, setExpIncludeDisqualified] = useState(
    initialExportPolicy.defaultIncludeDisqualified,
  );
  const [exportPermOpen, setExportPermOpen] = useState(false);
  const [expAllowJudges, setExpAllowJudges] = useState(initialExportPolicy.allowJudges);
  const [expAllowRunners, setExpAllowRunners] = useState(initialExportPolicy.allowBalloonRunners);
  const [expAllowParticipants, setExpAllowParticipants] = useState(
    initialExportPolicy.allowParticipantsAfterEnd,
  );
  const [expAllowPublic, setExpAllowPublic] = useState(initialExportPolicy.allowPublicAfterEnd);
  const [expGrantedEmails, setExpGrantedEmails] = useState(
    initialExportPolicy.grantedUserEmails.join(", "),
  );
  const [expDefUnofficial, setExpDefUnofficial] = useState(
    initialExportPolicy.defaultIncludeUnofficial,
  );
  const [expDefGuests, setExpDefGuests] = useState(initialExportPolicy.defaultIncludeGuests);
  const [expDefDq, setExpDefDq] = useState(initialExportPolicy.defaultIncludeDisqualified);

  const officialCount = teams.filter((t) => t.category === "official").length;
  const unofficialCount = teams.filter((t) => t.category === "unofficial").length;
  const guestCount = teams.filter((t) => t.category === "guest").length;

  return (
    <div className="space-y-6">
      {contest.contestModeSession && (
        <section className="flex flex-wrap items-center justify-between gap-4 border-2 border-line bg-panel p-5 shadow-hard">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-pixel text-xs text-title uppercase">
                📊 CONTEST MODE INTEGRITY &amp; AUDIT REPORT
              </h2>
              <span
                className={`border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  contest.contestModeSession.status === "active"
                    ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-800 dark:text-emerald-200"
                    : "border-line/40 bg-surface text-ink/75"
                }`}
              >
                {contest.contestModeSession.status}
              </span>
              {contest.contestModeSession.strictMode && (
                <span className="border border-acm/60 bg-acm/15 px-2 py-0.5 font-mono text-[10px] font-bold text-acm">
                  STRICT IDE
                </span>
              )}
            </div>
            <p className="font-term text-base text-ink/80">
              Review proctored IDE telemetry, paste/tab-switch flags, code similarity, and participant timelines
              (Session code <strong className="font-mono">{contest.contestModeSession.joinCode}</strong>).
            </p>
          </div>
          <Link
            href={`/contest-mode/${contest.contestModeSession.id}`}
            className="btn btn-primary text-xs shrink-0"
          >
            OPEN CONTEST MODE REPORT ↗
          </Link>
        </section>
      )}

      <CeremonyAwardsPanel
        slug={contest.slug}
        initialConfig={ceremonyConfig}
        problems={problems.map((p) => ({
          id: p.id,
          letter: p.letter,
          title: p.title,
          balloonColor: p.balloonColor,
        }))}
        teams={teams
          .filter((t) => !t.isDisqualified)
          .map((t) => ({
            id: t.id,
            name: t.name,
            affiliation: t.affiliation,
          }))}
        onNotify={(res) => {
          onNotify(res);
          if (res.ok) onRefresh();
        }}
      />

      {/* Balloon Delivery Rules */}
      <section id="studio-balloon-rules" className="scroll-mt-24 border-2 border-line bg-panel p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-pixel text-sm text-title">BALLOON DELIVERY RULES</h2>
            <p className="font-term text-base text-ink/70">
              Configure automatic balloon counts &amp; runner badges for regular solves, First-to-Solve, and First Blood.
            </p>
          </div>
          <Link href={`/icpc/${contest.slug}/balloons`} className="btn btn-ghost text-xs">
            🎈 OPEN BALLOON RUNNER →
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block space-y-1">
            <span className="block font-term text-sm text-ink/75">Regular AC Balloons</span>
            <input
              type="number"
              min={1}
              max={10}
              value={rules.regularCount || ""}
              onChange={(e) => {
                const raw = e.target.value;
                setRules({
                  ...rules,
                  regularCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                });
              }}
              onBlur={() => setRules((r) => ({ ...r, regularCount: Math.max(1, Math.min(10, r.regularCount || 1)) }))}
              className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="block font-term text-sm text-ink/75">First-to-Solve Balloons</span>
            <input
              type="number"
              min={1}
              max={10}
              value={rules.firstProblemSolveCount || ""}
              onChange={(e) => {
                const raw = e.target.value;
                setRules({
                  ...rules,
                  firstProblemSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                });
              }}
              onBlur={() =>
                setRules((r) => ({
                  ...r,
                  firstProblemSolveCount: Math.max(1, Math.min(10, r.firstProblemSolveCount || 2)),
                }))
              }
              className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="block font-term text-sm text-ink/75">First Blood Balloons</span>
            <input
              type="number"
              min={1}
              max={10}
              value={rules.firstEverSolveCount || ""}
              onChange={(e) => {
                const raw = e.target.value;
                setRules({
                  ...rules,
                  firstEverSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
                });
              }}
              onBlur={() =>
                setRules((r) => ({
                  ...r,
                  firstEverSolveCount: Math.max(1, Math.min(10, r.firstEverSolveCount || 3)),
                }))
              }
              className="w-full border-2 border-line bg-surface px-3 py-2 font-mono text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="block font-term text-sm text-ink/75">First-to-Solve Badge</span>
            <input
              value={rules.firstProblemBadge ?? ""}
              onChange={(e) => setRules({ ...rules, firstProblemBadge: e.target.value })}
              placeholder="First to Solve"
              className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
            />
          </label>

          <label className="block space-y-1 sm:col-span-2">
            <span className="block font-term text-sm text-ink/75">First Blood Badge</span>
            <input
              value={rules.firstEverBadge ?? ""}
              onChange={(e) => setRules({ ...rules, firstEverBadge: e.target.value })}
              placeholder="First Blood"
              className="w-full border-2 border-line bg-surface px-3 py-2 font-term text-base"
            />
          </label>
        </div>

        <button
          type="button"
          disabled={pending}
          onClick={() => {
            const normalizedRules: IcpcBalloonRules = {
              ...rules,
              regularCount: Math.max(1, Math.min(10, rules.regularCount || 1)),
              firstProblemSolveCount: Math.max(1, Math.min(10, rules.firstProblemSolveCount || 2)),
              firstEverSolveCount: Math.max(1, Math.min(10, rules.firstEverSolveCount || 3)),
            };
            setRules(normalizedRules);
            onRunAction(() => updateIcpcContestSettingsAction(contest.slug, { balloonRules: normalizedRules }));
          }}
          className="btn btn-primary text-xs"
        >
          SAVE BALLOON RULES
        </button>
      </section>

      {/* Post-Contest Exports & Upsolving */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="border-2 border-line bg-panel p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-pixel text-sm text-title">STANDINGS &amp; RESOLVER EXPORTS</h2>
              <p className="font-term text-sm text-ink/70">
                Export for Codeforces Gym ghosts, S4RIS / PC² / ICPC Tools Resolvers, or external scripts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setExportPermOpen((v) => !v)}
              className="font-mono text-xs text-acm underline"
            >
              {exportPermOpen ? "Hide Permissions" : "⚙ Permissions"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Export format"
              value={exportFormat}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "xml" || v === "json" || v === "event-feed" || v === "ghost") {
                  setExportFormat(v);
                }
              }}
              className="border border-line/60 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink"
            >
              <option value="ghost">Ghost .dat (Codeforces / S4RIS / PC²)</option>
              <option value="xml">ICPC XML (.xml)</option>
              <option value="json">Structured JSON (.json)</option>
              <option value="event-feed">CLICS Event Feed (.ndjson)</option>
            </select>
            <a
              href={`/api/icpc/${encodeURIComponent(contest.slug)}/export?format=${encodeURIComponent(exportFormat)}&includeUnofficial=${expIncludeUnofficial ? "1" : "0"}&includeGuests=${expIncludeGuests ? "1" : "0"}&includeDisqualified=${expIncludeDisqualified ? "1" : "0"}`}
              download
              className="btn btn-primary text-xs"
            >
              ⬇ DOWNLOAD
            </a>
            <button
              type="button"
              onClick={async () => {
                const url = `/api/icpc/${encodeURIComponent(contest.slug)}/export?format=${encodeURIComponent(exportFormat)}&includeUnofficial=${expIncludeUnofficial ? "1" : "0"}&includeGuests=${expIncludeGuests ? "1" : "0"}&includeDisqualified=${expIncludeDisqualified ? "1" : "0"}`;
                try {
                  const res = await fetch(url, { cache: "no-store" });
                  if (!res.ok) {
                    onSetFlash({ kind: "err", text: `Export failed (HTTP ${res.status}).` });
                    return;
                  }
                  const text = await res.text();
                  if (!navigator.clipboard?.writeText) {
                    throw new Error("Clipboard unavailable");
                  }
                  await navigator.clipboard.writeText(text);
                  onSetFlash({
                    kind: "ok",
                    text:
                      exportFormat === "ghost"
                        ? "Copied Ghost .dat to clipboard — ready to paste into Codeforces Ghosts."
                        : `Copied ${exportFormat.toUpperCase()} export to clipboard.`,
                  });
                } catch {
                  onSetFlash({
                    kind: "err",
                    text: "Could not copy automatically — use DOWNLOAD instead.",
                  });
                }
              }}
              className="btn btn-ghost text-xs"
              title="Copy raw export text to clipboard"
            >
              📋 COPY RAW
            </button>
          </div>

          {exportFormat !== "event-feed" && (
            <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-ink/80">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeUnofficial}
                  onChange={(e) => setExpIncludeUnofficial(e.target.checked)}
                />
                Unofficials
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeGuests}
                  onChange={(e) => setExpIncludeGuests(e.target.checked)}
                />
                Guests
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeDisqualified}
                  onChange={(e) => setExpIncludeDisqualified(e.target.checked)}
                />
                Disqualified
              </label>
            </div>
          )}

          {exportPermOpen && (
            <div className="space-y-3 border border-line/40 bg-surface p-4 font-mono text-xs">
              <p className="font-bold text-title">WHO CAN DOWNLOAD CONTEST EXPORTS</p>
              <p className="text-[11px] text-ink/70">
                Contest admins always have access. Participant and public access unlocks after the contest ends and is unfrozen.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={expAllowJudges}
                    onChange={(e) => setExpAllowJudges(e.target.checked)}
                  />
                  Judges (anytime)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={expAllowRunners}
                    onChange={(e) => setExpAllowRunners(e.target.checked)}
                  />
                  Balloon Runners (anytime)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={expAllowParticipants}
                    onChange={(e) => setExpAllowParticipants(e.target.checked)}
                  />
                  Participants (after end)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={expAllowPublic}
                    onChange={(e) => setExpAllowPublic(e.target.checked)}
                  />
                  Public (after end)
                </label>
              </div>

              <label className="block space-y-1">
                <span className="block font-bold text-ink/80">Granted User Emails</span>
                <input
                  type="text"
                  value={expGrantedEmails}
                  onChange={(e) => setExpGrantedEmails(e.target.value)}
                  placeholder="coach@psut.edu.jo, mc@acm.org"
                  className="w-full border border-line/50 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink"
                />
              </label>

              <div className="space-y-1.5 border-t border-line/20 pt-2">
                <p className="font-bold text-ink/80">DEFAULT EXPORT FILTERS</p>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expDefUnofficial}
                      onChange={(e) => setExpDefUnofficial(e.target.checked)}
                    />
                    Unofficials
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expDefGuests}
                      onChange={(e) => setExpDefGuests(e.target.checked)}
                    />
                    Guests
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={expDefDq}
                      onChange={(e) => setExpDefDq(e.target.checked)}
                    />
                    Disqualified
                  </label>
                </div>
              </div>

              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  onRunAction(async () => {
                    const res = await updateIcpcExportPolicyAction(contest.slug, {
                      allowJudges: expAllowJudges,
                      allowBalloonRunners: expAllowRunners,
                      allowParticipantsAfterEnd: expAllowParticipants,
                      allowPublicAfterEnd: expAllowPublic,
                      grantedUserEmails: expGrantedEmails,
                      defaultIncludeUnofficial: expDefUnofficial,
                      defaultIncludeGuests: expDefGuests,
                      defaultIncludeDisqualified: expDefDq,
                    });
                    if (res.ok && res.data) {
                      setExpGrantedEmails(res.data.policy.grantedUserEmails.join(", "));
                    }
                    return res;
                  })
                }
                className="btn btn-primary text-xs"
              >
                SAVE EXPORT PERMISSIONS
              </button>
            </div>
          )}
        </section>

        {/* Standings & Unofficial Teams Display Policy */}
        <section className="border-2 border-line bg-panel p-6 space-y-4">
          <div>
            <h2 className="font-pixel text-sm text-title">🏷️ STANDINGS &amp; UNOFFICIAL TEAMS</h2>
            <p className="font-term text-sm text-ink/75">
              Configure how unofficial and guest teams appear across the Contest Hub, Hall Projector, and Closing-Ceremony Resolver. Unofficial/guest teams show <code className="font-mono">*</code> for rank and <code className="font-mono">(unofficial)</code> / <code className="font-mono">(guest)</code> next to their name, never shift official ranks or First-to-Solve, and still receive regular balloons.
            </p>
          </div>
          <p className="font-mono text-[11px] text-ink/70">
            Roster breakdown: <strong>{officialCount}</strong> official ·{" "}
            <strong>{unofficialCount}</strong> unofficial · <strong>{guestCount}</strong> guest
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              onRunAction(() => updateIcpcStandingsPolicyAction(contest.slug, fd));
            }}
            className="space-y-3 font-mono text-xs"
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-ink/80">Contest Hub Default</span>
                <select
                  name="hubDefaultScope"
                  defaultValue={standingsPolicy.hubDefaultScope}
                  className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                >
                  <option value="all">Unofficial (All teams)</option>
                  <option value="official">Official teams only</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-ink/80">Hall Projector Default</span>
                <select
                  name="projectorDefaultScope"
                  defaultValue={standingsPolicy.projectorDefaultScope}
                  className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                >
                  <option value="all">Unofficial (All teams)</option>
                  <option value="official">Official teams only</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-ink/80">Resolver Default</span>
                <select
                  name="resolverDefaultScope"
                  defaultValue={standingsPolicy.resolverDefaultScope}
                  className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
                >
                  <option value="official">Official teams only</option>
                  <option value="all">Unofficial (All teams)</option>
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                name="hubAllowToggle"
                defaultChecked={standingsPolicy.hubAllowToggle}
              />
              Allow contestants/viewers to switch between Official and Unofficial (All) standings on the Contest Hub
            </label>
            <p className="text-[11px] text-ink/65">
              Tip: You can also override the Hall Projector link directly with <code className="font-mono">?scope=official</code> or <code className="font-mono">?scope=all</code>.
            </p>
            <button type="submit" disabled={pending} className="btn btn-primary text-xs">
              SAVE STANDINGS POLICY
            </button>
          </form>
        </section>

        {/* Post-Contest Practice / Upsolving Mode */}
        <section className="border-2 border-line bg-panel p-6 space-y-4">
          <div>
            <h2 className="font-pixel text-sm text-title">🎓 POST-CONTEST UPSOLVING</h2>
            <p className="font-term text-sm text-ink/75">
              Keep contest problems open for practice submissions after the contest ends (official standings stay locked) and/or link a Codeforces Gym mirror.
            </p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              onRunAction(() => updateIcpcUpsolvingPolicyAction(contest.slug, fd));
            }}
            className="space-y-3 font-mono text-xs"
          >
            <label className="flex items-center gap-2 font-bold">
              <input
                type="checkbox"
                name="upsolvingEnabled"
                defaultChecked={upsolvingPolicy.enabled}
              />
              Keep problems open for post-contest upsolving
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-ink/75">
                Codeforces Gym / Polygon URL (optional)
              </span>
              <input
                type="url"
                name="upsolvingCodeforcesUrl"
                defaultValue={upsolvingPolicy.codeforcesUrl ?? ""}
                placeholder="https://codeforces.com/gym/..."
                maxLength={300}
                className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-ink/75">
                Upsolving Banner Note (optional)
              </span>
              <input
                type="text"
                name="upsolvingNote"
                defaultValue={upsolvingPolicy.note ?? ""}
                placeholder="Solutions & editorial posted on Discord!"
                maxLength={300}
                className="w-full border border-line/50 bg-surface px-2.5 py-1.5 text-xs"
              />
            </label>
            <button type="submit" disabled={pending} className="btn btn-primary text-xs">
              SAVE UPSOLVING SETTINGS
            </button>
          </form>
        </section>

        {/* Post-Contest Team Code & Public Accepted Solutions */}
        <section className="border-2 border-line bg-panel p-6 sm:p-7 space-y-5 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
            <div className="space-y-1">
              <h2 className="font-pixel text-sm text-title">📦 POST-CONTEST CODE &amp; SOLUTIONS</h2>
              <p className="font-term text-base text-ink/75 max-w-2xl">
                Control whether teams can view, download (.zip), and import their own IDE workspace files &amp; submissions after the contest ends, and optionally publish Accepted (AC) solutions for learning.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs shrink-0">
              {ceremonyError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-2 border border-signal/50 bg-signal/10 px-3 py-1 text-rose-800 dark:text-rose-200"
                >
                  <span>{ceremonyError}</span>
                  {onRetryCeremony && (
                    <button
                      type="button"
                      onClick={onRetryCeremony}
                      className="underline font-bold"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ) : ceremonyLoading || !ceremonyLoaded ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="border border-control/75 bg-surface px-3 py-1 text-ink/70"
                >
                  Loading archive stats…
                </span>
              ) : (
                <>
                  <span className="border border-control/75 bg-surface px-3 py-1 text-ink/85">
                    <strong>{codeArchiveStats.teamsWithFiles}</strong> teams ·{" "}
                    <strong>{codeArchiveStats.totalWorkspaceFiles}</strong> IDE files
                  </span>
                  <span className="border border-control/75 bg-surface px-3 py-1 text-ink/85">
                    <strong>{codeArchiveStats.archivedSubmissions}</strong> archived submissions
                  </span>
                </>
              )}
            </div>
          </div>
          <form
            key={`${codeArchivePolicy.allowOwnTeamCode}-${codeArchivePolicy.allowPublicAccepted}`}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              onRunAction(() => updateIcpcCodeArchivePolicyAction(contest.slug, fd));
            }}
            className="space-y-4 font-mono text-xs"
          >
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex items-start gap-3 border border-control bg-surface p-4 cursor-pointer hover:border-line transition">
                <input
                  type="checkbox"
                  name="allowOwnTeamCode"
                  defaultChecked={codeArchivePolicy.allowOwnTeamCode}
                  className="mt-1 shrink-0"
                />
                <span className="space-y-1.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-xs text-title">
                      Release each team&apos;s own contest code
                    </strong>
                    <span className="border border-control/75 bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink/80">
                      {codeArchivePolicy.allowOwnTeamCode
                        ? contest.status === "ended" || contest.status === "archived"
                          ? "LIVE NOW"
                          : "AFTER CONTEST END"
                        : "OFF"}
                    </span>
                  </span>
                  <span className="block text-[11px] leading-relaxed text-ink/70">
                    Unlocks the &ldquo;Our Code&rdquo; tab in Contest Hub with their IDE workspace files (including unsubmitted drafts and past snapshots), all submitted solutions, .zip download, and 1-click import to PXL IDE.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 border border-control bg-surface p-4 cursor-pointer hover:border-line transition">
                <input
                  type="checkbox"
                  name="allowPublicAccepted"
                  defaultChecked={codeArchivePolicy.allowPublicAccepted}
                  className="mt-1 shrink-0"
                />
                <span className="space-y-1.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-xs text-title">
                      Publish Accepted (AC) solutions publicly
                    </strong>
                    <span
                      className={`border px-1.5 py-0.5 text-[10px] font-bold ${
                        codeArchivePolicy.allowPublicAccepted
                          ? contest.status === "ended" || contest.status === "archived"
                            ? "border-emerald-600/80 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                            : "border-amber bg-amber/20 text-ink"
                          : "border-control/75 bg-panel text-ink/75"
                      }`}
                    >
                      {codeArchivePolicy.allowPublicAccepted
                        ? contest.status === "ended" || contest.status === "archived"
                          ? "PUBLIC LIVE"
                          : "PUBLIC AFTER END"
                        : "PRIVATE"}
                    </span>
                  </span>
                  <span className="block text-[11px] leading-relaxed text-ink/70">
                    Lets anyone browse Accepted submissions from non-disqualified teams for post-contest learning. Unsubmitted IDE drafts and non-AC attempts remain strictly private to each team.
                  </span>
                </span>
              </label>
            </div>
            <div className="pt-1">
              <button type="submit" disabled={pending} className="btn btn-primary text-xs px-4 py-2 min-h-9">
                SAVE CODE ACCESS SETTINGS
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
