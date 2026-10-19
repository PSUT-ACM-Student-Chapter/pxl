import Link from "next/link";
import type { SubItem } from "./site-nav";

export type PanelItem = SubItem & { href?: string };
export type PanelGroup = { title: string; items: PanelItem[] };

/**
 * A page's sub-sections (GIT GUD tabs, scoreboards, admin tools) as a compact
 * panel above its content: each group is a titled column of buttons, and the
 * columns sit side by side (two per row on phones). `children` fills one more
 * cell of the grid, e.g. the GIT GUD stats box next to RECORDS.
 */
export function SectionPanel({
  label,
  groups,
  current,
  href,
  badges = {},
  columns = "sm:grid-cols-2",
  children,
}: {
  label: string;
  groups: PanelGroup[];
  current: string;
  href: (id: string) => string;
  badges?: Partial<Record<string, string>>;
  /** Tailwind grid-cols classes for wider screens. */
  columns?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`grid grid-cols-2 gap-x-3 gap-y-4 ${columns}`}>
      {/* display: contents keeps the groups in the grid while the menu stays one <nav>. */}
      <nav aria-label={label} className="contents">
      {groups.map((g) => (
        <div key={g.title} className="min-w-0">
          <h2 className="mb-1.5 font-pixel text-[8px] tracking-widest text-ink/70">{g.title}</h2>
          <ul className="space-y-1.5">
            {g.items.map((s) => {
              const active = !s.href && s.id === current;
              const badge = s.badge && badges[s.badge];
              return (
                <li key={s.id}>
                  <Link
                    href={s.href ?? href(s.id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 border-[3px] border-ink px-2 py-1.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-paper shadow-[3px_3px_0_0_var(--color-ink)] hover:bg-beige"
                    }`}
                  >
                    <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center border-2 border-ink font-sans text-xs leading-none font-bold ${s.color}`}>
                      {s.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-pixel text-[8px] leading-relaxed sm:text-[9px]">
                        {active && <span aria-hidden>▶ </span>}
                        {s.label}
                      </span>
                      <span className={`hidden truncate font-term text-base leading-tight sm:block ${active ? "text-sky" : "text-ink/75"}`}>{s.hint}</span>
                    </span>
                    {badge && <span className="shrink-0 bg-amber px-1 font-pixel text-[7px] leading-relaxed text-ink">{badge}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      </nav>
      {children}
    </div>
  );
}
