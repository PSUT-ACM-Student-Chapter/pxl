"use client";

import { useMemo, useState } from "react";
import type { FormRegistrationAnalytics, InsightBarBucket } from "@/lib/form-analytics";

type InsightSlide = {
  id: string;
  pill: string;
  title: string;
  subtitle: string;
  hasData: boolean;
  emptyTitle: string;
  emptyHint: string;
  metrics: { label: string; value: string | number }[];
  bars: InsightBarBucket[];
  footnote?: string;
};

export function hasParticipantInsights(analytics: FormRegistrationAnalytics): boolean {
  return analytics.totalResponses > 0;
}

export function ParticipantInsightsCard({ analytics }: { analytics: FormRegistrationAnalytics }) {
  const slides = useMemo<InsightSlide[]>(() => {
    const t = analytics.tenure;
    const r = analytics.ratings;
    const b = analytics.batches;
    const rd = analytics.readiness;
    const newPct = t.trackedCount > 0 ? Math.round((t.newCount / t.trackedCount) * 100) : 0;

    return [
      {
        id: "tenure",
        pill: "ARENA AGE",
        title: "ARENA ACCOUNT AGE",
        subtitle:
          t.trackedCount > 0
            ? `${t.trackedCount} Arena account${t.trackedCount === 1 ? "" : "s"}${t.guestCount > 0 ? ` · ${t.guestCount} guest` : ""}`
            : `${t.guestCount} public / guest submission${t.guestCount === 1 ? "" : "s"}`,
        hasData: t.trackedCount > 0,
        emptyTitle: "No Arena accounts tracked yet",
        emptyHint:
          "Shows how long signed-in registrants have been on PXL Arena (Brand new < 7d vs Returning veterans).",
        metrics: [
          { label: "NEW (< 30D)", value: `${t.newCount} (${newPct}%)` },
          { label: "RETURNING", value: t.returningCount },
          { label: "MEDIAN AGE", value: t.medianAgeLabel ?? "—" },
        ],
        bars: t.buckets,
        footnote: "Shows how many registrants recently joined Arena vs established members.",
      },
      {
        id: "ratings",
        pill: "CF RATING",
        title: "CODEFORCES RATING MIX",
        subtitle:
          r.ratedCount > 0
            ? `${r.ratedCount} rated · ${r.unratedCount} unrated`
            : `${r.unratedCount} unrated or unlinked`,
        hasData: r.ratedCount > 0,
        emptyTitle: "No rated Codeforces accounts yet",
        emptyHint:
          "Appears automatically once signed-in registrants verify their Codeforces handle and have a CF rating.",
        metrics: [
          { label: "AVERAGE", value: r.average ?? "—" },
          { label: "MEDIAN", value: r.median ?? "—" },
          { label: "HIGHEST", value: r.highest ?? "—" },
        ],
        bars: r.tiers,
        footnote: "Helps gauge contest difficulty across signed-in rated respondents.",
      },
      {
        id: "batches",
        pill: "BATCH",
        title: "BATCH / INTAKE YEAR",
        subtitle:
          b.knownCount > 0
            ? `${b.knownCount} participant${b.knownCount === 1 ? "" : "s"} identified`
            : "No batch years detected yet",
        hasData: b.knownCount > 0,
        emptyTitle: "No batch / intake years detected yet",
        emptyHint:
          "Automatically inferred from Arena profile batches and 8-digit PSUT Student IDs (including teammates).",
        metrics: [
          { label: "TOP BATCH", value: b.topBatch ?? "—" },
          { label: "IDENTIFIED", value: b.knownCount },
          { label: "BATCHES", value: b.distinctCount },
        ],
        bars: b.buckets,
        footnote: "Detected from Arena profiles and PSUT student IDs (including teammates).",
      },
      {
        id: "readiness",
        pill: "ACTIVITY",
        title: "ACTIVITY & REACHABILITY",
        subtitle:
          rd.signedInCount > 0
            ? `${rd.signedInCount} signed-in account${rd.signedInCount === 1 ? "" : "s"}`
            : "No signed-in Arena accounts yet",
        hasData: rd.signedInCount > 0,
        emptyTitle: "No signed-in Arena accounts yet",
        emptyHint:
          "Tracks recent Arena solve activity, Discord link coverage (for room pings), and CF handle verification.",
        metrics: [
          { label: "ACTIVE 30D", value: `${rd.active30dPct}%` },
          { label: "DISCORD", value: `${rd.discordLinkedPct}%` },
          { label: "CF LINKED", value: `${rd.cfLinkedPct}%` },
        ],
        bars: rd.activityBuckets,
        footnote: `${rd.discordLinkedCount} of ${rd.signedInCount} linked Discord for room pings · ${rd.cfLinkedCount} linked CF.`,
      },
    ];
  }, [analytics]);

  const defaultIndex = useMemo(() => {
    const firstWithData = slides.findIndex((s) => s.hasData);
    return firstWithData >= 0 ? firstWithData : 0;
  }, [slides]);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  if (analytics.totalResponses === 0) return null;

  const safeIndex = (selectedIndex ?? defaultIndex) % slides.length;
  const active = slides[safeIndex];

  function prev() {
    setSelectedIndex((safeIndex - 1 + slides.length) % slides.length);
  }

  function next() {
    setSelectedIndex((safeIndex + 1) % slides.length);
  }

  return (
    <div
      className="flex flex-col justify-between border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          prev();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          next();
        }
      }}
    >
      <div>
        {/* Card Header + Prev / Next Arrows */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-pixel text-[9px] text-title">{active.title}</h2>
            <p className="mt-0.5 text-xs text-ink/65">{active.subtitle}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={prev}
              aria-label="Previous insight"
              className="border-2 border-line bg-panel px-2 py-1 font-pixel text-[9px] text-ink hover:bg-sky/40 active:translate-y-px"
            >
              ←
            </button>
            <span className="px-1.5 font-pixel text-[8px] text-ink/70" aria-live="polite">
              {safeIndex + 1}/{slides.length}
            </span>
            <button
              type="button"
              onClick={next}
              aria-label="Next insight"
              className="border-2 border-line bg-panel px-2 py-1 font-pixel text-[9px] text-ink hover:bg-sky/40 active:translate-y-px"
            >
              →
            </button>
          </div>
        </div>

        {/* Quick-Jump Slide Selector Pills */}
        <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Participant insights">
          {slides.map((s, idx) => {
            const isCurrent = idx === safeIndex;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                onClick={() => setSelectedIndex(idx)}
                className={`border-2 border-line px-2 py-0.5 font-pixel text-[7px] transition-colors ${
                  isCurrent
                    ? "bg-navy text-paper"
                    : s.hasData
                      ? "bg-panel/60 text-ink hover:bg-sky/35"
                      : "bg-panel/30 text-ink/55 hover:bg-sky/25"
                }`}
              >
                {s.pill}
              </button>
            );
          })}
        </div>

        {active.hasData ? (
          <>
            {/* Top 3 Highlight Metric Tiles */}
            <div className="mt-3 grid grid-cols-3 gap-2">
              {active.metrics.map((m) => (
                <div key={m.label} className="border border-ink/20 bg-panel/60 p-2 text-center">
                  <p className="font-pixel text-[7px] text-ink/65">{m.label}</p>
                  <p className="mt-0.5 font-pixel text-xs text-title">{m.value}</p>
                </div>
              ))}
            </div>

            {/* Distribution Bars */}
            <div className="mt-3 space-y-2">
              {active.bars.map((bar) => (
                <div key={bar.key} className="flex items-center gap-2.5 text-xs">
                  <span className="w-32 shrink-0 truncate text-right font-medium text-ink/80" title={bar.label}>
                    {bar.label}
                  </span>
                  <div className="h-2.5 flex-1 border border-line/60 bg-panel">
                    <div
                      className={`h-full ${bar.color} transition-all`}
                      style={{ width: `${bar.pct}%` }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right font-semibold text-ink/80">
                    {bar.count} ({bar.pct}%)
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="mt-4 border-2 border-dashed border-ink/20 bg-panel/40 p-5 text-center">
            <p className="font-pixel text-[8px] text-title">{active.emptyTitle}</p>
            <p className="mt-1.5 text-xs text-ink/70">{active.emptyHint}</p>
          </div>
        )}
      </div>

      {active.hasData && active.footnote && (
        <p className="mt-3 border-t border-ink/10 pt-2 text-[11px] text-ink/65">{active.footnote}</p>
      )}
    </div>
  );
}
