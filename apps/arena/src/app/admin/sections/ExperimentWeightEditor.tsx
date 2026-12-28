"use client";

import { useMemo, useState } from "react";
import {
  adjustVariantWeight,
  buildPresetWeights,
  getExperimentDefinition,
  normalizeWeights,
  type ExperimentVariantDef,
  type WeightPreset,
} from "@pxl/experiments";
import { EXPERIMENT_SEGMENT_COLORS as SEGMENT_COLORS } from "./PolicyPrimitives";

const ROLLOUT_PRESETS = [0, 10, 25, 50, 75, 100] as const;

const SPLIT_PRESETS: readonly { id: WeightPreset; label: string }[] = [
  { id: "equal", label: "Equal" },
  { id: "fifty_fifty", label: "50 / 50" },
  { id: "eighty_twenty", label: "80 / 20" },
  { id: "canary_10", label: "90 / 10" },
  { id: "control_only", label: "100% Default" },
];

type Props = {
  experimentKey: string;
  defaultVariant: string;
  variants: readonly ExperimentVariantDef[];
  initialRollout: number;
  initialWeights: Record<string, number>;
  /** Number of eligible signed-in members, used to preview live ~user counts per variant. */
  eligibleMembersCount?: number;
};

function sameWeights(
  variants: readonly ExperimentVariantDef[],
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  return variants.every((v) => (a[v.key] ?? 0) === (b[v.key] ?? 0));
}

/**
 * Effortless rollout & variant traffic split editor.
 * - Replaces hard-to-drag range sliders with 1-click presets, −5/+5 steppers, and buffered exact % inputs.
 * - Always sums to 100%: increasing or decreasing any variant automatically rebalances unlocked peers.
 * - Optional pin/lock per variant keeps a specific percentage fixed (and disables edits on that row).
 * - Submits native hidden form inputs (`rolloutPercent`, `weight_<key>`).
 */
