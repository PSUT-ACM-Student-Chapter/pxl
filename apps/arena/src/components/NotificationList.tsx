import { dateTimeFmt } from "@/components/format";
import { NotificationOpenLink } from "@/components/NotificationOpenLink";
import { isNotifyCategory, NOTIFICATION_CATEGORIES, sanitizeNotificationUrl } from "@/lib/notify-rules";
import { markRead } from "@/app/notifications/actions";

export type NotificationListItem = {
  id: string;
  category: string;
  title: string;
  body: string;
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
};

/** Shared notification list used by both `/notifications` and the homepage `LATEST_UPDATES.LOG` widget. */
export function NotificationList({ items, compact = false }: { items: NotificationListItem[]; compact?: boolean }) {
  return (
    <ul className="divide-y-2 divide-ink/10">
      {items.map((n) => {
        const meta = isNotifyCategory(n.category) ? NOTIFICATION_CATEGORIES[n.category] : null;
        const isUnread = !n.readAt;
        const safeUrl = sanitizeNotificationUrl(n.url);
        const isExternal = Boolean(safeUrl && /^https:\/\//i.test(safeUrl));
        return (
          <li key={n.id} className={`${compact ? "py-2.5" : "py-3"} ${isUnread ? "bg-amber/10 -mx-3 px-3" : ""}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className={`min-w-0 flex-1 ${compact ? "space-y-0.5" : "space-y-1"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  {isUnread && (
                    <span
                      className={`inline-block ${compact ? "h-2 w-2" : "h-2.5 w-2.5"} border border-line bg-signal`}
                      aria-label="Unread"
                    />
                  )}
                  <span className="border border-line bg-beige px-1.5 py-0.5 font-pixel text-[8px] uppercase">
                    {meta?.label ?? n.category}
                  </span>
                  <span className="text-xs text-ink/65">{dateTimeFmt.format(n.createdAt)}</span>
                </div>
                {safeUrl ? (
                  <NotificationOpenLink
                    id={n.id}
                    href={safeUrl}
                    category={n.category}
                    surface={compact ? "home" : "inbox"}
                    wasUnread={isUnread}
                    external={isExternal}
                    className={`block hover:underline ${compact ? "text-sm font-semibold text-title" : "font-semibold text-title"}`}
                  >
                    {n.title}
                  </NotificationOpenLink>
                ) : (
                  <p className={compact ? "text-sm font-semibold text-title" : "font-semibold text-title"}>{n.title}</p>
                )}
                <p className={compact ? "line-clamp-2 text-xs text-ink/80" : "whitespace-pre-line text-sm text-ink/85"}>
                  {n.body}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {safeUrl && (
                  <NotificationOpenLink
                    id={n.id}
                    href={safeUrl}
                    category={n.category}
                    surface={compact ? "home" : "inbox"}
                    wasUnread={isUnread}
                    external={isExternal}
                    className="chip"
                  >
                    {isExternal ? "OPEN ↗" : "OPEN ▶"}
                  </NotificationOpenLink>
                )}
                {isUnread && (
                  <form action={markRead}>
                    <input type="hidden" name="id" value={n.id} />
                    <button className="chip" title="Mark read">
                      ✓
                    </button>
                  </form>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
