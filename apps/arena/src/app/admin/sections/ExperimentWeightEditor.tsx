"use client";

import { useMemo, useState } from "react";
import {
  buildPresetWeights,
  getExperimentDefinition,
  normalizeWeights,
  type ExperimentVariantDef,
  type WeightPreset,
} from "@pxl/experiments";

const SEGMENT_COLORS = [
  "bg-acm",
  "bg-phosphor",
  "bg-amber",
  "bg-grape",
  "bg-signal",
] as const;

type Props = {
  experimentKey: string;
  defaultVariant: string;
  variants: readonly ExperimentVariantDef[];
  initialRollout: number;
  initialWeights: Record<string, number>;
};

/**
 * Calm, intuitive rollout & per-variant percentage editor.
 * Submits native hidden form inputs (`rolloutPercent`, `weight_<key>`) so the parent
 * server-action form works with zero extra client API routes.
 */
export function ExperimentWeightEditor({
  experimentKey,
  defaultVariant,
  variants,
  initialRollout,
  initialWeights,
}: Props) {
  const def = useMemo(() => getExperimentDefinition(experimentKey), [experimentKey]);
  const [rollout, setRollout] = useState(initialRollout);
  const [weights, setWeights] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const v of variants) {
      init[v.key] = initialWeights[v.key] ?? (v.key === defaultVariant ? 100 : 0);
    }
    return init;
  });

  const weightSum = useMemo(
    () => variants.reduce((acc, v) => acc + (weights[v.key] ?? 0), 0),
    [variants, weights],
  );

  // Effective share across all eligible visitors (holdout falls back to defaultVariant).
  const effective = useMemo(() => {
    const enrolledRatio = rollout / 100;
    const holdoutPct = 100 - rollout;
    const denom = weightSum > 0 ? weightSum : 100;
    return variants.map((v, idx) => {
      const w = weightSum > 0 ? (weights[v.key] ?? 0) : v.key === defaultVariant ? 100 : 0;
      const enrolledShare = (w / denom) * 100 * enrolledRatio;
      const total = Math.round((enrolledShare + (v.key === defaultVariant ? holdoutPct : 0)) * 10) / 10;
      const color = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
      return {
        key: v.key,
        label: v.label,
        weight: w,
        effectivePct: total,
        color,
      };
    });
  }, [variants, weights, weightSum, rollout, defaultVariant]);

  function updateVariantWeight(targetKey: string, rawVal: string) {
    const parsed = rawVal.trim() === "" ? 0 : Number(rawVal);
    const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed))) : 0;
    setWeights((prev) => ({ ...prev, [targetKey]: clamped }));
  }

  function applyPreset(preset: WeightPreset) {
    if (!def) return;
    setWeights(buildPresetWeights(def, preset));
  }

  function autoBalanceTo100() {
    if (!def) return;
    setWeights(weightSum <= 0 ? buildPresetWeights(def, "equal") : normalizeWeights(def, weights));
  }

  const sliderFocus = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";
  const presetBtnBase =
    "inline-flex min-h-8 cursor-pointer items-center justify-center border px-2.5 py-1 font-mono text-xs transition-colors pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

  return (
    <div className="space-y-4">
      <input type="hidden" name="rolloutPercent" value={rollout} />
      {variants.map((v) => (
        <input key={v.key} type="hidden" name={`weight_${v.key}`} value={weights[v.key] ?? 0} />
      ))}

      {/* Stage 1: Overall Rollout % */}
      <div className="space-y-2 border-2 border-line-soft bg-panel/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={`${experimentKey}-rollout`} className="font-mono text-xs font-semibold text-title">
            1. Eligible Traffic Rollout
          </label>
          <span className="font-mono text-xs text-ink">
            <strong>{rollout}%</strong> enrolled · <span className="text-ink/70">{100 - rollout}% stay on default</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`${experimentKey}-rollout`}
            type="range"
            min={0}
            max={100}
            step={5}
            value={rollout}
            onChange={(e) => {
              const n = Number(e.target.value);
              setRollout(Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0);
            }}
            className={`min-w-40 flex-1 accent-acm ${sliderFocus}`}
          />
          <div className="flex flex-wrap gap-1">
            {[0, 10, 25, 50, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                aria-pressed={rollout === pct}
                onClick={() => setRollout(pct)}
                className={`${presetBtnBase} ${
                  rollout === pct
                    ? "border-acm bg-sky/75 font-bold text-title"
                    : "border-line-soft bg-surface text-ink/85 hover:border-control"
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
        <p className="text-xs text-ink/75">
          Ramping rollout up keeps already-enrolled students in the same variant (zero jarring flips).
        </p>
      </div>

      {/* Stage 2: Per-variant weights */}
      <div className="space-y-2.5 border-2 border-line-soft bg-panel/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-title">
            2. Variant Split <span className="font-normal text-ink/70">(set any variant to 0% to turn it off)</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset("equal")}
              className={`${presetBtnBase} border-line-soft bg-surface text-ink hover:border-control`}
            >
              Equal
            </button>
            <button
              type="button"
              onClick={() => applyPreset("fifty_fifty")}
              className={`${presetBtnBase} border-line-soft bg-surface text-ink hover:border-control`}
            >
              50 / 50
            </button>
            <button
              type="button"
              onClick={() => applyPreset("canary_10")}
              className={`${presetBtnBase} border-line-soft bg-surface text-ink hover:border-control`}
            >
              90 / 10 Canary
            </button>
            {weightSum !== 100 && (
              <button
                type="button"
                onClick={autoBalanceTo100}
                className={`${presetBtnBase} border-amber bg-amber/20 font-semibold text-ink hover:bg-amber/35`}
              >
                Normalize ({weightSum}% → 100%)
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2">
          {variants.map((v, idx) => {
            const w = weights[v.key] ?? 0;
            const eff = effective[idx]?.effectivePct ?? 0;
            return (
              <div
                key={v.key}
                className="grid gap-2 border border-line-soft bg-surface px-2.5 py-2 sm:grid-cols-[minmax(0,1fr)_140px_84px] sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-title">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2.5 w-2.5 shrink-0 border border-line/60 ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`}
                    />
                    <span>{v.label}</span>
                    <code className="shrink-0 font-mono text-[11px] font-normal text-ink/65">{v.key}</code>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-ink/75">
                    {v.description}
                  </p>
                </div>
                <input
                  type="range"
                  aria-label={`${v.label} weight percentage`}
                  min={0}
                  max={100}
                  step={5}
                  value={w}
                  onChange={(e) => updateVariantWeight(v.key, e.target.value)}
                  className={`w-full accent-acm ${sliderFocus}`}
                />
                <div className="flex items-center justify-end gap-1">
                  <input
                    type="number"
                    aria-label={`${v.label} percentage`}
                    min={0}
                    max={100}
                    value={w}
                    onChange={(e) => updateVariantWeight(v.key, e.target.value)}
                    className="field w-16 !px-1.5 !py-1 text-right font-mono text-xs"
                  />
                  <span className="font-mono text-xs text-ink/70">%</span>
                </div>
                <div className="flex items-center justify-between text-xs text-ink/70 sm:col-span-3">
                  <span>
                    Effective share of eligible users: <strong className="font-mono text-ink">{eff}%</strong>
                  </span>
                  {w === 0 && <span className="font-mono">inactive (0%)</span>}
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Effective Traffic Distribution Bar */}
        <div className="space-y-1 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
            <span className="font-mono font-semibold">Effective traffic preview</span>
            {weightSum !== 100 && (
              <span className="font-mono text-ink/75">Weights sum to {weightSum}% (auto-scaled on save)</span>
            )}
          </div>
          <div className="flex h-3 w-full overflow-hidden border border-line bg-surface">
            {effective
              .filter((e) => e.effectivePct > 0)
              .map((e) => (
                <div
                  key={e.key}
                  title={`${e.label}: ${e.effectivePct}%`}
                  className={`h-full ${e.color} transition-all`}
                  style={{ width: `${e.effectivePct}%` }}
                />
              ))}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-ink/80">
            {effective
              .filter((e) => e.effectivePct > 0)
              .map((e) => (
                <span key={e.key} className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className={`inline-block h-2 w-2 border border-line/50 ${e.color}`} />
                  {e.key}: {e.effectivePct}%
                </span>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
