"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildSubmissionTimeline,
  formatAnalyticsCsv,
  type AnalyticsApiPayload,
  type AnalyticsProblemAnomaly,
  type TimelineBucket,
} from "@/lib/icpc-analytics";

type ScopeMode = "total" | "problem" | "team";
type TimePeriodPreset = "full" | "30m" | "60m" | "2h" | "freeze" | "custom";
type BucketSize = 5 | 10 | 15 | 30;
type DisplayMode = "interval" | "cumulative";

const REFRESH_INTERVAL_MS = 15_000;

const BUCKET_SIZES: readonly BucketSize[] = [5, 10, 15, 30];

const ANOMALY_BADGE: Record<AnalyticsProblemAnomaly, { label: string; className: string }> = {
  ce_spike: {
    label: "CE SPIKE",
    className:
      "border-violet-600/80 bg-violet-500/15 text-violet-900 dark:border-violet-400/70 dark:bg-violet-500/20 dark:text-violet-200",
  },
  tle_spike: {
    label: "TLE SPIKE",
    className:
      "border-amber-600/80 bg-amber-500/20 text-amber-950 dark:border-amber-400/70 dark:bg-amber-500/20 dark:text-amber-200",
  },
  zero_ac_high_attempts: {
    label: "0 AC",
    className: "border-signal bg-signal/15 text-rose-800 dark:text-rose-200",
  },
};