export function ExperimentWeightEditor({
  experimentKey,
  defaultVariant,
  variants,
  initialRollout,
  initialWeights,
  eligibleMembersCount,
}: Props) {
  const def = useMemo(() => getExperimentDefinition(experimentKey), [experimentKey]);
  const [rollout, setRollout] = useState(initialRollout);
  const [weights, setWeights] = useState<Record<string, number>>(() => {
    if (def) return normalizeWeights(def, initialWeights);
    const init: Record<string, number> = {};
    for (const v of variants) {
      init[v.key] = initialWeights[v.key] ?? (v.key === defaultVariant ? 100 : 0);
    }
    return init;
  });
  const [lockedKeys, setLockedKeys] = useState<string[]>([]);
  // Buffer typed digits per variant so clearing "50" to type "75" doesn't immediately rebalance to 0%.
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});

  const challengers = useMemo(
    () => variants.filter((v) => v.key !== defaultVariant),
    [variants, defaultVariant],
  );
  const [challengerKey, setChallengerKey] = useState<string>(() => {
    const activeChallenger = challengers.find((v) => (initialWeights[v.key] ?? 0) > 0);
    return activeChallenger?.key ?? challengers[0]?.key ?? defaultVariant;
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
    const eligible = eligibleMembersCount ?? 0;
    return variants.map((v, idx) => {
      const w = weightSum > 0 ? (weights[v.key] ?? 0) : v.key === defaultVariant ? 100 : 0;
      const enrolledShare = (w / denom) * 100 * enrolledRatio;
      const total = Math.round((enrolledShare + (v.key === defaultVariant ? holdoutPct : 0)) * 10) / 10;
      return {
        key: v.key,
        label: v.label,
        weight: w,
        effectivePct: total,
        estEnrolledUsers: Math.round((eligible * enrolledShare) / 100),
        estTotalUsers: Math.round((eligible * total) / 100),
        color: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
      };
    });
  }, [variants, weights, weightSum, rollout, defaultVariant, eligibleMembersCount]);

  function setVariantValue(targetKey: string, nextValue: number) {
    if (!def || lockedKeys.includes(targetKey)) return;
    setDraftInputs({});
    setWeights((prev) => adjustVariantWeight(def, prev, targetKey, nextValue, lockedKeys));
  }

  function commitDraft(targetKey: string) {
    const raw = draftInputs[targetKey];
    if (raw === undefined) return;
    setDraftInputs((prev) => {
      const next = { ...prev };
      delete next[targetKey];
      return next;
    });
    const trimmed = raw.trim();
    const parsed = trimmed === "" ? 0 : Number(trimmed);
    if (Number.isFinite(parsed)) {
      setVariantValue(targetKey, parsed);
    }
  }

  function stepVariant(targetKey: string, delta: number) {
    const current = weights[targetKey] ?? 0;
    setVariantValue(targetKey, current + delta);
  }

  function applyPreset(preset: WeightPreset) {
    if (!def) return;
    setLockedKeys([]);
    setDraftInputs({});
    setWeights(buildPresetWeights(def, preset, challengerKey));
  }

  function toggleLock(key: string) {
    setDraftInputs((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setLockedKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key);
      if (prev.length >= variants.length - 1) return prev;
      return [...prev, key];
    });
  }

  const lockedSet = new Set(lockedKeys);

  const chipBtn =
    "inline-flex min-h-8 cursor-pointer items-center justify-center rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

  const visiblePresets = SPLIT_PRESETS.filter((p) => variants.length > 2 || p.id !== "equal");

  return (
    <div className="space-y-5">
      <input type="hidden" name="rolloutPercent" value={rollout} />
      {variants.map((v) => (
        <input key={v.key} type="hidden" name={`weight_${v.key}`} value={weights[v.key] ?? 0} />
      ))}

      {/* 1. Traffic Rollout % (presets + exact number, no slider) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={`${experimentKey}-rollout-num`} className="text-xs font-semibold text-title">
            Eligible traffic enrolled
          </label>
          <span className="font-mono text-xs text-ink/75">
            <strong className="text-title">{rollout}%</strong> enrolled · {100 - rollout}% holdout
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {ROLLOUT_PRESETS.map((pct) => (
            <button
              key={pct}
              type="button"
              aria-pressed={rollout === pct}
              onClick={() => setRollout(pct)}
              className={`${chipBtn} font-mono ${
                rollout === pct
                  ? "border-acm bg-acm font-semibold text-white"
                  : "border-line-soft bg-panel text-ink/85 hover:border-control"
              }`}
            >
              {pct}%
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1">
            <input
              id={`${experimentKey}-rollout-num`}
              type="number"
              min={0}
              max={100}
              value={rollout}
              onChange={(e) => {
                const n = Number(e.target.value);
                setRollout(Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0);
              }}
              aria-label="Custom rollout percentage"
              className="field w-16 !px-2 !py-1 text-right font-mono text-xs"
            />
            <span className="font-mono text-xs text-ink/70">%</span>
          </div>
        </div>
      </div>

      {/* 2. Variant Split (predefined settings + auto-balancing 100% steppers) */}
      <div className="space-y-3 border-t border-line-soft pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-title">Enrolled variant split</span>
          <span className="rounded-[2px] border border-phosphor/60 bg-panel px-2 py-0.5 font-mono text-[11px] font-semibold text-crt dark:text-phosphor">
            Total: {weightSum}%
          </span>
        </div>

        {/* Predefined settings bar */}
        <div className="space-y-2 rounded-[2px] border border-line-soft bg-panel/70 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink/70">Predefined splits</span>
            {challengers.length > 1 && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-ink/75">
                <span>Challenger:</span>
                <select
                  value={challengerKey}
                  onChange={(e) => setChallengerKey(e.target.value)}
                  className="rounded-[2px] border border-line/40 bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink"
                >
                  {challengers.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {visiblePresets.map((p) => {
              const presetTarget = def ? buildPresetWeights(def, p.id, challengerKey) : null;
              const active = presetTarget ? sameWeights(variants, weights, presetTarget) : false;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyPreset(p.id)}
                  className={`${chipBtn} ${
                    active
                      ? "border-acm bg-acm font-semibold text-white"
                      : "border-line-soft bg-surface text-ink hover:border-control"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live proportional traffic bar (enrolled split) */}
        <div className="space-y-1">
          <div className="flex h-3 w-full overflow-hidden rounded-[2px] border border-line/60 bg-panel">
            {effective
              .filter((e) => e.weight > 0)
              .map((e) => (
                <div
                  key={e.key}
                  title={`${e.label}: ${e.weight}% of enrolled (${e.effectivePct}% incl. holdout)`}
                  className={`h-full ${e.color} transition-all duration-150`}
                  style={{ width: `${e.weight}%` }}
                />
              ))}
          </div>
          <p className="text-[11px] text-ink/70">
            Changing any variant automatically adjusts other unlocked variants so the split stays 100%.
          </p>
        </div>

        {/* Per-variant exact controls (no range sliders) */}
        <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
          {variants.map((v, idx) => {
            const w = weights[v.key] ?? 0;
            const eff = effective[idx];
            const estEnrolled = eff?.estEnrolledUsers ?? 0;
            const estTotal = eff?.estTotalUsers ?? 0;
            const isLocked = lockedSet.has(v.key);
            const otherLockedSum = lockedKeys
              .filter((k) => k !== v.key)
              .reduce((acc, k) => acc + (weights[k] ?? 0), 0);
            const maxForThis = Math.max(0, 100 - otherLockedSum);
            const canLockMore = isLocked || lockedKeys.length < variants.length - 1;
            const inputValue = draftInputs[v.key] !== undefined ? draftInputs[v.key] : String(w);

            return (
              <li key={v.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${SEGMENT_COLORS[idx % SEGMENT_COLORS.length]}`}
                    />
                    <span className="truncate text-xs font-semibold text-title">{v.label}</span>
                    {v.key === defaultVariant && (
                      <span className="font-mono text-[10px] text-ink/55">default</span>
                    )}
                  </div>
                  <p className="mt-0.5 pl-4.5 font-mono text-[11px] text-ink/65">
                    {eligibleMembersCount != null && eligibleMembersCount > 0 ? (
                      rollout < 100 && v.key === defaultVariant ? (
                        `~${estEnrolled} enrolled · ~${estTotal} total incl. holdout`
                      ) : (
                        `~${estEnrolled} enrolled ${estEnrolled === 1 ? "user" : "users"}`
                      )
                    ) : w === 0 ? (
                      "Off (0%)"
                    ) : (
                      `${w}% of enrolled`
                    )}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => stepVariant(v.key, -5)}
                    disabled={isLocked || w <= 0}
                    aria-label={`Decrease ${v.label} by 5%`}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[2px] border border-line-soft bg-panel font-mono text-xs font-bold text-ink pointer-coarse:min-h-10 pointer-coarse:min-w-10 hover:border-control focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    −5
                  </button>
                  <div className="flex items-center">
                    <input
                      type="number"
                      aria-label={`${v.label} percentage`}
                      min={0}
                      max={maxForThis}
                      disabled={isLocked}
                      value={inputValue}
                      onChange={(e) => {
                        setDraftInputs((prev) => ({ ...prev, [v.key]: e.target.value }));
                      }}
                      onBlur={() => commitDraft(v.key)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitDraft(v.key);
                        }
                      }}
                      className="field h-8 w-14 !px-1.5 !py-1 text-right font-mono text-xs disabled:opacity-55"
                    />
                    <span className="ml-1 font-mono text-xs text-ink/65">%</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => stepVariant(v.key, 5)}
                    disabled={isLocked || w >= maxForThis}
                    aria-label={`Increase ${v.label} by 5%`}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[2px] border border-line-soft bg-panel font-mono text-xs font-bold text-ink pointer-coarse:min-h-10 pointer-coarse:min-w-10 hover:border-control focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    +5
                  </button>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => setVariantValue(v.key, w === 0 ? Math.min(50, maxForThis) : 0)}
                    aria-label={w === 0 ? `Enable ${v.label}` : `Set ${v.label} to 0%`}
                    title={w === 0 ? "Enable this variant" : "Set to 0%"}
                    className="ml-0.5 inline-flex h-8 cursor-pointer items-center justify-center rounded-[2px] border border-line-soft bg-panel px-2 font-mono text-[11px] text-ink/80 pointer-coarse:min-h-10 hover:border-control focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {w === 0 ? "On" : "0%"}
                  </button>
                  {variants.length > 2 && (
                    <button
                      type="button"
                      onClick={() => toggleLock(v.key)}
                      disabled={!canLockMore}
                      aria-pressed={isLocked}
                      aria-label={isLocked ? `Unlock ${v.label} percentage` : `Pin ${v.label} percentage`}
                      title={isLocked ? "Unlock percentage" : "Pin percentage while editing other variants"}
                      className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[2px] border text-xs transition-colors pointer-coarse:min-h-10 pointer-coarse:min-w-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber disabled:cursor-not-allowed disabled:opacity-35 ${
                        isLocked
                          ? "border-acm bg-sky/70 text-title"
                          : "border-line-soft bg-panel text-ink/60 hover:border-control"
                      }`}
                    >
                      {isLocked ? "🔒" : "🔓"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
