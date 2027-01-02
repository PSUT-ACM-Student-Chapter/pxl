"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useTransition } from "react";
import {
  CONTEST_CLASSES,
  getRankTiers,
  tierDisplayName,
  tierForRating,
  type ContestClassId,
  type RankLadderPresetId,
} from "@pxl/rating";
import { Badge, Button, Card, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { dateTimeFmt, fullDateFmt } from "@/components/format";
import { formatRatingDelta } from "@/lib/arena-rating-rules";
import { ArenaDeltaText, ArenaTierBadge, MascotClassIcon } from "./ArenaRatingUi";

const TOGGLE_FOCUS_CLS =
  "focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11";

export type RatingChangeTableRow = {
  userId: string;
  handle: string | null;
  name: string;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  ratedCountAfter?: number;
  meta: Record<string, unknown>;
};

export type PublishPreviewPayload = {
  title: string;
  semesterName: string;
  weight: number;
  warnings: string[];
  skippedSummary: string | null;
  unlinkedOfficial: Array<{ teamId: string; teamName: string }>;
  allTime: RatingChangeTableRow[];
  semester: RatingChangeTableRow[];
};

function formatMetaSummary(meta: Record<string, unknown>, sourceType: "icpc" | "tournament"): string {
  if (sourceType === "tournament") {
    const w = Number(meta.wins ?? 0);
    const l = Number(meta.losses ?? 0);
    const d = Number(meta.draws ?? 0);
    return d > 0 ? `${w}W–${l}L–${d}D` : `${w}W–${l}L`;
  }
  const solved = Number(meta.solved ?? 0);
  const penalty = Number(meta.penalty ?? 0);
  return `${solved} solved · ${penalty}m`;
}

/** Public Rating Changes table with All-Time / Semester toggle (reused on ICPC contests & Tournaments). */
export function ArenaRatingChangesView({
  sourceType,
  semesterName,
  rankLadder,
  provisionalCount,
  allTime,
  semester,
}: {
  sourceType: "icpc" | "tournament";
  semesterName: string | null;
  rankLadder: RankLadderPresetId;
  provisionalCount: number;
  allTime: RatingChangeTableRow[];
  semester: RatingChangeTableRow[];
}) {
  const [track, setTrack] = useState<"all_time" | "semester">("all_time");
  const rows = track === "semester" ? semester : allTime;

  if (allTime.length === 0 && semester.length === 0) {
    return (
      <Inset>
        <p className="text-sm text-ink/70">No rating changes published for this event yet.</p>
      </Inset>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap rounded-[2px] border-2 border-control bg-surface p-0.5"
          role="group"
          aria-label="Rating track"
        >
          <button
            type="button"
            aria-pressed={track === "all_time"}
            onClick={() => setTrack("all_time")}
            className={`cursor-pointer rounded-[1px] px-3 py-1 font-mono text-xs font-semibold transition-colors ${TOGGLE_FOCUS_CLS} ${
              track === "all_time" ? "bg-acm text-white" : "text-ink/75 hover:bg-beige/40"
            }`}
          >
            All-Time ({allTime.length})
          </button>
          <button
            type="button"
            aria-pressed={track === "semester"}
            onClick={() => setTrack("semester")}
            className={`cursor-pointer rounded-[1px] px-3 py-1 font-mono text-xs font-semibold transition-colors ${TOGGLE_FOCUS_CLS} ${
              track === "semester" ? "bg-acm text-white" : "text-ink/75 hover:bg-beige/40"
            }`}
          >
            {semesterName ? `Semester · ${semesterName}` : "Semester"} ({semester.length})
          </button>
        </div>
        <p className="font-mono text-xs text-ink/65">
          {track === "all_time" ? "Career Arena Rating across all semesters" : "Fresh per-semester ladder"}
        </p>
      </div>

      <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line-soft bg-beige/30 font-mono text-xs uppercase text-ink/70">
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Member</th>
              <th className="px-3 py-2">{sourceType === "tournament" ? "Record" : "Score"}</th>
              <th className="px-3 py-2 text-right">Perf</th>
              <th className="px-3 py-2 text-right">Rating</th>
              <th className="px-3 py-2 text-right">Delta</th>
              <th className="px-3 py-2">Tier</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft/60">
            {rows.map((r) => {
              const oldTier = tierForRating(r.oldRating, rankLadder);
              const newTier = tierForRating(r.newRating, rankLadder);
              const promoted = Boolean(oldTier && newTier && newTier.minRating > oldTier.minRating);
              const provisional = r.ratedCountAfter != null && r.ratedCountAfter < provisionalCount;
              return (
                <tr key={r.userId} className="hover:bg-beige/20">
                  <td className="px-3 py-2 font-mono text-xs font-semibold tabular-nums text-ink/75">{r.rank}</td>
                  <td className="px-3 py-2">
                    {r.handle ? (
                      <Link href={`/u/${encodeURIComponent(r.handle)}`} className="font-medium text-ink hover:underline">
                        {r.name} <span className="font-mono text-xs text-ink/60">({r.handle})</span>
                      </Link>
                    ) : (
                      <span className="font-medium text-ink">{r.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-ink/75">{formatMetaSummary(r.meta, sourceType)}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-ink/80">{r.performance}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                    <span className="text-ink/55">{r.oldRating ?? "—"}</span>
                    <span className="mx-1 text-ink/40">→</span>
                    <span className="font-semibold text-ink">{r.newRating}</span>
                  </td>
                  <td className="px-3 py-2 text-right text-xs">
                    <ArenaDeltaText delta={r.delta} oldRating={r.oldRating} />
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <ArenaTierBadge rating={r.newRating} rankLadder={rankLadder} provisional={provisional} />
                      {promoted && newTier ? (
                        <Badge tone="success">▲ {tierDisplayName(newTier, rankLadder)}</Badge>
                      ) : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Unified Admin Preview -> Publish -> Recalculate / Void panel for Solo ICPC & Tournaments. */
export function ArenaRatingPublishPanel({
  sourceType,
  canPublish,
  isPublished,
  existingStatus,
  publishedAtIso,
  rankLadder,
  provisionalCount,
  onPreview,
  onPublish,
  onVoid,
}: {
  sourceType: "icpc" | "tournament";
  canPublish: boolean;
  isPublished: boolean;
  existingStatus: "finalized" | "voided" | null;
  publishedAtIso: string | null;
  rankLadder: RankLadderPresetId;
  provisionalCount: number;
  onPreview: () => Promise<{ ok: true; preview: PublishPreviewPayload } | { ok: false; error: string }>;
  onPublish: (announceDiscord?: boolean) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
  onVoid: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
}) {
  const [pending, startTransition] = useTransition();
  const [pendingAction, setPendingAction] = useState<"preview" | "publish" | "void" | null>(null);
  const [announceDiscord, setAnnounceDiscord] = useState(true);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [preview, setPreview] = useState<PublishPreviewPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const runPreview = () => {
    setError(null);
    setFlash(null);
    setPendingAction("preview");
    startTransition(async () => {
      try {
        const res = await onPreview();
        if (!res.ok) {
          setError(res.error);
          setPreview(null);
        } else {
          setPreview(res.preview);
        }
      } catch (err) {
        setPreview(null);
        setError(err instanceof Error ? err.message : "Could not preview ratings.");
      } finally {
        setPendingAction(null);
      }
    });
  };

  const isBusy = pending || pendingAction !== null;

  const runPublish = () => {
    if (isBusy) return;
    setError(null);
    setFlash(null);
    setPendingAction("publish");
    startTransition(async () => {
      try {
        const res = await onPublish(!isPublished && announceDiscord);
        setConfirmPublish(false);
        if (!res.ok) setError(res.error);
        else {
          setFlash(res.message);
          setPreview(null);
        }
      } catch (err) {
        setConfirmPublish(false);
        setError(err instanceof Error ? err.message : "Could not publish ratings.");
      } finally {
        setPendingAction(null);
      }
    });
  };

  const runVoid = () => {
    if (isBusy) return;
    setError(null);
    setFlash(null);
    setPendingAction("void");
    startTransition(async () => {
      try {
        const res = await onVoid();
        setConfirmVoid(false);
        if (!res.ok) setError(res.error);
        else {
          setFlash(res.message);
          setPreview(null);
        }
      } catch (err) {
        setConfirmVoid(false);
        setError(err instanceof Error ? err.message : "Could not void ratings.");
      } finally {
        setPendingAction(null);
      }
    });
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wide text-title">Rating Publication</h3>
            {isPublished ? (
              <Badge tone="success">PUBLISHED</Badge>
            ) : existingStatus === "voided" ? (
              <Badge tone="warning">VOIDED</Badge>
            ) : (
              <Badge tone="neutral">UNPUBLISHED</Badge>
            )}
          </div>
          <p className="text-xs text-ink/70">
            Preview Elo-MMR deltas before publishing. Recalculating or voiding replays both All-Time and Semester tracks cleanly.
            {publishedAtIso ? ` Last published ${dateTimeFmt.format(new Date(publishedAtIso))}.` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" disabled={isBusy} onClick={runPreview}>
            {pendingAction === "preview" ? "Previewing…" : "Preview Ratings"}
          </Button>
          {canPublish ? (
            <Button type="button" variant="primary" size="sm" disabled={isBusy} onClick={() => setConfirmPublish(true)}>
              {pendingAction === "publish"
                ? isPublished
                  ? "Recalculating…"
                  : "Publishing…"
                : isPublished
                  ? "Recalculate & Republish"
                  : "Publish Ratings"}
            </Button>
          ) : null}
          {canPublish && isPublished ? (
            <Button type="button" variant="danger" size="sm" disabled={isBusy} onClick={() => setConfirmVoid(true)}>
              {pendingAction === "void" ? "Voiding…" : "Void…"}
            </Button>
          ) : null}
        </div>
      </div>

      {canPublish && !isPublished ? (
        <label
          className={`inline-flex min-h-8 items-center gap-2 text-xs text-ink/80 pointer-coarse:min-h-11 ${
            isBusy ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          }`}
        >
          <input
            type="checkbox"
            checked={announceDiscord}
            onChange={(e) => setAnnounceDiscord(e.target.checked)}
            disabled={isBusy}
            className="h-4 w-4 shrink-0 accent-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          />
          <span>Post podium, top gainers &amp; tier promotions to Discord (sent once)</span>
        </label>
      ) : null}

      {!canPublish ? (
        <Inset tone="neutral">
          <p className="text-xs text-ink/70">
            You can preview ratings here. Publishing, recalculating, or voiding requires the <code>ratings.manage</code> permission.
          </p>
        </Inset>
      ) : null}

      {error ? (
        <Inset tone="danger">
          <p className="text-xs font-medium text-signal">{error}</p>
        </Inset>
      ) : null}

      {flash ? (
        <Inset tone="success">
          <p className="text-xs font-medium text-ink">{flash}</p>
        </Inset>
      ) : null}

      {preview ? (
        <div className="space-y-3 border-t border-line-soft pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink/75">
            <Badge tone="info">PREVIEW (NOT SAVED YET)</Badge>
            <span>
              Semester: <strong>{preview.semesterName}</strong> · Weight <code>{preview.weight}</code>
            </span>
          </div>

          {preview.skippedSummary ? (
            <Inset>
              <p className="text-xs text-ink/80">{preview.skippedSummary}</p>
            </Inset>
          ) : null}

          {preview.warnings.map((w, idx) => (
            <Inset key={idx} tone="warning">
              <p className="text-xs text-ink">{w}</p>
            </Inset>
          ))}

          {preview.unlinkedOfficial.length > 0 ? (
            <Inset tone="warning">
              <p className="text-xs font-semibold text-ink">Unlinked official seats (excluded until linked to an Arena account):</p>
              <p className="mt-1 font-mono text-xs text-ink/80">
                {preview.unlinkedOfficial.map((u) => u.teamName).join(", ")}
              </p>
            </Inset>
          ) : null}

          <ArenaRatingChangesView
            sourceType={sourceType}
            semesterName={preview.semesterName}
            rankLadder={rankLadder}
            provisionalCount={provisionalCount}
            allTime={preview.allTime}
            semester={preview.semester}
          />
        </div>
      ) : null}

      <Dialog
        open={confirmPublish}
        onClose={() => {
          if (!isBusy) setConfirmPublish(false);
        }}
        disableClose={isBusy}
        icon="?"
        title={isPublished ? "RECALCULATE & REPUBLISH RATINGS?" : "PUBLISH ARENA RATINGS?"}
        size="sm"
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" disabled={isBusy} onClick={() => setConfirmPublish(false)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={isBusy} onClick={runPublish}>
              {pendingAction === "publish"
                ? isPublished
                  ? "Recalculating…"
                  : "Publishing…"
                : isPublished
                  ? "Confirm Republish"
                  : "Confirm Publish"}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink">
          {isPublished
            ? "Recalculate and republish Arena Ratings for this event? Both All-Time and Semester leaderboards will be replayed and updated immediately."
            : `Publish official Arena Ratings for this event? Both All-Time and Semester ratings will update immediately for all participants.${announceDiscord ? " A podium & top gainers announcement will also be posted to Discord." : ""}`}
        </p>
      </Dialog>

      <Dialog
        open={confirmVoid}
        onClose={() => {
          if (!isBusy) setConfirmVoid(false);
        }}
        title="VOID PUBLISHED ARENA RATINGS?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink/80">
            Voiding marks this event as unrated and replays every remaining finalized event across both All-Time and Semester
            leaderboards. You can republish later if needed.
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={isBusy} onClick={() => setConfirmVoid(false)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" size="sm" disabled={isBusy} onClick={runVoid}>
              {pendingAction === "void" ? "Voiding…" : "Confirm Void"}
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

export type RatingChartPoint = {
  eventId: string;
  sourceType: "icpc" | "tournament" | "minidiv";
  href: string;
  title: string;
  contestClass: ContestClassId | null;
  semesterName: string;
  occurredAt: string;
  rank: number;
  oldRating: number | null;
  newRating: number;
  delta: number;
  performance: number;
  meta: Record<string, unknown>;
};

/** Interactive SVG Arena Rating History Chart (All-Time / Semester toggle + tier bands + keyboard-accessible hover details). */
export function ArenaRatingHistoryChart({
  rankLadder,
  allTimeHistory,
  semesters,
}: {
  rankLadder: RankLadderPresetId;
  allTimeHistory: RatingChartPoint[];
  semesters: Array<{ semesterId: string; semesterName: string; rating: number; maxRating: number; history: RatingChartPoint[] }>;
}) {
  const [mode, setMode] = useState<string>("all_time");
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  const dotRefs = useRef<Array<SVGGElement | null>>([]);

  const activePoints = useMemo(() => {
    if (mode === "all_time") return allTimeHistory;
    return semesters.find((s) => s.semesterId === mode)?.history ?? [];
  }, [mode, allTimeHistory, semesters]);

  const activeIndex = selectedIdx != null && selectedIdx < activePoints.length ? selectedIdx : activePoints.length - 1;
  const activePoint = activePoints[activeIndex] ?? null;

  const tiers = getRankTiers(rankLadder);

  if (allTimeHistory.length === 0) {
    return (
      <Inset>
        <p className="text-sm text-ink/70">No Arena-rated events yet. Join a rated Solo ICPC round or Tournament to start calibrating!</p>
      </Inset>
    );
  }

  const width = 680;
  const height = 230;
  const padL = 44;
  const padR = 18;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const ratings = activePoints.map((p) => p.newRating);
  const rawMin = ratings.length > 0 ? Math.min(...ratings) : 1200;
  const rawMax = ratings.length > 0 ? Math.max(...ratings) : 1800;
  const minY = Math.max(0, Math.floor((rawMin - 120) / 100) * 100);
  const maxY = Math.max(minY + 300, Math.ceil((rawMax + 120) / 100) * 100);

  const xFor = (i: number) => (activePoints.length <= 1 ? padL + plotW / 2 : padL + (i / (activePoints.length - 1)) * plotW);
  const yFor = (r: number) => padT + ((maxY - r) / (maxY - minY)) * plotH;

  const linePath = activePoints.map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.newRating).toFixed(1)}`).join(" ");

  // Horizontal tier background bands
  const bands = tiers
    .map((tier, idx) => {
      const low = Math.max(minY, tier.minRating);
      const nextMin = idx + 1 < tiers.length ? tiers[idx + 1].minRating : maxY + 1000;
      const high = Math.min(maxY, nextMin);
      if (high <= low) return null;
      const bandVar = rankLadder === "pxl" ? `--arena-band-${tier.id}` : `--band-${tier.id}`;
      return { id: tier.id, y: yFor(high), h: yFor(low) - yFor(high), bandVar };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);

  const yTicks: number[] = [];
  const step = maxY - minY > 800 ? 200 : 100;
  for (let v = minY; v <= maxY; v += step) yTicks.push(v);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Rating history track">
          <button
            type="button"
            aria-pressed={mode === "all_time"}
            onClick={() => {
              setMode("all_time");
              setSelectedIdx(null);
              setFocusedIdx(null);
            }}
            className={`cursor-pointer rounded-[2px] border px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${TOGGLE_FOCUS_CLS} ${
              mode === "all_time"
                ? "border-control bg-acm text-white"
                : "border-line-soft bg-surface text-ink/75 hover:bg-beige/40"
            }`}
          >
            All-Time ({allTimeHistory.length})
          </button>
          {semesters.map((s) => (
            <button
              key={s.semesterId}
              type="button"
              aria-pressed={mode === s.semesterId}
              onClick={() => {
                setMode(s.semesterId);
                setSelectedIdx(null);
                setFocusedIdx(null);
              }}
              className={`cursor-pointer rounded-[2px] border px-2.5 py-1 font-mono text-xs font-semibold transition-colors ${TOGGLE_FOCUS_CLS} ${
                mode === s.semesterId
                  ? "border-control bg-acm text-white"
                  : "border-line-soft bg-surface text-ink/75 hover:bg-beige/40"
              }`}
            >
              {s.semesterName} ({s.rating})
            </button>
          ))}
        </div>
      </div>

      {activePoints.length > 0 ? (
        <div className="rounded-[2px] border border-line-soft bg-surface p-2">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-auto w-full select-none"
            role="img"
            aria-label="Arena Rating history chart"
          >
            {/* Tier bands */}
            {bands.map((b) => (
              <rect
                key={b.id}
                x={padL}
                y={b.y}
                width={plotW}
                height={Math.max(0, b.h)}
                fill={`var(${b.bandVar})`}
                opacity={0.75}
              />
            ))}

            {/* Gridlines & Y labels */}
            {yTicks.map((v) => {
              const y = yFor(v);
              return (
                <g key={v}>
                  <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--chart-grid)" strokeWidth={1} />
                  <text x={padL - 6} y={y + 4} textAnchor="end" fontSize={10} fill="var(--chart-label)" className="font-mono">
                    {v}
                  </text>
                </g>
              );
            })}

            {/* Rating trajectory */}
            {activePoints.length > 1 ? (
              <path d={linePath} fill="none" stroke="var(--chart-line)" strokeWidth={2.4} strokeLinejoin="round" />
            ) : null}

            {/* Interactive data points */}
            {activePoints.map((p, i) => {
              const cx = xFor(i);
              const cy = yFor(p.newRating);
              const tier = tierForRating(p.newRating, rankLadder);
              const fill = tier ? `var(${tier.cssVar})` : "var(--chart-line)";
              const selected = i === activeIndex;
              const focused = i === focusedIdx;
              return (
                <g
                  key={p.eventId}
                  ref={(el) => {
                    dotRefs.current[i] = el;
                  }}
                  tabIndex={0}
                  role="button"
                  aria-pressed={selected}
                  aria-label={`${p.title}: ${p.newRating} (${formatRatingDelta(p.delta, p.oldRating)})`}
                  onMouseEnter={() => setSelectedIdx(i)}
                  onFocus={() => {
                    setSelectedIdx(i);
                    setFocusedIdx(i);
                  }}
                  onBlur={() => setFocusedIdx((prev) => (prev === i ? null : prev))}
                  onClick={() => setSelectedIdx(i)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedIdx(i);
                    } else if (e.key === "ArrowLeft" && i > 0) {
                      e.preventDefault();
                      setSelectedIdx(i - 1);
                      setFocusedIdx(i - 1);
                      dotRefs.current[i - 1]?.focus();
                    } else if (e.key === "ArrowRight" && i < activePoints.length - 1) {
                      e.preventDefault();
                      setSelectedIdx(i + 1);
                      setFocusedIdx(i + 1);
                      dotRefs.current[i + 1]?.focus();
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  <circle cx={cx} cy={cy} r={16} fill="transparent" />
                  {focused ? (
                    <circle cx={cx} cy={cy} r={9.5} fill="none" stroke="var(--color-amber)" strokeWidth={2.5} />
                  ) : null}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={selected ? 5.5 : 4}
                    fill={fill}
                    stroke="var(--color-surface)"
                    strokeWidth={selected ? 2.5 : 1.8}
                  />
                </g>
              );
            })}
          </svg>

          {activePoint ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-2 pt-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {activePoint.contestClass ? <MascotClassIcon contestClass={activePoint.contestClass} size={18} /> : null}
                <Link href={activePoint.href} className="font-semibold text-ink hover:underline">
                  {activePoint.title}
                </Link>
                {activePoint.contestClass ? (
                  <Badge tone="neutral">{CONTEST_CLASSES[activePoint.contestClass].name}</Badge>
                ) : (
                  <Badge tone="neutral">{activePoint.sourceType === "tournament" ? "Tournament" : "Mini Div"}</Badge>
                )}
                <span className="font-mono text-ink/60">{fullDateFmt.format(new Date(activePoint.occurredAt))}</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className="text-ink/70">Rank #{activePoint.rank}</span>
                <span className="text-ink/70">Perf {activePoint.performance}</span>
                <span>
                  <span className="text-ink/55">{activePoint.oldRating ?? "—"}</span> → <strong>{activePoint.newRating}</strong>{" "}
                  (<ArenaDeltaText delta={activePoint.delta} oldRating={activePoint.oldRating} />)
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
