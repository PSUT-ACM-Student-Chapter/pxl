"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { FormResult } from "@/components/Flash";
import { dateTimeFmt, fullDateFmt } from "@/components/format";
import { Badge, Button, Card, Inset } from "@/components/ui";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { Dialog } from "@/components/ui/Dialog";
import { Switch } from "@/components/ui/Switch";
import { problemUrl } from "@/lib/cf-urls";
import {
  CONTEST_TYPES,
  isLetterRule,
  RULE_LETTERS,
  type ContestTypeId,
  type LetterTargets,
  type RuleLetter,
  type RuleName,
  type RuleResult,
} from "@/lib/coach-stats";
import { saveContestRulesAction, type CoachState } from "../actions";
import { RuleConformanceStrip } from "../[handle]/rule-charts";

export type SerializedRuleContest = {
  contestId: number;
  name: string;
  contestType: ContestTypeId | null;
  targetLetter: RuleLetter | null;
  bar: number;
  endsAt: string;
  deadline: string;
  result: RuleResult;
  problems: { key: string; rating: number | null; solvedAt: string | null; inTime: boolean }[];
};

export type SerializedRule = {
  rule: RuleName;
  count: number;
  offset: number;
  days: number;
  targets: LetterTargets | null;
  onSince: string | null;
  contests: SerializedRuleContest[];
};

const LEVEL_PRESETS: { label: string; min: LetterTargets; stretch: LetterTargets }[] = [
  {
    label: "Beginner",
    min: { div4: "D", div3: "C", div2: "B" },
    stretch: { div4: "E", div3: "D", div2: "C" },
  },
  {
    label: "Intermediate",
    min: { div4: "E", div3: "D", div2: "C", edu: "C", global: "B" },
    stretch: { div4: "F", div3: "E", div2: "D", edu: "D", global: "C" },
  },
  {
    label: "Advanced",
    min: { div3: "E", div2: "D", edu: "D", div12: "C", global: "C", div1: "B" },
    stretch: { div3: "F", div2: "E", edu: "E", div12: "D", global: "D", div1: "C" },
  },
];

const DAY_PRESETS = [3, 5, 7, 14] as const;
const MIN_OFFSETS = [-200, -100, 0, 100] as const;

const RESULT_BADGE: Record<RuleResult, { label: string; tone: "success" | "neutral" | "danger" }> = {
  pass: { label: "✓ Pass", tone: "success" },
  open: { label: "Open", tone: "neutral" },
  fail: { label: "Fail", tone: "danger" },
  none: { label: "Not judged", tone: "neutral" },
};

function shiftLetter(letter: RuleLetter, step: number): RuleLetter | null {
  const i = RULE_LETTERS.indexOf(letter) + step;
  return i >= 0 && i < RULE_LETTERS.length ? RULE_LETTERS[i] : null;
}

function offsetLabel(n: number) {
  return n === 0 ? "Peak" : n > 0 ? `Peak + ${n}` : `Peak − ${-n}`;
}

function ruleSentence(r: SerializedRule) {
  const within = `within ${r.days} day${r.days === 1 ? "" : "s"}`;
  if (isLetterRule(r)) {
    return r.rule === "minimum"
      ? `Upsolve every problem A up to the target letter, ${within}.`
      : `Solve at least ${r.count} problem${r.count === 1 ? "" : "s"} at or past the stretch letter, ${within}.`;
  }
  return r.rule === "minimum"
    ? `Upsolve every tried problem rated up to ${offsetLabel(r.offset)}, ${within}.`
    : `Solve at least ${r.count} problem${r.count === 1 ? "" : "s"} rated ${offsetLabel(r.offset)}+, ${within}.`;
}

