import type { Metadata } from "next";
import Link from "next/link";
import { Empty } from "@/components/Empty";
import { Flash } from "@/components/Flash";
import { NotificationCategoryFilter } from "@/components/NotificationCategoryFilter";
import { NotificationList } from "@/components/NotificationList";
import { PushToggle } from "@/components/PushToggle";
import { PostActionTip } from "@/components/TipsAndTricks";
import { Window } from "@/components/Window";
import { requireUser } from "@/lib/auth";
import { discordOAuthConfigured } from "@/lib/discord-oauth";
import { getNotifyConfig, getUserNotifyContext, listNotifications, unreadNotificationCount } from "@/lib/notify";
import { isNotifyCategory, visibleCategoriesForRoles, type NotifyCategory } from "@/lib/notify-rules";
import { pushConfigured, vapidPublicKey } from "@/lib/web-push";
import { markAllRead } from "./actions";

export const metadata: Metadata = { title: "Notifications · PXL Arena" };

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const user = await requireUser();
  const sp = await searchParams;
  const unreadOnly = sp.filter === "unread";
  const category: NotifyCategory | undefined = isNotifyCategory(sp.category) ? sp.category : undefined;
  const rawLimit = Number(sp.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit >= 40 ? Math.min(rawLimit, 200) : 40;

  const [fetched, unread, notifyCtx, notifyGlobal] = await Promise.all([
    listNotifications(user.id, { unreadOnly, category, limit: limit + 1 }),
    unreadNotificationCount(user.id),
    getUserNotifyContext(user),
    !user.discordId ? getNotifyConfig() : Promise.resolve(null),
  ]);

  const hasMore = fetched.length > limit;
  const items = hasMore ? fetched.slice(0, limit) : fetched;
  const discordOAuthReady = discordOAuthConfigured();

  const filterCats = visibleCategoriesForRoles(notifyCtx.roles);
  const buildHref = (opts: { unread?: boolean; nextLimit?: number }) => {
    const q = new URLSearchParams();
    if (opts.unread) q.set("filter", "unread");
    if (category) q.set("category", category);
    if (opts.nextLimit && opts.nextLimit > 40) q.set("limit", String(opts.nextLimit));
    const s = q.toString();
    return s ? `/notifications?${s}` : "/notifications";
  };
  const allHref = buildHref({ unread: false });
  const unreadHref = buildHref({ unread: true });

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
          <Link href="/me?src=inbox#notifications" className="chip">
            ⚙ SETTINGS
          </Link>
        </div>
      </div>

      {sp.discord === "linked" && <Flash kind="ok">✓ Discord connected! PXL will now DM you directly.</Flash>}

      <PushToggle publicKey={pushConfigured() ? vapidPublicKey() : null} />

      {!user.discordId && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/30 bg-sky/40 px-4 py-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-pixel text-[9px] uppercase text-title">💬 GET INSTANT DISCORD DMs</p>
            <p className="text-xs text-ink/85">
              Connect your Discord account so PXL can DM you for duels, sheets, and tournaments — no need to keep checking this inbox.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {discordOAuthReady ? (
              <a href="/auth/discord?src=inbox&next=/notifications" className="btn !py-1.5 !text-[9px]">
                💬 CONNECT DISCORD ▶
              </a>
            ) : notifyGlobal?.discordInviteUrl ? (
              <a
                href={notifyGlobal.discordInviteUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="btn !py-1.5 !text-[9px]"
              >
                💬 JOIN DISCORD ↗
              </a>
            ) : (
              <Link href="/me?src=inbox#discord" className="btn !py-1.5 !text-[9px]">
                💬 LINK DISCORD ▶
              </Link>
            )}
          </div>
        </div>
      )}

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

      <Window title={`INBOX.LOG (${items.length}${hasMore ? "+" : ""})`} tour="notifications-inbox">
        {items.length === 0 ? (
          <Empty
            mood={unreadOnly ? "happy" : "idle"}
            action={{ href: "/me#notifications", label: "NOTIFICATION SETTINGS ▶" }}
          >
            {unreadOnly ? "All caught up!" : "No notifications yet. Choose which updates reach you in Settings."}
          </Empty>
        ) : (
          <>
            <NotificationList items={items} />
            {hasMore && limit < 200 && (
              <div className="mt-4 text-center">
                <Link href={buildHref({ unread: unreadOnly, nextLimit: Math.min(limit + 40, 200) })} className="btn btn-ghost">
                  LOAD MORE ▼
                </Link>
              </div>
            )}
          </>
        )}
      </Window>

      <PostActionTip surface="notifications" variant="inline" heading="PXL INBOX TIP" />
    </div>
  );
}
