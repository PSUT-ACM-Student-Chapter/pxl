// Re-export shared PostHog config and proxy URL helpers from `@pxl/analytics/config`.
import type { CompareOptions, RunResult } from "./ide";

export {
  DEFAULT_POSTHOG_HOST,
  isAnalyticsEnabled,
  posthogHosts,
  readPostHogConfig,
  resolvePostHogProxyTarget,
  type PostHogConfig,
  type PostHogHosts,
} from "@pxl/analytics/config";

export type IdeRunnerKind = "native_worker" | "pyodide_local" | "cpp_wasm" | "fallback_runner";
export type IdeRunOutcome = "ok" | "ce" | "re" | "tle" | "rate_limited" | "error";
export type IdeCompareMode = "exact" | "ignore_ws" | "float_tol" | "ignore_case" | "custom";

/** Classify a completed IDE run into a coarse, zero-PII outcome bucket. */
export function classifyIdeRunOutcome(result: RunResult): IdeRunOutcome {
  if (!result.ok) {
    if (typeof result.retryAfterSec === "number" && result.retryAfterSec > 0) {
      return "rate_limited";
    }
    if (result.compile && result.compile.trim().length > 0) {
      return "ce";
    }
    return "error";
  }
  if (result.runs.length === 0) {
    return result.compile && result.compile.trim().length > 0 ? "ce" : "ok";
  }
  if (result.runs.some((r) => r.verdict === "compile-error")) return "ce";
  if (result.runs.some((r) => r.verdict === "time-limit")) return "tle";
  if (result.runs.some((r) => r.verdict === "runtime-error")) return "re";
  return "ok";
}

/** Return whether all test outputs matched expected output, or undefined if no expected output was checked. */
export function classifyIdeOutputMatched(result: RunResult, hasExpected: boolean): boolean | undefined {
  if (!hasExpected || !result.ok || result.runs.length === 0) return undefined;
  const checked = result.runs.filter((r) => r.verdict === "accepted" || r.verdict === "wrong-answer");
  if (checked.length === 0) return undefined;
  return checked.every((r) => r.verdict === "accepted");
}

/** Map active diff compare options to a compact categorical label. */
export function classifyCompareMode(opts?: CompareOptions): IdeCompareMode {
  const ws = Boolean(opts?.ignoreWhitespace);
  const tol = Boolean(opts?.floatTolerance && opts.floatTolerance > 0);
  const ic = Boolean(opts?.ignoreCase);
  const activeCount = Number(ws) + Number(tol) + Number(ic);
  if (activeCount === 0) return "exact";
  if (activeCount > 1) return "custom";
  if (ws) return "ignore_ws";
  if (tol) return "float_tol";
  return "ignore_case";
}
