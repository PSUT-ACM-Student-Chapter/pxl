"use client";

import Link from "next/link";
import { useTransition } from "react";
import { logDiscordNudgeClick, markAllRead, markClickedById, markReadById } from "@/app/notifications/actions";
import { dateTimeFmt } from "@/components/format";
import { captureArenaEvent } from "@/components/PostHogAnalytics";
import { PushToggle } from "@/components/PushToggle";
import { isNotifyCategory, NOTIFICATION_CATEGORIES, sanitizeNotificationUrl } from "@/lib/notify-rules";
import { sanitizePostHogPath } from "@/lib/posthog";
import { usePopover } from "./Dropdown";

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
 * 1-click "Mark all read", auto-read/click tracking, a compact push prompt, and a
 * Discord DM nudge for unlinked users.
 */
export function NotificationBell({
  unread,
  items,
  hasDiscord = true,
  discordConnectHref = null,
  discordExternal = false,
  pushPublicKey = null,
}: {
  unread: number;
  items: BellNotificationItem[];
  hasDiscord?: boolean;
  discordConnectHref?: string | null;
  discordExternal?: boolean;
  pushPublicKey?: string | null;
}) {
  const { pathname, open, box, panel, id, toggle, close } = usePopover({ arrows: false });
  const [markingAll, startMarkAll] = useTransition();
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
          if (!open) captureArenaEvent("notification_bell_opened", { unread_count: unread });
          toggle();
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
        ref={panel}
        id={id}
        hidden={!open}
        className="fixed inset-x-2 top-14 z-40 flex max-h-[calc(100dvh-5rem)] flex-col border-[3px] border-line bg-panel text-ink shadow-[4px_4px_0_0_var(--color-shadow)] sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-ink/15 bg-surface px-3 py-2">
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

        <div className="shrink-0">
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
                    close();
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
                    close();
                  }}
                  className="shrink-0 font-semibold text-acm-dark underline"
                >
                  Connect ▶
                </a>
              )}
            </div>
          )}
          {open && <PushToggle publicKey={pushPublicKey} variant="compact" />}
        </div>

        {items.length === 0 ? (
          <p className="px-3 py-5 text-center font-sans text-xs text-ink/70">No notifications yet.</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y-2 divide-ink/10 overflow-y-auto">
            {items.map((n) => {
              const meta = isNotifyCategory(n.category) ? NOTIFICATION_CATEGORIES[n.category] : null;
              const safeUrl = sanitizeNotificationUrl(n.url);
              const href = safeUrl ?? "/notifications";
              const isExternal = Boolean(safeUrl && /^https:\/\//i.test(safeUrl));
              const onPick = () => {
                captureArenaEvent("notification_clicked", {
                  category: n.category,
                  surface: "bell",
                  target_path: sanitizePostHogPath(href),
                  was_unread: !n.read,
                });
                if (safeUrl) void markClickedById(n.id);
                else if (!n.read) void markReadById(n.id);
                close();
              };
              const content = (
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    {!n.read && <span className="inline-block h-2 w-2 shrink-0 border border-line bg-signal" aria-label="Unread" />}
                    <span className="border border-line bg-surface px-1 py-0.5 font-pixel text-[7px] uppercase text-title">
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

        <div className="flex shrink-0 items-center justify-between gap-2 border-t-2 border-ink/15 bg-surface px-3 py-2">
          <Link href="/notifications" onClick={close} className="font-sans text-xs font-semibold text-acm-dark hover:underline">
            📬 Open inbox ▶
          </Link>
          <Link href="/me?src=bell#notifications" onClick={close} className="font-sans text-xs font-semibold text-ink/80 hover:underline">
            ⚙ Settings
          </Link>
        </div>
      </div>
    </div>
  );
}
