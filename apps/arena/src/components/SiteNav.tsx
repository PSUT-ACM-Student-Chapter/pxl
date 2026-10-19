"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Avatar } from "./Avatar";
import { type BadgeKey, NAV, type NavGroup, type NavItem } from "./site-nav";

export type NavUser = { handle: string | null; isAdmin: boolean } | null;
export type NavBadges = Partial<Record<BadgeKey, string>>;

/**
 * The site menu: every section down the left of the page (or in the MENU
 * panel on phones). The section you're on is highlighted; its own
 * sub-sections (GIT GUD tabs, scoreboards, admin tools) are a SectionPanel at
 * the top of the page, so this menu stays short.
 */
export function SiteNav({ user, badges, reviewsUrl }: { user: NavUser; badges: NavBadges; reviewsUrl: string }) {
  const pathname = usePathname();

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
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Icon({ icon, color }: { icon: string; color: string }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center border-2 border-ink h-7 w-7 font-sans text-sm leading-none font-bold ${color}`}>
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
