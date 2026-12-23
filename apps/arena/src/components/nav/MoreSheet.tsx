"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { AccountSections, NavGroup } from "@/lib/nav";
import { MenuEntry } from "./Dropdown";
import { ThemeToggle } from "./ThemeToggle";
import { IdleScreensaverMenuToggle } from "@/components/screensaver/IdleScreensaverProvider";

const QUICK_LINKS = [
  { href: "/daily", icon: "▶", label: "Daily Gud" },
  { href: "/gitgud", icon: "!", label: "Gitgud" },
  { href: "/duels", icon: "⚔", label: "Duels" },
  { href: "/leaderboard", icon: "▤", label: "Scoreboards" },
  { href: "/training", icon: "📚", label: "Training" },
  { href: "/notifications", icon: "🔔", label: "Notifications" },
] as const;

/**
 * Phones: the bottom bar's MORE tab opens this full-height sheet with quick
 * shortcuts, every section, your account, committee tools, theme toggle, and search on top.
 * Opened by the "pxl:more" event; Escape, Android's back, ✕ or picking a link closes it.
 */
export function MoreSheet({
  groups,
  staff = null,
  account,
  notificationsEnabled = false,
  unreadNotifications = 0,
  theme = "system",
}: {
  groups: NavGroup[];
  staff?: NavGroup | null;
  account: AccountSections | null;
  notificationsEnabled?: boolean;
  unreadNotifications?: number;
  theme?: "system" | "light" | "dark";
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    const onOpen = () => dialog.current?.showModal();
    document.addEventListener("pxl:more", onOpen);
    return () => document.removeEventListener("pxl:more", onOpen);
  }, []);
  // A link inside (or the browser) changed the page: close.
  useEffect(() => dialog.current?.close(), [pathname]);

  const accountFlat = account ? [account.profile, ...account.personal, ...account.committee] : [];
  const allowedHrefs = new Set([
    ...groups.flatMap((g) => g.items.map((i) => i.href)),
    ...(staff?.items.map((i) => i.href) ?? []),
    ...accountFlat.map((i) => i.href),
    ...(notificationsEnabled ? ["/notifications"] : []),
  ]);
  const quickLinks = QUICK_LINKS.filter((q) => allowedHrefs.has(q.href));
  const personalWithProfile = account
    ? [
        account.profile,
        ...account.personal.filter((i) => i.href !== account.profile.href),
      ]
    : [];
  const staffItemsList = staff?.items ?? account?.committee ?? [];
  const sections = [
    ...groups.map((g) => ({ icon: g.icon, label: g.label, items: g.items })),
    ...(account ? [{ icon: "☺", label: "you", items: personalWithProfile }] : []),
    ...(staffItemsList.length > 0 ? [{ icon: "⚙", label: "manage", items: staffItemsList }] : []),
  ];
  return (
    <dialog
      ref={dialog}
      aria-label="Every page"
      className="m-0 h-dvh max-h-none w-full max-w-none overflow-auto border-0 bg-panel p-0 text-ink backdrop:bg-console/60"
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b-2 border-line bg-navy px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-paper">
        <button
          type="button"
          onClick={() => {
            dialog.current?.close();
            document.dispatchEvent(new Event("pxl:search"));
          }}
          className="flex min-h-11 flex-1 items-center gap-2 border-2 border-current/35 px-3 text-left font-sans text-sm"
        >
          <span aria-hidden>⌕</span> Search pages, players, problems…
        </button>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="grid min-h-11 min-w-11 place-items-center font-sans text-xl">
          ✕
        </button>
      </div>
      <div className="space-y-5 px-3 py-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
        {quickLinks.length > 0 && (
          <section aria-label="Quick access">
            <h2 className="mb-1.5 px-1 font-pixel text-[8px] tracking-widest text-ink/60 uppercase">Quick access</h2>
            <div className="grid grid-cols-3 gap-2">
              {quickLinks.map((q) => {
                const badge = q.href === "/notifications" && unreadNotifications > 0 ? unreadNotifications : 0;
                return (
                  <Link
                    key={q.href}
                    href={q.href}
                    onClick={() => dialog.current?.close()}
                    className="relative flex min-h-14 flex-col items-center justify-center gap-1 border-2 border-line/25 bg-surface px-2 py-2 text-center text-xs font-semibold hover:border-line"
                  >
                    <span aria-hidden className="text-base leading-none">{q.icon}</span>
                    <span className="truncate">{q.label}</span>
                    {badge > 0 && (
                      <span className="absolute top-1 right-1 border border-line bg-signal px-1 font-sans text-[10px] leading-tight font-bold text-white">
                        {badge > 99 ? "99+" : badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        <div className="border-2 border-line/25 bg-surface">
          <ThemeToggle initial={theme} variant="menu" />
          <IdleScreensaverMenuToggle />
        </div>

        {sections.map((s) => (
          <section key={s.label}>
            <h2 className="mb-1.5 flex items-center gap-1.5 px-1 font-pixel text-[8px] tracking-widest text-ink/60 uppercase">
              <span aria-hidden>{s.icon}</span>
              <span>{s.label}</span>
            </h2>
            <ul className="divide-y divide-ink/10 border-2 border-line/25 bg-surface">
              {s.items.map((i) => (
                <li key={`${i.href}-${i.label}`}>
                  <MenuEntry item={i} className="block min-h-12 px-3 py-2.5 hover:bg-sky/40" onPick={() => dialog.current?.close()} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </dialog>
  );
}
