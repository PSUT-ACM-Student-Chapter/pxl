import Link from "next/link";

export type MenuItem = { id: string; label: string; hint: string; badge?: string; href?: string };
export type MenuGroup = { title: string; items: MenuItem[] };

/**
 * The GIT GUD section menu. On wide screens it is a vertical list down the
 * left, grouped (PLAY, PRACTICE, RECORDS) with each section's one-line hint; on
 * phones it collapses to a grid of buttons, 3 per row, above the content.
 * Items with an `href` lead to their own page instead of a GIT GUD tab.
 */
export function SideMenu({ groups, current }: { groups: MenuGroup[]; current: string }) {
  return (
    <nav aria-label="Git gud sections" className="grid grid-cols-3 gap-2 lg:block lg:space-y-5">
      {groups.map((g) => (
        <div key={g.title} className="contents lg:block">
          <h2 className="mb-2 hidden font-pixel text-[8px] tracking-widest text-ink/70 lg:block">{g.title}</h2>
          <ul className="contents lg:block lg:space-y-2">
            {g.items.map((item) => {
              const active = item.id === current;
              return (
                <li key={item.id} className="contents lg:block">
                  <Link
                    href={item.href ?? `/gitgud?tab=${item.id}`}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 flex-col justify-center border-[3px] border-ink px-2.5 py-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-paper shadow-[3px_3px_0_0_var(--color-ink)] hover:bg-beige"
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-pixel text-[8px] leading-relaxed sm:text-[9px]">
                        {active && <span aria-hidden>▶ </span>}
                        {item.label}
                      </span>
                      {item.badge && <span className="bg-amber px-1 font-pixel text-[7px] leading-relaxed text-ink">{item.badge}</span>}
                    </span>
                    <span className={`hidden font-term text-base leading-tight lg:block ${active ? "text-sky" : "text-ink/75"}`}>{item.hint}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
