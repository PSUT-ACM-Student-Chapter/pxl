"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { dateTimeFmt, dateTimeSecFmt } from "@/components/format";
import { Window } from "@/components/Window";
import type { AuditDetailParticipant, IdeContestScope } from "@/lib/ide-contest";
import type { ArchivedSnapshot, IdeContestVerdict, SimilarityPair } from "@/lib/ide-contest-rules";
import {
  archiveContestSessionAction,
  endContestSessionAction,
  extendContestSessionAction,
  reviewParticipantAction,
} from "../actions";

type SessionInfo = {
  id: string;
  title: string;
  scope: IdeContestScope;
  strictMode: boolean;
  joinCode: string;
  status: "active" | "ended" | "archived";
  startsAt: string;
  endsAt: string;
  retentionDays: number;
};

const VERDICT_STYLE: Record<IdeContestVerdict, { badge: string; border: string; bar: string; label: string; dot: string }> = {
  red: {
    badge: "bg-signal text-white",
    border: "border-signal",
    bar: "bg-signal",
    label: "FLAGGED",
    dot: "🔴",
  },
  yellow: {
    badge: "bg-amber text-ink",
    border: "border-amber",
    bar: "bg-amber",
    label: "REVIEW",
    dot: "🟡",
  },
  green: {
    badge: "bg-phosphor text-ink",
    border: "border-phosphor",
    bar: "bg-phosphor",
    label: "CLEAN",
    dot: "🟢",
  },
};

const EVENT_LABEL: Record<string, string> = {
  external_paste: "External Paste",
  cross_tab_ide_paste: "Cross-Tab IDE Paste",
  internal_paste: "Internal Paste (same tab)",
  code_burst: "Code Burst (non-clipboard)",
  tab_switch: "Tab Switch",
  window_blur: "Window Blur",
  upload_attempt: "Blocked Upload Attempt",
  share_import: "Share Link Import",
  devtools_open: "DevTools Opened",
  template_insert: "Template Inserted",
  code_run: "Code Run",
  session_join: "Joined Contest Mode",
};

