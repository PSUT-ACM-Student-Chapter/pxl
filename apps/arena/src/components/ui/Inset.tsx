import type { HTMLAttributes, ReactNode } from "react";

export type InsetTone = "neutral" | "info" | "warning" | "danger" | "success";

const TONE_CLS: Record<InsetTone, string> = {
  neutral: "border-line-soft bg-subtle/75 text-ink",
  info: "border-acm/30 bg-sky/35 text-ink",
  warning: "border-amber/50 bg-amber/15 text-ink",
  danger: "border-signal/40 bg-signal/10 text-ink",
  success: "border-phosphor/45 bg-phosphor/15 text-ink",
};

/**
 * Level 3 Calm Retro surface: quiet tinted strip for filter bars, hints, and inline callouts.
 */
export function Inset({
  children,
  tone = "neutral",
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  children: ReactNode;
  tone?: InsetTone;
}) {
  return (
    <div
      className={`rounded-[2px] border px-3 py-2.5 text-sm ${TONE_CLS[tone]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
}
