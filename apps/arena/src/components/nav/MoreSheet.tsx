"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { NavGroup } from "@/lib/nav";
import { isCurrent, type NavItem } from "./Dropdown";

/**
 * Phones: the bottom bar's MORE tab opens this full-height sheet with every
 * section and your account, each item with its hint, and search on top.
 * Opened by the "pxl:more" event; Escape, Android's back, ✕ or picking a link closes it.
 */
export function MoreSheet({ groups, account }: { groups: NavGroup[]; account: NavItem[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    const onOpen = () => dialog.current?.showModal();
    document.addEventListener("pxl:more", onOpen);
    return () => document.removeEventListener("pxl:more", onOpen);
  }, []);
  // A link inside (or the browser) changed the page: close.
  useEffect(() => dialog.current?.close(), [pathname]);

  const sections = [...groups.map((g) => ({ title: `${g.icon} ${g.label}`, items: g.items })), ...(account.length ? [{ title: "☺ you", items: account }] : [])];
  return (
    <dialog
      ref={dialog}
      aria-label="Every page"
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-auto border-0 bg-panel p-0 text-ink backdrop:bg-console/60 md:hidden"
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b-[3px] border-line bg-navy px-4 py-2 text-paper">
        <button
          type="button"
          onClick={() => {
            dialog.current?.close();
            document.dispatchEvent(new Event("pxl:search"));
          }}
          className="flex min-h-11 flex-1 items-center gap-2 border-2 border-current/40 px-3 text-left font-sans text-sm"
        >
          <span aria-hidden>⌕</span> Search every page, player or problem
        </button>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="grid min-h-11 min-w-11 place-items-center font-sans text-xl">
          ✕
        </button>
      </div>
      <div className="space-y-5 px-4 py-4 pb-10">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="mb-1 font-pixel text-[9px] tracking-widest text-ink/70 uppercase">{s.title}</h2>
            <ul className="divide-y-2 divide-ink/10 border-[3px] border-line bg-surface">
              {s.items.map((i) => {
                const here = !i.external && isCurrent(pathname, i.href, i.match);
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
                const cls = `block min-h-12 px-3 py-2 ${here ? "bg-sky/70" : "hover:bg-sky/40"}`;
                return (
                  <li key={`${i.href}-${i.label}`}>
                    {i.event ? (
                      <button
                        type="button"
                        className={`${cls} w-full text-left`}
                        onClick={() => {
                          dialog.current?.close();
                          document.dispatchEvent(new Event(i.event!));
                        }}
                      >
                        {body}
                      </button>
                    ) : i.external ? (
                      <a href={i.href} rel="noreferrer noopener" className={cls}>
                        {body}
                      </a>
                    ) : (
                      // Same page (e.g. you're already there): the pathname doesn't change, so close here too.
                      <Link href={i.href} aria-current={here ? "page" : undefined} className={cls} onClick={() => dialog.current?.close()}>
                        {body}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </dialog>
  );
}
