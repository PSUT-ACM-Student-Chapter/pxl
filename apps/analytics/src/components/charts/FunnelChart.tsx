"use client";

import type { FunnelStepDatum } from "@/lib/widget-executor";

function prettyStep(name: string): string {
  return name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function FunnelChart({ steps }: { steps: FunnelStepDatum[] }) {
  if (steps.length === 0) {
    return <p className="py-6 text-center text-xs text-ink/70">No funnel events recorded in this date range.</p>;
  }

  const hasAnyUsers = steps.some((s) => s.users > 0);
  const maxUsers = Math.max(...steps.map((s) => s.users), 1);

  return (
    <div className="space-y-3 py-1">
      {!hasAnyUsers && (
        <p className="border border-line-soft bg-subtle px-2.5 py-1.5 text-xs text-ink/75">
          No matching funnel events recorded in this date range yet.
        </p>
      )}
      <div className="space-y-3" role="list" aria-label="Conversion funnel steps">
      {steps.map((step, idx) => {
        const barPct = step.users > 0 ? Math.max(4, Math.round((step.users / maxUsers) * 100)) : 0;
        return (
          <div key={`${step.step}-${idx}`} role="listitem" className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-semibold text-title">
                {idx + 1}. {prettyStep(step.step)}
              </span>
              <span className="font-mono text-ink/80">
                {step.users.toLocaleString()} users
                <span className="ml-2 text-ink/65">
                  ({step.pctOfFirst.toFixed(1)}% of start{idx > 0 ? ` · ${step.pctOfPrev.toFixed(1)}% step` : ""})
                </span>
              </span>
            </div>
            <div className="h-6 w-full border border-line-soft bg-subtle">
              <div
                className="h-full bg-acm transition-all"
                style={{ width: `${barPct}%` }}
                aria-hidden="true"
              />
            </div>
          </div>
        );
      })}
      </div>
    </div>
  );
}
