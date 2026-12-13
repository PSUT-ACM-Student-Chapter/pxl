"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Flash } from "@/components/Flash";
import { dateTimeFmt } from "@/components/format";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import {
  archiveContestSessionAction,
  endContestSessionAction,
  extendContestSessionAction,
  startContestSessionAction,
  type ContestActionState,
} from "./actions";

import type { IdeContestScope } from "@/lib/ide-contest";
import { DEFAULT_IDE_CONTEST_RESTRICTIONS, IDE_RESTRICTION_OPTIONS } from "@/lib/ide-contest-rules";

type SessionRow = {
  id: string;
  title: string;
  scope: IdeContestScope;
  strictMode?: boolean;
  targetTrackSlug: string | null;
  targetMinidivId: string | null;
  targetUserIds: string[];
  joinCode: string;
  status: "active" | "ended" | "archived";
  startsAt: string;
  endsAt: string;
  retentionDays: number;
  archivedAt: string | null;
  creatorLabel: string;
  stats: { total: number; red: number; yellow: number; green: number };
  archiveMeta: { rawBytes: number; compressedBytes: number; eventCount: number } | null;
};

type FormOptions = {
  members: { id: string; name: string; cfHandle: string | null; email: string }[];
  tracks: { slug: string; name: string }[];
  minidivs: { id: string; title: string; status: string }[];
  canGlobal: boolean;
};

type Prefill = {
  scope?: "global" | "users" | "track" | "minidiv";
  title?: string;
  track?: string;
  minidiv?: string;
};

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const SCOPE_LABELS: Record<IdeContestScope, string> = {
  users: "Selected students",
  track: "Training track",
  minidiv: "Mini Div players",
  duel: "1v1 Duel",
  tournament: "Tournament",
  icpc: "ICPC Contest",
  global: "Global (all students)",
};

