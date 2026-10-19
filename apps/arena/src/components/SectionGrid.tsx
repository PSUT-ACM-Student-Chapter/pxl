import Link from "next/link";
import type { SubItem } from "./site-nav";

/**
 * Phones only: a page's sub-sections (GIT GUD tabs, scoreboards) as a grid
 * of buttons above its content. On wide screens the same items sit in the
 * site menu on the left, so this hides itself there.
 */
export function SectionGrid({ label, items, current, href, badges = {} }: { label: string; items: SubItem[]; current: string; href: (id: string) => string; badges?: Partial<Record<string, string>> }) {
  return (
    <nav aria-label={label} className="grid grid-cols-3 gap-2 lg:hidden">
      {items.map((s) => {
        const active = s.id === current;
        const badge = s.badge && badges[s.badge];
        return (
          <Link
            key={s.id}
            href={href(s.id)}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-12 flex-col items-start justify-center gap-1 border-[3px] border-ink px-2 py-1.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
              active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-paper shadow-[3px_3px_0_0_var(--color-ink)]"
            }`}
          >
            <span className="flex w-full items-center gap-1.5">
              <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center border-2 border-ink font-sans text-[11px] leading-none font-bold ${s.color}`}>
                {s.icon}
              </span>
              {badge && <span className="ml-auto bg-amber px-1 font-pixel text-[7px] leading-relaxed text-ink">{badge}</span>}
            </span>
            <span className="font-pixel text-[7px] leading-relaxed">{s.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
