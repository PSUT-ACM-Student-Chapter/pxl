"use client";

import { useEffect, useState } from "react";
import { Button, ButtonLink, Card } from "@/components/ui";
import type { IcpcBalloonRules } from "@/db/schema";
import { updateIcpcContestSettingsAction } from "../../../actions";
import type { StudioActionResult } from "../_types";

export function BalloonRulesCard({
  contestSlug,
  initialRules,
  pending,
  onRunAction,
}: {
  contestSlug: string;
  initialRules: IcpcBalloonRules;
  pending: boolean;
  onRunAction: (fn: () => Promise<StudioActionResult>) => void;
}) {
  const [rules, setRules] = useState<IcpcBalloonRules>(initialRules);

  const {
    regularCount,
    firstProblemSolveCount,
    firstEverSolveCount,
    firstProblemBadge,
    firstEverBadge,
  } = initialRules;

  useEffect(() => {
    const t = setTimeout(
      () =>
        setRules({
          regularCount,
          firstProblemSolveCount,
          firstEverSolveCount,
          firstProblemBadge,
          firstEverBadge,
        }),
      0,
    );
    return () => clearTimeout(t);
  }, [
    regularCount,
    firstProblemSolveCount,
    firstEverSolveCount,
    firstProblemBadge,
    firstEverBadge,
  ]);

  const normalizedRules: IcpcBalloonRules = {
    ...rules,
    regularCount: Math.max(1, Math.min(10, rules.regularCount || 1)),
    firstProblemSolveCount: Math.max(1, Math.min(10, rules.firstProblemSolveCount || 2)),
    firstEverSolveCount: Math.max(1, Math.min(10, rules.firstEverSolveCount || 3)),
  };

  return (
    <Card id="studio-balloon-rules" padding="md" className="scroll-mt-24 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-mono text-sm font-bold text-title">Balloon Delivery Rules</h2>
          <p className="text-xs text-ink/70">
            Configure automatic balloon counts &amp; runner badges for regular solves, First-to-Solve, and First Blood.
          </p>
        </div>
        <ButtonLink
          href={`/icpc/${encodeURIComponent(contestSlug)}/balloons`}
          variant="secondary"
          size="sm"
        >
          🎈 Open Balloon Runner →
        </ButtonLink>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block space-y-1">
          <span className="block font-mono text-xs text-ink/75">Regular AC Balloons</span>
          <input
            type="number"
            min={1}
            max={10}
            value={rules.regularCount || ""}
            onChange={(e) => {
              const raw = e.target.value;
              setRules({
                ...rules,
                regularCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
              });
            }}
            onBlur={() => setRules((r) => ({ ...r, regularCount: Math.max(1, Math.min(10, r.regularCount || 1)) }))}
            className="w-full rounded-[2px] border border-line/50 bg-panel px-3 py-1.5 font-mono text-sm text-ink focus-visible:outline-3 focus-visible:outline-amber"
          />
        </label>

        <label className="block space-y-1">
          <span className="block font-mono text-xs text-ink/75">First-to-Solve Balloons</span>
          <input
            type="number"
            min={1}
            max={10}
            value={rules.firstProblemSolveCount || ""}
            onChange={(e) => {
              const raw = e.target.value;
              setRules({
                ...rules,
                firstProblemSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
              });
            }}
            onBlur={() =>
              setRules((r) => ({
                ...r,
                firstProblemSolveCount: Math.max(1, Math.min(10, r.firstProblemSolveCount || 2)),
              }))
            }
            className="w-full rounded-[2px] border border-line/50 bg-panel px-3 py-1.5 font-mono text-sm text-ink focus-visible:outline-3 focus-visible:outline-amber"
          />
        </label>

        <label className="block space-y-1">
          <span className="block font-mono text-xs text-ink/75">First Blood Balloons</span>
          <input
            type="number"
            min={1}
            max={10}
            value={rules.firstEverSolveCount || ""}
            onChange={(e) => {
              const raw = e.target.value;
              setRules({
                ...rules,
                firstEverSolveCount: raw === "" ? 0 : Math.min(10, Math.max(0, Math.trunc(Number(raw) || 0))),
              });
            }}
            onBlur={() =>
              setRules((r) => ({
                ...r,
                firstEverSolveCount: Math.max(1, Math.min(10, r.firstEverSolveCount || 3)),
              }))
            }
            className="w-full rounded-[2px] border border-line/50 bg-panel px-3 py-1.5 font-mono text-sm text-ink focus-visible:outline-3 focus-visible:outline-amber"
          />
        </label>

        <label className="block space-y-1">
          <span className="block font-mono text-xs text-ink/75">First-to-Solve Badge</span>
          <input
            value={rules.firstProblemBadge ?? ""}
            onChange={(e) => setRules({ ...rules, firstProblemBadge: e.target.value })}
            placeholder="First to Solve"
            className="w-full rounded-[2px] border border-line/50 bg-panel px-3 py-1.5 text-sm text-ink focus-visible:outline-3 focus-visible:outline-amber"
          />
        </label>

        <label className="block space-y-1 sm:col-span-2">
          <span className="block font-mono text-xs text-ink/75">First Blood Badge</span>
          <input
            value={rules.firstEverBadge ?? ""}
            onChange={(e) => setRules({ ...rules, firstEverBadge: e.target.value })}
            placeholder="First Blood"
            className="w-full rounded-[2px] border border-line/50 bg-panel px-3 py-1.5 text-sm text-ink focus-visible:outline-3 focus-visible:outline-amber"
          />
        </label>
      </div>

      <div>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={pending}
          onClick={() => {
            setRules(normalizedRules);
            onRunAction(() => updateIcpcContestSettingsAction(contestSlug, { balloonRules: normalizedRules }));
          }}
        >
          {pending ? "Saving…" : "Save balloon rules"}
        </Button>
      </div>
    </Card>
  );
}
