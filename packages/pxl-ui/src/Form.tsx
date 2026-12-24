import type { ReactNode } from "react";
import { Inset } from "./Inset";

/**
 * Standard Calm Retro form field wrapper with consistent label, hint, and error placement.
 * Uses `min-w-48 flex-1` when `grow` is enabled (prevents mobile shrink/Gboard input bugs).
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  required = false,
  grow = false,
  className = "",
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** Stretch safely in a wrapping flex row (`min-w-48 flex-1`). */
  grow?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1 ${grow ? "min-w-48 flex-1" : ""} ${className}`.trim()}>
      <label htmlFor={htmlFor} className="label block text-ink/85">
        {label}
        {required && (
          <span className="ml-1 text-signal" aria-hidden>
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs font-semibold text-signal">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink/70">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Level 3 calm filter bar for search inputs, dropdown filters, and reset/apply controls.
 * Keeps controls grouped cleanly on one wrapping row instead of scattering chips across the page.
 */
export function FilterBar({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <Inset className={`flex flex-wrap items-end gap-2.5 sm:gap-3 ${className}`.trim()}>
      {children}
    </Inset>
  );
}
