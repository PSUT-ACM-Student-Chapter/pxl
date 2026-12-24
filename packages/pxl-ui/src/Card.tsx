import type { HTMLAttributes, ReactNode } from "react";

export type CardTone = "default" | "interactive" | "highlight" | "warning" | "danger";
export type CardPadding = "none" | "sm" | "md";

const TONE_CLS: Record<CardTone, string> = {
  default: "border-line-soft bg-surface",
  interactive: "border-line-soft bg-surface transition-colors hover:border-line/50 hover:bg-sky/15",
  highlight: "border-acm bg-surface",
  warning: "border-amber bg-amber/10",
  danger: "border-signal/60 bg-signal/5",
};

const PAD_CLS: Record<CardPadding, string> = {
  none: "",
  sm: "p-2.5 sm:p-3",
  md: "p-3.5 sm:p-4",
};

/**
 * Level 2 Calm Retro surface: flat card inside a `<Window>` or page section.
 * Intentionally carries no drop shadow so nested lists and rows stay calm and scannable.
 */
export function Card({
  children,
  tone = "default",
  padding = "md",
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  children: ReactNode;
  tone?: CardTone;
  padding?: CardPadding;
}) {
  return (
    <div
      className={`rounded-[2px] border-[1.5px] ${TONE_CLS[tone]} ${PAD_CLS[padding]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
}
