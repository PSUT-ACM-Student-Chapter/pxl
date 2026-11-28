import Link from "next/link";
import { NotificationList, type NotificationListItem } from "@/components/NotificationList";
import { Window } from "@/components/Window";
import { markAllRead } from "../notifications/actions";

export function recentNotificationsTitle(unread: number) {
  return `LATEST_UPDATES.LOG${unread > 0 ? ` (${unread} NEW)` : ""}`;
}

export function RecentNotificationsBody({ items, unread }: { items: NotificationListItem[]; unread: number }) {
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink/70">Your latest coaching, training, duel, and club updates.</p>
        <div className="flex flex-wrap items-center gap-2">
          {unread > 0 && (
            <form action={markAllRead}>
              <button className="chip">✓ MARK ALL READ</button>
            </form>
          )}
          <Link href="/notifications" className="chip">
            VIEW ALL ▶
          </Link>
          <Link href="/me#notifications" className="chip">
            ⚙ SETTINGS
          </Link>
        </div>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-ink/75">
          No updates yet. Choose what reaches you in{" "}
          <Link href="/me#notifications" className="font-semibold text-acm-dark underline">
            notification settings
          </Link>
          .
        </p>
      ) : (
        <NotificationList items={items} compact />
      )}
    </>
  );
}

export function RecentNotifications({ items, unread }: { items: NotificationListItem[]; unread: number }) {
  return (
    <Window title={recentNotificationsTitle(unread)}>
      <RecentNotificationsBody items={items} unread={unread} />
    </Window>
  );
}
