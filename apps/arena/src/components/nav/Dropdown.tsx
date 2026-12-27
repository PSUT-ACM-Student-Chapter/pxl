"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { usePopover } from "@/components/ui/usePopover";
import { isStaffRoute } from "@/lib/nav";
import {
  trackNavAbandoned,
  trackNavClicked,
  trackNavOpened,
  type NavLayoutVariant,
  type NavMruVariant,
} from "./nav-analytics";
export { usePopover };

export type NavItem = { href: string; label: string; hint?: string; icon?: string; dot?: boolean; badge?: number; external?: boolean; /** Fire this document event instead of navigating (e.g. "pxl:tour"). */ event?: string; /** "exact": current only on this very page; "never": a shortcut that doesn't mark its menu (e.g. a link into your profile). */ match?: "exact" | "never" };

export const isCurrent = (pathname: string, href: string, match?: NavItem["match"]) => {
  if (match === "never") return false;
  const path = href.split("?")[0];
  return path === "/" || match === "exact" ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
};

/**
 * One menu item (here and in the phone's MORE sheet): its label with an optional
 * icon, badge or dot, and hint; a button for an `event`, a plain link out, or a
 * page link marked current. `onPick` runs on a click (to close the menu).
 */
export function MenuEntry({
  item: i,
  className,
  onPick,
  hideHint = false,
}: {
  item: NavItem;
  className: string;
  onPick: () => void;
  hideHint?: boolean;
}) {
  const pathname = usePathname();
  const here = !i.external && isCurrent(pathname, i.href, i.match);
  const cls = `${className} ${here ? "bg-sky/70" : ""}`;
  const body = (
    <span className="flex items-start gap-2.5">
      {i.icon && (
        <span aria-hidden className="mt-0.5 w-4 shrink-0 text-center text-sm leading-none">
          {i.icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-sans text-sm font-semibold">
          <span className="truncate">{i.label}</span>
          {i.badge ? <span className="border border-line bg-signal px-1 font-sans text-xs text-white">{i.badge}</span> : null}
          {i.dot && !i.badge ? <span aria-hidden className="h-2 w-2 shrink-0 bg-signal" /> : null}
        </span>
        {!hideHint && i.hint && <span className="block font-sans text-xs text-ink/70">{i.hint}</span>}
      </span>
    </span>
  );
  if (i.event)
    return (
      <button
        type="button"
        className={`${cls} w-full text-left`}
        onClick={() => {
          onPick();
          document.dispatchEvent(new Event(i.event!));
        }}
      >
        {body}
      </button>
    );
  if (i.external)
    return (
      <a href={i.href} rel="noreferrer noopener" className={cls} onClick={onPick}>
        {body}
      </a>
    );
  // Also closes on the same page (e.g. a ?tab= link), where the pathname doesn't change.
  return (
    <Link href={i.href} aria-current={here ? "page" : undefined} className={cls} onClick={onPick}>
      {body}
    </Link>
  );
}

/**
 * A top-bar menu: a button that opens a list of links. Closes on Escape, on a
 * click outside, and when the page changes. Marked current when you're on one
 * of its pages; a dot shows when something inside needs you.
 */
export function Dropdown({
  label,
  icon,
  items,
  tour,
  match = [],
  align = "left",
  staffMode,
  icpcIsStaff = false,
  layoutVariant = "control",
  mruVariant = "off",
}: {
  label: string;
  /** Decorative leading glyph rendered inside an aria-hidden span. */
  icon?: string;
  items: NavItem[];
  /** Marks the menu for PXL's tour (data-tour). */
  tour?: string;
  /** More paths that mark the menu current (e.g. any /coach/… page, not only the ones it links to). */
  match?: string[];
  /** Horizontal alignment for the dropdown panel ("right" prevents clipping near the right edge). */
  align?: "left" | "right";
  /** "exclude" keeps student menus unlit on staff routes; "only" lights the staff menu on any staff route. */
  staffMode?: "exclude" | "only";
  /** Whether /icpc belongs to the staff menu for this viewer. */
  icpcIsStaff?: boolean;
  layoutVariant?: NavLayoutVariant;
  mruVariant?: NavMruVariant;
}) {
  const { pathname, open, box, panel, id, toggle, close } = usePopover();
  const openedAtRef = useRef<number | null>(null);
  const pickedRef = useRef(false);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      openedAtRef.current = performance.now();
      pickedRef.current = false;
      trackNavOpened({ layoutVariant, mruVariant, surface: "topbar", group: label });
    } else if (!open && prevOpenRef.current) {
      if (!pickedRef.current && openedAtRef.current !== null) {
        trackNavAbandoned({
          layoutVariant,
          mruVariant,
          surface: "topbar",
          group: label,
          timeOpenMs: performance.now() - openedAtRef.current,
        });
      }
      openedAtRef.current = null;
      pickedRef.current = false;
    }
    prevOpenRef.current = open;
  }, [open, label, layoutVariant, mruVariant]);

  const onStaffRoute = isStaffRoute(pathname, icpcIsStaff);
  const baseMatch =
    items.some((i) => !i.external && isCurrent(pathname, i.href, i.match)) || match.some((m) => isCurrent(pathname, m));
  const current = staffMode === "exclude" ? !onStaffRoute && baseMatch : staffMode === "only" ? onStaffRoute || baseMatch : baseMatch;
  const dot = items.some((i) => i.dot || i.badge);

  return (
    <div ref={box} className="relative" data-tour={tour}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-current={current ? "true" : undefined}
        onClick={toggle}
        className={`nav-link relative flex items-center gap-1 border-b-[3px] pb-0.5 whitespace-nowrap hover:text-phosphor ${current ? "border-phosphor text-phosphor" : "border-transparent"}`}
      >
        {icon && <span aria-hidden>{icon}</span>}
        <span>{label}</span>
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
        className={`absolute top-full ${align === "right" ? "right-0" : "left-0"} z-40 mt-2 max-h-[calc(100dvh-5rem)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto border-[3px] border-line bg-panel py-1 text-ink shadow-[4px_4px_0_0_var(--color-shadow)]`}
      >
        <ul>
          {items.map((i) => (
            <li key={`${i.href}-${i.label}`}>
              <MenuEntry
                item={i}
                className="block px-3 py-2 hover:bg-sky/60"
                onPick={() => {
                  pickedRef.current = true;
                  const elapsed = openedAtRef.current !== null ? performance.now() - openedAtRef.current : undefined;
                  trackNavClicked({
                    layoutVariant,
                    mruVariant,
                    surface: "topbar",
                    group: label,
                    targetPath: i.href,
                    timeOpenMs: elapsed,
                  });
                  close();
                }}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
