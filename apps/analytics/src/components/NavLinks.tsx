"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type AnalyticsNavItem = {
  href: string;
  label: string;
  matchPrefix?: string;
};

export function NavLinks({
  items,
  arenaUrl,
  mobile = false,
}: {
  items: readonly AnalyticsNavItem[];
  arenaUrl: string;
  mobile?: boolean;
}) {
  const pathname = usePathname();

  const isActive = (item: AnalyticsNavItem) => {
    if (item.href === "/") return pathname === "/" || pathname.startsWith("/d/");
    return pathname === item.href || (item.matchPrefix ? pathname.startsWith(item.matchPrefix) : false);
  };

  return (
    <>
      {items.map((item) => {
        const active = isActive(item);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`${mobile ? "shrink-0 whitespace-nowrap" : ""} px-2.5 py-1.5 font-medium transition-colors ${
              active
                ? "border-b-2 border-phosphor text-phosphor"
                : "text-paper/90 hover:bg-paper/10 hover:text-phosphor"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
      <a
        href={`${arenaUrl}/admin?section=policy&tab=experiments`}
        target="_blank"
        rel="noopener noreferrer"
        className={`${mobile ? "shrink-0 whitespace-nowrap" : ""} px-2.5 py-1.5 font-medium text-paper/80 transition-colors hover:bg-paper/10 hover:text-paper`}
      >
        Arena Admin <span aria-hidden="true">↗</span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </>
  );
}
