"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

export type NavItem = { href: string; label: string; hint?: string; dot?: boolean; badge?: number; external?: boolean; /** Fire this document event instead of navigating (e.g. "pxl:tour"). */ event?: string; /** "exact": current only on this very page; "never": a shortcut that doesn't mark its menu (e.g. a link into your profile). */ match?: "exact" | "never" };

export const isCurrent = (pathname: string, href: string, match?: NavItem["match"]) => {
  if (match === "never") return false;
  const path = href.split("?")[0];
  return path === "/" || match === "exact" ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
};

/**
 * One menu item (here and in the phone's MORE sheet): its label with a badge
 * or dot and its hint; a button for an `event`, a plain link out, or a page
 * link marked current. `onPick` runs on a click (to close the menu).
 */
export function MenuEntry({ item: i, className, onPick }: { item: NavItem; className: string; onPick: () => void }) {
  const pathname = usePathname();
  const here = !i.external && isCurrent(pathname, i.href, i.match);
  const cls = `${className} ${here ? "bg-sky/70" : ""}`;
  const body = (
    <>
      <span className="flex items-center gap-2 font-sans text-sm font-semibold">
        {i.label}
        {i.badge ? <span className="border border-line bg-signal px-1 font-sans text-xs text-white">{i.badge}</span> : null}
        {i.dot && !i.badge ? <span aria-hidden className="h-2 w-2 bg-signal" /> : null}
      </span>
      {i.hint && <span className="block font-sans text-xs text-ink/70">{i.hint}</span>}
    </>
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
      <a href={i.href} rel="noreferrer noopener" className={cls}>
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
  items,
  align = "left",
  trigger,
  footer,
  tour,
  match = [],
}: {
  label: string;
  items: NavItem[];
  align?: "left" | "right";
  /** Custom button content (the account menu shows the avatar); defaults to the label. */
  trigger?: React.ReactNode;
  footer?: React.ReactNode;
  /** Marks the menu for PXL's tour (data-tour). */
  tour?: string;
  /** More paths that mark the menu current (e.g. any /coach/… page, not only the ones it links to). */
  match?: string[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = items.some((i) => !i.external && isCurrent(pathname, i.href, i.match)) || match.some((m) => isCurrent(pathname, m));
  const dot = items.some((i) => i.dot || i.badge);
  // Navigating closes the menu.
  if (open && openedAt !== pathname) {
    setOpen(false);
    setOpenedAt(pathname);
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector<HTMLButtonElement>("button")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative" data-tour={tour}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-current={current ? "true" : undefined}
        onClick={() => {
          setOpen(!open);
          setOpenedAt(pathname);
        }}
        className={`nav-link relative flex items-center gap-1 border-b-[3px] pb-0.5 whitespace-nowrap hover:text-phosphor ${current ? "border-phosphor text-phosphor" : "border-transparent"}`}
      >
        {trigger ?? label}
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
        id={id}
        hidden={!open}
        className={`absolute top-full z-40 mt-2 w-64 border-[3px] border-line bg-panel py-1 text-ink shadow-[4px_4px_0_0_var(--color-shadow)] ${align === "right" ? "right-0" : "left-0"}`}
      >
        <ul>
          {items.map((i) => (
            <li key={`${i.href}-${i.label}`}>
              <MenuEntry item={i} className="block px-3 py-2 hover:bg-sky/60" onPick={() => setOpen(false)} />
            </li>
          ))}
        </ul>
        {footer}
      </div>
    </div>
  );
}