const REASON_LABEL: Record<string, { label: string; cls: string }> = {
  run: { label: "RUN", cls: "bg-phosphor/60 text-ink" },
  paste: { label: "AFTER PASTE", cls: "bg-signal text-white" },
  final: { label: "FINAL", cls: "bg-acm text-white" },
  periodic: { label: "AUTOSAVE", cls: "bg-panel text-ink/75" },
};

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function SnapshotReplay({ snapshots }: { snapshots: ArchivedSnapshot[] }) {
  const files = useMemo(() => Array.from(new Set(snapshots.map((s) => s.fileName))), [snapshots]);
  const [selectedFile, setSelectedFile] = useState<string>("all");
  const filtered = useMemo(
    () => (selectedFile === "all" ? snapshots : snapshots.filter((s) => s.fileName === selectedFile)),
    [snapshots, selectedFile],
  );
  const [index, setIndex] = useState(Math.max(0, filtered.length - 1));
  const [playing, setPlaying] = useState(false);

  const safeIndex = Math.min(index, Math.max(0, filtered.length - 1));
  const current = filtered[safeIndex];
  const prev = safeIndex > 0 ? filtered[safeIndex - 1] : null;
  const charDelta = current && prev && prev.fileName === current.fileName ? current.charCount - prev.charCount : null;

  useEffect(() => {
    if (!playing || filtered.length <= 1) return;
    const id = window.setInterval(() => {
      setIndex((cur) => {
        if (cur >= filtered.length - 1) {
          setPlaying(false);
          return cur;
        }
        return cur + 1;
      });
    }, 900);
    return () => window.clearInterval(id);
  }, [playing, filtered.length]);

  if (!current) {
    return <p className="font-mono text-xs text-ink/65">No code snapshots were captured yet.</p>;
  }

  const reasonBadge = REASON_LABEL[current.reason] ?? REASON_LABEL.periodic;

  return (
    <div className="space-y-2.5 border-2 border-line/40 bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <span className="font-bold text-title">CODE REPLAY</span>
          <span className="text-ink/70">
            Snapshot {safeIndex + 1} / {filtered.length}
          </span>
          <span className={`border border-line/40 px-1.5 py-0.5 text-[10px] font-bold ${reasonBadge.cls}`}>
            {reasonBadge.label}
          </span>
          <span className="font-semibold text-ink">{current.fileName}</span>
          <span className="text-ink/60">({current.language})</span>
          <span className="text-ink/70">{dateTimeSecFmt.format(new Date(current.at))}</span>
          <span className="text-ink/70">{current.charCount} chars</span>
          {charDelta !== null && charDelta !== 0 && (
            <span className={`font-bold ${charDelta > 120 ? "text-signal" : charDelta > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-ink/60"}`}>
              {charDelta > 0 ? `+${charDelta}` : charDelta} chars
            </span>
          )}
        </div>
        {files.length > 1 && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setSelectedFile("all");
                setIndex(Math.max(0, snapshots.length - 1));
                setPlaying(false);
              }}
              className={`border border-line px-2 py-0.5 font-mono text-[11px] ${selectedFile === "all" ? "bg-acm font-bold text-white" : "bg-panel text-ink/80"}`}
            >
              All ({snapshots.length})
            </button>
            {files.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setSelectedFile(f);
                  const nextLen = snapshots.filter((s) => s.fileName === f).length;
                  setIndex(Math.max(0, nextLen - 1));
                  setPlaying(false);
                }}
                className={`border border-line px-2 py-0.5 font-mono text-[11px] ${selectedFile === f ? "bg-acm font-bold text-white" : "bg-panel text-ink/80"}`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Slider + transport controls */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setIndex((i) => Math.max(0, i - 1));
          }}
          disabled={safeIndex <= 0}
          className="border-2 border-line bg-panel px-2 py-1 font-mono text-xs font-bold text-ink disabled:opacity-40"
          title="Previous snapshot"
        >
          ⏮
        </button>
        <button
          type="button"
          onClick={() => {
            if (!playing && safeIndex >= filtered.length - 1) setIndex(0);
            setPlaying((p) => !p);
          }}
          disabled={filtered.length <= 1}
          className="border-2 border-line bg-acm px-2.5 py-1 font-mono text-xs font-bold text-white disabled:opacity-40"
        >
          {playing ? "⏸ Pause" : "▶ Play"}
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setIndex((i) => Math.min(filtered.length - 1, i + 1));
          }}
          disabled={safeIndex >= filtered.length - 1}
          className="border-2 border-line bg-panel px-2 py-1 font-mono text-xs font-bold text-ink disabled:opacity-40"
          title="Next snapshot"
        >
          ⏭
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(0, filtered.length - 1)}
          value={safeIndex}
          onChange={(e) => {
            setPlaying(false);
            setIndex(Number(e.target.value));
          }}
          aria-label="Code replay slider"
          className="flex-1 accent-acm"
        />
      </div>

      {/* Monospace code viewer */}
      <pre className="max-h-72 overflow-auto border-2 border-line/30 bg-panel p-3 font-mono text-xs leading-relaxed whitespace-pre text-ink">
        {current.code || "// (empty file)"}
      </pre>
    </div>
  );
}

