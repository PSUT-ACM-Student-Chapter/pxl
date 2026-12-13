"use client";

import type { CompareOptions } from "@/lib/ide";

export const COMPARE_OPTS_KEY = "pxl-ide:compare-opts";

const TOLERANCES = [
  { value: 1e-4, label: "1e-4" },
  { value: 1e-6, label: "1e-6" },
  { value: 1e-9, label: "1e-9" },
] as const;

export function readCompareOptions(): CompareOptions {
  try {
    const raw = localStorage.getItem(COMPARE_OPTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<CompareOptions>;
    const out: CompareOptions = {};
    if (parsed.ignoreCase) out.ignoreCase = true;
    if (parsed.ignoreWhitespace) out.ignoreWhitespace = true;
    if (
      typeof parsed.floatTolerance === "number" &&
      TOLERANCES.some((t) => t.value === parsed.floatTolerance)
    ) {
      out.floatTolerance = parsed.floatTolerance;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCompareOptions(opts: CompareOptions) {
  try {
    localStorage.setItem(COMPARE_OPTS_KEY, JSON.stringify(opts));
  } catch {}
}

/** Short human-readable summary of active relaxed comparison options (empty if strict). */
export function describeCompareOptions(opts: CompareOptions): string {
  const parts: string[] = [];
  if (opts.ignoreCase) parts.push("ignore case");
  if (opts.ignoreWhitespace) parts.push("tokens");
  if (opts.floatTolerance) parts.push(`±${opts.floatTolerance.toExponential(0).replace("+", "")}`);
  return parts.join(" · ");
}

export function CompareOptionsBar({
  value,
  onChange,
}: {
  value: CompareOptions;
  onChange: (next: CompareOptions) => void;
}) {
  const pill = (active: boolean) =>
    `inline-flex items-center gap-1 border-2 px-1.5 py-0.5 font-mono text-[11px] leading-tight transition ${
      active
        ? "border-acm bg-acm font-semibold text-white"
        : "border-line/40 bg-surface text-ink/75 hover:border-line hover:text-ink"
    }`;

  const hasFloat = Boolean(value.floatTolerance && value.floatTolerance > 0);
  const anyActive = Boolean(value.ignoreCase || value.ignoreWhitespace || hasFloat);

  return (
    <div className="flex flex-wrap items-center gap-1 pt-0.5" role="group" aria-label="Output comparison options">
      <span className="mr-0.5 font-mono text-[10px] uppercase tracking-wider text-ink/55">Compare:</span>
      <button
        type="button"
        aria-pressed={Boolean(value.ignoreCase)}
        onClick={() => onChange({ ...value, ignoreCase: !value.ignoreCase })}
        title="Ignore uppercase/lowercase differences (e.g. YES vs yes)"
        className={pill(Boolean(value.ignoreCase))}
      >
        <span className="font-bold">Aa</span>
        <span>ignore case</span>
      </button>
      <button
        type="button"
        aria-pressed={Boolean(value.ignoreWhitespace)}
        onClick={() => onChange({ ...value, ignoreWhitespace: !value.ignoreWhitespace })}
        title="Compare token by token, ignoring spaces, tabs, and line breaks"
        className={pill(Boolean(value.ignoreWhitespace))}
      >
        <span className="font-bold">␣</span>
        <span>ignore whitespace</span>
      </button>
      <span className="inline-flex items-stretch">
        <button
          type="button"
          aria-pressed={hasFloat}
          onClick={() => onChange({ ...value, floatTolerance: hasFloat ? undefined : 1e-6 })}
          title="Allow floating-point numbers within an absolute/relative error tolerance"
          className={pill(hasFloat)}
        >
          <span className="font-bold">≈</span>
          <span>float</span>
        </button>
        {hasFloat && (
          <select
            aria-label="Float tolerance"
            value={String(value.floatTolerance ?? 1e-6)}
            onChange={(e) => onChange({ ...value, floatTolerance: Number(e.target.value) })}
            className="border-y-2 border-r-2 border-acm bg-surface px-1 font-mono text-[11px] font-semibold text-acm outline-none"
          >
            {TOLERANCES.map((t) => (
              <option key={t.label} value={String(t.value)}>
                ±{t.label}
              </option>
            ))}
          </select>
        )}
      </span>
      {anyActive && (
        <button
          type="button"
          onClick={() => onChange({})}
          title="Reset to strict judge comparison"
          className="ml-auto px-1 font-mono text-[11px] text-ink/60 hover:text-signal hover:underline"
        >
          reset
        </button>
      )}
    </div>
  );
}
