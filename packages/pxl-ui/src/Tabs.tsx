import Link from "next/link";
import { resolveSafeHref } from "./href";

export type TabLink = {
  href: string;
  icon?: string;
  label: string;
  current: boolean;
  /** A count beside the label (open rounds, upcoming contests…). */
  count?: number;
  /** A red LIVE tag. */
  live?: boolean;
};

export function tabItemClasses(current: boolean): string {
  return `-mb-[2px] flex min-h-10 items-center gap-2 border-b-[3px] px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-3 focus-visible:outline-offset-[-2px] focus-visible:outline-amber ${
    current
      ? "border-acm bg-sky/35 text-title"
      : "border-transparent text-ink/70 hover:border-line/30 hover:bg-panel/50 hover:text-ink"
  }`;
}

export function tabCountClasses(current: boolean): string {
  return `rounded-[2px] border px-1.5 font-mono text-xs leading-tight ${
    current ? "border-acm/50 bg-sky/50 text-title" : "border-line-soft text-ink/70"
  }`;
}

/**
 * URL-driven Calm Retro tab strip: links (so every tab has a bookmarkable URL),
 * scrolling horizontally on phones. Pass `wrap` to wrap on tablet+ screens.
 */
export function LinkTabs({
  label,
  tabs,
  tour,
  wrap = false,
}: {
  label: string;
  tabs: readonly TabLink[];
  tour?: string;
  wrap?: boolean;
}) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4" data-tour={tour}>
      <ul className={`flex min-w-max gap-1 border-b-2 border-line-soft${wrap ? " md:min-w-0 md:flex-wrap" : ""}`}>
        {tabs.map((t) => {
          const safe = resolveSafeHref(t.href);
          const content = (
            <>
              {t.icon && (
                <span aria-hidden className="text-base leading-none">
                  {t.icon}
                </span>
              )}
              <span>{t.label}</span>
              {t.count !== undefined && <span className={tabCountClasses(t.current)}>{t.count}</span>}
              {t.live && <span className="rounded-[2px] bg-signal px-1.5 py-0.5 font-mono text-xs font-bold leading-none text-white">LIVE</span>}
            </>
          );
          return (
            <li key={`${t.href}-${t.label}`}>
              {safe && !safe.external ? (
                <Link href={safe.href} aria-current={t.current ? "page" : undefined} className={tabItemClasses(t.current)}>
                  {content}
                </Link>
              ) : (
                <span aria-disabled="true" className={`${tabItemClasses(false)} opacity-60 cursor-not-allowed`}>
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
