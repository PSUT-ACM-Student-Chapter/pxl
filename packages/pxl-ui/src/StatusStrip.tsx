import type { ReactNode } from "react";

export type StatusStripTone = "ok" | "warn" | "danger" | "neutral";

export type StatusStripItem = {
  id?: string;
  label: string;
  value: ReactNode;
  tone?: StatusStripTone;
  title?: string;
};

const STRIP_TONE_CLS: Record<StatusStripTone, string> = {
  ok: "border-phosphor/45 bg-surface",
  warn: "border-amber/70 bg-amber/10",
  danger: "border-signal/60 bg-signal/10",
  neutral: "border-line-soft bg-surface",
};

const DOT_TONE_CLS: Record<StatusStripTone, string> = {
  ok: "bg-phosphor",
  warn: "bg-amber",
  danger: "bg-signal",
  neutral: "bg-ink/40",
};

const ITEM_TONE_CLS: Record<StatusStripTone, string> = {
  ok: "border-phosphor/35 bg-phosphor/10 text-ink",
  warn: "border-amber/60 bg-amber/15 text-ink",
  danger: "border-signal/60 bg-signal/15 text-ink",
  neutral: "border-line-soft bg-subtle/70 text-ink/85",
};

/** Build consistent Calm Retro tone classes for `<StatusStrip>` (exported for unit tests). */
export function statusStripToneClasses(tone: StatusStripTone): string {
  return STRIP_TONE_CLS[tone];
}

export type StatusStripProps = {
  tone?: StatusStripTone;
  /** Leading status label paired with a semantic indicator dot. */
  label?: ReactNode;
  /** Optional compact KPI items rendered inline. */
  items?: readonly StatusStripItem[];
  /** Optional custom inline content (e.g. interactive status pills or links). */
  children?: ReactNode;
  /** Optional trailing controls aligned to the right. */
  actions?: ReactNode;
  ariaLabel?: string;
  id?: string;
  className?: string;
};

/**
 * Server-safe compact single-row Calm Retro status / KPI strip.
 * Keeps top-of-page health or telemetry summaries calm and scannable in both light & dark themes.
 */
export function StatusStrip({
  tone = "neutral",
  label,
  items,
  children,
  actions,
  ariaLabel = "Status summary",
  id,
  className = "",
}: StatusStripProps) {
  return (
    <div
      id={id}
      role="region"
      aria-label={ariaLabel}
      className={`flex flex-wrap items-center justify-between gap-2.5 rounded-[2px] border-[1.5px] px-3 py-2 ${STRIP_TONE_CLS[tone]} ${className}`.trim()}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {label && (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-title">
            <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${DOT_TONE_CLS[tone]}`} />
            <span>{label}</span>
          </span>
        )}
        {items &&
          items.map((item, idx) => {
            const itemTone = item.tone ?? "neutral";
            return (
              <span
                key={item.id ?? `${item.label}-${idx}`}
                title={item.title}
                className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-0.5 font-mono text-xs ${ITEM_TONE_CLS[itemTone]}`}
              >
                <span className="text-ink/65">{item.label}</span>
                <span className="font-semibold tabular-nums">{item.value}</span>
              </span>
            );
          })}
        {children}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
