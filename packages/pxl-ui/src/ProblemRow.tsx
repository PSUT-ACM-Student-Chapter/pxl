import Link from "next/link";
import type { ReactNode } from "react";
import { resolveSafeHref } from "./href";

export type ProblemRowProps = {
  /** Problem identifier shown before the title (e.g. "1754A"). Optional if already in title. */
  code?: string;
  /** Problem title. */
  name: string;
  /** Problem URL (Codeforces, Gym, external, or internal route). Validated via resolveSafeHref. */
  href: string;
  /** Optional difficulty rating (e.g. 1400). Rendered as a fixed-width monospace badge. */
  rating?: number | null;
  /** Optional short 1-line subtitle (contest name, failed tries, tags, etc.). */
  meta?: ReactNode;
  /** Optional leading indicator (status badge, solved checkbox, or row index). */
  leading?: ReactNode;
  /** Optional trailing controls (keep to max 1–2 concise actions). */
  actions?: ReactNode;
  /** Visually marks the problem as solved (muted strikethrough title). */
  solved?: boolean;
  className?: string;
};

/**
 * Unified Calm Retro problem list row shared across Practice surfaces
 * (Gitgud log, Upsolve, Retry, CP-31 Sheet, and training/practice lists).
 * Keeps every row scannable on mobile and desktop with safe external link handling.
 */
export function ProblemRow({
  code,
  name,
  href,
  rating,
  meta,
  leading,
  actions,
  solved = false,
  className = "",
}: ProblemRowProps) {
  const safe = resolveSafeHref(href);
  const label = code ? `${code} · ${name}` : name;
  const isMailto = Boolean(safe?.href.startsWith("mailto:"));
  const linkClass = `block truncate font-semibold hover:underline pointer-coarse:py-1.5 ${
    solved ? "text-ink/60 line-through decoration-2" : "text-title"
  }`;

  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm ${className}`.trim()}>
      {leading && <div className="flex shrink-0 items-center gap-2">{leading}</div>}
      {rating !== undefined && (
        <span className="w-12 shrink-0 rounded-[2px] border border-line-soft bg-panel px-1.5 py-0.5 text-center font-mono text-xs font-semibold text-title">
          {rating ?? "?"}
        </span>
      )}
      <div className="min-w-0 flex-1 basis-44">
        {safe ? (
          safe.external || isMailto ? (
            <a
              href={safe.href}
              target={safe.external ? "_blank" : undefined}
              rel={safe.external ? "noopener noreferrer" : undefined}
              className={linkClass}
            >
              {label}
              {solved && <span className="sr-only"> (solved)</span>}
              {safe.external && (
                <span aria-hidden className="ml-1 text-xs font-normal text-ink/55">
                  ↗
                </span>
              )}
            </a>
          ) : (
            <Link href={safe.href} className={linkClass}>
              {label}
              {solved && <span className="sr-only"> (solved)</span>}
            </Link>
          )
        ) : (
          <span className={`block truncate font-semibold ${solved ? "text-ink/60 line-through decoration-2" : "text-title"}`}>
            {label}
            {solved && <span className="sr-only"> (solved)</span>}
          </span>
        )}
        {meta && <div className="truncate text-xs text-ink/75">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </li>
  );
}
