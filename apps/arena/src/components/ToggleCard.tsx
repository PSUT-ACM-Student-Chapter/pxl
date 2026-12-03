"use client";

import { useState } from "react";

/**
 * Prominent, unmistakable toggle card backed by a real <input type="checkbox">
 * so native FormData / server actions work unchanged.
 */
export function ToggleCard({
  name,
  label,
  hint,
  checked,
  defaultChecked = false,
  onChange,
  onLabel = "ON",
  offLabel = "OFF",
}: {
  name: string;
  label: string;
  hint?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  onLabel?: string;
  offLabel?: string;
}) {
  const [internal, setInternal] = useState(defaultChecked);
  const isControlled = checked !== undefined;
  const active = isControlled ? checked : internal;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    if (!isControlled) setInternal(next);
    onChange?.(next);
  };

  return (
    <label
      className={`flex cursor-pointer items-start gap-3 border-2 p-2.5 text-sm transition-colors select-none ${
        active
          ? "border-line bg-phosphor/15"
          : "border-ink/30 bg-surface hover:border-line hover:bg-panel/60"
      }`}
    >
      <input
        type="checkbox"
        name={name}
        checked={isControlled ? checked : undefined}
        defaultChecked={isControlled ? undefined : defaultChecked}
        onChange={handleChange}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-6 w-11 shrink-0 items-center border-2 border-line p-0.5 transition-colors peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-amber ${
          active ? "justify-end bg-phosphor" : "justify-start bg-panel"
        }`}
      >
        <span className="block h-3.5 w-3.5 border border-line bg-surface" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <strong className="font-semibold text-ink">{label}</strong>
          <span
            className={`inline-block border-2 border-line px-1.5 py-0.5 font-pixel text-[8px] leading-none ${
              active ? "bg-phosphor text-ink" : "bg-panel text-ink/65"
            }`}
          >
            {active ? onLabel : offLabel}
          </span>
        </span>
        {hint && <span className="mt-0.5 block text-xs text-ink/75">{hint}</span>}
      </span>
    </label>
  );
}
