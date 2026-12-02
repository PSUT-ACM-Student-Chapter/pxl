import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { NotificationCategoryFilter } from "@/components/NotificationCategoryFilter";
import { NotificationList } from "@/components/NotificationList";
import { PushToggle } from "@/components/PushToggle";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { getUserNotifyContext, listNotifications, unreadNotificationCount } from "@/lib/notify";
import { isNotifyCategory, visibleCategoriesForRoles, type NotifyCategory } from "@/lib/notify-rules";
import { vapidPublicKey } from "@/lib/web-push";
import { markAllRead } from "./actions";

export const metadata: Metadata = { title: "Notifications · PXL Arena" };

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const user = await requireUser();
  const sp = await searchParams;
  const unreadOnly = sp.filter === "unread";
  const category: NotifyCategory | undefined = isNotifyCategory(sp.category) ? sp.category : undefined;

  const [items, unread, notifyCtx] = await Promise.all([
    listNotifications(user.id, { unreadOnly, category, limit: 80 }),
    unreadNotificationCount(user.id),
    getUserNotifyContext(user),
  ]);

  const filterCats = visibleCategoriesForRoles(notifyCtx.roles);
  const allHref = category ? `/notifications?category=${category}` : "/notifications";
  const unreadHref = category ? `/notifications?filter=unread&category=${category}` : "/notifications?filter=unread";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-term text-xl text-acm-dark">&gt; inbox</p>
          <h1 className="font-pixel text-base leading-relaxed text-title sm:text-lg">NOTIFICATIONS</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {unread > 0 && (
            <form action={markAllRead}>
              <button className="btn btn-ghost">✓ MARK ALL READ ({unread})</button>
            </form>
          )}
          <Link href="/me#notifications" className="chip">
            ⚙ SETTINGS
          </Link>
        </div>
      </div>

      <PushToggle publicKey={vapidPublicKey()} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={allHref}
            className={!unreadOnly ? "border-2 border-line bg-acm px-2.5 py-0.5 font-term text-lg text-white" : "chip"}
          >
            ALL
          </Link>
          <Link
            href={unreadHref}
            className={unreadOnly ? "border-2 border-line bg-acm px-2.5 py-0.5 font-term text-lg text-white" : "chip"}
          >
            UNREAD {unread > 0 ? `(${unread})` : ""}
          </Link>
        </div>

        <NotificationCategoryFilter categories={filterCats} selected={category} unreadOnly={unreadOnly} />
      </div>

      <Window title={`INBOX.LOG (${items.length})`}>
        {items.length === 0 ? (
          <Empty
            mood={unreadOnly ? "happy" : "idle"}
            action={{ href: "/me#notifications", label: "NOTIFICATION SETTINGS ▶" }}
          >
            {unreadOnly ? "All caught up!" : "No notifications yet. Choose which updates reach you in Settings."}
          </Empty>
        ) : (
          <NotificationList items={items} />
        )}
      </Window>
    </div>
  );
}
