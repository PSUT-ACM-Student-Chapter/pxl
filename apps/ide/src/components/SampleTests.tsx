"use client";

import { useState } from "react";
import type { IdeProblemSample } from "@pxl/ide-protocol/problem";
import type { IdeFile } from "@pxl/ide-protocol/workspace";
import { evaluateSampleRunResult, formatSampleVerdictLabel } from "@/lib/icpc-sample-gate";
import type { CompareOptions, RunResult } from "@/lib/ide";

/** The problem's sample tests: run them all at once, or click one to see it in the I/O panel. */
export function SampleTests({
  file,
  samples,
  compareOpts,
  disabled,
  onRun,
  onShow,
}: {
  file: IdeFile;
  samples: IdeProblemSample[];
  compareOpts: CompareOptions;
  disabled: boolean;
  onRun: (samples: IdeProblemSample[]) => Promise<RunResult>;
  onShow: (fileId: string, sample: IdeProblemSample, data: RunResult | null) => void;
}) {
  const [lastRun, setLastRun] = useState<{ code: string; language: string; samples: IdeProblemSample[]; data: RunResult } | null>(null);
  const evaluate = (data: RunResult) =>
    evaluateSampleRunResult(samples.map((s, i) => ({ name: `Sample ${i + 1}`, input: s.input, output: s.expected })), data, compareOpts);

  // Verdicts only count for the exact code they ran on.
  const current =
    lastRun && lastRun.code === file.code && lastRun.language === file.language && lastRun.samples === samples ? lastRun.data : null;
  const summary = current && evaluate(current);

  const show = (index: number, data: RunResult | null) =>
    onShow(file.id, samples[index], data?.ok ? { ...data, runs: data.runs.slice(index, index + 1) } : data);

  const runAll = async () => {
    const data = await onRun(samples);
    setLastRun({ code: file.code, language: file.language, samples, data });
    show(Math.max(0, evaluate(data).cases.findIndex((c) => !c.passed)), data);
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b-2 border-line/40 bg-panel px-3 py-1 font-mono text-xs text-ink">
      <button
        type="button"
        onClick={() => void runAll()}
        disabled={disabled || !file.code.trim()}
        className="inline-flex min-h-7 items-center border border-line bg-phosphor px-2 font-bold text-navy enabled:hover:brightness-105 disabled:opacity-50 pointer-coarse:min-h-11"
      >
        ▶ Run all samples ({samples.length})
      </button>
      {samples.map((_, i) => {
        const result = summary?.cases[i];
        return (
          <button
            key={i}
            type="button"
            onClick={() => show(i, current)}
            title="Show this sample in the input and output panel"
            className={`inline-flex min-h-7 items-center border px-2 font-semibold hover:border-acm pointer-coarse:min-h-11 ${
              !result
                ? "border-line/50 bg-surface"
                : result.passed
                  ? "border-emerald-600 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                  : "border-signal bg-signal/15 text-signal"
            }`}
          >
            Sample {i + 1}
            {result && ` ${formatSampleVerdictLabel(result.verdict)}`}
          </button>
        );
      })}
      <span role="status" className="text-ink/75">
        {summary && `${summary.passedCount}/${summary.totalCount} passed`}
      </span>
    </div>
  );
}
