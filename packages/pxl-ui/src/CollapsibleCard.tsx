"use client";

import { type ReactNode, useId, useState } from "react";
import type { CardTone } from "./Card";

export type CollapsibleCardTone = Exclude<CardTone, "interactive">;

const TONE_CLS: Record<CollapsibleCardTone, string> = {
  default: "border-line-soft bg-surface",
  highlight: "border-acm bg-surface",
  warning: "border-amber bg-amber/10",
  danger: "border-signal/60 bg-signal/5",
};

export type CollapsibleCardProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Optional summary pill or status badge displayed on the header row. */
  badge?: ReactNode;
  /** Optional trailing controls kept outside the disclosure button to avoid nested interactive elements. */
  actions?: ReactNode;
  /** Controlled open state. Omit for uncontrolled mode with `defaultOpen`. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  tone?: CollapsibleCardTone;
  /** When true, unmounts children while collapsed (useful for heavy forms or tables). */
  unmountWhenClosed?: boolean;
  id?: string;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
};

/**
 * Level 2 Calm Retro collapsible disclosure card.
 * Flat surface (no drop shadow), full keyboard/ARIA support, and controlled or uncontrolled state.
 */
export function CollapsibleCard({
  title,
  subtitle,
  badge,
  actions,
  open,
  defaultOpen = false,
  onOpenChange,
  tone = "default",
  unmountWhenClosed = false,
  id,
  className = "",
  bodyClassName = "",
  children,
}: CollapsibleCardProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const generatedId = useId();
  const baseId = id ?? generatedId;
  const panelId = `${baseId}-panel`;
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : uncontrolledOpen;

  function toggle() {
    const next = !isOpen;
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  return (
    <section
      id={id}
      className={`rounded-[2px] border-[1.5px] ${TONE_CLS[tone]} ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 sm:px-4">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={isOpen || !unmountWhenClosed ? panelId : undefined}
          onClick={toggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
        >
          <span
            aria-hidden
            className={`inline-block shrink-0 font-mono text-xs text-ink/65 transition-transform duration-100 motion-reduce:transition-none ${
              isOpen ? "rotate-90" : ""
            }`}
          >
            ▸
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-title">{title}</span>
              {badge}
            </span>
            {subtitle && (
              <span className="mt-0.5 block text-xs text-ink/70">{subtitle}</span>
            )}
          </span>
        </button>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>

      {!unmountWhenClosed ? (
        <div
          id={panelId}
          hidden={!isOpen}
          className={`border-t border-line-soft px-3.5 py-3 sm:px-4 sm:py-3.5 ${bodyClassName}`.trim()}
        >
          {children}
        </div>
      ) : isOpen ? (
        <div
          id={panelId}
          className={`border-t border-line-soft px-3.5 py-3 sm:px-4 sm:py-3.5 ${bodyClassName}`.trim()}
        >
          {children}
        </div>
      ) : null}
    </section>
  );
}
