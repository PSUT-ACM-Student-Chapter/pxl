import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "accent" | "live";

const TONE_CLS: Record<BadgeTone, string> = {
  neutral: "border-line-soft bg-subtle text-ink/85",
  info: "border-acm/35 bg-sky/75 text-title",
  success: "border-phosphor/50 bg-phosphor/20 text-ink",
  warning: "border-amber/60 bg-amber/25 text-ink",
  danger: "border-signal/45 bg-signal/15 text-signal",
  accent: "border-grape/40 bg-grape/15 text-title",
  live: "border-phosphor/60 bg-crt text-phosphor",
};

/**
 * Non-interactive status, rating, or role pill.
 * Never use `.chip` for static labels—use `<Badge>` so pressable controls and status pills stay distinct.
 */
export function Badge({
  children,
  tone = "neutral",
  icon,
  size = "sm",
  className = "",
}: {
  children: ReactNode;
  tone?: BadgeTone;
  icon?: ReactNode;
  size?: "sm" | "md";
  className?: string;
}) {
  const sizeCls = size === "md" ? "px-2 py-0.5 text-xs" : "px-1.5 py-0.5 text-xs leading-tight";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[2px] border font-mono font-semibold whitespace-nowrap ${sizeCls} ${TONE_CLS[tone]} ${className}`.trim()}
    >
      {icon && <span aria-hidden>{icon}</span>}
      <span>{children}</span>
    </span>
  );
}
