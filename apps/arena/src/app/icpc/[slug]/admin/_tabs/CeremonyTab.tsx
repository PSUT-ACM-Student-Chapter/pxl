"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, ButtonLink, Card, buttonClasses } from "@/components/ui";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { Switch } from "@/components/ui/Switch";
import { confirmIcpcCeremonyToggle } from "@/lib/state-confirm";
import type { IcpcCeremonyConfig } from "@/lib/icpc-ceremony";
import type { IcpcCodeArchivePolicy } from "@/lib/icpc-code-policy";
import type { IcpcExportFormat, IcpcExportPolicy } from "@/lib/icpc-export-formats";
import type { IcpcStandingsPolicy, IcpcStandingsScope } from "@/lib/icpc-standings-policy";
import type { IcpcUpsolvingPolicy } from "@/lib/icpc-upsolving";
import {
  updateIcpcCodeArchivePolicyAction,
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
  onOpenBalloonRules?: () => void;
  onOpenWrapUp?: () => void;
};

type SaveBadgeState = "idle" | "saving" | "saved";
type SaveTimerKey = "standings" | "upsolving" | "ownCode" | "publicAc";

const INPUT_FOCUS_CLS =
  "focus-visible:outline-3 focus-visible:outline-offset-1 focus-visible:outline-amber";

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
  onOpenBalloonRules,
  onOpenWrapUp,
}: CeremonyTabProps) {
  const [exportFormat, setExportFormat] = useState<IcpcExportFormat>("ghost");
  const [expIncludeUnofficial, setExpIncludeUnofficial] = useState(
    initialExportPolicy.defaultIncludeUnofficial,
  );
  const [expIncludeGuests, setExpIncludeGuests] = useState(initialExportPolicy.defaultIncludeGuests);
  const [expIncludeDisqualified, setExpIncludeDisqualified] = useState(
    initialExportPolicy.defaultIncludeDisqualified,
  );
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

  // Optimistic Standings Display Policy state (serialized lock prevents out-of-order KV writes)
  const [standingsState, setStandingsState] = useState<IcpcStandingsPolicy>(standingsPolicy);
  const [standingsSave, setStandingsSave] = useState<SaveBadgeState>("idle");
  const [standingsErr, setStandingsErr] = useState<string | null>(null);
  const standingsSavingRef = useRef(false);

  // Optimistic Upsolving state (toggle submits last saved link/note so unsaved draft edits never block toggle)
  const [upsolvingEnabled, setUpsolvingEnabled] = useState(upsolvingPolicy.enabled);
  const [upsolvingUrl, setUpsolvingUrl] = useState(upsolvingPolicy.codeforcesUrl ?? "");
  const [upsolvingNote, setUpsolvingNote] = useState(upsolvingPolicy.note ?? "");
  const [upsolvingToggleSave, setUpsolvingToggleSave] = useState<SaveBadgeState>("idle");
  const [upsolvingToggleErr, setUpsolvingToggleErr] = useState<string | null>(null);
  const upsolvingSavingRef = useRef(false);

  // Optimistic Code Archive state (shared lock prevents both switches racing on the same KV blob)
  const [codePolicy, setCodePolicy] = useState<IcpcCodeArchivePolicy>(codeArchivePolicy);
  const [codeSavingField, setCodeSavingField] = useState<"allowOwnTeamCode" | "allowPublicAccepted" | null>(null);
  const [ownCodeSave, setOwnCodeSave] = useState<SaveBadgeState>("idle");
  const [publicAcSave, setPublicAcSave] = useState<SaveBadgeState>("idle");
  const [ownCodeErr, setOwnCodeErr] = useState<string | null>(null);
  const [publicAcErr, setPublicAcErr] = useState<string | null>(null);
  const codeSavingRef = useRef(false);

  const timersRef = useRef<Partial<Record<SaveTimerKey, ReturnType<typeof setTimeout>>>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      Object.values(timers).forEach((t) => {
        if (t) clearTimeout(t);
      });
    };
  }, []);

  useEffect(() => {
    if (standingsSavingRef.current) return;
    const t = setTimeout(() => setStandingsState(standingsPolicy), 0);
    return () => clearTimeout(t);
  }, [standingsPolicy]);

  useEffect(() => {
    if (upsolvingSavingRef.current) return;
    const t = setTimeout(() => setUpsolvingEnabled(upsolvingPolicy.enabled), 0);
    return () => clearTimeout(t);
  }, [upsolvingPolicy.enabled]);

  useEffect(() => {
    const t = setTimeout(() => {
      setUpsolvingUrl(upsolvingPolicy.codeforcesUrl ?? "");
      setUpsolvingNote(upsolvingPolicy.note ?? "");
    }, 0);
    return () => clearTimeout(t);
  }, [upsolvingPolicy.codeforcesUrl, upsolvingPolicy.note]);

  useEffect(() => {
    if (codeSavingRef.current) return;
    const t = setTimeout(() => setCodePolicy(codeArchivePolicy), 0);
    return () => clearTimeout(t);
  }, [codeArchivePolicy]);

  function flashSaved(setter: (s: SaveBadgeState) => void, key: SaveTimerKey) {
    if (!mountedRef.current) return;
    setter("saved");
    const prevTimer = timersRef.current[key];
    if (prevTimer) clearTimeout(prevTimer);
    timersRef.current[key] = setTimeout(() => {
      if (mountedRef.current) setter("idle");
    }, 1800);
  }

  async function saveStandingsPolicy(next: IcpcStandingsPolicy) {
    if (standingsSavingRef.current) return;
    const prev = standingsState;
    standingsSavingRef.current = true;
    setStandingsState(next);
    setStandingsErr(null);
    setStandingsSave("saving");
    try {
      const fd = new FormData();
      fd.set("hubDefaultScope", next.hubDefaultScope);
      fd.set("projectorDefaultScope", next.projectorDefaultScope);
      fd.set("resolverDefaultScope", next.resolverDefaultScope);
      if (next.hubAllowToggle) fd.set("hubAllowToggle", "true");
      const res = await updateIcpcStandingsPolicyAction(contest.slug, fd);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setStandingsState(prev);
        setStandingsSave("idle");
        setStandingsErr(res.error ?? "Could not save standings policy.");
        return;
      }
      flashSaved(setStandingsSave, "standings");
    } catch {
      if (!mountedRef.current) return;
      setStandingsState(prev);
      setStandingsSave("idle");
      setStandingsErr("Network error while saving standings policy.");
    } finally {
      standingsSavingRef.current = false;
    }
  }

  async function toggleUpsolving(nextEnabled: boolean) {
    if (upsolvingSavingRef.current || pending) return;
    const prev = upsolvingEnabled;
    upsolvingSavingRef.current = true;
    setUpsolvingEnabled(nextEnabled);
    setUpsolvingToggleErr(null);
    setUpsolvingToggleSave("saving");
    try {
      const fd = new FormData();
      if (nextEnabled) fd.set("upsolvingEnabled", "true");
      // Always submit the last persisted link & note so unsaved/half-typed draft inputs cannot fail the toggle.
      fd.set("upsolvingCodeforcesUrl", upsolvingPolicy.codeforcesUrl ?? "");
      fd.set("upsolvingNote", upsolvingPolicy.note ?? "");
      const res = await updateIcpcUpsolvingPolicyAction(contest.slug, fd);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setUpsolvingEnabled(prev);
        setUpsolvingToggleSave("idle");
        setUpsolvingToggleErr(res.error ?? "Could not update upsolving mode.");
        return;
      }
      flashSaved(setUpsolvingToggleSave, "upsolving");
    } catch {
      if (!mountedRef.current) return;
      setUpsolvingEnabled(prev);
      setUpsolvingToggleSave("idle");
      setUpsolvingToggleErr("Network error while updating upsolving mode.");
    } finally {
      upsolvingSavingRef.current = false;
    }
  }

  async function toggleCodeArchiveField(field: "allowOwnTeamCode" | "allowPublicAccepted", nextVal: boolean) {
    if (codeSavingRef.current) return;
    const next: IcpcCodeArchivePolicy = { ...codePolicy, [field]: nextVal };
    const setSave = field === "allowOwnTeamCode" ? setOwnCodeSave : setPublicAcSave;
    const setErr = field === "allowOwnTeamCode" ? setOwnCodeErr : setPublicAcErr;
    const timerKey: SaveTimerKey = field === "allowOwnTeamCode" ? "ownCode" : "publicAc";

    codeSavingRef.current = true;
    setCodeSavingField(field);
    setCodePolicy(next);
    setErr(null);
    setSave("saving");
    try {
      const fd = new FormData();
      if (next.allowOwnTeamCode) fd.set("allowOwnTeamCode", "true");
      if (next.allowPublicAccepted) fd.set("allowPublicAccepted", "true");
      const res = await updateIcpcCodeArchivePolicyAction(contest.slug, fd);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setCodePolicy((curr) => ({ ...curr, [field]: !nextVal }));
        setSave("idle");
        setErr(res.error ?? "Could not update code access setting.");
        return;
      }
      flashSaved(setSave, timerKey);
    } catch {
      if (!mountedRef.current) return;
      setCodePolicy((curr) => ({ ...curr, [field]: !nextVal }));
      setSave("idle");
      setErr("Network error while updating code access setting.");
    } finally {
      codeSavingRef.current = false;
      if (mountedRef.current) setCodeSavingField(null);
    }
  }

  const [pendingToggleConfirm, setPendingToggleConfirm] = useState<PendingConfirm | null>(null);

  const contestEnded = contest.status === "ended" || contest.status === "archived";

  function requestToggleConfirm(
    field: "upsolving" | "allowOwnTeamCode" | "allowPublicAccepted",
    next: boolean,
    onConfirm: () => void,
  ) {
    const copy = confirmIcpcCeremonyToggle({ field, next, contestEnded });
    setPendingToggleConfirm({ ...copy, onConfirm });
  }

  const officialCount = teams.filter((t) => t.category === "official").length;
  const unofficialCount = teams.filter((t) => t.category === "unofficial").length;
  const guestCount = teams.filter((t) => t.category === "guest").length;

  return (
    <div className="space-y-5">
      {contest.status === "ended" && onOpenWrapUp && (
        <Card padding="md" tone="highlight" className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-sm font-bold text-title">🏁 1-Click Post-Contest Wrap-Up</h2>
              <Badge tone="info">Recommended</Badge>
            </div>
            <p className="text-xs text-ink/80">
              Apply post-contest defaults in one atomic step: disable Contest Day Mode (multi-contest guarded), release teams&apos; own IDE code, enable upsolving, and optionally unfreeze standings.
            </p>
          </div>
          <Button type="button" variant="primary" size="sm" aria-haspopup="dialog" onClick={onOpenWrapUp}>
            🏁 Wrap Up Contest…
          </Button>
        </Card>
      )}

      {contest.contestModeSession && (
        <Card padding="md" className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-sm font-bold text-title">
                📊 Contest Mode Integrity &amp; Audit Report
              </h2>
              <Badge tone={contest.contestModeSession.status === "active" ? "success" : "neutral"} className="uppercase">
                {contest.contestModeSession.status}
              </Badge>
              {contest.contestModeSession.strictMode && <Badge tone="info">STRICT IDE</Badge>}
            </div>
            <p className="text-xs text-ink/75">
              Review proctored IDE telemetry, paste/tab-switch flags, code similarity, and participant timelines
              (Session code <strong className="font-mono">{contest.contestModeSession.joinCode}</strong>).
            </p>
          </div>
          <ButtonLink href={`/contest-mode/${contest.contestModeSession.id}`} variant="primary" size="sm">
            Open Contest Mode Report ↗
          </ButtonLink>
        </Card>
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

      {/* Post-Contest Exports, Standings Scope & Upsolving */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card padding="md" className="space-y-4">
          <div className="space-y-0.5">
            <h2 className="font-mono text-sm font-bold text-title">Standings &amp; Resolver Exports</h2>
            <p className="text-xs text-ink/70">
              Export for Codeforces Gym ghosts, S4RIS / PC² / ICPC Tools Resolvers, or external scripts.
            </p>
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
              className={`rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink ${INPUT_FOCUS_CLS}`}
            >
              <option value="ghost">Ghost .dat (Codeforces / S4RIS / PC²)</option>
              <option value="xml">ICPC XML (.xml)</option>
              <option value="json">Structured JSON (.json)</option>
              <option value="event-feed">CLICS Event Feed (.ndjson)</option>
            </select>
            <a
              href={`/api/icpc/${encodeURIComponent(contest.slug)}/export?format=${encodeURIComponent(exportFormat)}&includeUnofficial=${expIncludeUnofficial ? "1" : "0"}&includeGuests=${expIncludeGuests ? "1" : "0"}&includeDisqualified=${expIncludeDisqualified ? "1" : "0"}`}
              download
              className={buttonClasses({ variant: "primary", size: "sm" })}
            >
              ⬇ Download
            </a>
            <Button
              type="button"
              variant="secondary"
              size="sm"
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
                    text: "Could not copy automatically — use Download instead.",
                  });
                }
              }}
              title="Copy raw export text to clipboard"
            >
              📋 Copy raw
            </Button>
          </div>

          {exportFormat !== "event-feed" && (
            <div className="flex flex-wrap items-center gap-4 font-mono text-xs text-ink/80">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeUnofficial}
                  onChange={(e) => setExpIncludeUnofficial(e.target.checked)}
                  className="shrink-0"
                />
                Unofficials
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeGuests}
                  onChange={(e) => setExpIncludeGuests(e.target.checked)}
                  className="shrink-0"
                />
                Guests
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={expIncludeDisqualified}
                  onChange={(e) => setExpIncludeDisqualified(e.target.checked)}
                  className="shrink-0"
                />
                Disqualified
              </label>
            </div>
          )}

          <CollapsibleCard
            title="Export Permissions & Defaults"
            subtitle="Choose which roles or users can download contest exports."
            bodyClassName="space-y-3 font-mono text-xs"
          >
            <p className="text-[11px] text-ink/70">
              Contest admins always have access. Participant and public access unlocks after the contest ends and is unfrozen.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={expAllowJudges}
                  onChange={(e) => setExpAllowJudges(e.target.checked)}
                  className="shrink-0"
                />
                Judges (anytime)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={expAllowRunners}
                  onChange={(e) => setExpAllowRunners(e.target.checked)}
                  className="shrink-0"
                />
                Balloon Runners (anytime)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={expAllowParticipants}
                  onChange={(e) => setExpAllowParticipants(e.target.checked)}
                  className="shrink-0"
                />
                Participants (after end)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={expAllowPublic}
                  onChange={(e) => setExpAllowPublic(e.target.checked)}
                  className="shrink-0"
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
                className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 font-mono text-xs text-ink ${INPUT_FOCUS_CLS}`}
              />
            </label>

            <div className="space-y-1.5 border-t border-line-soft pt-2">
              <p className="font-bold text-ink/80">Default Export Filters</p>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={expDefUnofficial}
                    onChange={(e) => setExpDefUnofficial(e.target.checked)}
                    className="shrink-0"
                  />
                  Unofficials
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={expDefGuests}
                    onChange={(e) => setExpDefGuests(e.target.checked)}
                    className="shrink-0"
                  />
                  Guests
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={expDefDq}
                    onChange={(e) => setExpDefDq(e.target.checked)}
                    className="shrink-0"
                  />
                  Disqualified
                </label>
              </div>
            </div>

            <Button
              type="button"
              variant="primary"
              size="sm"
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
            >
              Save export permissions
            </Button>
          </CollapsibleCard>
        </Card>

        {/* Standings & Unofficial Teams Display Policy (auto-saving) */}
        <Card padding="md" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <h2 className="font-mono text-sm font-bold text-title">🏷️ Standings &amp; Unofficial Teams</h2>
              <p className="text-xs text-ink/70">
                Unofficial/guest teams show <code className="font-mono">*</code> for rank, never shift official ranks or First-to-Solve, and still receive regular balloons.
              </p>
            </div>
            <span
              role="status"
              aria-live="polite"
              className={`font-mono text-[11px] empty:hidden ${standingsSave === "saving" ? "text-ink/65" : "font-semibold text-acm-dark"}`}
            >
              {standingsSave === "saving" ? "Saving…" : standingsSave === "saved" ? "Saved ✓" : ""}
            </span>
          </div>

          <p className="font-mono text-[11px] text-ink/70">
            Roster breakdown: <strong>{officialCount}</strong> official ·{" "}
            <strong>{unofficialCount}</strong> unofficial · <strong>{guestCount}</strong> guest
          </p>

          <div className="space-y-3 font-mono text-xs">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-ink/80">Contest Hub</span>
                <select
                  value={standingsState.hubDefaultScope}
                  disabled={standingsSave === "saving"}
                  onChange={(e) => {
                    const val = e.target.value as IcpcStandingsScope;
                    void saveStandingsPolicy({ ...standingsState, hubDefaultScope: val });
                  }}
                  className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 text-xs text-ink ${INPUT_FOCUS_CLS}`}
                >
                  <option value="all">All teams</option>
                  <option value="official">Official only</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-ink/80">Hall Projector</span>
                <select
                  value={standingsState.projectorDefaultScope}
                  disabled={standingsSave === "saving"}
                  onChange={(e) => {
                    const val = e.target.value as IcpcStandingsScope;
                    void saveStandingsPolicy({ ...standingsState, projectorDefaultScope: val });
                  }}
                  className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 text-xs text-ink ${INPUT_FOCUS_CLS}`}
                >
                  <option value="all">All teams</option>
                  <option value="official">Official only</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-ink/80">Resolver</span>
                <select
                  value={standingsState.resolverDefaultScope}
                  disabled={standingsSave === "saving"}
                  onChange={(e) => {
                    const val = e.target.value as IcpcStandingsScope;
                    void saveStandingsPolicy({ ...standingsState, resolverDefaultScope: val });
                  }}
                  className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 text-xs text-ink ${INPUT_FOCUS_CLS}`}
                >
                  <option value="official">Official only</option>
                  <option value="all">All teams</option>
                </select>
              </label>
            </div>

            <div className="rounded-[2px] border border-line-soft bg-panel/60 p-3 font-sans">
              <Switch
                checked={standingsState.hubAllowToggle}
                disabled={standingsSave === "saving"}
                error={standingsErr}
                label="Allow viewers to switch Official vs. All standings on Contest Hub"
                description="Overrides stay available on Hall Projector via ?scope=official or ?scope=all."
                onChange={(next) => void saveStandingsPolicy({ ...standingsState, hubAllowToggle: next })}
              />
            </div>
          </div>
        </Card>

        {/* Post-Contest Practice / Upsolving Mode */}
        <Card padding="md" className="space-y-4">
          <div className="space-y-0.5">
            <h2 className="font-mono text-sm font-bold text-title">🎓 Post-Contest Upsolving</h2>
            <p className="text-xs text-ink/70">
              Keep contest problems open for practice submissions after the contest ends (official standings stay locked) and optionally link a Codeforces Gym mirror.
            </p>
          </div>

          <div className="rounded-[2px] border border-line-soft bg-panel/60 p-3">
            <Switch
              checked={upsolvingEnabled}
              disabled={pending}
              saving={upsolvingToggleSave === "saving"}
              saved={upsolvingToggleSave === "saved"}
              error={upsolvingToggleErr}
              label="Keep problems open for post-contest upsolving"
              description="Saves immediately after confirmation — official standings stay locked."
              onChange={(next) => requestToggleConfirm("upsolving", next, () => void toggleUpsolving(next))}
            />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData();
              if (upsolvingEnabled) fd.set("upsolvingEnabled", "true");
              fd.set("upsolvingCodeforcesUrl", upsolvingUrl);
              fd.set("upsolvingNote", upsolvingNote);
              onRunAction(() => updateIcpcUpsolvingPolicyAction(contest.slug, fd));
            }}
            className="space-y-3 font-mono text-xs"
          >
            <label className="block space-y-1">
              <span className="text-[11px] text-ink/75">Codeforces Gym / Polygon URL (optional)</span>
              <input
                type="url"
                value={upsolvingUrl}
                onChange={(e) => setUpsolvingUrl(e.target.value)}
                placeholder="https://codeforces.com/gym/..."
                maxLength={300}
                className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 text-xs text-ink ${INPUT_FOCUS_CLS}`}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-ink/75">Upsolving Banner Note (optional)</span>
              <input
                type="text"
                value={upsolvingNote}
                onChange={(e) => setUpsolvingNote(e.target.value)}
                placeholder="Solutions & editorial posted on Discord!"
                maxLength={300}
                className={`w-full rounded-[2px] border border-line/50 bg-panel px-2.5 py-1.5 text-xs text-ink ${INPUT_FOCUS_CLS}`}
              />
            </label>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={pending || upsolvingToggleSave === "saving"}
            >
              Save link &amp; note
            </Button>
          </form>
        </Card>

        {/* Post-Contest Team Code & Public Accepted Solutions */}
        <Card padding="md" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft pb-3">
            <div className="space-y-0.5">
              <h2 className="font-mono text-sm font-bold text-title">📦 Post-Contest Code &amp; Solutions</h2>
              <p className="text-xs text-ink/70">
                Changes save automatically once confirmed — no separate Save button needed.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs shrink-0">
              {ceremonyError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-2 rounded-[2px] border border-signal/50 bg-signal/10 px-2.5 py-1 text-rose-700 dark:text-rose-300"
                >
                  <span>{ceremonyError}</span>
                  {onRetryCeremony && (
                    <button type="button" onClick={onRetryCeremony} className="underline font-bold">
                      Retry
                    </button>
                  )}
                </div>
              ) : ceremonyLoading || !ceremonyLoaded ? (
                <span role="status" aria-live="polite">
                  <Badge tone="neutral">Loading archive stats…</Badge>
                </span>
              ) : (
                <>
                  <Badge tone="neutral">
                    {codeArchiveStats.teamsWithFiles} teams · {codeArchiveStats.totalWorkspaceFiles} IDE files
                  </Badge>
                  <Badge tone="neutral">{codeArchiveStats.archivedSubmissions} submissions</Badge>
                </>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="rounded-[2px] border border-line-soft bg-panel/60 p-3.5">
              <Switch
                checked={codePolicy.allowOwnTeamCode}
                disabled={codeSavingField !== null && codeSavingField !== "allowOwnTeamCode"}
                saving={ownCodeSave === "saving"}
                saved={ownCodeSave === "saved"}
                error={ownCodeErr}
                label={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>Release each team&apos;s own contest code</span>
                    <Badge tone={codePolicy.allowOwnTeamCode ? "success" : "neutral"}>
                      {codePolicy.allowOwnTeamCode
                        ? contest.status === "ended" || contest.status === "archived"
                          ? "LIVE NOW"
                          : "AFTER END"
                        : "OFF"}
                    </Badge>
                  </span>
                }
                description="Unlocks the “Our Code” tab with IDE workspace files, submitted solutions, .zip download, and 1-click import to PXL IDE."
                onChange={(next) =>
                  requestToggleConfirm("allowOwnTeamCode", next, () => void toggleCodeArchiveField("allowOwnTeamCode", next))
                }
              />
            </div>

            <div className="rounded-[2px] border border-line-soft bg-panel/60 p-3.5">
              <Switch
                checked={codePolicy.allowPublicAccepted}
                disabled={codeSavingField !== null && codeSavingField !== "allowPublicAccepted"}
                saving={publicAcSave === "saving"}
                saved={publicAcSave === "saved"}
                error={publicAcErr}
                label={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>Publish Accepted (AC) solutions publicly</span>
                    <Badge
                      tone={
                        codePolicy.allowPublicAccepted
                          ? contest.status === "ended" || contest.status === "archived"
                            ? "success"
                            : "warning"
                          : "neutral"
                      }
                    >
                      {codePolicy.allowPublicAccepted
                        ? contest.status === "ended" || contest.status === "archived"
                          ? "PUBLIC LIVE"
                          : "PUBLIC AFTER END"
                        : "PRIVATE"}
                    </Badge>
                  </span>
                }
                description="Lets anyone browse Accepted submissions from non-disqualified teams. Unsubmitted IDE drafts and non-AC attempts remain private."
                onChange={(next) =>
                  requestToggleConfirm("allowPublicAccepted", next, () =>
                    void toggleCodeArchiveField("allowPublicAccepted", next),
                  )
                }
              />
            </div>
          </div>

          <p className="font-mono text-[11px] text-ink/65">
            Looking for Balloon Delivery Rules? Moved to{" "}
            {onOpenBalloonRules ? (
              <button
                type="button"
                onClick={onOpenBalloonRules}
                className="cursor-pointer text-acm-dark underline hover:text-acm focus-visible:outline-3 focus-visible:outline-amber"
              >
                Settings → Penalties &amp; Policy
              </button>
            ) : (
              <span>Settings → Penalties &amp; Policy</span>
            )}
            .
          </p>
        </Card>
      </div>
      <PendingConfirmModal
        pending={pendingToggleConfirm}
        onClear={() => setPendingToggleConfirm(null)}
        confirmDisabled={pending || codeSavingField !== null || upsolvingToggleSave === "saving"}
      />
    </div>
  );
}
