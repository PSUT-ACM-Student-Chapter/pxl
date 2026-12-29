import Link from "next/link";
import type { SubItem } from "./sections";

export type MenuItem = SubItem & { href?: string };
export type MenuGroup = { title: string; items: MenuItem[] };

/**
 * A page's sections (GIT GUD tabs, coaching tabs, admin tools) as a clean,
 * lightweight vertical rail beside its content. On phones/tablets it collapses
 * into a single disclosure bar so long menus (e.g. /admin) don't push content
 * off-screen.
 */
export function SideMenu({
  label,
  groups,
  current,
  href,
  badges = {},
}: {
  label: string;
  groups: MenuGroup[];
  current: string;
  href: (id: string) => string;
  badges?: Partial<Record<string, string>>;
}) {
  const activeItem = groups.flatMap((g) => g.items).find((s) => !s.href && s.id === current);

  const list = (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={g.title}>
          <h2 className="mb-1.5 px-2 font-pixel text-[8px] tracking-widest text-ink/60">{g.title}</h2>
          <ul className="space-y-1">
            {g.items.map((s) => {
              const active = !s.href && s.id === current;
              const badge = s.badge && badges[s.badge];
              return (
                <li key={s.id}>
                  <Link
                    href={s.href ?? href(s.id)}
                    aria-current={active ? "page" : undefined}
                    title={s.hint}
                    className={`flex min-h-10 items-center gap-2.5 border-l-[3px] px-2.5 py-1.5 text-sm transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                      active
                        ? "border-acm bg-navy font-semibold text-paper"
                        : "border-transparent text-ink/85 hover:border-line/30 hover:bg-panel"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`grid h-6 w-6 shrink-0 place-items-center border border-line/60 font-sans text-xs leading-none font-bold ${s.color}`}
                    >
                      {s.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{s.label}</span>
                    {badge && (
                      <span className="shrink-0 border border-line bg-amber px-1.5 py-0.5 font-pixel text-[7px] leading-none text-ink">
                        {badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );

  return (
    <nav aria-label={label}>
      {/* Phones & tablets: collapsible menu so content stays above the fold. */}
      <details className="border-2 border-line bg-panel lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold">
          <span className="flex items-center gap-2 truncate">
            <span aria-hidden>☰</span>
            <span className="text-ink/60">{label}:</span>
            <span>{activeItem?.label ?? "Menu"}</span>
          </span>
          <span aria-hidden className="text-xs text-ink/60">
            ▾
          </span>
        </summary>
        <div className="border-t-2 border-line/20 p-2">{list}</div>
      </details>

      {/* Desktop: clean sticky rail. */}
      <div className="hidden border-2 border-line/25 bg-panel/70 p-2 lg:block">{list}</div>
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
      <div data-focus-grid="true" className="grid gap-6 lg:grid-cols-[14.5rem_minmax(0,1fr)] lg:items-start">
        <aside data-focus-hide="true" className="space-y-4 lg:sticky lg:top-20">{menu}</aside>
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    );
  }
  return (
    <div data-focus-grid="true" className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)_13rem] lg:items-start">
      <aside data-focus-hide="true" className="order-1 space-y-4 lg:sticky lg:top-20">{menu}</aside>
      <div className="order-3 min-w-0 space-y-6 lg:order-2">{children}</div>
      <aside data-focus-hide="true" className="order-2 space-y-4 lg:sticky lg:top-20 lg:order-3">{right}</aside>
    </div>
  );
}
