import Link from "next/link";
import type { ReactNode } from "react";
import { resolveSafeHref } from "./href";

export type BreadcrumbItem = {
  label: string;
  href?: string;
};

/**
 * Unified Calm Retro page header.
 * Keeps every route scannable: plain-English title, 1-line subtitle, optional breadcrumbs/badge,
 * and a right-aligned action slot (max 1 primary CTA + optional role-gated staff action).
 */
export function PageHeader({
  title,
  subtitle,
  badge,
  icon,
  breadcrumbs,
  actions,
  tour,
  className = "",
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  breadcrumbs?: readonly BreadcrumbItem[];
  actions?: ReactNode;
  tour?: string;
  className?: string;
}) {
  return (
    <header
      data-tour={tour}
      className={`space-y-2 border-b-2 border-line-soft pb-4 ${className}`.trim()}
    >
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-ink/65">
          {breadcrumbs.map((crumb, idx) => {
            const safe = crumb.href ? resolveSafeHref(crumb.href) : null;
            return (
              <span key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span aria-hidden>/</span>}
                {safe && !safe.external ? (
                  <Link href={safe.href} className="hover:text-title hover:underline">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="text-ink/85">{crumb.label}</span>
                )}
              </span>
            );
          })}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div className="flex min-w-0 items-center gap-3">
          {icon && <div className="shrink-0">{icon}</div>}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-pixel text-base leading-relaxed text-title sm:text-xl">{title}</h1>
              {badge}
            </div>
            {subtitle && <div className="text-sm text-ink/75">{subtitle}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