function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const totalSec = Math.round(ms / 1_000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

function formatDesk(lab: string | null, seat: string | null): string | null {
  const parts = [lab, seat].filter((v): v is string => Boolean(v && v.trim()));
  return parts.length > 0 ? parts.join(" · ") : null;
}

function safeFileSlug(slug: string): string {
  return slug.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "contest";
}

function triggerBlobDownload(content: string, mimeType: string, filename: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function computeNiceTicks(maxValue: number): number[] {
  if (maxValue <= 4) {
    const out: number[] = [];
    for (let i = 0; i <= Math.max(1, maxValue); i++) out.push(i);
    return out;
  }
  const roughStep = maxValue / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const norm = roughStep / magnitude;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = Math.max(1, niceNorm * magnitude);
  const top = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) {
    ticks.push(v);
  }
  return ticks;
}

export function ContestAnalyticsPanel({
  slug,
  compact = false,
  defaultExpanded = false,
  contestStatus,
  onClose,
}: {
  slug: string;
  compact?: boolean;
  defaultExpanded?: boolean;
  contestStatus?: string;
  onClose?: () => void;
}) {
  const [expanded, setExpanded] = useState(onClose ? true : defaultExpanded);
  const [data, setData] = useState<AnalyticsApiPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Interactive client-side filter state (zero server requests on change)
  const [scope, setScope] = useState<ScopeMode>("total");
  const [selectedProblemId, setSelectedProblemId] = useState<string>("");
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [teamSearch, setTeamSearch] = useState<string>("");
  const [periodPreset, setPeriodPreset] = useState<TimePeriodPreset>("full");
  const [customStartMin, setCustomStartMin] = useState<string>("0");
  const [customEndMin, setCustomEndMin] = useState<string>("300");
  const [bucketMin, setBucketMin] = useState<BucketSize>(10);
  const [displayMode, setDisplayMode] = useState<DisplayMode>("interval");
  const [hoveredBucketIdx, setHoveredBucketIdx] = useState<number | null>(null);
  const [pinnedBucketIdx, setPinnedBucketIdx] = useState<number | null>(null);

  const hasLoadedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const barRefs = useRef<Array<SVGGElement | null>>([]);

  const fetchAnalytics = useCallback(
    async (opts?: { manual?: boolean }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!hasLoadedRef.current) {
        setLoading(true);
      } else if (opts?.manual) {
        setRefreshing(true);
      }
      try {
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/analytics`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const json = (await res.json().catch(() => null)) as
          | (Partial<AnalyticsApiPayload> & { error?: string })
          | null;
        if (!res.ok || !json?.ok || !json.contest || !json.summary || !Array.isArray(json.events)) {
          setError(json?.error ?? `Analytics request failed (HTTP ${res.status}).`);
          return;
        }
        hasLoadedRef.current = true;
        setData(json as AnalyticsApiPayload);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Network error loading contest analytics.");
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [slug],
  );

  const isEndedOrArchived = (data?.contest.status ?? contestStatus) === "ended" || (data?.contest.status ?? contestStatus) === "archived";
  const isEndedRef = useRef(isEndedOrArchived);
  useEffect(() => {
    isEndedRef.current = isEndedOrArchived;
  }, [isEndedOrArchived]);

  // Zero polling when collapsed; fetch once on ended/archived contests; pause while tab is hidden
  useEffect(() => {
    if (!expanded) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }

    let cancelled = false;
    let loopGen = 0;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delayMs: number, gen: number) => {
      if (cancelled || gen !== loopGen) return;
      if (timerId !== undefined) clearTimeout(timerId);
      timerId = setTimeout(async () => {
        if (!document.hidden) {
          await fetchAnalytics();
        }
        if (cancelled || gen !== loopGen || isEndedRef.current) return;
        schedule(REFRESH_INTERVAL_MS, gen);
      }, delayMs);
    };

    const onVisChange = () => {
      if (!document.hidden && !cancelled && !isEndedRef.current) {
        schedule(0, ++loopGen);
      }
    };

    schedule(0, ++loopGen);
    document.addEventListener("visibilitychange", onVisChange);
    return () => {
      cancelled = true;
      loopGen++;
      if (timerId !== undefined) clearTimeout(timerId);
      abortRef.current?.abort();
      abortRef.current = null;
      document.removeEventListener("visibilitychange", onVisChange);
    };
  }, [expanded, fetchAnalytics]);

  const sortedProblems = useMemo(
    () =>
      data
        ? [...data.problems].sort((a, b) => a.letter.localeCompare(b.letter, undefined, { numeric: true }))
        : [],
    [data],
  );

  const sortedTeams = useMemo(
    () => (data ? [...data.teams].sort((a, b) => a.name.localeCompare(b.name)) : []),
    [data],
  );

  const filteredTeams = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return sortedTeams;
    return sortedTeams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.lab ?? "").toLowerCase().includes(q) ||
        (t.seat ?? "").toLowerCase().includes(q),
    );
  }, [sortedTeams, teamSearch]);

  const effectiveProblemId = useMemo(() => {
    if (sortedProblems.length === 0) return "";
    if (selectedProblemId && sortedProblems.some((p) => p.id === selectedProblemId)) {
      return selectedProblemId;
    }
    return sortedProblems[0].id;
  }, [sortedProblems, selectedProblemId]);

  const effectiveTeamId = useMemo(() => {
    if (filteredTeams.length === 0) return "";
    if (selectedTeamId && filteredTeams.some((t) => t.id === selectedTeamId)) {
      return selectedTeamId;
    }
    return filteredTeams[0].id;
  }, [filteredTeams, selectedTeamId]);

  const durationMin = Math.max(10, Math.ceil(data?.contest.durationMin ?? 300));
  const freezeMinutesBeforeEnd = Math.max(0, data?.contest.freezeMinutesBeforeEnd ?? 0);
  const effectiveStatus = data?.contest.status ?? contestStatus ?? "draft";
  const effectivePeriodPreset: TimePeriodPreset =
    periodPreset === "freeze" && freezeMinutesBeforeEnd <= 0 ? "full" : periodPreset;

  const customRangeInvalid = useMemo(() => {
    if (effectivePeriodPreset !== "custom") return false;
    const parsedStart = Number.parseInt(customStartMin, 10);
    const parsedEnd = Number.parseInt(customEndMin, 10);
    return Number.isFinite(parsedStart) && Number.isFinite(parsedEnd) && parsedEnd <= parsedStart;
  }, [effectivePeriodPreset, customStartMin, customEndMin]);

  const timeRange = useMemo(() => {
    const elapsed = data?.contest.elapsedMin ?? 0;
    const anchorEnd =
      effectiveStatus === "running" && elapsed > 0
        ? Math.max(10, Math.min(durationMin, Math.ceil(elapsed)))
        : durationMin;

    if (effectivePeriodPreset === "30m") {
      return { startMin: Math.max(0, anchorEnd - 30), endMin: anchorEnd };
    }
    if (effectivePeriodPreset === "60m") {
      return { startMin: Math.max(0, anchorEnd - 60), endMin: anchorEnd };
    }
    if (effectivePeriodPreset === "2h") {
      return { startMin: Math.max(0, anchorEnd - 120), endMin: anchorEnd };
    }
    if (effectivePeriodPreset === "freeze") {
      const span = freezeMinutesBeforeEnd > 0 ? freezeMinutesBeforeEnd : 60;
      return { startMin: Math.max(0, durationMin - span), endMin: durationMin };
    }
    if (effectivePeriodPreset === "custom") {
      const parsedStart = Number.parseInt(customStartMin, 10);
      const parsedEnd = Number.parseInt(customEndMin, 10);
      const startMin = Number.isFinite(parsedStart) ? Math.max(0, parsedStart) : 0;
      const endMin =
        Number.isFinite(parsedEnd) && parsedEnd > startMin ? parsedEnd : Math.max(startMin + bucketMin, durationMin);
      return { startMin, endMin };
    }
    return { startMin: 0, endMin: durationMin };
  }, [
    data?.contest.elapsedMin,
    effectiveStatus,
    durationMin,
    effectivePeriodPreset,
    freezeMinutesBeforeEnd,
    customStartMin,
    customEndMin,
    bucketMin,
  ]);

  const timeline = useMemo(() => {
    const events = data?.events ?? [];
    return buildSubmissionTimeline(events, {
      scope,
      problemId: scope === "problem" ? effectiveProblemId : undefined,
      teamId: scope === "team" ? effectiveTeamId : undefined,
      startMin: timeRange.startMin,
      endMin: timeRange.endMin,
      bucketMin,
      mode: displayMode,
    });
  }, [data?.events, scope, effectiveProblemId, effectiveTeamId, timeRange.startMin, timeRange.endMin, bucketMin, displayMode]);

  const activeBucketIdx = hoveredBucketIdx ?? pinnedBucketIdx;
  const activeBucket: TimelineBucket | null =
    activeBucketIdx !== null && activeBucketIdx >= 0 && activeBucketIdx < timeline.buckets.length
      ? timeline.buckets[activeBucketIdx]
      : null;

  const anomalyCount = useMemo(
    () => (data ? data.summary.problems.filter((p) => p.anomaly !== null).length : 0),
    [data],
  );

  const selectedProblemObj = sortedProblems.find((p) => p.id === effectiveProblemId) ?? null;
  const selectedTeamObj = sortedTeams.find((t) => t.id === effectiveTeamId) ?? null;

  const scopeLabel =
    scope === "problem" && selectedProblemObj
      ? `Problem ${selectedProblemObj.letter}`
      : scope === "team" && selectedTeamObj
        ? selectedTeamObj.name
        : "All Submissions";

  function handleExportCsv() {
    if (!data) return;
    const csv = formatAnalyticsCsv(timeline, data.summary.problems);
    triggerBlobDownload(csv, "text/csv;charset=utf-8", `${safeFileSlug(slug)}-analytics.csv`);
  }

  function handleExportJson() {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      contest: data.contest,
      filters: {
        scope,
        scopeLabel,
        problemId: scope === "problem" ? effectiveProblemId : null,
        teamId: scope === "team" ? effectiveTeamId : null,
        periodPreset: effectivePeriodPreset,
        startMin: timeRange.startMin,
        endMin: timeRange.endMin,
        bucketMin,
        displayMode,
      },
      timeline,
      summary: data.summary,
    };
    triggerBlobDownload(
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
      `${safeFileSlug(slug)}-analytics.json`,
    );
  }

  // SVG chart dimensions & scale
  const chartW = 760;
  const chartH = compact ? 184 : 224;
  const pad = { top: 16, right: 16, bottom: 28, left: 40 };
  const plotW = chartW - pad.left - pad.right;
  const plotH = chartH - pad.top - pad.bottom;

  const maxBucketTotal = useMemo(
    () => timeline.buckets.reduce((m, b) => (b.total > m ? b.total : m), 0),
    [timeline.buckets],
  );
  const yTicks = useMemo(() => computeNiceTicks(Math.max(1, maxBucketTotal)), [maxBucketTotal]);
  const yMax = yTicks[yTicks.length - 1] || 1;

  const xLabelEvery = useMemo(() => {
    const n = timeline.buckets.length;
    if (n <= 10) return 1;
    return Math.ceil(n / 9);
  }, [timeline.buckets.length]);

  const freezeMarkerX = useMemo(() => {
    if (freezeMinutesBeforeEnd <= 0) return null;
    const freezeAtMin = durationMin - freezeMinutesBeforeEnd;
    if (freezeAtMin <= timeRange.startMin || freezeAtMin >= timeRange.endMin) return null;
    const span = Math.max(1, timeRange.endMin - timeRange.startMin);
    return pad.left + ((freezeAtMin - timeRange.startMin) / span) * plotW;
  }, [freezeMinutesBeforeEnd, durationMin, timeRange.startMin, timeRange.endMin, pad.left, plotW]);

  const panelPadding = compact ? "p-3.5" : "p-5";
  const lastUpdatedTime = data
    ? new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(data.generatedAtMs)
    : null;

  return (
    <section
      aria-label="Live Contest Analytics"
      className={`border-2 border-line bg-panel shadow-pixel-sm ${expanded ? "space-y-4" : ""} ${panelPadding}`}
    >
      {/* Collapsible Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {onClose ? (
            <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-title">
              <span>📊 Live Contest Analytics</span>
            </span>
          ) : (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-title hover:text-acm-dark focus-visible:outline-2 focus-visible:outline-acm"
            >
              <span>{expanded ? "▼" : "▶"}</span>
              <span>📊 Live Contest Analytics</span>
            </button>
          )}

          {expanded && effectiveStatus === "running" && (
            <span className="border border-emerald-600/80 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-900 dark:border-emerald-400/70 dark:text-emerald-200">
              ● 15s LIVE
            </span>
          )}

          {data && (
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink/75">
              <span className="border border-line/30 bg-surface px-1.5 py-0.5 tabular-nums">
                {data.summary.totals.totalSubs} subs
              </span>
              <span className="border border-line/30 bg-surface px-1.5 py-0.5 tabular-nums">
                {data.summary.totals.totalSubs > 0
                  ? `${Math.round((data.summary.totals.totalAc / data.summary.totals.totalSubs) * 1000) / 10}% AC`
                  : "0% AC"}
              </span>
              {anomalyCount > 0 && (
                <span className="border border-amber-600/80 bg-amber-500/20 px-1.5 py-0.5 font-bold text-amber-950 dark:border-amber-400/70 dark:text-amber-200">
                  ⚠ {anomalyCount} anomal{anomalyCount === 1 ? "y" : "ies"}
                </span>
              )}
              {data.summary.radar.length > 0 && (
                <span className="border border-signal/80 bg-signal/15 px-1.5 py-0.5 font-bold text-rose-800 dark:text-rose-200">
                  📡 {data.summary.radar.length} radar
                </span>
              )}
            </div>
          )}

          {!expanded && !data && (
            <span className="font-mono text-[11px] text-ink/65">
              Timeline, solve funnel, latency &amp; ops radar (loads on expand)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          {expanded && lastUpdatedTime && (
            <span className="hidden sm:inline text-[10px] text-ink/60 tabular-nums">
              Updated {lastUpdatedTime}
            </span>
          )}
          {expanded && data && (
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                title="Download filtered timeline and problem funnel as CSV"
                className="border border-line/45 bg-surface px-2 py-1 font-bold text-ink hover:border-line"
              >
                ⬇ CSV
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                title="Download filtered timeline and full analytics summary as JSON"
                className="border border-line/45 bg-surface px-2 py-1 font-bold text-ink hover:border-line"
              >
                ⬇ JSON
              </button>
            </>
          )}
          {expanded && (
            <button
              type="button"
              disabled={loading || refreshing}
              onClick={() => void fetchAnalytics({ manual: true })}
              className="border border-line/45 bg-surface px-2 py-1 font-bold text-ink hover:border-line disabled:opacity-50"
            >
              {loading || refreshing ? "↻ LOADING…" : "↻ REFRESH"}
            </button>
          )}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="border-2 border-line/60 bg-surface px-2.5 py-1 font-bold uppercase text-ink hover:border-line"
            >
              ✕ Close
            </button>
          ) : (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="border-2 border-line/60 bg-surface px-2.5 py-1 font-bold uppercase text-ink hover:border-line"
            >
              {expanded ? "Collapse ▲" : "Expand ▼"}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-line/25 pt-4">
          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-2 border-signal bg-signal/15 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void fetchAnalytics({ manual: true })}
                className="border border-signal bg-surface px-2 py-0.5 font-bold text-ink hover:border-line"
              >
                Retry
              </button>
            </div>
          )}

          {data?.domjudgeError && (
            <div
              role="status"
              className="border border-amber-600/80 bg-amber-500/15 px-3 py-2 font-mono text-xs text-amber-950 dark:border-amber-400/70 dark:text-amber-200"
            >
              ⚠ Partial DOMjudge sync: {data.domjudgeError}
            </div>
          )}

          {loading && !data ? (
            <div className="space-y-3 py-4 font-mono text-xs text-ink/70" role="status" aria-live="polite">
              <div className="grid gap-2 grid-cols-2 sm:grid-cols-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse motion-reduce:animate-none border border-line/30 bg-surface/70"
                  />
                ))}
              </div>
              <div className="h-44 animate-pulse motion-reduce:animate-none border border-line/30 bg-surface/70" />
              <p>Loading live submission timeline &amp; contest analytics…</p>
            </div>
          ) : data ? (
            <>
              {/* 1. Filter Toolbar */}
              <div className="space-y-2.5 border border-line/35 bg-surface p-3 font-mono text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Scope selector */}
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Analytics scope">
                    <span className="mr-1 text-[10px] font-bold uppercase text-ink/60">Scope:</span>
                    {(
                      [
                        { id: "total", label: "Total" },
                        { id: "problem", label: "By Problem" },
                        { id: "team", label: "By Team" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={scope === opt.id}
                        onClick={() => {
                          setScope(opt.id);
                          setPinnedBucketIdx(null);
                        }}
                        className={`border px-2 py-1 text-[11px] font-bold transition-colors ${
                          scope === opt.id
                            ? "border-line bg-acm text-white"
                            : "border-line/35 bg-panel text-ink hover:border-line"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Bucket Size selector */}
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Bucket size">
                    <span className="mr-1 text-[10px] font-bold uppercase text-ink/60">Bucket:</span>
                    {BUCKET_SIZES.map((size) => (
                      <button
                        key={size}
                        type="button"
                        aria-pressed={bucketMin === size}
                        onClick={() => {
                          setBucketMin(size);
                          setPinnedBucketIdx(null);
                        }}
                        className={`border px-2 py-1 text-[11px] font-bold tabular-nums transition-colors ${
                          bucketMin === size
                            ? "border-line bg-acm text-white"
                            : "border-line/35 bg-panel text-ink hover:border-line"
                        }`}
                      >
                        {size}m
                      </button>
                    ))}
                  </div>

                  {/* Display Mode selector */}
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Display mode">
                    <span className="mr-1 text-[10px] font-bold uppercase text-ink/60">Mode:</span>
                    {(
                      [
                        { id: "interval", label: "Per Interval" },
                        { id: "cumulative", label: "Cumulative" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={displayMode === m.id}
                        onClick={() => setDisplayMode(m.id)}
                        className={`border px-2 py-1 text-[11px] font-bold transition-colors ${
                          displayMode === m.id
                            ? "border-line bg-acm text-white"
                            : "border-line/35 bg-panel text-ink hover:border-line"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Time Period Presets */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-line/15 pt-2.5">
                  <span className="mr-1 text-[10px] font-bold uppercase text-ink/60">Period:</span>
                  {(
                    [
                      { id: "full", label: "Full Contest" },
                      { id: "30m", label: "Last 30m" },
                      { id: "60m", label: "Last 60m" },
                      { id: "2h", label: "Last 2h" },
                      {
                        id: "freeze",
                        label: freezeMinutesBeforeEnd > 0 ? `Freeze (${freezeMinutesBeforeEnd}m)` : "No Freeze",
                      },
                      { id: "custom", label: "Custom" },
                    ] as const
                  ).map((preset) => {
                    const disabled = preset.id === "freeze" && freezeMinutesBeforeEnd <= 0;
                    const isPressed = !disabled && effectivePeriodPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={disabled}
                        title={
                          disabled
                            ? "Scoreboard freeze is disabled for this contest"
                            : undefined
                        }
                        aria-pressed={isPressed}
                        onClick={() => {
                          if (preset.id === "custom") {
                            setCustomStartMin(String(timeRange.startMin));
                            setCustomEndMin(String(timeRange.endMin));
                          }
                          setPeriodPreset(preset.id);
                          setPinnedBucketIdx(null);
                        }}
                        className={`border px-2 py-1 text-[11px] font-bold transition-colors disabled:opacity-40 ${
                          isPressed
                            ? "border-line bg-acm text-white"
                            : "border-line/35 bg-panel text-ink hover:border-line"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}

                  {effectivePeriodPreset === "custom" && (
                    <div className="ml-1 flex flex-wrap items-center gap-1.5">
                      <label className="inline-flex items-center gap-1 text-[11px]">
                        <span className="text-ink/65">Start (m):</span>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(durationMin, 1440)}
                          value={customStartMin}
                          onChange={(e) => setCustomStartMin(e.target.value)}
                          className="w-20 border border-line/50 bg-panel px-2 py-0.5 font-mono text-xs text-ink tabular-nums"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1 text-[11px]">
                        <span className="text-ink/65">End (m):</span>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(durationMin, 1440)}
                          value={customEndMin}
                          onChange={(e) => setCustomEndMin(e.target.value)}
                          className="w-20 border border-line/50 bg-panel px-2 py-0.5 font-mono text-xs text-ink tabular-nums"
                        />
                      </label>
                      {customRangeInvalid && (
                        <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          End must exceed Start — showing {timeRange.startMin}–{timeRange.endMin}m
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Scope secondary selector: Problem pills / Team searchable select */}
                {scope === "problem" && (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-line/15 pt-2.5">
                    <span className="mr-1 text-[10px] font-bold uppercase text-ink/60">Problem:</span>
                    {sortedProblems.length === 0 ? (
                      <span className="text-ink/60">No problems configured.</span>
                    ) : (
                      <>
                        {sortedProblems.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={effectiveProblemId === p.id}
                            title={`${p.letter}: ${p.title}`}
                            onClick={() => {
                              setSelectedProblemId(p.id);
                              setPinnedBucketIdx(null);
                            }}
                            className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-bold transition-colors ${
                              effectiveProblemId === p.id
                                ? "border-line bg-acm text-white"
                                : "border-line/35 bg-panel text-ink hover:border-line"
                            }`}
                          >
                            {p.balloonColor && (
                              <span
                                className="inline-block h-2 w-2 rounded-full border border-black/30"
                                style={{ backgroundColor: p.balloonColor }}
                                aria-hidden="true"
                              />
                            )}
                            <span>{p.letter}</span>
                          </button>
                        ))}
                        <select
                          aria-label="Select problem"
                          value={effectiveProblemId}
                          onChange={(e) => {
                            setSelectedProblemId(e.target.value);
                            setPinnedBucketIdx(null);
                          }}
                          className="ml-auto max-w-full min-w-0 border border-line/45 bg-panel px-2 py-1 text-[11px] text-ink"
                        >
                          {sortedProblems.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.letter} — {p.title}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                )}

                {scope === "team" && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-line/15 pt-2.5">
                    <span className="text-[10px] font-bold uppercase text-ink/60">Team:</span>
                    <input
                      type="search"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Filter team, lab, or seat…"
                      aria-label="Filter teams"
                      className="min-w-0 flex-1 border border-line/45 bg-panel px-2.5 py-1 text-xs text-ink placeholder:text-ink/50 sm:min-w-48"
                    />
                    <select
                      aria-label="Select team"
                      value={effectiveTeamId}
                      onChange={(e) => {
                        setSelectedTeamId(e.target.value);
                        setPinnedBucketIdx(null);
                      }}
                      className="min-w-0 flex-1 border border-line/45 bg-panel px-2 py-1 text-xs text-ink sm:min-w-48"
                    >
                      {filteredTeams.length === 0 ? (
                        <option value="">No matching teams</option>
                      ) : (
                        filteredTeams.map((t) => {
                          const desk = formatDesk(t.lab, t.seat);
                          return (
                            <option key={t.id} value={t.id}>
                              {t.name}
                              {desk ? ` (${desk})` : ""}
                            </option>
                          );
                        })
                      )}
                    </select>
                  </div>
                )}
              </div>

              {/* 2. Period KPI Cards + Judgehost Latency */}
              <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 font-mono">
                <div className="border border-line/40 bg-surface p-2.5">
                  <p className="text-[10px] font-bold uppercase text-ink/60">Total Subs</p>
                  <p className="mt-1 text-xl font-black text-title tabular-nums">{timeline.kpis.totalSubs}</p>
                  <p className="truncate text-[10px] text-ink/65">
                    {scopeLabel} · {timeRange.startMin}–{timeRange.endMin}m
                  </p>
                </div>

                <div className="border border-line/40 bg-surface p-2.5">
                  <p className="text-[10px] font-bold uppercase text-ink/60">AC Rate</p>
                  <p className="mt-1 text-xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {timeline.kpis.acRatePct}%
                  </p>
                  <p className="text-[10px] text-ink/65 tabular-nums">
                    {timeline.kpis.acSubs} AC / {timeline.kpis.totalSubs} total
                  </p>
                </div>

                <div className="border border-line/40 bg-surface p-2.5">
                  <p className="text-[10px] font-bold uppercase text-ink/60">Peak Rate</p>
                  <p className="mt-1 text-xl font-black text-title tabular-nums">
                    {timeline.kpis.peakPerMin}
                    <span className="ml-0.5 text-xs font-bold text-ink/65">/min</span>
                  </p>
                  <p className="text-[10px] text-ink/65 tabular-nums">{bucketMin}m bucket peak</p>
                </div>

                <div className="border border-line/40 bg-surface p-2.5">
                  <p className="text-[10px] font-bold uppercase text-ink/60">Active Teams</p>
                  <p className="mt-1 text-xl font-black text-title tabular-nums">
                    {timeline.kpis.uniqueTeams}
                    <span className="text-xs font-bold text-ink/55">/{data.summary.totals.totalTeams}</span>
                  </p>
                  <p className="text-[10px] text-ink/65">submitted in window</p>
                </div>

                <div className="col-span-2 sm:col-span-1 border border-line/40 bg-surface p-2.5">
                  <p className="text-[10px] font-bold uppercase text-ink/60">Judgehost Latency</p>
                  {data.summary.latency.measuredCount > 0 ? (
                    <div className="mt-1 space-y-0.5 text-[11px] tabular-nums">
                      <p className="font-bold text-title">
                        Wait:{" "}
                        <span className="text-ink">
                          p50 {formatDurationMs(data.summary.latency.p50WaitMs)} · p95{" "}
                          {formatDurationMs(data.summary.latency.p95WaitMs)}
                        </span>
                      </p>
                      <p className="font-bold text-title">
                        Judge:{" "}
                        <span className="text-ink">
                          p50 {formatDurationMs(data.summary.latency.p50JudgeMs)} · p95{" "}
                          {formatDurationMs(data.summary.latency.p95JudgeMs)}
                        </span>
                      </p>
                    </div>
                  ) : (
                    <>
                      <p className="mt-1 text-base font-bold text-ink/55">—</p>
                      <p className="text-[10px] text-ink/60">No timing samples yet</p>
                    </>
                  )}
                </div>
              </div>

              {/* 3. Interactive Stacked SVG Submission Timeline */}
              <div className="border border-line/40 bg-surface p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold uppercase text-title">
                      Submissions Over Time ({displayMode === "cumulative" ? "Cumulative" : `Per ${bucketMin}m`})
                    </span>
                    <span className="text-ink/60">· {scopeLabel}</span>
                  </div>
                  {/* Verdict Legend */}
                  <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-bold">
                    <span className="inline-flex items-center gap-1 text-ink">
                      <span className="h-2.5 w-2.5 bg-emerald-500 dark:bg-emerald-400" aria-hidden="true" />
                      AC
                    </span>
                    <span className="inline-flex items-center gap-1 text-ink">
                      <span className="h-2.5 w-2.5 bg-rose-500 dark:bg-rose-400" aria-hidden="true" />
                      WA
                    </span>
                    <span className="inline-flex items-center gap-1 text-ink">
                      <span className="h-2.5 w-2.5 bg-amber-500 dark:bg-amber-400" aria-hidden="true" />
                      TLE
                    </span>
                    <span className="inline-flex items-center gap-1 text-ink">
                      <span className="h-2.5 w-2.5 bg-violet-500 dark:bg-violet-400" aria-hidden="true" />
                      CE
                    </span>
                    <span className="inline-flex items-center gap-1 text-ink">
                      <span className="h-2.5 w-2.5 bg-slate-500 dark:bg-slate-400" aria-hidden="true" />
                      RTE/Other
                    </span>
                  </div>
                </div>

                {/* Inline Detail / Inspection Strip (fixed min-height prevents layout jitter) */}
                <div
                  aria-live="polite"
                  className="flex min-h-8 flex-wrap items-center justify-between gap-2 border border-line/25 bg-panel/70 px-2.5 py-1.5 font-mono text-[11px]"
                >
                  {activeBucket ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-title tabular-nums">
                          {displayMode === "cumulative"
                            ? `${timeRange.startMin}–${activeBucket.endMin}m (cumul.)`
                            : `${activeBucket.startMin}–${activeBucket.endMin}m`}
                        </span>
                        <span className="font-bold text-ink tabular-nums">{activeBucket.total} subs</span>
                        <span className="text-emerald-800 dark:text-emerald-300 font-bold tabular-nums">
                          {activeBucket.total > 0
                            ? `${Math.round((activeBucket.ac / activeBucket.total) * 1000) / 10}% AC`
                            : "0% AC"}
                        </span>
                        <span className="text-ink/75 tabular-nums">
                          · {activeBucket.activeTeams} active team{activeBucket.activeTeams === 1 ? "" : "s"}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold tabular-nums">
                        <span className="text-emerald-700 dark:text-emerald-300">AC {activeBucket.ac}</span>
                        <span className="text-rose-700 dark:text-rose-300">WA {activeBucket.wa}</span>
                        <span className="text-amber-800 dark:text-amber-300">TLE {activeBucket.tle}</span>
                        <span className="text-violet-700 dark:text-violet-300">CE {activeBucket.ce}</span>
                        <span className="text-slate-700 dark:text-slate-300">
                          RTE {activeBucket.rte} · Other {activeBucket.other}
                        </span>
                      </div>
                    </>
                  ) : (
                    <span className="text-ink/65">
                      Hover, tap, or use ←/→ arrow keys on bars to inspect exact verdict counts and active teams.
                    </span>
                  )}
                </div>

                {timeline.kpis.totalSubs === 0 ? (
                  <div className="flex h-36 items-center justify-center border border-dashed border-line/30 bg-panel/30 font-mono text-xs text-ink/65">
                    No submissions in {timeRange.startMin}–{timeRange.endMin}m for {scopeLabel}.
                  </div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <svg
                      viewBox={`0 0 ${chartW} ${chartH}`}
                      role="group"
                      aria-label={`Stacked bar chart of submissions over time for ${scopeLabel} from minute ${timeRange.startMin} to ${timeRange.endMin}`}
                      className="block h-auto w-full min-w-[460px] select-none"
                      onMouseLeave={() => setHoveredBucketIdx(null)}
                    >
                      {/* Horizontal Gridlines & Y-Axis Labels */}
                      {yTicks.map((tick) => {
                        const y = pad.top + plotH - (tick / yMax) * plotH;
                        return (
                          <g key={tick}>
                            <line
                              x1={pad.left}
                              x2={chartW - pad.right}
                              y1={y}
                              y2={y}
                              className={tick === 0 ? "stroke-ink/35" : "stroke-ink/15"}
                              strokeDasharray={tick === 0 ? undefined : "3 3"}
                              strokeWidth={tick === 0 ? 1.5 : 1}
                            />
                            <text
                              x={pad.left - 6}
                              y={y + 3.5}
                              textAnchor="end"
                              className="fill-ink/65 font-mono text-[10px]"
                            >
                              {tick}
                            </text>
                          </g>
                        );
                      })}

                      {/* Freeze Window Vertical Marker */}
                      {freezeMarkerX !== null && (() => {
                        const nearRight = freezeMarkerX > chartW - pad.right - 68;
                        return (
                          <g>
                            <line
                              x1={freezeMarkerX}
                              x2={freezeMarkerX}
                              y1={pad.top}
                              y2={pad.top + plotH}
                              className="stroke-sky-600 dark:stroke-sky-400"
                              strokeWidth={1.5}
                              strokeDasharray="4 3"
                            />
                            <text
                              x={nearRight ? freezeMarkerX - 4 : freezeMarkerX + 4}
                              y={pad.top + 10}
                              textAnchor={nearRight ? "end" : "start"}
                              className="fill-sky-800 dark:fill-sky-300 font-mono text-[9px] font-bold"
                            >
                              ❄ FREEZE
                            </text>
                          </g>
                        );
                      })()}

                      {/* Stacked Bucket Bars */}
                      {(() => {
                        const lastIdx = timeline.buckets.length - 1;
                        const rovingFocusIdx = Math.min(
                          Math.max(0, activeBucketIdx ?? 0),
                          Math.max(0, lastIdx),
                        );
                        return timeline.buckets.map((bucket, idx) => {
                          const slotW = plotW / Math.max(1, timeline.buckets.length);
                          const gap = timeline.buckets.length > 48 ? 1 : timeline.buckets.length > 24 ? 2 : 4;
                          const barW = Math.max(2, Math.min(34, slotW - gap));
                          const slotX = pad.left + idx * slotW;
                          const barX = slotX + (slotW - barW) / 2;
                          const isActive = activeBucketIdx === idx;
                          const rteAndOther = bucket.rte + bucket.other;

                          const segments = [
                            { key: "ac", count: bucket.ac, cls: "fill-emerald-500 dark:fill-emerald-400" },
                            { key: "wa", count: bucket.wa, cls: "fill-rose-500 dark:fill-rose-400" },
                            { key: "tle", count: bucket.tle, cls: "fill-amber-500 dark:fill-amber-400" },
                            { key: "ce", count: bucket.ce, cls: "fill-violet-500 dark:fill-violet-400" },
                            { key: "other", count: rteAndOther, cls: "fill-slate-500 dark:fill-slate-400" },
                          ];

                          let accHeight = 0;
                          const rects = segments
                            .filter((seg) => seg.count > 0)
                            .map((seg) => {
                              const h = (seg.count / yMax) * plotH;
                              const y = pad.top + plotH - accHeight - h;
                              accHeight += h;
                              return { ...seg, y, h };
                            });

                          const showXLabel =
                            idx === 0 ||
                            idx === lastIdx ||
                            (idx % xLabelEvery === 0 && lastIdx - idx >= Math.ceil(xLabelEvery / 2));

                          const acPct =
                            bucket.total > 0 ? Math.round((bucket.ac / bucket.total) * 1000) / 10 : 0;

                          return (
                            <g
                              key={`${bucket.startMin}-${bucket.endMin}`}
                              ref={(el) => {
                                barRefs.current[idx] = el;
                              }}
                              role="button"
                              tabIndex={idx === rovingFocusIdx ? 0 : -1}
                              aria-pressed={pinnedBucketIdx === idx}
                              aria-label={`${bucket.label}: ${bucket.total} submissions, ${acPct}% AC, ${bucket.ac} AC, ${bucket.wa} WA, ${bucket.tle} TLE, ${bucket.ce} CE, ${rteAndOther} RTE or other, ${bucket.activeTeams} active teams`}
                              className="cursor-pointer outline-none"
                              onMouseEnter={() => setHoveredBucketIdx(idx)}
                              onFocus={() => setHoveredBucketIdx(idx)}
                              onBlur={() => setHoveredBucketIdx(null)}
                              onClick={() =>
                                setPinnedBucketIdx((cur) => (cur === idx ? null : idx))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setPinnedBucketIdx((cur) => (cur === idx ? null : idx));
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  setPinnedBucketIdx(null);
                                  setHoveredBucketIdx(null);
                                } else if (e.key === "ArrowRight") {
                                  e.preventDefault();
                                  const next = Math.min(lastIdx, idx + 1);
                                  setPinnedBucketIdx(next);
                                  setHoveredBucketIdx(next);
                                  barRefs.current[next]?.focus();
                                } else if (e.key === "ArrowLeft") {
                                  e.preventDefault();
                                  const prev = Math.max(0, idx - 1);
                                  setPinnedBucketIdx(prev);
                                  setHoveredBucketIdx(prev);
                                  barRefs.current[prev]?.focus();
                                } else if (e.key === "Home") {
                                  e.preventDefault();
                                  setPinnedBucketIdx(0);
                                  setHoveredBucketIdx(0);
                                  barRefs.current[0]?.focus();
                                } else if (e.key === "End") {
                                  e.preventDefault();
                                  setPinnedBucketIdx(lastIdx);
                                  setHoveredBucketIdx(lastIdx);
                                  barRefs.current[lastIdx]?.focus();
                                }
                              }}
                            >
                              {/* Full-height column hover/focus highlight & hit area */}
                              <rect
                                x={slotX}
                                y={pad.top}
                                width={slotW}
                                height={plotH}
                                className={
                                  isActive
                                    ? "fill-acm/15 stroke-ink/50"
                                    : "fill-transparent"
                                }
                                strokeWidth={isActive && accHeight === 0 ? 1 : 0}
                                strokeDasharray={isActive && accHeight === 0 ? "3 2" : undefined}
                              />
                              {rects.map((seg) => (
                                <rect
                                  key={seg.key}
                                  x={barX}
                                  y={seg.y}
                                  width={barW}
                                  height={Math.max(1, seg.h)}
                                  className={seg.cls}
                                />
                              ))}
                              {isActive && accHeight > 0 && (
                                <rect
                                  x={barX - 0.5}
                                  y={pad.top + plotH - accHeight - 0.5}
                                  width={barW + 1}
                                  height={accHeight + 1}
                                  fill="none"
                                  className="stroke-ink"
                                  strokeWidth={1.5}
                                />
                              )}
                              {showXLabel && (
                                <text
                                  x={slotX + slotW / 2}
                                  y={chartH - 8}
                                  textAnchor="middle"
                                  className={`font-mono text-[10px] ${
                                    isActive ? "fill-title font-bold" : "fill-ink/65"
                                  }`}
                                >
                                  {bucket.startMin}m
                                </text>
                              )}
                            </g>
                          );
                        });
                      })()}
                    </svg>
                  </div>
                )}
              </div>

              {/* 4. Per-Problem Solve Funnel & Anomaly Table */}
              <div className="border border-line/40 bg-surface p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-xs font-bold uppercase text-title">
                    Per-Problem Solve Funnel &amp; Anomalies ({data.summary.problems.length})
                  </h3>
                  <span className="font-mono text-[10px] text-ink/60">
                    Click any problem to filter timeline
                  </span>
                </div>

                {data.summary.problems.length === 0 ? (
                  <p className="font-mono text-xs text-ink/65">No problems configured for this contest.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse font-mono text-xs">
                      <thead>
                        <tr className="border-b-2 border-line/35 text-left text-[10px] uppercase text-ink/65">
                          <th className="py-1.5 pr-3">Problem</th>
                          <th className="py-1.5 px-2 text-right">Subs</th>
                          <th className="py-1.5 px-2">Attempted → Solved</th>
                          <th className="py-1.5 px-2 text-right">AC%</th>
                          <th className="py-1.5 px-2">First Blood</th>
                          <th className="py-1.5 px-2 text-right">Avg Tries</th>
                          <th className="py-1.5 px-2">Top Fail</th>
                          <th className="py-1.5 pl-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/15">
                        {data.summary.problems.map((p) => {
                          const problemInfo = sortedProblems.find((info) => info.id === p.problemId);
                          const solvePct =
                            p.attemptedTeams > 0
                              ? Math.round((p.solvedTeams / p.attemptedTeams) * 100)
                              : 0;
                          const isSelected = scope === "problem" && effectiveProblemId === p.problemId;
                          const anomalyMeta = p.anomaly ? ANOMALY_BADGE[p.anomaly] : null;
                          return (
                            <tr
                              key={p.problemId}
                              className={`transition-colors hover:bg-panel/60 ${
                                isSelected ? "bg-acm/10" : ""
                              }`}
                            >
                              <td className="py-2 pr-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScope("problem");
                                    setSelectedProblemId(p.problemId);
                                    setPinnedBucketIdx(null);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-left hover:underline"
                                >
                                  {problemInfo?.balloonColor && (
                                    <span
                                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-black/30"
                                      style={{ backgroundColor: problemInfo.balloonColor }}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="font-bold text-title">{p.letter}</span>
                                  <span className="max-w-44 truncate text-ink/80">{p.title}</span>
                                </button>
                              </td>
                              <td className="py-2 px-2 text-right tabular-nums text-ink">{p.totalSubs}</td>
                              <td className="py-2 px-2">
                                <div className="flex items-center gap-2">
                                  <span className="w-16 shrink-0 tabular-nums text-ink">
                                    {p.attemptedTeams} → <strong className="text-emerald-700 dark:text-emerald-300">{p.solvedTeams}</strong>
                                  </span>
                                  <div className="hidden sm:block h-2 w-20 overflow-hidden border border-line/30 bg-panel">
                                    <div
                                      className="h-full bg-emerald-500 dark:bg-emerald-400"
                                      style={{ width: `${solvePct}%` }}
                                    />
                                  </div>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right font-bold tabular-nums text-ink">
                                {p.acRatePct}%
                              </td>
                              <td className="py-2 px-2 text-ink/85">
                                {p.firstBloodTeam ? (
                                  <span className="inline-flex items-center gap-1">
                                    <span className="max-w-32 truncate font-bold text-title">
                                      {p.firstBloodTeam}
                                    </span>
                                    <span className="text-[10px] text-ink/60 tabular-nums">
                                      @{p.firstBloodMin}m
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-ink/45">—</span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right tabular-nums text-ink">
                                {p.avgAttemptsToAc !== null ? p.avgAttemptsToAc : "—"}
                              </td>
                              <td className="py-2 px-2">
                                {p.topFailureVerdict ? (
                                  <span className="border border-line/30 bg-panel px-1.5 py-0.5 text-[10px] font-bold text-ink">
                                    {p.topFailureVerdict}
                                  </span>
                                ) : (
                                  <span className="text-ink/45">—</span>
                                )}
                              </td>
                              <td className="py-2 pl-2">
                                {anomalyMeta ? (
                                  <span
                                    className={`inline-block border px-1.5 py-0.5 text-[10px] font-bold uppercase ${anomalyMeta.className}`}
                                  >
                                    ⚠ {anomalyMeta.label}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-emerald-700 dark:text-emerald-300">OK</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 5. Language Mix & Team Operations Radar */}
              <div className="grid gap-3 lg:grid-cols-2">
                {/* Language Mix */}
                <div className="border border-line/40 bg-surface p-3 space-y-2.5 font-mono text-xs">
                  <h3 className="font-bold uppercase text-title">Language Mix</h3>
                  {data.summary.languages.length === 0 ? (
                    <p className="text-ink/65">No submissions recorded yet.</p>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {data.summary.languages.map((lang) => (
                          <span
                            key={lang.language}
                            className="inline-flex items-center gap-1.5 border border-line/40 bg-panel px-2 py-1 text-[11px] font-bold text-ink tabular-nums"
                          >
                            <span className="text-title">{lang.language}</span>
                            <span className="text-acm-dark">{lang.pct}%</span>
                            <span className="text-[10px] font-normal text-ink/60">({lang.count})</span>
                          </span>
                        ))}
                      </div>
                      <div className="space-y-1.5 pt-1">
                        {data.summary.languages.slice(0, 6).map((lang) => (
                          <div key={`bar-${lang.language}`} className="flex items-center gap-2 text-[11px]">
                            <span className="w-20 shrink-0 truncate text-ink/80">{lang.language}</span>
                            <div className="h-2.5 flex-1 overflow-hidden border border-line/25 bg-panel">
                              <div className="h-full bg-acm" style={{ width: `${lang.pct}%` }} />
                            </div>
                            <span className="w-12 shrink-0 text-right tabular-nums text-ink/75">
                              {lang.pct}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Team Operations Radar */}
                <div className="border border-line/40 bg-surface p-3 space-y-2.5 font-mono text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-bold uppercase text-title">
                      📡 Team Operations Radar ({data.summary.radar.length})
                    </h3>
                    <span className="text-[10px] text-ink/60">Offline · 0 subs · Stuck loops</span>
                  </div>

                  {data.summary.radar.length === 0 ? (
                    <p className="border border-emerald-600/40 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                      ✓ All teams look healthy — no offline, silent, or stuck-loop alerts right now.
                    </p>
                  ) : (
                    <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {data.summary.radar.map((item, idx) => {
                        const desk = formatDesk(item.lab, item.seat);
                        return (
                          <li
                            key={`${item.teamId}-${item.kind}-${idx}`}
                            className={`flex flex-wrap items-center justify-between gap-2 border px-2.5 py-1.5 text-[11px] ${
                              item.severity === "warn"
                                ? "border-amber-600/70 bg-amber-500/10"
                                : "border-line/30 bg-panel/60"
                            }`}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`border px-1 py-0.5 text-[9px] font-bold uppercase ${
                                    item.kind === "stuck_loop"
                                      ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
                                      : item.kind === "offline"
                                        ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                                        : "border-sky-600/70 bg-sky-500/15 text-sky-900 dark:text-sky-200"
                                  }`}
                                >
                                  {item.kind === "stuck_loop"
                                    ? "STUCK"
                                    : item.kind === "offline"
                                      ? "OFFLINE"
                                      : "SILENT"}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScope("team");
                                    setTeamSearch("");
                                    setSelectedTeamId(item.teamId);
                                    setPinnedBucketIdx(null);
                                  }}
                                  className="truncate font-bold text-title hover:underline"
                                >
                                  {item.teamName}
                                </button>
                                {desk && (
                                  <span className="border border-line/25 bg-surface px-1 py-0.5 text-[10px] text-ink/70">
                                    {desk}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-ink/80">{item.detail}</p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
