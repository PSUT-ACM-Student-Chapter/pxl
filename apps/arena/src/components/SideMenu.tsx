import Link from "next/link";
import type { SubItem } from "./sections";

export type MenuItem = SubItem & { href?: string };
export type MenuGroup = { title: string; items: MenuItem[] };

/**
 * A page's sections (GIT GUD tabs, scoreboards, admin tools) as a vertical
 * menu beside its content: titled groups of roomy buttons with an icon, a
 * one-line hint and an optional badge. On phones the groups become a
 * two-column grid above the content. Use it through <WithSideMenu>.
 */
export function SideMenu({ label, groups, current, href, badges = {} }: { label: string; groups: MenuGroup[]; current: string; href: (id: string) => string; badges?: Partial<Record<string, string>> }) {
  return (
    <nav aria-label={label} className="space-y-5">
      {groups.map((g) => (
        <div key={g.title}>
          <h2 className="mb-2 font-pixel text-[8px] tracking-widest text-ink/70">{g.title}</h2>
          <ul className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            {g.items.map((s) => {
              const active = !s.href && s.id === current;
              const badge = s.badge && badges[s.badge];
              return (
                <li key={s.id}>
                  <Link
                    href={s.href ?? href(s.id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-12 items-center gap-2.5 border-[3px] border-line px-2.5 py-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-panel shadow-[3px_3px_0_0_var(--color-shadow)] hover:bg-beige"
                    }`}
                  >
                    <span aria-hidden className={`grid h-7 w-7 shrink-0 place-items-center border-2 border-line font-sans text-sm leading-none font-bold ${s.color}`}>
                      {s.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-pixel text-[8px] leading-relaxed sm:text-[9px]">
                        {active && <span aria-hidden>▶ </span>}
                        {s.label}
                      </span>
                      <span className={`hidden font-term text-base leading-tight sm:block ${active ? "text-glow" : "text-ink/75"}`}>{s.hint}</span>
                    </span>
                    {badge && <span className="shrink-0 border-2 border-line bg-amber px-1 font-pixel text-[7px] leading-relaxed text-ink">{badge}</span>}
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

/**
 * Page layout with a SideMenu (plus anything under it, e.g. stats) on the
 * left and the content on the right. With `right`, a second menu sits on the
 * other side of the content (wide screens); on phones both menus come first.
 */
export function WithSideMenu({ menu, right, children }: { menu: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }) {
  if (!right) {
    return (
      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
        <aside className="space-y-5 lg:sticky lg:top-4">{menu}</aside>
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[13.5rem_minmax(0,1fr)_13.5rem] lg:items-start">
      <aside className="order-1 space-y-5 lg:sticky lg:top-4">{menu}</aside>
      <div className="order-3 min-w-0 space-y-6 lg:order-2">{children}</div>
      <aside className="order-2 space-y-5 lg:sticky lg:top-4 lg:order-3">{right}</aside>
    </div>
  );
}
