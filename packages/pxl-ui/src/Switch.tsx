"use client";

import { type ReactNode, useId } from "react";

export type SwitchSize = "sm" | "md";

export type SwitchProps = {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Visible label next to the switch. When omitted, pass `ariaLabel`. */
  label?: ReactNode;
  /** Accessible name when no visible `label` is rendered. */
  ariaLabel?: string;
  /** Optional helper copy below the label. */
  description?: ReactNode;
  disabled?: boolean;
  /** Shows subtle inline saving feedback and sets `aria-busy`. */
  saving?: boolean;
  /** Shows subtle inline `Saved ✓` confirmation. */
  saved?: boolean;
  /** Optional inline error message rendered with accessible contrast. */
  error?: string | null;
  size?: SwitchSize;
  id?: string;
  className?: string;
};

/** Build consistent Calm Retro track classes for `<Switch>` (exported for unit tests). */
export function switchTrackClasses({
  checked,
  disabled = false,
  size = "md",
}: {
  checked: boolean;
  disabled?: boolean;
  size?: SwitchSize;
}): string {
  const dim = size === "sm" ? "h-5 w-9" : "h-6 w-11";
  const state = disabled
    ? "cursor-not-allowed border-line-soft bg-subtle opacity-55"
    : checked
      ? "cursor-pointer border-control bg-acm hover:bg-acm-hover"
      : "cursor-pointer border-control/75 bg-subtle hover:border-control";
  return [
    "relative inline-flex shrink-0 items-center rounded-[2px] border-2 transition-colors duration-100 motion-reduce:transition-none",
    "pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']",
    "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber",
    dim,
    state,
  ].join(" ");
}

/**
 * Accessible Calm Retro `role="switch"` toggle with optional inline `Saving…` / `Saved ✓` feedback.
 * Supports both labeled settings rows and compact icon-only matrix cells (via `ariaLabel`).
 */
export function Switch({
  checked,
  onChange,
  label,
  ariaLabel,
  description,
  disabled = false,
  saving = false,
  saved = false,
  error = null,
  size = "md",
  id,
  className = "",
}: SwitchProps) {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const descId = description ? `${switchId}-desc` : undefined;
  const errId = error ? `${switchId}-err` : undefined;
  const describedBy = [descId, errId].filter(Boolean).join(" ") || undefined;

  const isDisabled = disabled || saving;
  const thumbCls =
    size === "sm"
      ? `inline-block h-3 w-3 rounded-[1px] border border-line/35 transition-transform duration-100 motion-reduce:transition-none ${
          checked ? "translate-x-[18px] bg-white" : "translate-x-0.5 bg-ink/60"
        }`
      : `inline-block h-3.5 w-3.5 rounded-[1px] border border-line/35 transition-transform duration-100 motion-reduce:transition-none ${
          checked ? "translate-x-6 bg-white" : "translate-x-0.5 bg-ink/60"
        }`;

  const buttonEl = (
    <button
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={!label ? ariaLabel : undefined}
      aria-busy={saving || undefined}
      aria-describedby={describedBy}
      disabled={isDisabled}
      onClick={() => onChange(!checked)}
      className={switchTrackClasses({ checked, disabled: isDisabled, size })}
    >
      <span aria-hidden className={thumbCls} />
    </button>
  );

  // Branch layout strictly on static label/description presence so toggling saving/saved/error
  // never changes the root element type or drops keyboard focus on compact matrix switches.
  if (!label && !description) {
    return (
      <span className={`inline-flex flex-col items-center gap-1 ${className}`.trim()}>
        <span className="inline-flex items-center gap-1.5">
          {buttonEl}
          <span role="status" aria-live="polite" className="font-mono text-[11px] font-semibold text-acm-dark empty:hidden">
            {saving ? "Saving…" : saved ? "Saved ✓" : ""}
          </span>
        </span>
        {error && (
          <span id={errId} role="alert" className="font-mono text-xs text-rose-700 dark:text-rose-300">
            {error}
          </span>
        )}
      </span>
    );
  }

  return (
    <div className={`space-y-1 ${className}`.trim()}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {label && (
            <label
              htmlFor={switchId}
              className={`block text-sm font-medium leading-snug text-ink ${isDisabled ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
            >
              {label}
            </label>
          )}
          {description && (
            <p id={descId} className="mt-0.5 text-xs leading-relaxed text-ink/70">
              {description}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          <span
            role="status"
            aria-live="polite"
            className={`font-mono text-[11px] empty:hidden ${saving ? "text-ink/65" : "font-semibold text-acm-dark"}`}
          >
            {saving ? "Saving…" : saved ? "Saved ✓" : ""}
          </span>
          {buttonEl}
        </div>
      </div>
      {error && (
        <p id={errId} role="alert" className="font-mono text-xs text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
