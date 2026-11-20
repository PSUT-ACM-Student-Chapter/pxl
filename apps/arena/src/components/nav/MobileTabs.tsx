"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCurrent } from "./Dropdown";

export type Tab = { href: string; label: string; icon: string; match: string[]; dot?: boolean };

const cell = (here: boolean) => `relative flex min-h-14 w-full flex-col items-center justify-center gap-0.5 font-sans text-xs ${here ? "bg-acm text-white" : "hover:text-phosphor"}`;

function Dot() {
  return (
    <span className="absolute top-2 right-[calc(50%-1.1rem)] h-2.5 w-2.5 border border-line bg-signal">
      <span className="sr-only"> (something new)</span>
    </span>
  );
}

/**
 * Phones: the main sections as a bottom tab bar, like an app, then MORE: the
 * sheet with every page (<MoreSheet>). MORE is lit on any page no tab covers.
 */
export function MobileTabs({ tabs, moreDot = false }: { tabs: Tab[]; moreDot?: boolean }) {
  const pathname = usePathname();
  const lit = tabs.map((t) => t.match.some((m) => isCurrent(pathname, m)));
  return (
    <nav aria-label="Sections" data-tour="tabs" className="mobile-tabs fixed inset-x-0 bottom-0 z-40 border-t-[3px] border-line bg-navy text-paper md:hidden">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
        {tabs.map((t, i) => (
          <li key={t.href}>
            <Link href={t.href} aria-current={lit[i] ? "page" : undefined} className={cell(lit[i])}>
              <span aria-hidden className="text-lg leading-none">
                {t.icon}
              </span>
              {t.label}
              {t.dot && <Dot />}
            </Link>
          </li>
        ))}
        <li>
          <button type="button" aria-haspopup="dialog" onClick={() => document.dispatchEvent(new Event("pxl:more"))} className={cell(!lit.includes(true))}>
            <span aria-hidden className="text-lg leading-none">
              ☰
            </span>
            More
            {moreDot && <Dot />}
          </button>
        </li>
      </ul>
    </nav>
  );
}
