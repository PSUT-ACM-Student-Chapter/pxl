"use client";

import { useState } from "react";

type ClampedNumberInputProps = {
  /** Identity key (e.g. `${labId}:row-gap`) so switching labs resets any uncommitted draft */
  resetKey: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /**
   * When true, valid in-range integer inputs commit immediately on change (so native steppers
   * and immediate canvas actions stay live), while blank or out-of-range typing waits for blur/Enter.
   * Set false for room resize inputs where partial numbers should only apply on blur/Enter.
   */
  commitInRangeOnChange?: boolean;
  onCommit: (next: number) => void;
  ariaLabel: string;
  className?: string;
};

function ClampedNumberInputInner({
  value,
  min,
  max,
  step = 1,
  commitInRangeOnChange = true,
  onCommit,
  ariaLabel,
  className = "",
}: Omit<ClampedNumberInputProps, "resetKey">) {
  const [draft, setDraft] = useState(String(value));

  const commitDraft = (rawText: string) => {
    const trimmed = rawText.trim();
    const parsed = trimmed === "" ? value : Number(trimmed);
    const clamped = Number.isFinite(parsed)
      ? Math.max(min, Math.min(max, Math.round(parsed)))
      : value;
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <input
      type="number"
      aria-label={ariaLabel}
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => {
        const nextText = e.target.value;
        setDraft(nextText);
        if (!commitInRangeOnChange) return;
        const trimmed = nextText.trim();
        if (trimmed === "") return;
        const parsed = Number(trimmed);
        if (Number.isInteger(parsed) && parsed >= min && parsed <= max && parsed !== value) {
          onCommit(parsed);
        }
      }}
      onBlur={(e) => commitDraft(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitDraft(e.currentTarget.value);
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
}

/**
 * Compact numeric input that never clamps mid-keystroke on blank/partial typing,
 * commits on blur/Enter (plus live in-range commits when enabled), and resets cleanly across lab switches.
 */
export function ClampedNumberInput(props: ClampedNumberInputProps) {
  const { resetKey, value, ...rest } = props;
  return <ClampedNumberInputInner key={`${resetKey}:${value}`} value={value} {...rest} />;
}
