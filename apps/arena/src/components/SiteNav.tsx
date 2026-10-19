"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Avatar } from "./Avatar";
import { type BadgeKey, NAV, type NavGroup, type NavItem, type SubItem } from "./site-nav";

export type NavUser = { handle: string | null; isAdmin: boolean } | null;
export type NavBadges = Partial<Record<BadgeKey, string>>;

/**
 * The site menu: every section down the left of the page (or in the MENU
 * panel on phones). The section you're on is highlighted, and if it has
 * sub-sections (GIT GUD tabs, scoreboards) they open underneath it.
 */
export function SiteNav({ user, badges, reviewsUrl }: { user: NavUser; badges: NavBadges; reviewsUrl: string }) {
  const pathname = usePathname();
  const search = useSearchParams();

  const you: NavGroup = {
    title: "YOU",
    items: [
      ...(!user
        ? [{ href: "/login", label: "SIGN IN", hint: "with your PSUT Google account", icon: "→", color: "bg-phosphor" }]
        : user.handle
          ? [
              { href: `/u/${user.handle}`, label: "MY PROFILE", hint: user.handle, icon: "", color: "" },
              { href: "/me", label: "SETTINGS", hint: "handle, batch, privacy", icon: "⚙", color: "bg-paper" },
            ]
          : [{ href: "/me", label: "LINK HANDLE", hint: "connect your Codeforces account", icon: "!", color: "bg-amber" }]),
      ...(user?.isAdmin ? [{ href: "/admin", label: "ADMIN", hint: "sync, members, badges", icon: "✦", color: "bg-ink text-paper" }] : []),
      // Sister app. noreferrer: Reviews never learns which Arena page (or profile) you came from.
      { href: reviewsUrl, label: "PXL REVIEWS", hint: "rate a lecture, anonymously", icon: "↗", color: "bg-amber", external: true },
    ],
  };

  const isCurrent = (item: NavItem) => !item.external && (pathname === item.href || pathname.startsWith(`${item.href}/`));

  return (
    <nav aria-label="Site" className="space-y-4">
      {[...NAV, you].map((group) => (
        <div key={group.title}>
          <h2 className="mb-1.5 font-pixel text-[8px] tracking-widest text-ink/70">{group.title}</h2>
          <ul className="space-y-1.5">
            {group.items.map((item) => {
              const current = isCurrent(item);
              return (
                <li key={item.label}>
                  <ItemLink item={item} current={current} badge={item.badge && badges[item.badge]} handle={item.label === "MY PROFILE" ? user?.handle : null} />
                  {current && item.sub && <SubList item={item} items={item.sub.items} search={search} badges={badges} />}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Icon({ icon, color, small = false }: { icon: string; color: string; small?: boolean }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center border-2 border-ink font-sans font-bold leading-none ${small ? "h-5 w-5 text-[11px]" : "h-7 w-7 text-sm"} ${color}`}>
      {icon}
    </span>
  );
}

function ItemLink({ item, current, badge, handle }: { item: NavItem; current: boolean; badge?: string; handle?: string | null }) {
  const className = `flex min-h-11 items-center gap-2.5 border-[3px] border-ink px-2 py-1.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
    current ? "bg-navy text-paper shadow-[3px_3px_0_0_var(--color-acm)]" : "bg-paper shadow-[3px_3px_0_0_var(--color-ink)] hover:bg-beige"
  }`;
  const body = (
    <>
      {handle ? <Avatar seed={handle} size={28} /> : <Icon icon={item.icon} color={item.color} />}
      <span className="min-w-0 flex-1">
        <span className="block font-pixel text-[9px] leading-relaxed">{item.label}</span>
        <span className={`block truncate font-term text-base leading-tight ${current ? "text-sky" : "text-ink/75"}`}>{item.hint}</span>
      </span>
      {badge && <span className="shrink-0 border-2 border-ink bg-signal px-1 font-pixel text-[8px] leading-relaxed text-white">{badge}</span>}
    </>
  );
  return item.external ? (
    <a href={item.href} rel="noreferrer noopener" className={className}>
      {body}
    </a>
  ) : (
    <Link href={item.href} aria-current={current ? "page" : undefined} className={className}>
      {body}
    </Link>
  );
}

function SubList({ item, items, search, badges }: { item: NavItem; items: SubItem[]; search: URLSearchParams; badges: NavBadges }) {
  const { param, fallback, keep = [] } = item.sub!;
  const active = search.get(param) ?? fallback;
  const hrefFor = (id: string) => {
    const q = new URLSearchParams({ [param]: id });
    for (const k of keep) {
      const v = search.get(k);
      if (v) q.set(k, v);
    }
    return `${item.href}?${q}`;
  };
  return (
    <ul aria-label={`${item.label} sections`} className="mt-1.5 ml-3 space-y-1 border-l-[3px] border-ink/25 pl-2">
      {items.map((s) => {
        const current = s.id === active;
        const badge = s.badge && badges[s.badge];
        return (
          <li key={s.id}>
            <Link
              href={hrefFor(s.id)}
              aria-current={current ? "page" : undefined}
              title={s.hint}
              className={`flex min-h-9 items-center gap-2 border-2 px-1.5 py-1 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                current ? "border-ink bg-navy text-paper" : "border-transparent hover:border-ink hover:bg-paper"
              }`}
            >
              <Icon icon={s.icon} color={s.color} small />
              <span className="min-w-0 flex-1 truncate font-pixel text-[8px] leading-relaxed">
                {current && <span aria-hidden>▶ </span>}
                {s.label}
              </span>
              {badge && <span className="shrink-0 bg-amber px-1 font-pixel text-[7px] leading-relaxed text-ink">{badge}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
