"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCurrent } from "./Dropdown";

export type Tab = { href: string; label: string; icon: string; match: string[]; dot?: boolean };

/** Phones: the main sections as a bottom tab bar, like an app. */
export function MobileTabs({ tabs }: { tabs: Tab[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections" data-tour="tabs" className="mobile-tabs fixed inset-x-0 bottom-0 z-40 border-t-[3px] border-line bg-navy text-paper md:hidden">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((t) => {
          const here = t.match.some((m) => isCurrent(pathname, m));
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={here ? "page" : undefined}
                className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 font-sans text-xs ${here ? "bg-acm text-white" : "hover:text-phosphor"}`}
              >
                <span aria-hidden className="text-lg leading-none">
                  {t.icon}
                </span>
                {t.label}
                {t.dot && (
                  <span className="absolute top-2 right-[calc(50%-1.1rem)] h-2.5 w-2.5 border border-line bg-signal">
                    <span className="sr-only"> (something new)</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
