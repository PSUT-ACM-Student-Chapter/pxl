"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { logDiscordNudgeClick, markAllRead, markClickedById, markReadById } from "@/app/notifications/actions";
import { dateTimeFmt } from "@/components/format";
import { isNotifyCategory, NOTIFICATION_CATEGORIES, sanitizeNotificationUrl } from "@/lib/notify-rules";

export type BellNotificationItem = {
  id: string;
  category: string;
  title: string;
  body: string;
  url: string | null;
  read: boolean;
  createdAtIso: string;
};

/**
 * Navbar notification bell with a quick-peek popover showing the latest 5 updates,
 * 1-click "Mark all read", auto-read/click tracking, and a Discord DM nudge for unlinked users.
 */
export function NotificationBell({
  unread,
  items,
  hasDiscord = true,
  discordConnectHref = null,
  discordExternal = false,
}: {
  unread: number;
  items: BellNotificationItem[];
  hasDiscord?: boolean;
  discordConnectHref?: string | null;
  discordExternal?: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(pathname);
  const [markingAll, startMarkAll] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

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

  const current = pathname === "/notifications";

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : "Notifications"}
        title="Notifications"
        onClick={() => {
          setOpen(!open);
          setOpenedAt(pathname);
        }}
        className={`nav-link relative border-b-[3px] pb-0.5 hover:text-phosphor ${current ? "border-phosphor text-phosphor" : "border-transparent"}`}
      >
        <span aria-hidden>🔔</span>
        {unread > 0 && (
          <span className="absolute -top-1.5 -right-2 min-w-4 border border-line bg-signal px-1 text-center font-sans text-[10px] leading-tight font-bold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      <div
        id={id}
        hidden={!open}
        className="absolute top-full right-0 z-40 mt-2 w-80 max-w-[calc(100vw-1rem)] border-[3px] border-line bg-panel text-ink shadow-[4px_4px_0_0_var(--color-shadow)]"
      >
        <div className="flex items-center justify-between gap-2 border-b-2 border-ink/15 bg-beige px-3 py-2">
          <span className="font-pixel text-[8px] uppercase text-title">
            NOTIFICATIONS{unread > 0 ? ` (${unread})` : ""}
          </span>
          {unread > 0 && (
            <button
              type="button"
              disabled={markingAll}
              onClick={() => startMarkAll(() => void markAllRead())}
              className="font-sans text-xs font-semibold text-acm-dark hover:underline disabled:opacity-50"
            >
              {markingAll ? "Marking…" : "✓ Mark all read"}
            </button>
          )}
        </div>

        {!hasDiscord && discordConnectHref && (
          <div className="flex items-center justify-between gap-2 border-b-2 border-ink/15 bg-sky/40 px-3 py-2 font-sans text-xs">
            <span className="text-ink/85">💬 Get instant Discord DMs</span>
            {discordExternal ? (
              <a
                href={discordConnectHref}
                target="_blank"
                rel="noreferrer noopener"
                onClick={() => {
                  void logDiscordNudgeClick("bell");
                  setOpen(false);
                }}
                className="shrink-0 font-semibold text-acm-dark underline"
              >
                Join ↗
              </a>
            ) : (
              <a
                href={discordConnectHref}
                onClick={() => {
                  if (!discordConnectHref.startsWith("/auth/discord")) void logDiscordNudgeClick("bell");
                  setOpen(false);
                }}
                className="shrink-0 font-semibold text-acm-dark underline"
              >
                Connect ▶
              </a>
            )}
          </div>
        )}

        {items.length === 0 ? (
          <p className="px-3 py-5 text-center font-sans text-xs text-ink/70">No notifications yet.</p>
        ) : (
          <ul className="max-h-80 divide-y-2 divide-ink/10 overflow-y-auto">
            {items.map((n) => {
              const meta = isNotifyCategory(n.category) ? NOTIFICATION_CATEGORIES[n.category] : null;
              const safeUrl = sanitizeNotificationUrl(n.url);
              const href = safeUrl ?? "/notifications";
              const isExternal = Boolean(safeUrl && /^https:\/\//i.test(safeUrl));
              const onPick = () => {
                if (safeUrl) void markClickedById(n.id);
                else if (!n.read) void markReadById(n.id);
                setOpen(false);
              };
              const content = (
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    {!n.read && <span className="inline-block h-2 w-2 shrink-0 border border-line bg-signal" aria-label="Unread" />}
                    <span className="border border-line bg-beige px-1 py-0.5 font-pixel text-[7px] uppercase">
                      {meta?.label ?? n.category}
                    </span>
                    <span className="ml-auto font-sans text-[11px] text-ink/60">
                      {dateTimeFmt.format(new Date(n.createdAtIso))}
                    </span>
                  </div>
                  <p className="font-sans text-xs font-semibold text-title">{n.title}</p>
                  <p className="line-clamp-2 font-sans text-xs text-ink/75">{n.body}</p>
                </div>
              );
              const itemCls = `block px-3 py-2.5 transition-colors hover:bg-sky/50 ${!n.read ? "bg-amber/10" : ""}`;
              return (
                <li key={n.id}>
                  {isExternal ? (
                    <a href={href} target="_blank" rel="noreferrer noopener" className={itemCls} onClick={onPick}>
                      {content}
                    </a>
                  ) : (
                    <Link href={href} className={itemCls} onClick={onPick}>
                      {content}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex items-center justify-between gap-2 border-t-2 border-ink/15 bg-beige/70 px-3 py-2">
          <Link href="/notifications" onClick={() => setOpen(false)} className="font-sans text-xs font-semibold text-acm-dark hover:underline">
            View all ▶
          </Link>
          <Link href="/me?src=bell#notifications" onClick={() => setOpen(false)} className="font-sans text-xs text-ink/75 hover:underline">
            ⚙ Settings
          </Link>
        </div>
      </div>
    </div>
  );
}
