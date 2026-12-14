"use client";

import Link from "next/link";
import type { AccountSections } from "@/lib/nav";
import { IdleScreensaverMenuToggle } from "@/components/screensaver/IdleScreensaverProvider";
import { isCurrent, MenuEntry, usePopover } from "./Dropdown";
import { ThemeToggle } from "./ThemeToggle";

/**
 * Responsive account popover in the top bar:
 * - Sticky profile header + sticky Dark mode / Log out footer.
 * - Single-column for regular members; 2-column on desktop (Account | Committee)
 *   for staff/committee members, collapsing to a viewport-safe scrollable single
 *   column on phones.
 */
export function AccountMenu({
  sections,
  trigger,
  avatar,
  handle,
  theme,
}: {
  sections: AccountSections;
  /** Button content in the top bar (avatar + handle). */
  trigger: React.ReactNode;
  /** Optional avatar shown in the menu's profile header. */
  avatar?: React.ReactNode;
  /** Verified Codeforces handle, if linked. */
  handle: string | null;
  theme: "system" | "light" | "dark";
}) {
  const { pathname, open, box, panel, id, toggle, close } = usePopover();

  const allItems = [sections.profile, ...sections.personal, ...sections.committee];
  const current = allItems.some((i) => !i.external && isCurrent(pathname, i.href, i.match));
  const dot = allItems.some((i) => i.dot || i.badge);
  const hasCommittee = sections.committee.length > 0;
  const profileCurrent = isCurrent(pathname, sections.profile.href, sections.profile.match);

  return (
    <div ref={box} className="relative" data-tour="account">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-current={current ? "true" : undefined}
        onClick={toggle}
        className={`nav-link relative flex items-center gap-1 border-b-[3px] pb-0.5 whitespace-nowrap hover:text-phosphor ${current ? "border-phosphor text-phosphor" : "border-transparent"}`}
      >
        {trigger}
        <span aria-hidden className="text-sm">
          ▾
        </span>
        {dot && (
          <span className="absolute -top-1 -right-2 h-2.5 w-2.5 border border-line bg-signal">
            <span className="sr-only"> (something new)</span>
          </span>
        )}
      </button>

      <div
        ref={panel}
        id={id}
        hidden={!open}
        className={`absolute top-full right-0 z-40 mt-2 flex max-h-[calc(100dvh-5rem)] flex-col border-[3px] border-line bg-panel text-ink shadow-[4px_4px_0_0_var(--color-shadow)] ${
          hasCommittee ? "w-[min(20rem,calc(100vw-1.5rem))] sm:w-[30rem]" : "w-[min(17rem,calc(100vw-1.5rem))]"
        }`}
      >
        {/* Sticky profile header */}
        <Link
          href={sections.profile.href}
          aria-current={profileCurrent ? "page" : undefined}
          onClick={close}
          className={`flex shrink-0 items-center justify-between gap-2 border-b-2 border-ink/15 px-3 py-2.5 transition-colors hover:bg-sky/60 ${
            profileCurrent ? "bg-sky/70" : "bg-surface"
          }`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {avatar ? (
              <span className="shrink-0">{avatar}</span>
            ) : (
              <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center border border-line/40 bg-panel text-sm">
                {sections.profile.icon ?? "☺"}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate font-sans text-sm font-bold text-title">
                {handle ?? sections.profile.label}
              </span>
              <span className="block truncate font-sans text-xs text-ink/70">
                {handle ? "Your profile" : sections.profile.hint}
              </span>
            </span>
          </span>
          <span className="shrink-0 font-sans text-xs font-semibold text-acm-dark">
            {handle ? "Profile →" : "Link →"}
          </span>
        </Link>

        {/* Scrollable body: 2-column on desktop when committee tools exist, 1-column on mobile */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto ${
            hasCommittee ? "divide-y-2 divide-ink/15 sm:grid sm:grid-cols-2 sm:divide-x-2 sm:divide-y-0" : ""
          }`}
        >
          <div className="py-1">
            {hasCommittee && (
              <p className="px-3 pt-1.5 pb-1 font-pixel text-[8px] tracking-widest text-ink/55 uppercase">
                Account
              </p>
            )}
            <ul>
              {sections.personal.map((i) => (
                <li key={`${i.href}-${i.label}`}>
                  <MenuEntry
                    item={i}
                    hideHint={!i.badge}
                    className="block min-h-11 px-3 py-2.5 hover:bg-sky/60 sm:min-h-0 sm:py-2"
                    onPick={close}
                  />
                </li>
              ))}
            </ul>
          </div>

          {hasCommittee && (
            <div className="py-1">
              <p className="px-3 pt-1.5 pb-1 font-pixel text-[8px] tracking-widest text-ink/55 uppercase">
                Committee
              </p>
              <ul>
                {sections.committee.map((i) => (
                  <li key={`${i.href}-${i.label}`}>
                    <MenuEntry
                      item={i}
                      className="block min-h-11 px-3 py-2.5 hover:bg-sky/60 sm:min-h-0 sm:py-2"
                      onPick={close}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Sticky footer: Idle screensaver + Dark mode + Log out */}
        <div className="shrink-0 divide-y divide-ink/10 border-t-2 border-ink/15 bg-surface">
          <IdleScreensaverMenuToggle />
          <div
            className={
              hasCommittee ? "divide-y divide-ink/10 sm:grid sm:grid-cols-2 sm:divide-x-2 sm:divide-y-0 sm:divide-ink/15" : "divide-y divide-ink/10"
            }
          >
            <ThemeToggle initial={theme} variant="menu" />
            <form action="/auth/logout" method="post">
              <button
                type="submit"
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2 font-sans text-sm font-semibold text-signal hover:bg-sky/60 sm:min-h-0"
              >
                <span aria-hidden className="w-4 text-center text-sm leading-none">
                  ⎋
                </span>
                <span>Log out</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