export function ContestModeWorkspace({
  sessions,
  options,
  prefill,
  nowMs,
}: {
  sessions: SessionRow[];
  options: FormOptions;
  prefill: Prefill;
  nowMs: number;
}) {
  const [state, startAction] = useActionState<ContestActionState, FormData>(startContestSessionAction, undefined);
  const [scope, setScope] = useState<SessionRow["scope"]>(prefill.scope ?? (prefill.track ? "track" : prefill.minidiv ? "minidiv" : "users"));
  const [memberQuery, setMemberQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<"ended" | "archived">("ended");

  const activeSessions = useMemo(() => sessions.filter((s) => s.status === "active"), [sessions]);
  const endedSessions = useMemo(() => sessions.filter((s) => s.status === "ended"), [sessions]);
  const archivedSessions = useMemo(() => sessions.filter((s) => s.status === "archived"), [sessions]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return options.members.slice(0, 24);
    return options.members
      .filter((m) => (m.cfHandle ?? "").toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q))
      .slice(0, 30);
  }, [memberQuery, options.members]);

  const toggleMember = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const copyJoin = async (s: SessionRow) => {
    const launchUrl = `${window.location.origin}/api/ide/launch?code=${s.joinCode}`;
    try {
      await navigator.clipboard.writeText(launchUrl);
      setCopiedId(s.id);
      setTimeout(() => setCopiedId((cur) => (cur === s.id ? null : cur)), 2500);
    } catch {}
  };

  return (
    <div className="space-y-6">
      {/* Live active sessions */}
      <Window title={`LIVE CONTEST MODE (${activeSessions.length})`}>
        {activeSessions.length === 0 ? (
          <p className="font-term text-lg text-ink/75">
            &gt; No active Contest Mode sessions right now. Start one below — targeted students will enter Contest Mode automatically when they open PXL IDE.
          </p>
        ) : (
          <div className="space-y-3">
            {activeSessions.map((s) => {
              const minsLeft = Math.max(0, Math.round((Date.parse(s.endsAt) - nowMs) / 60_000));
              return (
                <div key={s.id} className="border-[3px] border-signal bg-surface p-4 shadow-[4px_4px_0_0_var(--color-shadow)]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 border-2 border-line bg-signal px-2 py-0.5 font-mono text-xs font-bold text-white">
                          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-white" />
                          LIVE
                        </span>
                        <h3 className="font-mono text-base font-bold text-title">{s.title}</h3>
                        <span className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-xs text-ink/80">
                          {SCOPE_LABELS[s.scope]}
                          {s.targetTrackSlug ? ` · ${s.targetTrackSlug}` : ""}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-ink/75">
                        {minsLeft} min remaining · Code: <strong className="tracking-wider text-ink">{s.joinCode}</strong> · started by {s.creatorLabel}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                      <span className="border-2 border-line bg-signal px-2 py-1 font-bold text-white">🔴 {s.stats.red}</span>
                      <span className="border-2 border-line bg-amber px-2 py-1 font-bold text-ink">🟡 {s.stats.yellow}</span>
                      <span className="border-2 border-line bg-phosphor px-2 py-1 font-bold text-ink">🟢 {s.stats.green}</span>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/20 pt-3">
                    <Link
                      href={`/contest-mode/${s.id}`}
                      className="inline-flex items-center gap-1.5 border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
                    >
                      <span>Open Live Audit ({s.stats.total})</span>
                      <span>→</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void copyJoin(s)}
                      className="inline-flex items-center gap-1.5 border-2 border-line bg-panel px-3 py-1.5 font-mono text-xs font-semibold text-ink hover:bg-sky/40"
                    >
                      {copiedId === s.id ? "✓ Copied IDE link" : "🔗 Copy join link"}
                    </button>
                    <form action={extendContestSessionAction} className="inline">
                      <input type="hidden" name="sessionId" value={s.id} />
                      <input type="hidden" name="minutes" value="30" />
                      <button
                        type="submit"
                        className="inline-flex items-center border-2 border-line bg-panel px-3 py-1.5 font-mono text-xs font-semibold text-ink hover:bg-phosphor/30"
                      >
                        +30 min
                      </button>
                    </form>
                    <form action={endContestSessionAction} className="ml-auto inline">
                      <input type="hidden" name="sessionId" value={s.id} />
                      <ConfirmButton
                        title="END CONTEST MODE SESSION"
                        message={`End live Contest Mode session "${s.title}" now? All enrolled students will leave proctoring mode immediately. This cannot be undone.`}
                        confirmLabel="END SESSION"
                        className="inline-flex items-center border-2 border-signal bg-signal/15 px-3 py-1.5 font-mono text-xs font-bold text-signal hover:bg-signal hover:text-white"
                      >
                        ■ End session
                      </ConfirmButton>
                    </form>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Window>

      {/* Start a new Contest Mode session */}
      <Window title="START IDE CONTEST MODE">
        <p className="mb-4 text-sm text-ink/80">
          Students who sign in via Arena are enrolled automatically based on your chosen scope — no link sharing required (and random IDE visitors aren&apos;t tracked). Uploads are locked and all copy/paste, cross-tab IDE copies, code bursts, and tab activity are audited.
        </p>
        <form action={startAction} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label htmlFor="cm-title" className="label block">Session title</label>
              <input
                id="cm-title"
                name="title"
                required
                maxLength={80}
                defaultValue={prefill.title ?? ""}
                placeholder="e.g. Level 1 Weekly Contest #4"
                className="field mt-1"
              />
            </div>
            <div>
              <label htmlFor="cm-duration" className="label block">Duration</label>
              <select id="cm-duration" name="durationMinutes" defaultValue="120" className="field mt-1">
                <option value="30">30 minutes</option>
                <option value="60">1 hour</option>
                <option value="90">1.5 hours</option>
                <option value="120">2 hours</option>
                <option value="180">3 hours</option>
                <option value="300">5 hours (ICPC)</option>
              </select>
            </div>
            <div>
              <label htmlFor="cm-retention" className="label block">Auto-archive after</label>
              <select id="cm-retention" name="retentionDays" defaultValue="14" className="field mt-1">
                <option value="7">7 days</option>
                <option value="14">14 days (recommended)</option>
                <option value="30">30 days</option>
              </select>
            </div>
          </div>

          <div>
            <span className="label block">Who should be tracked?</span>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  { id: "users", title: "Specific students", hint: "Only the accounts you pick", show: true },
                  { id: "track", title: "Training track", hint: "Students enrolled in a track", show: options.tracks.length > 0 },
                  { id: "minidiv", title: "Mini Div", hint: "Players in a Mini Div room", show: options.canGlobal },
                  { id: "global", title: "Global contest", hint: "All signed-in Arena students", show: options.canGlobal },
                ] as const
              )
                .filter((opt) => opt.show)
                .map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`border-2 border-line p-2.5 text-left transition ${
                    scope === opt.id ? "bg-acm text-white shadow-[3px_3px_0_0_var(--color-shadow)]" : "bg-surface hover:bg-panel"
                  }`}
                >
                  <span className="block font-mono text-sm font-bold">{opt.title}</span>
                  <span className={`block text-xs ${scope === opt.id ? "text-white/85" : "text-ink/70"}`}>{opt.hint}</span>
                </button>
              ))}
            </div>
            <input type="hidden" name="scope" value={scope} />
          </div>

          {scope === "users" && (
            <div className="border-2 border-line bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="cm-member-search" className="label">Pick students ({selectedIds.length} selected)</label>
                {selectedIds.length > 0 && (
                  <button type="button" onClick={() => setSelectedIds([])} className="font-mono text-xs text-signal hover:underline">
                    clear selection
                  </button>
                )}
              </div>
              <input
                id="cm-member-search"
                type="search"
                value={memberQuery}
                onChange={(e) => setMemberQuery(e.target.value)}
                placeholder="Search by handle, name, or email…"
                className="field mt-2"
              />
              {selectedIds.map((id) => (
                <input key={id} type="hidden" name="targetUserIds" value={id} />
              ))}
              <div className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pt-1">
                {filteredMembers.map((m) => {
                  const picked = selectedIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => toggleMember(m.id)}
                      className={`border-2 border-line px-2 py-1 font-mono text-xs ${
                        picked ? "bg-phosphor font-bold text-ink" : "bg-panel text-ink/85 hover:bg-sky/50"
                      }`}
                    >
                      {picked ? "✓ " : "+ "}
                      {m.cfHandle ?? m.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {scope === "track" && (
            <div className="max-w-md">
              <label htmlFor="cm-track" className="label block">Training track</label>
              <select id="cm-track" name="targetTrackSlug" defaultValue={prefill.track ?? options.tracks[0]?.slug ?? ""} className="field mt-1">
                {options.tracks.map((t) => (
                  <option key={t.slug} value={t.slug}>{t.name}</option>
                ))}
              </select>
            </div>
          )}

          {scope === "minidiv" && (
            <div className="max-w-md">
              <label htmlFor="cm-minidiv" className="label block">Mini Div</label>
              {options.minidivs.length === 0 ? (
                <p className="mt-1 text-sm text-ink/75">No open or running Mini Divs right now. Create one on <Link href="/minidiv" className="underline">/minidiv</Link>.</p>
              ) : (
                <select id="cm-minidiv" name="targetMinidivId" defaultValue={prefill.minidiv ?? options.minidivs[0]?.id ?? ""} className="field mt-1">
                  {options.minidivs.map((m) => (
                    <option key={m.id} value={m.id}>{m.title} ({m.status})</option>
                  ))}
                </select>
              )}
            </div>
          )}

          <label className="flex items-start gap-3 border-2 border-line/40 bg-panel/50 p-3">
            <input type="checkbox" name="strictMode" className="mt-0.5 h-4 w-4 accent-signal" />
            <span className="text-xs leading-relaxed text-ink">
              <strong className="font-mono text-title">Strict Mode (require real contest file in PXL IDE)</strong>
              <span className="block text-ink/75">
                Solves in linked Mini Divs / Duels only count if the player wrote a real solution file in PXL IDE during the session.
              </span>
            </span>
          </label>

          <fieldset className="border-2 border-line/40 bg-panel/50 p-3 space-y-2">
            <legend className="px-1 font-mono text-xs font-bold uppercase text-title">
              Disabled IDE Features During Contest Mode
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {IDE_RESTRICTION_OPTIONS.map((opt) => (
                <label key={opt.key} className="flex items-start gap-2.5 text-xs leading-snug text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    name={opt.key}
                    defaultChecked={DEFAULT_IDE_CONTEST_RESTRICTIONS[opt.key]}
                    className="mt-0.5 h-4 w-4 accent-signal"
                  />
                  <span>
                    <strong className="font-mono text-title">{opt.label}</strong>
                    <span className="block text-ink/70">{opt.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton pendingText="STARTING…">● START CONTEST MODE</SubmitButton>
            <span className="font-mono text-xs text-ink/70">
              Audit lives hot for your chosen retention window, then compresses into the DB archive automatically.
            </span>
          </div>
          {state?.error && <Flash>{state.error}</Flash>}
        </form>
      </Window>

      {/* Past & Archived Audits */}
      <Window title="AUDIT HISTORY & COMPACT ARCHIVES">
        <div className="mb-4 inline-flex border-2 border-line bg-surface">
          <button
            type="button"
            onClick={() => setHistoryTab("ended")}
            className={`px-3.5 py-1.5 font-mono text-xs font-bold transition ${
              historyTab === "ended" ? "bg-acm text-white" : "text-ink/70 hover:bg-panel hover:text-ink"
            }`}
          >
            Recent ({endedSessions.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryTab("archived")}
            className={`border-l-2 border-line px-3.5 py-1.5 font-mono text-xs font-bold transition ${
              historyTab === "archived" ? "bg-acm text-white" : "text-ink/70 hover:bg-panel hover:text-ink"
            }`}
          >
            Archived ({archivedSessions.length})
          </button>
        </div>

        {(historyTab === "ended" ? endedSessions : archivedSessions).length === 0 ? (
          <p className="font-term text-lg text-ink/70">
            &gt; {historyTab === "ended" ? "No recently ended sessions." : "No archived audits yet."}
          </p>
        ) : (
          <div className="space-y-2.5">
            {(historyTab === "ended" ? endedSessions : archivedSessions).map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-2 border-line bg-surface p-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contest-mode/${s.id}`} className="font-mono text-sm font-bold text-title hover:underline">
                      {s.title}
                    </Link>
                    <span className="border border-line/40 bg-panel px-1.5 py-0.5 font-mono text-[11px]">
                      {SCOPE_LABELS[s.scope]}
                    </span>
                    {s.archiveMeta && (
                      <span className="border border-line/40 bg-sky/50 px-1.5 py-0.5 font-mono text-[11px]">
                        gzip {fmtBytes(s.archiveMeta.rawBytes)} → {fmtBytes(s.archiveMeta.compressedBytes)} ({s.archiveMeta.eventCount} events)
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-ink/70">
                    {s.stats.total} student{s.stats.total === 1 ? "" : "s"} · {dateTimeFmt.format(new Date(s.startsAt))} · by {s.creatorLabel}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="border border-line bg-signal px-1.5 py-0.5 font-bold text-white">🔴 {s.stats.red}</span>
                  <span className="border border-line bg-amber px-1.5 py-0.5 font-bold text-ink">🟡 {s.stats.yellow}</span>
                  <span className="border border-line bg-phosphor px-1.5 py-0.5 font-bold text-ink">🟢 {s.stats.green}</span>
                  <Link
                    href={`/contest-mode/${s.id}`}
                    className="inline-flex items-center border-2 border-line bg-acm px-2.5 py-1 font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
                  >
                    {s.status === "archived" ? "Pull archive →" : "View audit →"}
                  </Link>
                  {s.status === "ended" && (
                    <form action={archiveContestSessionAction} className="inline">
                      <input type="hidden" name="sessionId" value={s.id} />
                      <ConfirmButton
                        title="ARCHIVE CONTEST SESSION"
                        message={`Compress "${s.title}" into a compact archive now? Granular raw event and snapshot rows will be pruned permanently after compression.`}
                        confirmLabel="ARCHIVE NOW"
                        buttonTitle="Compress events into the compact DB archive now"
                        className="inline-flex items-center border-2 border-line bg-panel px-2.5 py-1 font-semibold text-ink hover:bg-sky/40"
                      >
                        Archive now
                      </ConfirmButton>
                    </form>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Window>
    </div>
  );
}