function ConfigureRulesFormBody({
  pairId,
  minRule,
  stretchRule,
  onSuccess,
  onCancel,
}: {
  pairId: string;
  minRule: SerializedRule;
  stretchRule: SerializedRule;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<CoachState, FormData>(saveContestRulesAction, undefined);
  const activeRules = [minRule, stretchRule].filter((r) => Boolean(r.onSince));
  const initialLetter = activeRules.length === 0 || activeRules.some((r) => isLetterRule(r));
  const initialDays = minRule.onSince ? minRule.days : stretchRule.days;
  const [mode, setMode] = useState<"letter" | "rating">(initialLetter ? "letter" : "rating");
  const [minOn, setMinOn] = useState(Boolean(minRule.onSince));
  const [stretchOn, setStretchOn] = useState(Boolean(stretchRule.onSince));
  const [days, setDays] = useState(initialDays);
  const [daysDraft, setDaysDraft] = useState(String(initialDays));
  const [minOffset, setMinOffset] = useState(minRule.offset);
  const [minOffsetDraft, setMinOffsetDraft] = useState(String(minRule.offset));
  const [stretchOffset, setStretchOffset] = useState(stretchRule.offset);
  const [stretchOffsetDraft, setStretchOffsetDraft] = useState(String(stretchRule.offset));
  const [stretchCount, setStretchCount] = useState(stretchRule.count);
  const [minTargets, setMinTargets] = useState<LetterTargets>(() => ({ ...(minRule.targets ?? {}) }));
  const [stretchTargets, setStretchTargets] = useState<LetterTargets>(() => ({ ...(stretchRule.targets ?? {}) }));

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  const reconcileStretchAboveMin = (nextMin: LetterTargets, curStretch: LetterTargets): LetterTargets => {
    const out: LetterTargets = { ...curStretch };
    for (const { id } of CONTEST_TYPES) {
      const m = nextMin[id];
      const s = out[id];
      if (m && s && s <= m) {
        const up = shiftLetter(m, 1);
        if (up) out[id] = up;
        else delete out[id];
      }
    }
    return out;
  };

  const reconcileRatingOffsets = (curMin: number, curStretch: number) => {
    const cappedMin = Math.min(400, curMin);
    if (cappedMin !== curMin) {
      setMinOffset(cappedMin);
      setMinOffsetDraft(String(cappedMin));
    }
    if (curStretch <= cappedMin) {
      const bumped = Math.min(500, cappedMin + 100);
      setStretchOffset(bumped);
      setStretchOffsetDraft(String(bumped));
    }
  };

  const handleMinOnChange = (nextOn: boolean) => {
    setMinOn(nextOn);
    if (nextOn) {
      setStretchTargets((prev) => reconcileStretchAboveMin(minTargets, prev));
      if (stretchOn) reconcileRatingOffsets(minOffset, stretchOffset);
    }
  };

  const handleStretchOnChange = (nextOn: boolean) => {
    setStretchOn(nextOn);
    if (nextOn && minOn) {
      setStretchTargets((prev) => reconcileStretchAboveMin(minTargets, prev));
      reconcileRatingOffsets(minOffset, stretchOffset);
    }
  };

  const applyLevelPreset = (preset: (typeof LEVEL_PRESETS)[number]) => {
    setMode("letter");
    setMinOn(true);
    setStretchOn(true);
    setMinTargets({ ...preset.min });
    setStretchTargets({ ...preset.stretch });
  };

  const syncStretchFromMin = () => {
    const next: LetterTargets = {};
    for (const { id } of CONTEST_TYPES) {
      const l = minTargets[id];
      if (!l) continue;
      const up = shiftLetter(l, 1);
      if (up) next[id] = up;
    }
    setStretchTargets(next);
  };

  const stretchOffsets = useMemo(() => {
    if (minOn) {
      return [100, 200, 300].map((d) => minOffset + d).filter((v) => v <= 500);
    }
    return [0, 100, 200, 300];
  }, [minOn, minOffset]);

  const pillCls = (active: boolean) =>
    `cursor-pointer rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
      active
        ? "border-acm bg-acm text-white"
        : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
    }`;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="pair" value={pairId} />
      <input type="hidden" name="mode" value={mode} />
      <input type="hidden" name="days" value={days} />
      <input type="hidden" name="min_offset" value={minOffset} />
      <input type="hidden" name="stretch_offset" value={stretchOffset} />
      <input type="hidden" name="stretch_count" value={stretchCount} />
      {minOn && <input type="hidden" name="min_on" value="on" />}
      {stretchOn && <input type="hidden" name="stretch_on" value="on" />}
      {CONTEST_TYPES.map((t) => (
        <span key={t.id}>
          <input type="hidden" name={`min_target_${t.id}`} value={minTargets[t.id] ?? ""} />
          <input type="hidden" name={`stretch_target_${t.id}`} value={stretchTargets[t.id] ?? ""} />
        </span>
      ))}

      <FormResult state={state} />

      {/* Mode + Quick Presets */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex overflow-hidden rounded-[2px] border border-line-soft" role="group" aria-label="Rule mode">
          <button
            type="button"
            aria-pressed={mode === "letter"}
            onClick={() => setMode("letter")}
            className={`cursor-pointer px-3 py-1.5 text-xs font-semibold pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
              mode === "letter" ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/30"
            }`}
          >
            By Letter (instant)
          </button>
          <button
            type="button"
            aria-pressed={mode === "rating"}
            onClick={() => setMode("rating")}
            className={`cursor-pointer border-l border-line-soft px-3 py-1.5 text-xs font-semibold pointer-coarse:min-h-10 focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
              mode === "rating" ? "bg-acm text-white" : "bg-surface text-ink hover:bg-sky/30"
            }`}
          >
            By Rating (vs peak)
          </button>
        </div>

        {mode === "letter" && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[11px] uppercase text-ink/60">Quick setup:</span>
            {LEVEL_PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => applyLevelPreset(p)} className={pillCls(false)}>
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Step 1: Bare Minimum & Step 2: Stretch Toggles (Bare Minimum FIRST) */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Card padding="sm" tone={minOn ? "highlight" : "default"} className="space-y-1.5">
          <Switch
            checked={minOn}
            onChange={handleMinOnChange}
            label="1. Bare Minimum"
            description="Must upsolve every problem up to target."
          />
        </Card>
        <Card padding="sm" tone={stretchOn ? "highlight" : "default"} className="space-y-1.5">
          <Switch
            checked={stretchOn}
            onChange={handleStretchOnChange}
            label="2. Stretch"
            description="Push past comfort zone on harder problems."
          />
        </Card>
      </div>

      {/* Unified Targets Editor */}
      {(minOn || stretchOn) &&
        (mode === "letter" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="label">Per-division targets</span>
              {minOn && stretchOn && (
                <button
                  type="button"
                  onClick={syncStretchFromMin}
                  className="cursor-pointer text-xs font-semibold text-acm-dark hover:underline"
                >
                  Auto-set Stretch = Bare Min + 1
                </button>
              )}
            </div>
            <div className="overflow-x-auto rounded-[2px] border border-line-soft bg-surface">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line-soft bg-panel font-mono text-[11px] uppercase text-ink/70">
                  <tr>
                    <th className="px-3 py-2">Division</th>
                    {minOn && <th className="px-3 py-2">1. Bare Minimum</th>}
                    {stretchOn && <th className="px-3 py-2">2. Stretch</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {CONTEST_TYPES.map((t) => {
                    const mVal = minTargets[t.id] ?? "";
                    const sVal = stretchTargets[t.id] ?? "";
                    return (
                      <tr key={t.id}>
                        <td className="whitespace-nowrap px-3 py-1.5 font-semibold text-title">{t.label}</td>
                        {minOn && (
                          <td className="px-3 py-1.5">
                            <select
                              aria-label={`${t.label} bare minimum`}
                              value={mVal}
                              onChange={(e) => {
                                const v = e.target.value as RuleLetter | "";
                                setMinTargets((prev) => {
                                  const next = { ...prev };
                                  if (!v) delete next[t.id];
                                  else next[t.id] = v;
                                  return next;
                                });
                                if (v && sVal && sVal <= v) {
                                  const up = shiftLetter(v, 1);
                                  setStretchTargets((prev) => {
                                    const next = { ...prev };
                                    if (up) next[t.id] = up;
                                    else delete next[t.id];
                                    return next;
                                  });
                                }
                              }}
                              className="field w-auto py-1 text-xs"
                            >
                              <option value="">Off</option>
                              {RULE_LETTERS.map((l) => (
                                <option key={l} value={l}>
                                  A–{l}
                                </option>
                              ))}
                            </select>
                          </td>
                        )}
                        {stretchOn && (
                          <td className="px-3 py-1.5">
                            <select
                              aria-label={`${t.label} stretch`}
                              value={sVal}
                              onChange={(e) => {
                                const v = e.target.value as RuleLetter | "";
                                setStretchTargets((prev) => {
                                  const next = { ...prev };
                                  if (!v) delete next[t.id];
                                  else next[t.id] = v;
                                  return next;
                                });
                              }}
                              className="field w-auto py-1 text-xs"
                            >
                              <option value="">Off</option>
                              {RULE_LETTERS.filter((l) => !minOn || !mVal || l > mVal).map((l) => (
                                <option key={l} value={l}>
                                  {l}+
                                </option>
                              ))}
                            </select>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-ink/65">
              Split problems count the easy version (e.g. C1) and skip hard versions (C2).
            </p>
          </div>
        ) : (
          <div className="space-y-3 rounded-[2px] border border-line-soft bg-panel/40 p-3">
            {minOn && (
              <div className="space-y-1.5">
                <span className="label block">1. Bare Minimum — max rating to upsolve</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {MIN_OFFSETS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={minOffset === v}
                      onClick={() => {
                        setMinOffset(v);
                        setMinOffsetDraft(String(v));
                        if (stretchOn && stretchOffset <= v) {
                          const bumped = Math.min(500, v + 100);
                          setStretchOffset(bumped);
                          setStretchOffsetDraft(String(bumped));
                        }
                      }}
                      className={pillCls(minOffset === v)}
                    >
                      {offsetLabel(v)}
                    </button>
                  ))}
                  <input
                    type="number"
                    aria-label="Bare minimum offset"
                    min={-500}
                    max={stretchOn ? 400 : 500}
                    step={100}
                    value={minOffsetDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setMinOffsetDraft(raw);
                      const n = Number(raw);
                      if (raw.trim() !== "" && Number.isFinite(n)) {
                        const maxMin = stretchOn ? 400 : 500;
                        const clamped = Math.max(-500, Math.min(maxMin, Math.trunc(n)));
                        setMinOffset(clamped);
                        if (stretchOn && stretchOffset <= clamped) {
                          const bumped = Math.min(500, clamped + 100);
                          setStretchOffset(bumped);
                          setStretchOffsetDraft(String(bumped));
                        }
                      }
                    }}
                    onBlur={() => setMinOffsetDraft(String(minOffset))}
                    className="field w-20 py-1 text-xs"
                  />
                </div>
              </div>
            )}

            {stretchOn && (
              <div className="space-y-1.5">
                <span className="label block">2. Stretch — minimum rating</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {stretchOffsets.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={stretchOffset === v}
                      onClick={() => {
                        setStretchOffset(v);
                        setStretchOffsetDraft(String(v));
                      }}
                      className={pillCls(stretchOffset === v)}
                    >
                      {offsetLabel(v)}
                    </button>
                  ))}
                  <input
                    type="number"
                    aria-label="Stretch offset"
                    min={minOn ? Math.min(500, minOffset + 100) : -500}
                    max={500}
                    step={100}
                    value={stretchOffsetDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setStretchOffsetDraft(raw);
                      const n = Number(raw);
                      if (raw.trim() !== "" && Number.isFinite(n)) {
                        setStretchOffset(Math.max(-500, Math.min(500, Math.trunc(n))));
                      }
                    }}
                    onBlur={() => setStretchOffsetDraft(String(stretchOffset))}
                    className="field w-20 py-1 text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        ))}

      {/* Stretch count + Shared Deadline */}
      {(minOn || stretchOn) && (
        <div className="flex flex-wrap items-end gap-4 border-t border-line-soft pt-3">
          {stretchOn && (
            <div className="space-y-1">
              <span className="label block">Stretch problems</span>
              <div className="flex items-center gap-1">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={stretchCount === n}
                    onClick={() => setStretchCount(n)}
                    className={pillCls(stretchCount === n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1">
            <span className="label block">Upsolve deadline</span>
            <div className="flex items-center gap-1">
              {DAY_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days === d}
                  onClick={() => {
                    setDays(d);
                    setDaysDraft(String(d));
                  }}
                  className={pillCls(days === d)}
                >
                  {d}d
                </button>
              ))}
              <input
                type="number"
                aria-label="Custom deadline days"
                min={1}
                max={30}
                value={daysDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setDaysDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n)) {
                    setDays(Math.max(1, Math.min(30, Math.trunc(n))));
                  }
                }}
                onBlur={() => setDaysDraft(String(days))}
                className="field w-16 py-1 text-xs"
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2 border-t border-line-soft pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save contest rules"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Single unified Contest Rules card (Bare Minimum first, then Stretch) with one
 * configuration Dialog and a merged per-contest results list.
 */
export function ContestRulesPanel({
  pairId,
  rules,
  nowMs,
  canEdit,
}: {
  pairId: string;
  rules: SerializedRule[];
  nowMs: number;
  canEdit: boolean;
}) {
  const [openConfig, setOpenConfig] = useState(false);

  const minRule = rules.find((r) => r.rule === "minimum") ?? rules[0];
  const stretchRule = rules.find((r) => r.rule === "stretch") ?? rules[1];
  const anyOn = Boolean(minRule?.onSince || stretchRule?.onSince);

  const mergedContests = useMemo(() => {
    const byId = new Map<
      number,
      {
        contestId: number;
        name: string;
        endsAt: string;
        minimum?: SerializedRuleContest;
        stretch?: SerializedRuleContest;
      }
    >();
    if (minRule?.onSince) {
      for (const c of minRule.contests) {
        byId.set(c.contestId, { contestId: c.contestId, name: c.name, endsAt: c.endsAt, minimum: c });
      }
    }
    if (stretchRule?.onSince) {
      for (const c of stretchRule.contests) {
        const existing = byId.get(c.contestId);
        if (existing) existing.stretch = c;
        else byId.set(c.contestId, { contestId: c.contestId, name: c.name, endsAt: c.endsAt, stretch: c });
      }
    }
    return [...byId.values()].sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
  }, [minRule, stretchRule]);

  const toEval = (list: SerializedRuleContest[]) =>
    list.map((c) => ({
      ...c,
      endsAt: new Date(c.endsAt),
      deadline: new Date(c.deadline),
      problems: c.problems.map((p) => ({ ...p, solvedAt: p.solvedAt ? new Date(p.solvedAt) : null })),
    }));

  const orderedRules = [minRule, stretchRule].filter((r): r is SerializedRule => Boolean(r));

  return (
    <>
      <CollapsibleCard
        defaultOpen={anyOn}
        title="Contest Rules"
        subtitle="Checked automatically after every live Codeforces contest."
        badge={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge tone={minRule?.onSince ? "success" : "neutral"}>
              Bare Min: {minRule?.onSince ? "ON" : "OFF"}
            </Badge>
            <Badge tone={stretchRule?.onSince ? "success" : "neutral"}>
              Stretch: {stretchRule?.onSince ? "ON" : "OFF"}
            </Badge>
          </span>
        }
        actions={
          canEdit ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setOpenConfig(true)}>
              ⚙ Configure
            </Button>
          ) : undefined
        }
        bodyClassName="space-y-4"
      >
        {!anyOn ? (
          <Inset tone="neutral" className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink/75">
            <span>
              Contest upsolving rules are off. Turn on <strong>Bare Minimum</strong> (and optionally <strong>Stretch</strong>) to auto-track post-contest upsolves.
            </span>
            {canEdit && (
              <Button type="button" variant="primary" size="sm" onClick={() => setOpenConfig(true)}>
                Set up rules
              </Button>
            )}
          </Inset>
        ) : (
          <>
            {/* Bare Minimum first, then Stretch */}
            <div className="grid gap-3 md:grid-cols-2">
              {orderedRules.map((r, idx) => {
                const isMin = r.rule === "minimum";
                const byLetter = isLetterRule(r);
                const pills = byLetter
                  ? CONTEST_TYPES.flatMap((t) => (r.targets?.[t.id] ? [{ label: t.label, letter: r.targets[t.id]! }] : []))
                  : [];
                return (
                  <Card key={r.rule} padding="sm" tone={r.onSince ? "highlight" : "default"} className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs font-bold uppercase tracking-wide text-title">
                        {idx + 1}. {isMin ? "Bare Minimum" : "Stretch"}
                      </span>
                      <div className="flex items-center gap-1">
                        {r.onSince ? (
                          <Badge tone="success">On since {fullDateFmt.format(new Date(r.onSince))}</Badge>
                        ) : (
                          <Badge tone="neutral">Off</Badge>
                        )}
                      </div>
                    </div>

                    {r.onSince ? (
                      <>
                        <p className="text-xs text-ink/80">{ruleSentence(r)}</p>
                        {pills.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {pills.map((p) => (
                              <Badge key={p.label} tone="neutral">
                                {p.label}: {isMin ? `A–${p.letter}` : `${p.letter}+`}
                              </Badge>
                            ))}
                          </div>
                        )}
                        <RuleConformanceStrip contests={toEval(r.contests)} />
                      </>
                    ) : (
                      <p className="text-xs text-ink/65">Not enabled.</p>
                    )}
                  </Card>
                );
              })}
            </div>

            {/* Unified Recent Contests List */}
            {mergedContests.length === 0 ? (
              <Inset tone="neutral" className="text-xs text-ink/75">
                No matching live contests yet since these rules were turned on.
              </Inset>
            ) : (
              <div className="space-y-1.5">
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink/60">
                  Recent live contests ({mergedContests.length})
                </h3>
                <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-surface">
                  {mergedContests.map((row) => (
                    <li key={row.contestId} className="space-y-1.5 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-title">{row.name}</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.minimum && (
                            <Badge tone={RESULT_BADGE[row.minimum.result].tone}>
                              Min: {RESULT_BADGE[row.minimum.result].label}
                            </Badge>
                          )}
                          {row.stretch && (
                            <Badge tone={RESULT_BADGE[row.stretch.result].tone}>
                              Stretch: {RESULT_BADGE[row.stretch.result].label}
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1 text-ink/80">
                        {row.minimum && row.minimum.result !== "none" && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-[11px] font-semibold text-ink/65">Bare Min:</span>
                            {row.minimum.problems.length === 0 ? (
                              <span className="text-ink/60">No matching problems</span>
                            ) : (
                              row.minimum.problems.map((p, i) => (
                                <span key={p.key}>
                                  {i > 0 && " · "}
                                  <a href={problemUrl(p.key)} target="_blank" rel="noreferrer" className="hover:underline">
                                    {p.key.replace("-", "")}
                                  </a>
                                  {p.inTime ? " ✓" : p.solvedAt ? " ✓ late" : " ✗"}
                                </span>
                              ))
                            )}
                            <span className="text-ink/55">
                              · {Date.parse(row.minimum.deadline) > nowMs ? "due" : "closed"}{" "}
                              {dateTimeFmt.format(new Date(row.minimum.deadline))}
                            </span>
                          </div>
                        )}

                        {row.stretch && row.stretch.result !== "none" && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-[11px] font-semibold text-ink/65">Stretch:</span>
                            {row.stretch.problems.length === 0 ? (
                              <span className="text-ink/60">No matching problems</span>
                            ) : (
                              row.stretch.problems.map((p, i) => (
                                <span key={p.key}>
                                  {i > 0 && " · "}
                                  <a href={problemUrl(p.key)} target="_blank" rel="noreferrer" className="hover:underline">
                                    {p.key.replace("-", "")}
                                  </a>
                                  {p.inTime ? " ✓" : p.solvedAt ? " ✓ late" : " ✗"}
                                </span>
                              ))
                            )}
                            <span className="text-ink/55">
                              · {Date.parse(row.stretch.deadline) > nowMs ? "due" : "closed"}{" "}
                              {dateTimeFmt.format(new Date(row.stretch.deadline))}
                            </span>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CollapsibleCard>

      {minRule && stretchRule && (
        <Dialog
          open={openConfig}
          onClose={() => setOpenConfig(false)}
          title="Configure Contest Rules"
          description="Set Bare Minimum first, then an optional Stretch goal — checked automatically after live Codeforces contests."
          size="lg"
        >
          {openConfig && (
            <ConfigureRulesFormBody
              pairId={pairId}
              minRule={minRule}
              stretchRule={stretchRule}
              onSuccess={() => setOpenConfig(false)}
              onCancel={() => setOpenConfig(false)}
            />
          )}
        </Dialog>
      )}
    </>
  );
}