export function AuditViewer({
  session,
  archived,
  archiveMeta,
  participants,
  similarityPairs = [],
  missingUsers = [],
  selfView = false,
}: {
  session: SessionInfo;
  archived: boolean;
  archiveMeta: { archivedAt: string; rawBytes: number; compressedBytes: number; eventCount: number } | null;
  participants: AuditDetailParticipant[];
  similarityPairs?: SimilarityPair[];
  missingUsers?: { id: string; handle: string | null; name: string; email: string }[];
  selfView?: boolean;
}) {
  const [filter, setFilter] = useState<"all" | IdeContestVerdict>("all");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(() =>
    selfView ? (participants[0]?.id ?? null) : (participants.find((p) => p.verdict === "red")?.id ?? null),
  );
  const [expandedPairIdx, setExpandedPairIdx] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const counts = useMemo(() => {
    let red = 0;
    let yellow = 0;
    let green = 0;
    for (const p of participants) {
      if (p.verdict === "red") red++;
      else if (p.verdict === "yellow") yellow++;
      else green++;
    }
    return { total: participants.length, red, yellow, green };
  }, [participants]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return participants.filter((p) => {
      if (filter !== "all" && p.verdict !== filter) return false;
      if (!q) return true;
      return (p.handle ?? "").toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q);
    });
  }, [participants, filter, query]);

  const copyLink = async () => {
    const url = `${window.location.origin}/api/ide/launch?code=${session.joinCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {}
  };

  return (
    <div className="space-y-6">
      {/* Header controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-[3px] border-line bg-panel p-4 shadow-[4px_4px_0_0_var(--color-shadow)]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {session.status === "active" && (
              <span className="inline-flex items-center gap-1.5 border-2 border-line bg-signal px-2 py-0.5 font-mono text-xs font-bold text-white">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-white" />
                LIVE
              </span>
            )}
            {session.status === "ended" && (
              <span className="border-2 border-line bg-amber px-2 py-0.5 font-mono text-xs font-bold text-ink">ENDED</span>
            )}
            {archived && (
              <span className="border-2 border-line bg-sky px-2 py-0.5 font-mono text-xs font-bold text-ink">ARCHIVED (GZIP)</span>
            )}
            {session.strictMode && (
              <span
                className="border-2 border-line bg-acm px-2 py-0.5 font-mono text-xs font-bold text-white"
                title="Solves only count if the player wrote a real contest file in PXL IDE"
              >
                STRICT MODE
              </span>
            )}
            <span className="font-mono text-xs text-ink/75">
              {!selfView && (
                <>
                  Join code: <strong className="tracking-wider text-ink">{session.joinCode}</strong> ·{" "}
                </>
              )}
              Ends {dateTimeFmt.format(new Date(session.endsAt))}
            </span>
          </div>
          {archiveMeta && !selfView && (
            <p className="font-mono text-xs text-ink/75">
              Compressed {fmtBytes(archiveMeta.rawBytes)} → {fmtBytes(archiveMeta.compressedBytes)} ({archiveMeta.eventCount} events, archived {dateTimeFmt.format(new Date(archiveMeta.archivedAt))}).
            </p>
          )}
        </div>
        {!selfView && (
          <div className="flex flex-wrap items-center gap-2">
            {session.status === "active" && (
              <>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="inline-flex items-center gap-1.5 border-2 border-line bg-surface px-3 py-1.5 font-mono text-xs font-semibold text-ink hover:bg-sky/40"
                >
                  {copied ? "✓ Copied IDE link" : "🔗 Copy join link"}
                </button>
                <form action={extendContestSessionAction} className="inline">
                  <input type="hidden" name="sessionId" value={session.id} />
                  <input type="hidden" name="minutes" value="30" />
                  <button
                    type="submit"
                    className="inline-flex items-center border-2 border-line bg-surface px-3 py-1.5 font-mono text-xs font-semibold text-ink hover:bg-phosphor/30"
                  >
                    +30 min
                  </button>
                </form>
                <form action={endContestSessionAction} className="inline">
                  <input type="hidden" name="sessionId" value={session.id} />
                  <ConfirmButton
                    title="END CONTEST MODE SESSION"
                    message={`End live Contest Mode session "${session.title}" now? All enrolled students will leave proctoring mode immediately. This cannot be undone.`}
                    confirmLabel="END SESSION"
                    className="inline-flex items-center border-2 border-signal bg-signal/15 px-3 py-1.5 font-mono text-xs font-bold text-signal hover:bg-signal hover:text-white"
                  >
                    ■ End session
                  </ConfirmButton>
                </form>
              </>
            )}
            {session.status === "ended" && !archived && (
              <form action={archiveContestSessionAction} className="inline">
                <input type="hidden" name="sessionId" value={session.id} />
                <ConfirmButton
                  title="ARCHIVE CONTEST SESSION"
                  message={`Compress "${session.title}" into a compact archive now? Granular raw event and snapshot rows will be pruned permanently after compression.`}
                  confirmLabel="ARCHIVE NOW"
                  buttonTitle="Compress granular events and snapshots into a compact archive row"
                  className="inline-flex items-center border-2 border-line bg-acm px-3 py-1.5 font-mono text-xs font-bold text-white shadow-[2px_2px_0_0_var(--color-shadow)] hover:brightness-110"
                >
                  📦 Archive now
                </ConfirmButton>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Summary KPI cards (managers only) */}
      {!selfView && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`border-[3px] border-line bg-surface p-3 text-left transition ${filter === "all" ? "ring-4 ring-acm/40" : ""}`}
          >
            <span className="block font-pixel text-[8px] tracking-widest text-ink/70">PARTICIPANTS</span>
            <span className="mt-1 block font-pixel text-xl text-title">{counts.total}</span>
            <span className="block font-term text-base text-ink/70">verified Arena users</span>
          </button>
          <button
            type="button"
            onClick={() => setFilter("red")}
            className={`border-[3px] border-signal bg-surface p-3 text-left transition ${filter === "red" ? "ring-4 ring-signal/40" : ""}`}
          >
            <span className="block font-pixel text-[8px] tracking-widest text-signal">🔴 RED · FLAGGED</span>
            <span className="mt-1 block font-pixel text-xl text-signal">{counts.red}</span>
            <span className="block font-term text-base text-ink/70">score 55–100</span>
          </button>
          <button
            type="button"
            onClick={() => setFilter("yellow")}
            className={`border-[3px] border-amber bg-surface p-3 text-left transition ${filter === "yellow" ? "ring-4 ring-amber/40" : ""}`}
          >
            <span className="block font-pixel text-[8px] tracking-widest text-ink/80">🟡 YELLOW · REVIEW</span>
            <span className="mt-1 block font-pixel text-xl text-title">{counts.yellow}</span>
            <span className="block font-term text-base text-ink/70">score 25–54</span>
          </button>
          <button
            type="button"
            onClick={() => setFilter("green")}
            className={`border-[3px] border-phosphor bg-surface p-3 text-left transition ${filter === "green" ? "ring-4 ring-phosphor/40" : ""}`}
          >
            <span className="block font-pixel text-[8px] tracking-widest text-ink/80">🟢 GREEN · CLEAN</span>
            <span className="mt-1 block font-pixel text-xl text-title">{counts.green}</span>
            <span className="block font-term text-base text-ink/70">score 0–24</span>
          </button>
        </div>
      )}

      {/* Code Similarity Check (managers only) */}
      {!selfView && similarityPairs.length > 0 && (
        <Window title={`CODE SIMILARITY CHECK (${similarityPairs.length} PAIRS ≥ 60%)`}>
          <p className="mb-3 font-mono text-xs text-ink/75">
            Compares players&apos; final snapshots using identifier- and comment-normalized token 5-grams. Click any pair to compare side by side.
          </p>
          <div className="space-y-2">
            {similarityPairs.map((pair, idx) => {
              const high = pair.similarity >= 85;
              const open = expandedPairIdx === idx;
              return (
                <div
                  key={`${pair.userA.userId}-${pair.userB.userId}-${idx}`}
                  className={`border-[3px] ${high ? "border-signal" : "border-amber"} bg-surface`}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedPairIdx(open ? null : idx)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 p-2.5 text-left font-mono text-xs hover:bg-panel/60"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`border-2 border-line px-2 py-0.5 font-bold ${high ? "bg-signal text-white" : "bg-amber text-ink"}`}>
                        {pair.similarity}% MATCH
                      </span>
                      <strong className="text-title">{pair.userA.handle ? `@${pair.userA.handle}` : pair.userA.name}</strong>
                      <span className="text-ink/60">({pair.userA.fileName})</span>
                      <span className="text-ink/50">↔</span>
                      <strong className="text-title">{pair.userB.handle ? `@${pair.userB.handle}` : pair.userB.name}</strong>
                      <span className="text-ink/60">({pair.userB.fileName})</span>
                      <span className="border border-line/40 bg-panel px-1.5 py-0.5 text-[10px] uppercase">{pair.language}</span>
                    </div>
                    <span className="text-ink/70">{open ? "Hide diff ▲" : "Compare ▼"}</span>
                  </button>
                  {open && (
                    <div className="grid gap-3 border-t-2 border-line/30 bg-panel/40 p-3 md:grid-cols-2">
                      <div className="min-w-0">
                        <p className="mb-1 font-mono text-xs font-bold text-title">
                          {pair.userA.handle ? `@${pair.userA.handle}` : pair.userA.name} · {pair.userA.fileName}
                        </p>
                        <pre className="max-h-72 overflow-auto border border-line/30 bg-surface p-2 font-mono text-[11px] whitespace-pre text-ink">
                          {pair.codeA}
                        </pre>
                      </div>
                      <div className="min-w-0">
                        <p className="mb-1 font-mono text-xs font-bold text-title">
                          {pair.userB.handle ? `@${pair.userB.handle}` : pair.userB.name} · {pair.userB.fileName}
                        </p>
                        <pre className="max-h-72 overflow-auto border border-line/30 bg-surface p-2 font-mono text-[11px] whitespace-pre text-ink">
                          {pair.codeB}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Window>
      )}

      {/* Participant Audit Table */}
      <Window title={selfView ? "MY CONTEST TIMELINE & REPLAY" : `PARTICIPANT AUDIT (${visible.length})`}>
        {!selfView && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by handle, name, or email…"
              className="field max-w-sm"
            />
            <span className="font-mono text-xs text-ink/70">
              External pastes (especially right after a tab switch), cross-tab IDE pastes, code bursts, and multi-device sharing weigh heaviest. Normal tab switching has a 10-switch grace allowance.
            </span>
          </div>
        )}

        {visible.length === 0 ? (
          <p className="py-6 text-center font-term text-lg text-ink/70">
            &gt;{" "}
            {selfView
              ? "You haven't opened PXL IDE during this session yet."
              : participants.length === 0
                ? "No students have entered Contest Mode in PXL IDE yet."
                : "No participants match this filter."}
          </p>
        ) : (
          <div className="space-y-3">
            {visible.map((p) => {
              const st = VERDICT_STYLE[p.verdict];
              const isOpen = selfView || expandedId === p.id;
              return (
                <div key={p.id} className={`border-[3px] ${st.border} bg-surface`}>
                  <button
                    type="button"
                    onClick={() => !selfView && setExpandedId(isOpen ? null : p.id)}
                    className={`flex w-full flex-wrap items-center justify-between gap-3 p-3 text-left ${selfView ? "cursor-default" : "hover:bg-panel/60"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`border-2 border-line px-2 py-0.5 font-mono text-xs font-bold ${st.badge}`}>
                          {st.dot} {st.label} · {p.score}/100
                        </span>
                        <span className="font-mono text-sm font-bold text-title">
                          {p.handle ? `@${p.handle}` : p.name}
                        </span>
                        {p.handle && <span className="font-mono text-xs text-ink/65">{p.name}</span>}
                        {session.strictMode && (
                          <span
                            className={`border border-line px-1.5 py-0.5 font-mono text-[11px] font-bold ${p.hasRealContestFile ? "bg-phosphor/60 text-ink" : "bg-signal/15 text-signal"}`}
                          >
                            {p.hasRealContestFile ? "✓ REAL CONTEST FILE" : "✕ NO IDE FILE"}
                          </span>
                        )}
                        {p.deviceCount > 1 && (
                          <span className="border border-signal bg-signal/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-signal">
                            ⚠ {p.deviceCount} devices
                          </span>
                        )}
                        {p.reviewStatus !== "pending" && (
                          <span className={`border border-line px-1.5 py-0.5 font-mono text-[11px] font-bold ${p.reviewStatus === "cleared" ? "bg-phosphor/60" : "bg-signal text-white"}`}>
                            {p.reviewStatus === "cleared" ? "✓ CLEARED" : "⚑ CONFIRMED"}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-xs text-ink/80">
                        {p.summary.reasons.join(" · ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="hidden w-24 sm:block">
                        <div className="h-2.5 w-full border border-line bg-panel">
                          <div className={`h-full ${st.bar}`} style={{ width: `${p.score}%` }} />
                        </div>
                      </div>
                      <span className="font-mono text-xs text-ink/70">
                        {p.snapshots.length} snaps · {p.events.length} events {!selfView && (isOpen ? "▲" : "▼")}
                      </span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t-2 border-line/30 bg-panel/40 p-3 space-y-3">
                      {/* Quick metrics */}
                      <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-ink/80">
                        <span>Joined: {dateTimeSecFmt.format(new Date(p.joinedAt))}</span>
                        <span>Last seen: {dateTimeSecFmt.format(new Date(p.lastSeenAt))}</span>
                        <span>External paste chars: <strong>{p.summary.totalExternalPasteChars}</strong></span>
                        <span>Cross-tab IDE paste chars: <strong>{p.summary.totalCrossTabPasteChars}</strong></span>
                        <span>Runs: <strong>{p.summary.runCount}</strong></span>
                        {p.handle && !selfView && (
                          <Link href={`/u/${encodeURIComponent(p.handle)}`} className="text-acm underline">
                            Arena profile ↗
                          </Link>
                        )}
                      </div>

                      {/* Code Replay Slider */}
                      {p.snapshots.length > 0 && <SnapshotReplay snapshots={p.snapshots} />}

                      {/* Manager review form (for live/ended sessions, managers only) */}
                      {!archived && !selfView && (
                        <form action={reviewParticipantAction} className="flex flex-wrap items-center gap-2 border-2 border-line/30 bg-surface p-2.5">
                          <input type="hidden" name="sessionId" value={session.id} />
                          <input type="hidden" name="userId" value={p.userId} />
                          <select name="reviewStatus" defaultValue={p.reviewStatus} className="border-2 border-line bg-panel px-2 py-1 font-mono text-xs">
                            <option value="pending">Pending review</option>
                            <option value="cleared">Cleared (false alarm)</option>
                            <option value="confirmed">Confirmed flag</option>
                          </select>
                          <input
                            name="reviewNote"
                            defaultValue={p.reviewNote ?? ""}
                            placeholder="Add manager note…"
                            maxLength={300}
                            className="min-w-48 flex-1 border-2 border-line bg-panel px-2 py-1 font-mono text-xs"
                          />
                          <button
                            type="submit"
                            className="border-2 border-line bg-acm px-3 py-1 font-mono text-xs font-bold text-white hover:brightness-110"
                          >
                            Save review
                          </button>
                        </form>
                      )}

                      {/* Event timeline */}
                      <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                        {p.events.length === 0 ? (
                          <p className="font-mono text-xs text-ink/60">No granular events logged.</p>
                        ) : (
                          p.events.map((ev, idx) => {
                            const sevTone =
                              ev.severity === "critical"
                                ? "bg-signal text-white"
                                : ev.severity === "high"
                                  ? "bg-signal/80 text-white"
                                  : ev.severity === "medium"
                                    ? "bg-amber text-ink"
                                    : ev.severity === "low"
                                      ? "bg-sky text-ink"
                                      : "bg-panel text-ink/75";
                            const blurCorrelated = typeof ev.meta.blurGapMs === "number" && ev.meta.blurGapMs <= 30_000;
                            return (
                              <div key={idx} className="border border-line/30 bg-surface p-2 font-mono text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-ink/60">{dateTimeSecFmt.format(new Date(ev.at))}</span>
                                  <span className={`px-1.5 py-0.5 text-[10px] font-bold uppercase ${sevTone}`}>{ev.severity}</span>
                                  <strong>{EVENT_LABEL[ev.type] ?? ev.type}</strong>
                                  {ev.points > 0 && <span className="text-signal font-bold">+{ev.points} pts</span>}
                                  {typeof ev.meta.chars === "number" && ev.meta.chars > 0 && (
                                    <span className="text-ink/75">
                                      {ev.meta.chars} chars{ev.meta.lines ? ` / ${ev.meta.lines} lines` : ""}
                                    </span>
                                  )}
                                  {blurCorrelated && (
                                    <span className="border border-signal bg-signal/15 px-1 text-[10px] font-bold text-signal">
                                      {Math.round(ev.meta.blurGapMs! / 1000)}s after tab switch
                                    </span>
                                  )}
                                  {typeof ev.meta.awayMs === "number" && ev.meta.awayMs >= 5000 && (
                                    <span className="text-ink/70">away {Math.round(ev.meta.awayMs / 1000)}s</span>
                                  )}
                                  {ev.meta.fileName && <span className="text-ink/60">[{ev.meta.fileName}]</span>}
                                </div>
                                {ev.meta.snippet && (
                                  <pre className="mt-1.5 max-h-24 overflow-auto border border-line/20 bg-panel p-1.5 text-[11px] whitespace-pre-wrap text-ink/85">
                                    {ev.meta.snippet}
                                  </pre>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Window>

      {!selfView && missingUsers.length > 0 && (
        <Window title={`NOT IN PXL IDE YET (${missingUsers.length})`}>
          <p className="mb-3 font-mono text-xs text-ink/75">
            These targeted students have not opened PXL IDE during this session yet (check if they are using an external IDE instead).
          </p>
          <div className="flex flex-wrap gap-2">
            {missingUsers.map((u) => (
              <span key={u.id} className="border-2 border-amber bg-amber/15 px-2.5 py-1 font-mono text-xs text-ink">
                ⚠ {u.handle ? `@${u.handle}` : u.name}
                {u.handle && <span className="ml-1 text-ink/65">({u.name})</span>}
              </span>
            ))}
          </div>
        </Window>
      )}
    </div>
  );
}
