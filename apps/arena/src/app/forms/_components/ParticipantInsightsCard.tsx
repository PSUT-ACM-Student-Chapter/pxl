"use client";

import { useMemo, useState } from "react";
import type { FormRegistrationAnalytics, InsightBarBucket } from "@/lib/form-analytics";

type InsightSlide = {
  id: string;
  pill: string;
  title: string;
  subtitle: string;
  metrics: { label: string; value: string | number }[];
  bars: InsightBarBucket[];
  footnote?: string;
};

export function hasParticipantInsights(analytics: FormRegistrationAnalytics): boolean {
  return (
    analytics.tenure.trackedCount > 0 ||
    analytics.ratings.ratedCount > 0 ||
    analytics.batches.knownCount > 0 ||
    analytics.readiness.signedInCount > 0
  );
}

export function ParticipantInsightsCard({ analytics }: { analytics: FormRegistrationAnalytics }) {
  const slides = useMemo<InsightSlide[]>(() => {
    const list: InsightSlide[] = [];

    if (analytics.tenure.trackedCount > 0) {
      const t = analytics.tenure;
      const newPct = Math.round((t.newCount / t.trackedCount) * 100);
      list.push({
        id: "tenure",
        pill: "ARENA AGE",
        title: "ARENA ACCOUNT AGE",
        subtitle: `${t.trackedCount} Arena account${t.trackedCount === 1 ? "" : "s"}${t.guestCount > 0 ? ` · ${t.guestCount} guest` : ""}`,
        metrics: [
          { label: "NEW (< 30D)", value: `${t.newCount} (${newPct}%)` },
          { label: "RETURNING", value: t.returningCount },
          { label: "MEDIAN AGE", value: t.medianAgeLabel ?? "—" },
        ],
        bars: t.buckets,
        footnote: "Shows how many registrants recently joined Arena vs established members.",
      });
    }

    if (analytics.ratings.ratedCount > 0) {
      const r = analytics.ratings;
      list.push({
        id: "ratings",
        pill: "CF RATING",
        title: "CODEFORCES RATING MIX",
        subtitle: `${r.ratedCount} rated · ${r.unratedCount} unrated`,
        metrics: [
          { label: "AVERAGE", value: r.average ?? "—" },
          { label: "MEDIAN", value: r.median ?? "—" },
          { label: "HIGHEST", value: r.highest ?? "—" },
        ],
        bars: r.tiers,
        footnote: "Helps gauge contest difficulty across signed-in rated respondents.",
      });
    }

    if (analytics.batches.knownCount > 0) {
      const b = analytics.batches;
      list.push({
        id: "batches",
        pill: "BATCH",
        title: "BATCH / INTAKE YEAR",
        subtitle: `${b.knownCount} participant${b.knownCount === 1 ? "" : "s"} identified`,
        metrics: [
          { label: "TOP BATCH", value: b.topBatch ?? "—" },
          { label: "IDENTIFIED", value: b.knownCount },
          { label: "BATCHES", value: b.distinctCount },
        ],
        bars: b.buckets,
        footnote: "Detected from Arena profiles and PSUT student IDs (including teammates).",
      });
    }

    if (analytics.readiness.signedInCount > 0) {
      const rd = analytics.readiness;
      list.push({
        id: "readiness",
        pill: "ACTIVITY",
        title: "ACTIVITY & REACHABILITY",
        subtitle: `${rd.signedInCount} signed-in account${rd.signedInCount === 1 ? "" : "s"}`,
        metrics: [
          { label: "ACTIVE 30D", value: `${rd.active30dPct}%` },
          { label: "DISCORD", value: `${rd.discordLinkedPct}%` },
          { label: "CF LINKED", value: `${rd.cfLinkedPct}%` },
        ],
        bars: rd.activityBuckets,
        footnote: `${rd.discordLinkedCount} of ${rd.signedInCount} linked Discord for room pings · ${rd.cfLinkedCount} linked CF.`,
      });
    }

    return list;
  }, [analytics]);

  const [index, setIndex] = useState(0);

  if (slides.length === 0) return null;

  const safeIndex = index % slides.length;
  const active = slides[safeIndex];
  const canNavigate = slides.length > 1;

  function prev() {
    setIndex((i) => (i - 1 + slides.length) % slides.length);
  }

  function next() {
    setIndex((i) => (i + 1) % slides.length);
  }

  return (
    <div
      className="flex flex-col justify-between border-2 border-line bg-surface p-4 shadow-[3px_3px_0_0_var(--color-shadow)] sm:p-5"
      onKeyDown={(e) => {
        if (!canNavigate) return;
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

          {canNavigate && (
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
          )}
        </div>

        {/* Quick-Jump Slide Selector Pills */}
        {canNavigate && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Participant insights">
            {slides.map((s, idx) => {
              const isCurrent = idx === safeIndex;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  onClick={() => setIndex(idx)}
                  className={`border-2 border-line px-2 py-0.5 font-pixel text-[7px] transition-colors ${
                    isCurrent ? "bg-navy text-paper" : "bg-panel/60 text-ink hover:bg-sky/35"
                  }`}
                >
                  {s.pill}
                </button>
              );
            })}
          </div>
        )}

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
      </div>

      {active.footnote && (
        <p className="mt-3 border-t border-ink/10 pt-2 text-[11px] text-ink/65">{active.footnote}</p>
      )}
    </div>
  );
}
