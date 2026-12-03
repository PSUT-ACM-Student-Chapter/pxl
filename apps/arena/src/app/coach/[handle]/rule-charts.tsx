import {
  conformanceByDivision,
  contestTypeLabel,
  type ConformanceSummary,
  type EvaluatedRuleContest,
  type LetterTargets,
  type RuleName,
  ruleConformance,
  upsolveByLetter,
} from "@/lib/coach-stats";

// Rule conformance & upsolve charts for both students and coaches.

const pct = (x: number) => `${Math.round(x * 100)}%`;

function formatTurnaround(days: number | null): string {
  if (days === null) return "–";
  if (days < 0.05) return "in contest";
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h`;
  return `${days.toFixed(1)}d`;
}

const TILE_STYLE = {
  pass: { cls: "bg-phosphor text-[#13162b]", mark: "✓" },
  fail: { cls: "bg-signal text-white", mark: "✗" },
  open: { cls: "bg-surface text-ink/70", mark: "·" },
} as const;

/**
 * Compact conformance summary + oldest-to-newest contest strip, shown inside
 * CONTEST_RULES.EXE above a rule's contest list.
 */
export function RuleConformanceStrip({ contests }: { contests: EvaluatedRuleContest[] }) {
  const summary = ruleConformance(contests);
  if (summary.timeline.length === 0) return null;
  return (
    <div className="space-y-2 border-2 border-line bg-surface p-2.5">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <span>
          <span className="label">Compliance</span>{" "}
          <strong className="font-term text-lg">
            {summary.rate !== null ? `${pct(summary.rate)} (${summary.passed}/${summary.settled})` : "pending"}
          </strong>
        </span>
        {summary.streak > 0 && (
          <span>
            <span className="label">Streak</span> <strong className="font-term text-lg">{summary.streak}</strong>
          </span>
        )}
        {summary.avgTurnaroundDays !== null && (
          <span>
            <span className="label">Avg clear</span> <strong className="font-term text-lg">{formatTurnaround(summary.avgTurnaroundDays)}</strong>
          </span>
        )}
        {summary.open > 0 && <span className="text-xs text-ink/70">{summary.open} open</span>}
      </div>
      <TimelineTiles summary={summary} />
    </div>
  );
}

function TimelineTiles({ summary }: { summary: ConformanceSummary }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="img" aria-label="Rule conformance timeline from oldest to newest contest">
      {summary.timeline.map((c) => {
        const s = TILE_STYLE[c.result];
        const divTag = c.contestType ? `${contestTypeLabel(c.contestType)}${c.targetLetter ? ` · up to ${c.targetLetter}` : ""}` : null;
        const tip = [c.name, divTag, c.result.toUpperCase(), `${c.solvedInTime}/${c.required} solved in time`].filter(Boolean).join(" · ");
        return (
          <span
            key={c.contestId}
            title={tip}
            className={`inline-flex h-6 min-w-6 items-center justify-center border-2 border-line px-1 font-pixel text-[8px] ${s.cls}`}
          >
            {s.mark}
          </span>
        );
      })}
      <span className="ml-1 text-xs text-ink/60">oldest → newest</span>
    </div>
  );
}

type RuleWithContests = {
  rule: RuleName;
  targets?: LetterTargets | null;
  onSince: Date | null;
  contests: EvaluatedRuleContest[];
};

const RULE_SHORT: Record<RuleName, string> = {
  stretch: "Stretch",
  minimum: "Bare minimum",
};

/**
 * Full upsolve & rule conformance charts for the PROGRESS tab:
 * 1. Summary KPIs + per-rule timeline
 * 2. Compliance by division
 * 3. Live vs. upsolved breakdown by letter
 */
export function RuleConformanceCharts({ rules }: { rules: RuleWithContests[] }) {
  const active = rules.filter((r) => r.onSince && r.contests.some((c) => c.result !== "none"));
  if (active.length === 0) return null;

  // Prefer Bare minimum in By Letter mode (the upsolve prefix rule), then Stretch in By Letter mode, else aggregate all.
  const letterRule =
    active.find((r) => r.rule === "minimum" && r.targets && Object.keys(r.targets).length > 0) ??
    active.find((r) => r.targets && Object.keys(r.targets).length > 0);
  const allContests = active.flatMap((r) => r.contests);
  const overall = ruleConformance(allContests);
  const byDiv = conformanceByDivision(letterRule ? letterRule.contests : allContests, letterRule?.targets);
  const byLetter = upsolveByLetter(letterRule ? letterRule.contests : allContests);

  return (
    <div className="space-y-5">
      {/* 1. Headline KPIs */}
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div className="border-2 border-line bg-surface p-2">
          <dt className="label">Compliance</dt>
          <dd className="font-term text-2xl">{overall.rate !== null ? pct(overall.rate) : "–"}</dd>
          <dd className="text-xs text-ink/70">
            {overall.settled > 0 ? `${overall.passed} of ${overall.settled} settled` : `${overall.open} open`}
          </dd>
        </div>
        <div className="border-2 border-line bg-surface p-2">
          <dt className="label">Pass streak</dt>
          <dd className="font-term text-2xl">{overall.streak}</dd>
          <dd className="text-xs text-ink/70">{overall.streak === 1 ? "contest in a row" : "contests in a row"}</dd>
        </div>
        <div className="border-2 border-line bg-surface p-2">
          <dt className="label">Avg clear time</dt>
          <dd className="font-term text-2xl">{formatTurnaround(overall.avgTurnaroundDays)}</dd>
          <dd className="text-xs text-ink/70">after contest ends</dd>
        </div>
        <div className="border-2 border-line bg-surface p-2">
          <dt className="label">Upsolved on time</dt>
          <dd className="font-term text-2xl">{byLetter.totals.upsolvedOnTime}</dd>
          <dd className="text-xs text-ink/70">
            {byLetter.totals.inContest} live · {byLetter.totals.unsolved + byLetter.totals.upsolvedLate} missed
          </dd>
        </div>
      </dl>

      {/* Per-rule timeline strips */}
      <div className="space-y-2">
        {active.map((r) => {
          const s = ruleConformance(r.contests);
          return (
            <div key={r.rule} className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                <span className="label">{RULE_SHORT[r.rule]}</span>
                <span className="text-ink/70">
                  {s.settled > 0 ? `${pct(s.rate!)} (${s.passed}/${s.settled})` : "no settled contests yet"}
                  {s.open > 0 ? ` · ${s.open} open` : ""}
                </span>
              </div>
              <TimelineTiles summary={s} />
            </div>
          );
        })}
      </div>

      {/* 2. Compliance by division */}
      {byDiv.length > 0 && (
        <section className="space-y-2 border-t-2 border-ink/10 pt-3">
          <h3 className="label">Compliance by division</h3>
          <div role="img" aria-label="Rule compliance rate by Codeforces division" className="flex h-32 items-end gap-2">
            {byDiv.map((d) => {
              const value = d.rate !== null ? Math.round(d.rate * 100) : 0;
              const topLabel = d.rate !== null ? `${value}%` : "open";
              const barHeight = d.rate !== null ? Math.max(4, value * 0.68) : 6;
              const barBg = d.rate === null ? "bg-surface" : value >= 75 ? "bg-phosphor" : value >= 50 ? "bg-amber-400" : "bg-signal";
              const tip = `${d.label}${d.targetLetter ? ` (up to ${d.targetLetter})` : ""}: ${d.passed}/${d.settled} passed${d.open ? `, ${d.open} open` : ""} · ${d.problemsCleared}/${d.problemsTotal} problems cleared in time`;
              return (
                <div key={d.type} title={tip} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <span className="font-term text-sm">{topLabel}</span>
                  <div className={`w-full border-2 border-line ${barBg}`} style={{ height: `${barHeight}%` }} />
                  <span className="truncate font-pixel text-[7px]">
                    {d.label}
                    {d.targetLetter ? ` ${d.targetLetter}` : ""}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-ink/70">Hover any bar for exact contest and problem counts.</p>
        </section>
      )}

      {/* 3. Live vs. Upsolved breakdown by letter */}
      {byLetter.rows.length > 0 && (
        <section className="space-y-2 border-t-2 border-ink/10 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="label">Live vs. upsolved by letter</h3>
            <div className="flex flex-wrap items-center gap-3 text-xs text-ink/80">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 border border-line bg-ink" /> In contest
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 border border-line bg-phosphor" /> Upsolved on time
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 border border-line bg-amber-400" /> Late
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2.5 w-2.5 border border-line bg-signal/70" /> Unsolved
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            {byLetter.rows.map((row) => {
              const cleared = row.inContest + row.upsolvedOnTime;
              const w = (n: number) => `${(n / row.total) * 100}%`;
              const tip = `Letter ${row.letter}: ${row.inContest} in contest, ${row.upsolvedOnTime} upsolved on time, ${row.upsolvedLate} late, ${row.unsolved} unsolved`;
              return (
                <div key={row.letter} title={tip} className="flex items-center gap-2 text-xs">
                  <span className="w-5 font-pixel text-[9px]">{row.letter}</span>
                  <div className="flex h-4 min-w-0 flex-1 overflow-hidden border-2 border-line bg-surface">
                    {row.inContest > 0 && <div className="h-full bg-ink" style={{ width: w(row.inContest) }} />}
                    {row.upsolvedOnTime > 0 && <div className="h-full bg-phosphor" style={{ width: w(row.upsolvedOnTime) }} />}
                    {row.upsolvedLate > 0 && <div className="h-full bg-amber-400" style={{ width: w(row.upsolvedLate) }} />}
                    {row.unsolved > 0 && <div className="h-full bg-signal/70" style={{ width: w(row.unsolved) }} />}
                  </div>
                  <span className="w-28 shrink-0 text-right font-term text-sm text-ink/80">
                    {cleared}/{row.total} ({pct(cleared / row.total)})
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-ink/70">
            {byLetter.totals.inContest + byLetter.totals.upsolvedOnTime} of {byLetter.totals.total} required problems cleared in time (
            {byLetter.totals.inContest} in contest, {byLetter.totals.upsolvedOnTime} upsolved on time
            {byLetter.totals.upsolvedLate > 0 ? `, ${byLetter.totals.upsolvedLate} late` : ""}
            {byLetter.totals.unsolved > 0 ? `, ${byLetter.totals.unsolved} unsolved` : ""}).
          </p>
        </section>
      )}
    </div>
  );
}
